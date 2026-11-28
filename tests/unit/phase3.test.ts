import { beforeAll, describe, expect, it } from "vitest";
import { CONVERTIBLE_STATUSES, LEAD_STATUSES, LEAD_TRANSITIONS, canTransition } from "@/lib/leads/constants";
import { hasPermission, PERMISSIONS } from "@/lib/permissions";
import { normalizeEmail, normalizePhone } from "@/lib/phone";
import { decryptPii, encryptPii, maskFromLast4, passportAad } from "@/lib/security/pii-crypto";
import { canSeeLead, canSeeStudent, leadScopeWhere } from "@/lib/tenant-guards";
import {
  consentSchema,
  educationSchema,
  followUpSchema,
  leadSchema,
  leadStatusChangeSchema,
  passportSchema,
  studentProfileSchema,
  testScoreSchema,
} from "@/lib/validations/leads";
import { resolvePermissions } from "@/lib/permissions";
import type { TenantContext } from "@/server/services/tenant-resolver";

describe("phone normalisation (E.164)", () => {
  it.each([
    ["+91 98140 12345", "IN", "+919814012345"],
    ["098140 12345", "IN", "+919814012345"],
    ["9814012345", "IN", "+919814012345"],
    ["0091 98140 12345", "IN", "+919814012345"],
    ["(416) 555-0123", "CA", "+14165550123"],
    ["020 7946 0958", "GB", "+442079460958"],
    ["+61 2 7946 0958", "IN", "+61279460958"],
  ])("%s (%s) → %s", (raw, country, e164) => {
    expect(normalizePhone(raw, country)?.e164).toBe(e164);
  });

  it("does not assume India for numbers that carry another country code", () => {
    expect(normalizePhone("+44 20 7946 0958", "IN")?.country).toBe("GB");
  });

  it("returns null for invalid numbers (never used for duplicate matching)", () => {
    for (const bad of ["12345", "abc", "", "+91 12345", "0000000000"]) expect(normalizePhone(bad, "IN")).toBeNull();
  });

  it("normalises email case and whitespace", () => {
    expect(normalizeEmail("  Harpreet@Example.COM ")).toBe("harpreet@example.com");
    expect(normalizeEmail("  ")).toBeNull();
  });
});

describe("PII encryption (AES-256-GCM)", () => {
  beforeAll(() => {
    process.env.PII_ENCRYPTION_KEY = "v2:" + Buffer.alloc(32, 1).toString("base64");
    process.env.PII_ENCRYPTION_PREVIOUS_KEYS = "v1:" + Buffer.alloc(32, 9).toString("base64");
  });

  it("round-trips, is randomised, and is versioned", () => {
    const aad = passportAad("agency", "student");
    const a = encryptPii("Z1234567", aad);
    const b = encryptPii("Z1234567", aad);
    expect(a.ciphertext).not.toBe(b.ciphertext);
    expect(a.ciphertext.startsWith("v2:")).toBe(true);
    expect(a.keyVersion).toBe(2);
    expect(decryptPii(a.ciphertext, aad)).toBe("Z1234567");
  });

  it("fails on tampering or a different record (associated data)", () => {
    const { ciphertext } = encryptPii("Z1234567", passportAad("a", "s1"));
    expect(() => decryptPii(ciphertext, passportAad("a", "s2"))).toThrow();
    const parts = ciphertext.split(":");
    parts[3] = Buffer.from("tampered").toString("base64url");
    expect(() => decryptPii(parts.join(":"), passportAad("a", "s1"))).toThrow();
  });

  it("decrypts values written with a previous key (rotation)", () => {
    const current = process.env.PII_ENCRYPTION_KEY;
    process.env.PII_ENCRYPTION_KEY = "v1:" + Buffer.alloc(32, 9).toString("base64");
    process.env.PII_ENCRYPTION_PREVIOUS_KEYS = "";
    const old = encryptPii("OLD12345", "aad");
    process.env.PII_ENCRYPTION_KEY = current;
    process.env.PII_ENCRYPTION_PREVIOUS_KEYS = "v1:" + Buffer.alloc(32, 9).toString("base64");
    expect(decryptPii(old.ciphertext, "aad")).toBe("OLD12345");
  });

  it("masks with the last 4 characters only", () => {
    expect(maskFromLast4("4567")).toBe("••••4567");
  });
});

describe("pipeline transitions", () => {
  it("never allows CONVERTED by status change (conversion workflow only)", () => {
    for (const s of LEAD_STATUSES) expect(canTransition(s, "CONVERTED")).toBe(false);
    expect(LEAD_TRANSITIONS.CONVERTED).toEqual([]);
    expect(CONVERTIBLE_STATUSES).toEqual(["INTERESTED"]);
  });

  it("allows the approved moves and re-opening lost leads", () => {
    expect(canTransition("NEW", "CONTACTED")).toBe(true);
    expect(canTransition("FOLLOW_UP", "INTERESTED")).toBe(true);
    expect(canTransition("LOST", "NEW")).toBe(true);
    expect(canTransition("NEW", "INTERESTED")).toBe(false);
  });

  it("requires a reason for LOST", () => {
    const id = "0196f2a0-0000-7000-8000-000000000001";
    expect(leadStatusChangeSchema.safeParse({ leadId: id, toStatus: "LOST" }).success).toBe(false);
    expect(leadStatusChangeSchema.safeParse({ leadId: id, toStatus: "LOST", reason: "Budget" }).success).toBe(true);
  });
});

describe("Phase 3 permissions & record scope", () => {
  const base = (role: "COUNSELLOR" | "BRANCH_MANAGER" | "OWNER"): TenantContext => {
    const permissions = resolvePermissions(role);
    return {
      userId: "u",
      agencyId: "a",
      agencySlug: "a",
      agencyName: "A",
      membershipId: "m-self",
      role,
      branchId: "b1",
      permissions,
      branchScope: permissions.has("branches:all") ? { all: true } : { all: false, branchId: "b1" },
    };
  };

  it("adds leads:convert, students:read_all and students:pii with the approved defaults", () => {
    expect(PERMISSIONS).toEqual(expect.arrayContaining(["leads:convert", "students:read_all", "students:pii"]));
    expect(hasPermission("COUNSELLOR", "leads:convert")).toBe(true);
    expect(hasPermission("COUNSELLOR", "students:pii")).toBe(false); // approved decision
    expect(hasPermission("COUNSELLOR", "students:read_all")).toBe(false);
    expect(hasPermission("DOCUMENT_EXECUTIVE", "students:pii")).toBe(true);
    expect(hasPermission("ACCOUNTANT", "students:pii")).toBe(false);
  });

  it("counsellors see only their own leads/students; unassigned needs read_all", () => {
    const c = base("COUNSELLOR");
    expect(canSeeLead(c, { branchId: "b1", assignedMembershipId: "m-self" })).toBe(true);
    expect(canSeeLead(c, { branchId: "b1", assignedMembershipId: null })).toBe(false);
    expect(canSeeLead(c, { branchId: "b1", assignedMembershipId: "m-other" })).toBe(false);
    expect(canSeeStudent(c, { branchId: "b1", assignedMembershipId: "m-other" })).toBe(false);
    expect(leadScopeWhere(c)).toEqual({ agencyId: "a", branchId: "b1", assignedMembershipId: "m-self" });
  });

  it("branch managers see everything in their branch only (including unassigned)", () => {
    const m = base("BRANCH_MANAGER");
    expect(canSeeLead(m, { branchId: "b1", assignedMembershipId: null })).toBe(true);
    expect(canSeeLead(m, { branchId: "b2", assignedMembershipId: null })).toBe(false);
    expect(leadScopeWhere(m)).toEqual({ agencyId: "a", branchId: "b1" });
  });

  it("owners see the whole agency", () => {
    expect(leadScopeWhere(base("OWNER"))).toEqual({ agencyId: "a" });
  });
});

describe("Phase 3 validation", () => {
  const sid = "0196f2a0-0000-7000-8000-000000000001";

  it("validates test scores against each test's scale", () => {
    expect(testScoreSchema.safeParse({ studentId: sid, testType: "IELTS_ACADEMIC", overall: "7.5", listening: "8" }).success).toBe(true);
    expect(testScoreSchema.safeParse({ studentId: sid, testType: "IELTS_ACADEMIC", overall: "10" }).success).toBe(false);
    expect(testScoreSchema.safeParse({ studentId: sid, testType: "PTE_ACADEMIC", overall: "79" }).success).toBe(true);
    expect(testScoreSchema.safeParse({ studentId: sid, testType: "TOEFL_IBT", overall: "100", reading: "31" }).success).toBe(false);
    expect(testScoreSchema.safeParse({ studentId: sid, testType: "IELTS_GENERAL", status: "PLANNED" }).success).toBe(true);
  });

  it("normalises passport numbers and rejects junk", () => {
    expect(passportSchema.parse({ studentId: sid, number: " z12-345 678 " }).number).toBe("Z12345678");
    expect(passportSchema.safeParse({ studentId: sid, number: "12" }).success).toBe(false);
    expect(passportSchema.safeParse({ studentId: sid, number: "Z1234567", issueDate: "2030-01-01", expiryDate: "2029-01-01" }).success).toBe(false);
  });

  it("requires exactly one parent for follow-ups, notes and consent", () => {
    const at = new Date(Date.now() + 3_600_000).toISOString();
    expect(followUpSchema.safeParse({ type: "CALL", scheduledAt: at }).success).toBe(false);
    expect(followUpSchema.safeParse({ leadId: sid, studentId: sid, type: "CALL", scheduledAt: at }).success).toBe(false);
    expect(followUpSchema.safeParse({ leadId: sid, type: "CALL", scheduledAt: at }).success).toBe(true);
    expect(consentSchema.safeParse({ type: "SMS", source: "VERBAL" }).success).toBe(false);
  });

  const cases: [string, { parse: (v: unknown) => unknown }, unknown][] = [
    ["lead (minimal)", leadSchema, { fullName: "Aman Gill", phone: "98140 12345", email: "", altPhone: "", visaType: "", budget: "", intake: "", sourceId: "", branchId: "" }],
    ["lead (full)", leadSchema, { fullName: "Aman Gill", phone: "+1 416 555 0123", email: "A@B.in", visaType: "STUDY", educationLevel: "BACHELORS", budget: "1500000.5", intake: "2027-09", priority: "HIGH" }],
    ["student profile", studentProfileSchema, { studentId: sid, fullName: "Aman Gill", phone: "9814012345", dateOfBirth: "2003-04-05", preferredCountries: "Canada, Australia", gender: "", visaType: "" }],
    ["education", educationSchema, { studentId: sid, level: "BACHELORS", institution: "Punjab University", startYear: "2019", endYear: "2022", backlogs: "" }],
    ["test score", testScoreSchema, { studentId: sid, testType: "IELTS_ACADEMIC", overall: "7", listening: "", testDate: "2026-06-01" }],
    ["passport", passportSchema, { studentId: sid, number: "z1234567", issueDate: "", expiryDate: "2033-01-01" }],
  ];

  it.each(cases)("%s schema is idempotent", (_n, schema, input) => {
    const once = schema.parse(input);
    expect(schema.parse(once)).toEqual(once);
  });
});
