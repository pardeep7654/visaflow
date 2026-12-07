import { readdir } from "node:fs/promises";
import { beforeEach, describe, expect, inject, it, vi } from "vitest";
import { addMember, FILES, getFromSignedUrl, makeAgency, makeStudent, meta, putToSignedUrl, resetDatabase, seedPlans, sys, uploadDocument } from "./helpers";

vi.mock("@/server/services/email/email.service", () => ({ sendEmail: vi.fn(async () => true) }));

const docs = await import("@/server/services/document.service");
const { purgeAbandonedUploads } = await import("@/server/services/document-maintenance.service");
const apps = await import("@/server/services/application.service");
const v = await import("@/lib/validations/applications");
const { signLocalToken, verifyLocalToken } = await import("@/server/storage/local-driver");
const { createS3Driver } = await import("@/server/storage/s3-driver");
const { startMockS3 } = await import("../support/mock-s3");

const ready = inject("dbAvailable");
const code = (p: Promise<unknown>) => p.then(() => "OK", (e: unknown) => (e as { code?: string }).code ?? String(e));
const tally = (codes: string[]) => codes.reduce<Record<string, number>>((a, c) => ({ ...a, [c]: (a[c] ?? 0) + 1 }), {});

beforeEach(async () => {
  if (!ready) return;
  await resetDatabase();
  await seedPlans();
});

async function setStorageLimitMb(agencyId: string, mb: number) {
  await sys(async (tx) => {
    const sub = await tx.subscription.findUniqueOrThrow({ where: { agencyId } });
    await tx.plan.update({ where: { id: sub.planId }, data: { maxStorageMb: mb } });
  });
}

function request(studentId: string, overrides: Record<string, unknown> = {}) {
  return v.documentUploadRequestSchema.parse({ studentId, type: "ACADEMIC", fileName: "marks.pdf", contentType: "application/pdf", sizeBytes: FILES.pdf().length, ...overrides });
}

// =============================================================================
describe.skipIf(!ready)("document upload", () => {
  it("request → direct upload → complete creates version 1, awaiting verification, with safe logs", async () => {
    const A = await makeAgency("doc-upload", "PRO");
    const studentId = await makeStudent(A.ownerCtx);
    const { documentId, versionNumber } = await uploadDocument(A.ownerCtx, { studentId, type: "ACADEMIC", fileName: "Harpreet Kaur 12th marks.pdf", expiryDate: "2030-01-31" });
    expect(versionNumber).toBe(1);
    const [doc] = await docs.listStudentDocuments(A.ownerCtx, studentId);
    expect(doc).toMatchObject({ id: documentId, status: "UPLOADED", currentVersion: 1, title: "Academic certificate" });
    expect(doc!.versions[0]).toMatchObject({ versionNumber: 1, mimeType: "application/pdf", originalFileName: "Harpreet Kaur 12th marks.pdf" });

    // Logs never contain the file name (it may include the client's name).
    const audit = await sys((tx) => tx.auditLog.findMany({ where: { agencyId: A.agency.id, action: "document.uploaded" } }));
    const activity = await sys((tx) => tx.activityLog.findMany({ where: { agencyId: A.agency.id, type: "DOCUMENT_UPLOADED" } }));
    expect(audit).toHaveLength(1);
    expect(JSON.stringify([audit, activity])).not.toMatch(/Harpreet|marks\.pdf/);
    // Storage keys contain opaque ids only.
    const version = await sys((tx) => tx.documentVersion.findFirstOrThrow({ where: { documentId } }));
    expect(version.storageKey).toMatch(/^agencies\/[0-9a-f-]{36}\/students\/[0-9a-f-]{36}\/documents\/[0-9a-f-]{36}\/[0-9a-f-]{36}$/);
  });

  it("rejects disguised files, wrong extensions, oversize uploads and mismatched sizes — and cleans up", async () => {
    const A = await makeAgency("doc-reject", "PRO");
    const studentId = await makeStudent(A.ownerCtx);
    // HTML pretending to be a PDF: detected from its bytes after upload.
    expect(await code(uploadDocument(A.ownerCtx, { studentId, body: FILES.html() }))).toBe("INVALID_FILE_TYPE");
    // PNG bytes declared as PDF.
    expect(await code(uploadDocument(A.ownerCtx, { studentId, body: FILES.png() }))).toBe("INVALID_FILE_TYPE");
    // Extension must match the declared type.
    expect(await code(docs.requestDocumentUpload(A.ownerCtx, request(studentId, { fileName: "invoice.exe" })))).toBe("INVALID_FILE_TYPE");
    // Types outside the allow-list and files over 10 MB never pass validation.
    expect(v.documentUploadRequestSchema.safeParse({ ...request(studentId), contentType: "text/html" }).success).toBe(false);
    expect(v.documentUploadRequestSchema.safeParse({ ...request(studentId), sizeBytes: 10 * 1024 * 1024 + 1 }).success).toBe(false);

    // More bytes than declared: the storage endpoint refuses the upload.
    const req = await docs.requestDocumentUpload(A.ownerCtx, request(studentId, { sizeBytes: 10 }));
    expect((await putToSignedUrl(req.upload, FILES.pdf())).status).toBe(413);
    expect(await code(docs.completeDocumentUpload(A.ownerCtx, { versionId: req.versionId, checklistItemId: null }, meta))).toBe("UPLOAD_MISSING");
    await docs.cancelDocumentUpload(A.ownerCtx, req.versionId);
    // Fewer bytes than declared: refused at completion.
    const short = await docs.requestDocumentUpload(A.ownerCtx, request(studentId, { sizeBytes: 500 }));
    expect((await putToSignedUrl(short.upload, FILES.pdf())).status).toBe(200);
    expect(await code(docs.completeDocumentUpload(A.ownerCtx, { versionId: short.versionId, checklistItemId: null }, meta))).toBe("UPLOAD_MISMATCH");

    // Nothing half-finished is left behind.
    expect(await docs.listStudentDocuments(A.ownerCtx, studentId)).toEqual([]);
    expect(await sys((tx) => tx.documentVersion.count({ where: { agencyId: A.agency.id } }))).toBe(0);
    expect(await sys((tx) => tx.document.count({ where: { agencyId: A.agency.id } }))).toBe(0);
  });

  it("a wrong Content-Type, tampered token or another member's version is refused", async () => {
    const A = await makeAgency("doc-tamper", "PRO");
    const studentId = await makeStudent(A.ownerCtx);
    const req = await docs.requestDocumentUpload(A.ownerCtx, request(studentId));
    expect((await putToSignedUrl({ url: req.upload.url, headers: { "Content-Type": "text/html" } }, FILES.pdf())).status).toBe(400);
    const tampered = req.upload.url.replace(/token=([^.]+)\./, (_m, p: string) => `token=${p.slice(0, -2)}xx.`);
    expect((await putToSignedUrl({ ...req.upload, url: tampered }, FILES.pdf())).status).toBe(403);
    // Another member can't complete someone else's upload.
    const admin = await addMember(A.agency.id, "doc-tamper", "ADMIN", A.headOffice.id);
    expect((await putToSignedUrl(req.upload, FILES.pdf())).status).toBe(200);
    expect(await code(docs.completeDocumentUpload(admin.ctx, { versionId: req.versionId, checklistItemId: null }, meta))).toBe("NOT_FOUND");
  });

  it("enforces the plan's storage quota atomically (pending uploads reserve space)", async () => {
    const A = await makeAgency("doc-quota", "PRO");
    const studentId = await makeStudent(A.ownerCtx);
    await setStorageLimitMb(A.agency.id, 1);
    const mb = 1024 * 1024;
    // 3 × 400 KB requested at once against a 1 MB plan: exactly two fit.
    const results = await Promise.all([0, 1, 2].map(() => code(docs.requestDocumentUpload(A.ownerCtx, request(studentId, { sizeBytes: 400 * 1024 })))));
    expect(tally(results)).toEqual({ OK: 2, STORAGE_LIMIT: 1 });
    const usage = await docs.getStorageUsage(A.ownerCtx);
    expect(usage).toEqual({ usedBytes: 800 * 1024, limitBytes: mb });
  });
});

// =============================================================================
describe.skipIf(!ready)("versions, review and access", () => {
  it("a new version resets review; stale reviews conflict; completed versions are immutable", async () => {
    const A = await makeAgency("doc-versions", "PRO");
    const studentId = await makeStudent(A.ownerCtx);
    const { documentId } = await uploadDocument(A.ownerCtx, { studentId });
    await docs.reviewDocument(A.ownerCtx, { documentId, expectedVersion: 1, decision: "VERIFIED" }, meta);
    const v2 = await uploadDocument(A.ownerCtx, { studentId, documentId, fileName: "marks-v2.png", contentType: "image/png", body: FILES.png() });
    expect(v2.versionNumber).toBe(2);
    let [doc] = await docs.listStudentDocuments(A.ownerCtx, studentId);
    expect(doc).toMatchObject({ status: "UPLOADED", currentVersion: 2, reviewedAt: null });
    expect(doc!.versions.map((x) => x.versionNumber)).toEqual([2, 1]);

    expect(await code(docs.reviewDocument(A.ownerCtx, { documentId, expectedVersion: 1, decision: "VERIFIED" }, meta))).toBe("CONFLICT");
    expect(v.documentReviewSchema.safeParse({ documentId, expectedVersion: 2, decision: "REJECTED", reason: "" }).success).toBe(false);
    await docs.reviewDocument(A.ownerCtx, { documentId, expectedVersion: 2, decision: "REJECTED", reason: "Blurry scan" }, meta);
    [doc] = await docs.listStudentDocuments(A.ownerCtx, studentId);
    expect(doc).toMatchObject({ status: "REJECTED", rejectionReason: "Blurry scan" });

    const err = await sys((tx) => tx.documentVersion.updateMany({ where: { documentId }, data: { originalFileName: "x.pdf" } })).catch((e: unknown) => e);
    expect(String(err)).toMatch(/immutable/);
    const del = await sys((tx) => tx.documentVersion.deleteMany({ where: { documentId } })).catch((e: unknown) => e);
    expect(String(del)).toMatch(/immutable/);
  });

  it("signed URLs: audited, short-lived, version-specific, Word files download only", async () => {
    const A = await makeAgency("doc-access", "PRO");
    const studentId = await makeStudent(A.ownerCtx);
    const { documentId } = await uploadDocument(A.ownerCtx, { studentId });
    const access = await docs.getDocumentAccessUrl(A.ownerCtx, { documentId, versionNumber: null, disposition: "inline" }, meta);
    expect(access).toMatchObject({ mimeType: "application/pdf", disposition: "inline" });
    const res = await getFromSignedUrl(access.url);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-disposition")).toMatch(/^inline; filename="certificate\.pdf"/);
    expect(res.headers.get("content-security-policy")).toMatch(/sandbox/);
    expect(Buffer.from(await res.arrayBuffer()).equals(FILES.pdf())).toBe(true);
    expect(await sys((tx) => tx.auditLog.count({ where: { agencyId: A.agency.id, action: "document.accessed" } }))).toBe(1);

    // Tampered or expired tokens are worthless.
    expect((await getFromSignedUrl(access.url.replace(/.$/, (c) => (c === "A" ? "B" : "A")))).status).toBe(404);
    const token = new URL(access.url, "http://x").searchParams.get("token")!;
    expect(verifyLocalToken(token, process.env.AUTH_SECRET!)).not.toBeNull();
    expect(verifyLocalToken(token, process.env.AUTH_SECRET!, Date.now() + 61_000)).toBeNull();
    expect(verifyLocalToken(token, "another-secret-another-secret-0000")).toBeNull();
    const forged = signLocalToken({ op: "get", key: "../../etc/passwd", exp: 9_999_999_999, contentType: "text/plain", disposition: "inline", fileName: "x" }, process.env.AUTH_SECRET!);
    expect((await getFromSignedUrl(`/api/storage/local?token=${forged}`)).status).toBe(404);
    // An unknown version is not found.
    expect(await code(docs.getDocumentAccessUrl(A.ownerCtx, { documentId, versionNumber: 7, disposition: "inline" }, meta))).toBe("NOT_FOUND");

    const docx = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.from("....[Content_Types].xml....word/document.xml")]);
    const word = await uploadDocument(A.ownerCtx, { studentId, type: "SOP", fileName: "sop.docx", contentType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", body: docx });
    const wordAccess = await docs.getDocumentAccessUrl(A.ownerCtx, { documentId: word.documentId, versionNumber: null, disposition: "inline" }, meta);
    expect(wordAccess.disposition).toBe("attachment");
  });

  it("passport scans: counsellors may upload but never see them; students:pii holders can", async () => {
    const A = await makeAgency("doc-pii", "PRO");
    const counsellor = await addMember(A.agency.id, "doc-pii", "COUNSELLOR", A.headOffice.id);
    const manager = await addMember(A.agency.id, "doc-pii", "BRANCH_MANAGER", A.headOffice.id);
    const studentId = await makeStudent(A.ownerCtx, {}, counsellor.membership.id);
    const passport = await uploadDocument(counsellor.ctx, { studentId, type: "PASSPORT", fileName: "passport.jpg", contentType: "image/png", body: FILES.png() }).catch((e: unknown) => e);
    // (extension must match: .jpg is not a PNG)
    expect((passport as { code?: string }).code).toBe("INVALID_FILE_TYPE");
    const { documentId } = await uploadDocument(counsellor.ctx, { studentId, type: "PASSPORT", fileName: "passport.png", contentType: "image/png", body: FILES.png() });
    await uploadDocument(counsellor.ctx, { studentId, type: "ACADEMIC" });

    expect((await docs.listStudentDocuments(counsellor.ctx, studentId)).map((d) => d.type)).toEqual(["ACADEMIC"]);
    expect(await code(docs.getDocumentAccessUrl(counsellor.ctx, { documentId, versionNumber: null, disposition: "inline" }, meta))).toBe("NOT_FOUND");
    expect(await code(docs.updateDocument(counsellor.ctx, { documentId, title: "x", type: "OTHER", expiryDate: null }, meta))).toBe("NOT_FOUND");
    // Nor can they replace it with a new version.
    expect(await code(uploadDocument(counsellor.ctx, { studentId, documentId, fileName: "p.png", contentType: "image/png", body: FILES.png() }))).toBe("NOT_FOUND");
    expect((await docs.listStudentDocuments(manager.ctx, studentId)).map((d) => d.type).sort()).toEqual(["ACADEMIC", "PASSPORT"]);
    await docs.getDocumentAccessUrl(manager.ctx, { documentId, versionNumber: null, disposition: "inline" }, meta);
    // Re-filing an ordinary document as a passport needs pii too.
    const [academic] = await docs.listStudentDocuments(counsellor.ctx, studentId);
    expect(await code(docs.updateDocument(counsellor.ctx, { documentId: academic!.id, title: "x", type: "PASSPORT", expiryDate: null }, meta))).toBe("FORBIDDEN");
  });

  it("scope: other students, branches and agencies are invisible; deletion needs documents:delete and unlinks checklists", async () => {
    const A = await makeAgency("doc-scope", "PRO");
    const c1 = await addMember(A.agency.id, "doc-scope", "COUNSELLOR", A.headOffice.id);
    const c2 = await addMember(A.agency.id, "doc-scope", "COUNSELLOR", A.headOffice.id);
    const s1 = await makeStudent(A.ownerCtx, {}, c1.membership.id);
    const { applicationId } = await apps.createApplication(A.ownerCtx, v.applicationCreateSchema.parse({ studentId: s1, visaType: "STUDY", country: "Canada" }), meta);
    await apps.addApplicationChecklistItem(A.ownerCtx, { applicationId, label: "Transcripts", documentType: "ACADEMIC", required: true });
    const [item] = (await apps.getApplicationDetail(A.ownerCtx, applicationId)).checklist;
    const { documentId } = await uploadDocument(c1.ctx, { studentId: s1, applicationId, checklistItemId: item!.id });

    expect(await docs.listStudentDocuments(c2.ctx, s1)).toEqual([]);
    expect(await code(docs.getDocumentAccessUrl(c2.ctx, { documentId, versionNumber: null, disposition: "inline" }, meta))).toBe("NOT_FOUND");
    expect(await code(uploadDocument(c2.ctx, { studentId: s1 }))).toBe("NOT_FOUND");
    const B = await makeAgency("doc-scope-b", "PRO");
    expect(await code(docs.getDocumentAccessUrl(B.ownerCtx, { documentId, versionNumber: null, disposition: "inline" }, meta))).toBe("NOT_FOUND");
    expect(await code(uploadDocument(B.ownerCtx, { studentId: s1 }))).toBe("NOT_FOUND");
    expect(await code(docs.reviewDocument(B.ownerCtx, { documentId, expectedVersion: 1, decision: "VERIFIED" }, meta))).toBe("NOT_FOUND");

    expect(await code(docs.deleteDocument(c1.ctx, documentId, meta))).toBe("FORBIDDEN");
    await docs.deleteDocument(A.ownerCtx, documentId, meta);
    expect(await docs.listStudentDocuments(A.ownerCtx, s1)).toEqual([]);
    const detail = await apps.getApplicationDetail(A.ownerCtx, applicationId);
    expect(detail.checklist[0]).toMatchObject({ state: "MISSING", document: null });
  });

  it("documents hub: review queue, rejected, expiring soon and missing required items", async () => {
    const A = await makeAgency("doc-hub", "PRO");
    const studentId = await makeStudent(A.ownerCtx);
    const now = new Date("2027-01-10T06:00:00Z");
    const soon = await uploadDocument(A.ownerCtx, { studentId, type: "PASSPORT", fileName: "p.pdf", expiryDate: "2027-02-01" });
    await uploadDocument(A.ownerCtx, { studentId, type: "ENGLISH_TEST", fileName: "ielts.pdf", expiryDate: "2027-12-01" });
    const bad = await uploadDocument(A.ownerCtx, { studentId, type: "BANK_STATEMENT", fileName: "bank.pdf" });
    await docs.reviewDocument(A.ownerCtx, { documentId: bad.documentId, expectedVersion: 1, decision: "REJECTED", reason: "Older than 6 months" }, meta);

    expect((await docs.listDocumentsHub(A.ownerCtx, { tab: "review" }, now)).total).toBe(2);
    expect((await docs.listDocumentsHub(A.ownerCtx, { tab: "rejected" }, now)).rows.map((r) => r.id)).toEqual([bad.documentId]);
    expect((await docs.listDocumentsHub(A.ownerCtx, { tab: "expiring", days: 30 }, now)).rows.map((r) => r.id)).toEqual([soon.documentId]);
    expect((await docs.listDocumentsHub(A.ownerCtx, { tab: "expiring", days: 90 }, now)).rows.map((r) => r.id)).toEqual([soon.documentId]);
    expect(await docs.getDocumentStats(A.ownerCtx, now)).toEqual({ awaitingReview: 2, rejected: 1, expiringSoon: 1 });

    const { applicationId } = await apps.createApplication(A.ownerCtx, v.applicationCreateSchema.parse({ studentId, visaType: "STUDY", country: "Canada" }), meta);
    await apps.addApplicationChecklistItem(A.ownerCtx, { applicationId, label: "Funds", documentType: "BANK_STATEMENT", required: true });
    await apps.addApplicationChecklistItem(A.ownerCtx, { applicationId, label: "Photos", documentType: "OTHER", required: false });
    const missing = await docs.listMissingChecklistItems(A.ownerCtx, {});
    expect(missing.rows.map((r) => r.label)).toEqual(["Funds"]);
    // Linking the REJECTED statement keeps it on the missing list.
    await apps.linkChecklistDocument(A.ownerCtx, { itemId: missing.rows[0]!.id, documentId: bad.documentId });
    expect((await docs.listMissingChecklistItems(A.ownerCtx, {})).total).toBe(1);
  });

  it("abandoned uploads are purged from storage and the database", async () => {
    const A = await makeAgency("doc-purge", "PRO");
    const studentId = await makeStudent(A.ownerCtx);
    const req = await docs.requestDocumentUpload(A.ownerCtx, request(studentId));
    await putToSignedUrl(req.upload, FILES.pdf());
    expect(await purgeAbandonedUploads(60_000)).toEqual({ removed: 0, failed: 0 });
    expect(await purgeAbandonedUploads(-1)).toEqual({ removed: 1, failed: 0 });
    expect(await sys((tx) => tx.documentVersion.count({ where: { agencyId: A.agency.id } }))).toBe(0);
    const { localStorageRoot } = await import("@/server/storage");
    const leftovers = await readdir(localStorageRoot(), { recursive: true }).catch(() => [] as string[]);
    expect(leftovers.filter((f) => String(f).includes(req.versionId))).toEqual([]);
  });
});

// =============================================================================
describe("S3 driver (against a local S3-compatible mock)", () => {
  it("presigned upload, stat, ranged read, presigned download, expiry and delete", async () => {
    const mock = await startMockS3(3197);
    try {
      const s3 = createS3Driver({ bucket: "visaflow-test", region: "us-east-1", endpoint: "http://127.0.0.1:3197", accessKeyId: "test", secretAccessKey: "test", forcePathStyle: true });
      const key = "agencies/00000000-0000-4000-8000-000000000001/students/00000000-0000-4000-8000-000000000002/documents/00000000-0000-4000-8000-000000000003/00000000-0000-4000-8000-000000000004";
      const body = FILES.pdf();
      const up = await s3.createUploadUrl(key, { contentType: "application/pdf", contentLength: body.length, expiresInSeconds: 300 });
      expect(up.url).toMatch(/X-Amz-Signature=/);
      expect((await fetch(up.url, { method: "PUT", headers: up.headers, body })).status).toBe(200);
      expect(await s3.stat(key)).toEqual({ size: body.length });
      expect(Buffer.from(await s3.readHead(key, 5)).toString()).toBe("%PDF-");
      const url = await s3.createDownloadUrl(key, { contentType: "application/pdf", disposition: "attachment", fileName: "Résumé.pdf", expiresInSeconds: 60 });
      const res = await fetch(url);
      expect(res.headers.get("content-disposition")).toBe(`attachment; filename="R_sum_.pdf"; filename*=UTF-8''R%C3%A9sum%C3%A9.pdf`);
      expect(Buffer.from(await res.arrayBuffer()).equals(body)).toBe(true);
      const expired = await s3.createDownloadUrl(key, { contentType: "application/pdf", disposition: "inline", fileName: "a.pdf", expiresInSeconds: 1 });
      await new Promise((r) => setTimeout(r, 2100));
      expect((await fetch(expired)).status).toBe(403);
      await s3.remove(key);
      expect(await s3.stat(key)).toBeNull();
    } finally {
      await mock.close();
    }
  });
});
