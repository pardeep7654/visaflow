import { describe, expect, it } from "vitest";
import {
  APPLICATION_STATUSES,
  APPLICATION_TRANSITIONS,
  canMoveApplication,
  DOCUMENT_FILE_TYPES,
  nextApplicationStatuses,
} from "@/lib/applications/constants";
import { checklistItemState, checklistReadiness } from "@/lib/applications/readiness";
import { hasPermission, PERMISSIONS } from "@/lib/permissions";
import { fileExtension, sanitizeFileName, sniffDocument } from "@/lib/security/file-type";
import { applicationScopeWhere, canSeeDocumentType, documentScopeWhere } from "@/lib/tenant-guards";
import {
  applicationCreateSchema,
  applicationStatusSchema,
  checklistItemSchema,
  courseSchema,
  documentReviewSchema,
  documentUpdateSchema,
  documentUploadRequestSchema,
  universitySchema,
} from "@/lib/validations/applications";
import { signLocalToken, verifyLocalToken } from "@/server/storage/local-driver";
import { contentDisposition, documentStorageKey, STORAGE_KEY_PATTERN } from "@/server/storage/types";
import type { TenantContext } from "@/server/services/tenant-resolver";

const id = (n: number) => `0196f2a0-0000-7000-8000-${String(n).padStart(12, "0")}`;

describe("application workflow", () => {
  it("every status has an entry; Closed is final; Withdrawn is reachable from every open stage", () => {
    for (const s of APPLICATION_STATUSES) expect(APPLICATION_TRANSITIONS[s]).toBeDefined();
    expect(APPLICATION_TRANSITIONS.CLOSED).toEqual([]);
    for (const s of ["DRAFT", "DOCUMENTS_PENDING", "READY_TO_SUBMIT", "SUBMITTED", "OFFER_RECEIVED", "VISA_FILED"] as const) {
      expect(canMoveApplication(s, "WITHDRAWN", "STUDY")).toBe(true);
    }
    for (const s of ["APPROVED", "REFUSED", "WITHDRAWN"] as const) expect(APPLICATION_TRANSITIONS[s]).toEqual(["CLOSED"]);
  });

  it("offers exist only for study visas; no skipping straight to a decision", () => {
    expect(nextApplicationStatuses("SUBMITTED", "STUDY")).toContain("OFFER_RECEIVED");
    expect(nextApplicationStatuses("SUBMITTED", "WORK")).not.toContain("OFFER_RECEIVED");
    expect(canMoveApplication("DRAFT", "APPROVED", "STUDY")).toBe(false);
    expect(canMoveApplication("DRAFT", "SUBMITTED", "STUDY")).toBe(false);
  });
});

describe("checklist readiness", () => {
  const doc = (status: "UPLOADED" | "VERIFIED" | "REJECTED", extra: Partial<{ currentVersion: number; deletedAt: Date | null }> = {}) => ({ status, currentVersion: 1, deletedAt: null, ...extra });
  it("derives item states", () => {
    expect(checklistItemState({ label: "a", required: true, waivedAt: null, document: null })).toBe("MISSING");
    expect(checklistItemState({ label: "a", required: true, waivedAt: null, document: doc("VERIFIED", { deletedAt: new Date() }) })).toBe("MISSING");
    expect(checklistItemState({ label: "a", required: true, waivedAt: null, document: doc("UPLOADED", { currentVersion: 0 }) })).toBe("MISSING");
    expect(checklistItemState({ label: "a", required: true, waivedAt: new Date(), document: null })).toBe("WAIVED");
    expect(checklistItemState({ label: "a", required: true, waivedAt: null, document: doc("REJECTED") })).toBe("REJECTED");
  });
  it("only required items block, and only verified or waived satisfy them", () => {
    const r = checklistReadiness([
      { label: "Passport", required: true, waivedAt: null, document: doc("VERIFIED") },
      { label: "Funds", required: true, waivedAt: null, document: doc("UPLOADED") },
      { label: "SOP", required: true, waivedAt: new Date(), document: null },
      { label: "Photos", required: false, waivedAt: null, document: null },
    ]);
    expect(r).toEqual({ total: 4, required: 3, satisfied: 2, blocking: ["Funds"], ready: false });
    expect(checklistReadiness([]).ready).toBe(true);
  });
});

describe("file type detection", () => {
  it("recognises accepted types from their bytes, not their names", () => {
    expect(sniffDocument(Buffer.from("%PDF-1.7 ..."))).toBe("application/pdf");
    expect(sniffDocument(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))).toBe("image/jpeg");
    expect(sniffDocument(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe("image/png");
    expect(sniffDocument(Buffer.from("RIFF\0\0\0\0WEBPVP8 "))).toBe("image/webp");
    expect(sniffDocument(Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.from("[Content_Types].xml word/document.xml")]))).toBe(DOCX_MIME);
  });
  it("rejects HTML, SVG, scripts, executables and plain ZIPs", () => {
    for (const bad of ["<!doctype html><script>", "<svg onload=alert(1)>", "#!/bin/sh", "MZ\x90\0", "GIF89a"]) expect(sniffDocument(Buffer.from(bad))).toBeNull();
    expect(sniffDocument(Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.from("payload.exe")]))).toBeNull();
    expect(sniffDocument(new Uint8Array())).toBeNull();
  });
  it("sanitises file names and reads extensions", () => {
    expect(sanitizeFileName("C:\\fakepath\\..\\my \"marks\".pdf")).toBe("my marks.pdf");
    expect(sanitizeFileName("../../etc/passwd")).toBe("passwd");
    expect(sanitizeFileName("a\u0000b\nc.pdf")).toBe("abc.pdf");
    expect(sanitizeFileName("   ")).toBe("document");
    expect(sanitizeFileName(`${"x".repeat(300)}.pdf`)).toHaveLength(120);
    expect(fileExtension("Scan.JPEG")).toBe("jpeg");
    expect(fileExtension("noext")).toBe("");
  });
});

const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

describe("storage keys, signed tokens and headers", () => {
  const ids = { agencyId: id(1), studentId: id(2), documentId: id(3), versionId: id(4) };
  it("keys contain only opaque ids and reject traversal", () => {
    expect(documentStorageKey(ids)).toBe(`agencies/${id(1)}/students/${id(2)}/documents/${id(3)}/${id(4)}`);
    expect(() => documentStorageKey({ ...ids, versionId: "../x" })).toThrow();
    expect(STORAGE_KEY_PATTERN.test("agencies/../../etc")).toBe(false);
  });
  it("local tokens are signed, expiring and bound to their secret", () => {
    const secret = "unit-secret-unit-secret-unit-secret-00";
    const key = documentStorageKey(ids);
    const token = signLocalToken({ op: "get", key, exp: Math.floor(Date.now() / 1000) + 60, contentType: "application/pdf", disposition: "inline", fileName: "a.pdf" }, secret);
    expect(verifyLocalToken(token, secret)?.key).toBe(key);
    expect(verifyLocalToken(token, secret, Date.now() + 61_000)).toBeNull();
    expect(verifyLocalToken(token, `${secret}x`)).toBeNull();
    const [payload, mac] = token.split(".");
    const forgedPayload = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(payload!, "base64url").toString()), key: documentStorageKey({ ...ids, studentId: id(9) }) })).toString("base64url");
    expect(verifyLocalToken(`${forgedPayload}.${mac}`, secret)).toBeNull();
    expect(verifyLocalToken("garbage", secret)).toBeNull();
  });
  it("Content-Disposition is header-safe with a UTF-8 file name", () => {
    expect(contentDisposition("attachment", 'Ré"sumé.pdf')).toBe(`attachment; filename="R__sum_.pdf"; filename*=UTF-8''R%C3%A9%22sum%C3%A9.pdf`);
  });
  it("Word files never preview inline", () => {
    expect(DOCUMENT_FILE_TYPES[DOCX_MIME].preview).toBeNull();
    expect(DOCUMENT_FILE_TYPES["application/pdf"].preview).toBe("pdf");
  });
});

describe("Phase 4 permissions and scope", () => {
  it("adds catalogue:manage and documents:delete with the approved defaults", () => {
    // The total is asserted by the latest phase's test (Phase 5: 40).
    expect(PERMISSIONS).toEqual(expect.arrayContaining(["catalogue:manage", "documents:delete"]));
    for (const role of ["ADMIN", "BRANCH_MANAGER"] as const) {
      expect(hasPermission(role, "catalogue:manage")).toBe(true);
      expect(hasPermission(role, "documents:delete")).toBe(true);
    }
    for (const role of ["COUNSELLOR", "ACCOUNTANT", "DOCUMENT_EXECUTIVE"] as const) {
      expect(hasPermission(role, "catalogue:manage")).toBe(false);
      expect(hasPermission(role, "documents:delete")).toBe(false);
    }
    expect(hasPermission("COUNSELLOR", "documents:verify")).toBe(false);
    expect(hasPermission("DOCUMENT_EXECUTIVE", "documents:verify")).toBe(true);
  });

  const ctx = (perms: string[], all = false): TenantContext =>
    ({ agencyId: id(1), membershipId: id(5), userId: id(6), permissions: new Set(perms), branchScope: all ? { all: true, branchId: null } : { all: false, branchId: id(7) } }) as unknown as TenantContext;

  it("application scope: branch through the student, own + directly assigned unless read_all", () => {
    expect(applicationScopeWhere(ctx(["applications:read"]))).toEqual({
      agencyId: id(1),
      deletedAt: null,
      student: { branchId: id(7) },
      OR: [{ student: { assignedMembershipId: id(5) } }, { assignedMembershipId: id(5) }],
    });
    expect(applicationScopeWhere(ctx(["applications:read", "students:read_all"], true))).toEqual({ agencyId: id(1), deletedAt: null, student: {} });
    expect(() => applicationScopeWhere(ctx([]))).toThrow();
  });

  it("document scope hides passports without students:pii and pending first uploads", () => {
    const w = documentScopeWhere(ctx(["documents:read", "students:read_all"], true));
    expect(w).toMatchObject({ currentVersion: { gt: 0 }, deletedAt: null, type: { not: "PASSPORT" } });
    expect(documentScopeWhere(ctx(["documents:read", "students:read_all", "students:pii"], true))).not.toHaveProperty("type");
    expect(canSeeDocumentType(ctx([]), "PASSPORT")).toBe(false);
    expect(canSeeDocumentType(ctx([]), "SOP")).toBe(true);
  });
});

describe("Phase 4 validation", () => {
  const sid = id(1);
  it("courses: fee needs a currency, intakes are de-duplicated months", () => {
    expect(courseSchema.safeParse({ universityId: sid, name: "MBA", tuitionFee: "25000" }).success).toBe(false);
    const c = courseSchema.parse({ universityId: sid, name: "MBA", tuitionFee: "25000", currency: "cad", intakeMonths: ["9", 1, 9] });
    expect(c).toMatchObject({ currency: "CAD", tuitionFee: 25000, intakeMonths: [1, 9] });
    expect(courseSchema.safeParse({ universityId: sid, name: "MBA", intakeMonths: [13] }).success).toBe(false);
  });
  it("applications: destination must be a known country; course needs a university", () => {
    expect(applicationCreateSchema.safeParse({ studentId: sid, visaType: "STUDY", country: "Mars" }).success).toBe(false);
    expect(applicationCreateSchema.safeParse({ studentId: sid, visaType: "STUDY", country: "Canada", courseId: sid }).success).toBe(false);
    expect(applicationCreateSchema.safeParse({ studentId: sid, visaType: "STUDY", country: "Canada", intake: "2027-13" }).success).toBe(false);
  });
  it("uploads: allow-listed types only, 10 MB maximum, a type for new documents", () => {
    const base = { studentId: sid, type: "SOP", fileName: "sop.pdf", contentType: "application/pdf", sizeBytes: 1000 };
    expect(documentUploadRequestSchema.safeParse(base).success).toBe(true);
    expect(documentUploadRequestSchema.safeParse({ ...base, contentType: "image/svg+xml" }).success).toBe(false);
    expect(documentUploadRequestSchema.safeParse({ ...base, sizeBytes: 10 * 1024 * 1024 + 1 }).success).toBe(false);
    expect(documentUploadRequestSchema.safeParse({ ...base, type: "" }).success).toBe(false);
    expect(documentUploadRequestSchema.safeParse({ ...base, type: "", documentId: sid }).success).toBe(true);
  });
  it("rejections and REFUSED/WITHDRAWN reasons are explicit", () => {
    expect(documentReviewSchema.safeParse({ documentId: sid, expectedVersion: 1, decision: "REJECTED" }).success).toBe(false);
    expect(documentReviewSchema.safeParse({ documentId: sid, expectedVersion: 1, decision: "VERIFIED" }).success).toBe(true);
  });

  const cases: [string, { parse: (v: unknown) => unknown }, unknown][] = [
    ["university", universitySchema, { name: " University of Toronto ", country: "Canada", city: "", website: "https://utoronto.ca", notes: "" }],
    ["course", courseSchema, { universityId: sid, name: "MSc CS", level: "", durationMonths: "24", tuitionFee: "45000.5", currency: "cad", intakeMonths: ["9", "1"] }],
    ["checklist item", checklistItemSchema, { checklistId: sid, label: "Passport (all pages)", documentType: "PASSPORT" }],
    ["application", applicationCreateSchema, { studentId: sid, visaType: "STUDY", country: "Canada", universityId: "", courseId: "", intake: "2027-09", externalRef: "", assignedMembershipId: "" }],
    ["status change", applicationStatusSchema, { applicationId: sid, status: "WITHDRAWN", expectedVersion: 3, reason: " Client changed plans " }],
    ["upload request", documentUploadRequestSchema, { studentId: sid, type: "OFFER_LETTER", title: "", applicationId: "", expiryDate: "", fileName: "offer.pdf", contentType: "application/pdf", sizeBytes: 2048 }],
    ["document update", documentUpdateSchema, { documentId: sid, title: "IELTS TRF", type: "ENGLISH_TEST", expiryDate: "2028-06-01" }],
  ];
  it.each(cases)("%s schema is idempotent", (_n, schema, input) => {
    const once = schema.parse(input);
    expect(schema.parse(once)).toEqual(once);
  });
});
