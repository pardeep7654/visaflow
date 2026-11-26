import { describe, expect, it } from "vitest";
import { BILLING_RULES, PLAN_CATALOGUE, seatLimit } from "@/lib/billing/catalogue";
import { sniffRasterImage } from "@/lib/security/image";
import { agencyProfileSchema, branchSchema, inviteSchema, rolePolicySchema } from "@/lib/validations/team";
import { RESERVED_SLUGS } from "@/lib/validations/agency";

describe("plan catalogue (approved brochure pricing)", () => {
  const byCode = Object.fromEntries(PLAN_CATALOGUE.map((p) => [p.code, p]));

  it("matches the approved prices and user limits", () => {
    expect(byCode.STARTER).toMatchObject({ monthlyPrice: "1499.00", maxStaff: 2, maxBranches: 1, maxActiveClients: 500 });
    expect(byCode.GROWTH).toMatchObject({ monthlyPrice: "3499.00", maxStaff: 6, maxActiveClients: null });
    expect(byCode.PRO).toMatchObject({ monthlyPrice: "6999.00", maxStaff: 15, maxActiveClients: null });
    expect(byCode.PRO!.maxBranches).toBeGreaterThan(1);
  });

  it("prices yearly billing as 10 months (2 months free)", () => {
    for (const p of PLAN_CATALOGUE) expect(Number(p.yearlyPrice)).toBeCloseTo(Number(p.monthlyPrice) * 10, 2);
  });

  it("gates features per plan", () => {
    expect(byCode.STARTER!.features.whatsappTemplates).toBe(false);
    expect(byCode.GROWTH!.features).toMatchObject({ whatsappTemplates: true, smsTemplates: true, invoicesAndInstalments: true, advancedReports: false });
    expect(byCode.PRO!.features).toMatchObject({ multipleBranches: true, advancedReports: true });
  });

  it("encodes the commercial rules", () => {
    expect(BILLING_RULES).toMatchObject({ extraUserMonthlyPrice: "399.00", setupFee: "4999.00", pricesExcludeGst: true, yearlyFreeMonths: 2 });
    expect(seatLimit({ maxStaff: 2 }, { extraSeats: 3 })).toBe(5);
    expect(seatLimit({ maxStaff: 2 }, { extraSeats: -4 })).toBe(2);
  });
});

describe("logo validation by magic bytes", () => {
  it("recognises PNG, JPEG and WebP", () => {
    expect(sniffRasterImage(Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe("image/png");
    expect(sniffRasterImage(Uint8Array.from([0xff, 0xd8, 0xff, 0xe0]))).toBe("image/jpeg");
    expect(sniffRasterImage(Uint8Array.from([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]))).toBe("image/webp");
  });

  it("rejects SVG, HTML and truncated files", () => {
    expect(sniffRasterImage(new TextEncoder().encode("<svg><script>alert(1)</script></svg>"))).toBeNull();
    expect(sniffRasterImage(new TextEncoder().encode("<html>"))).toBeNull();
    expect(sniffRasterImage(Uint8Array.from([0x89, 0x50]))).toBeNull();
  });
});

describe("Phase 2 validation", () => {
  it("normalises invitations and treats an empty branch as none", () => {
    expect(inviteSchema.parse({ email: " New@Agency.IN ", role: "COUNSELLOR", branchId: "" })).toEqual({
      email: "new@agency.in",
      role: "COUNSELLOR",
      branchId: null,
    });
    expect(inviteSchema.safeParse({ email: "x@y.in", role: "SUPERUSER", branchId: "" }).success).toBe(false);
    expect(inviteSchema.safeParse({ email: "x@y.in", role: "COUNSELLOR", branchId: "not-a-uuid" }).success).toBe(false);
  });

  it("validates branch codes and optional contact fields", () => {
    const ok = branchSchema.parse({ name: "Mohali", code: "moh-2", city: "Mohali", state: "Punjab", phone: "", email: "", postalCode: "160055" });
    expect(ok).toMatchObject({ code: "MOH-2", phone: null, email: null, postalCode: "160055" });
    expect(branchSchema.safeParse({ name: "X", code: "M", city: "Mohali", state: "Punjab" }).success).toBe(false);
    expect(branchSchema.safeParse({ name: "Mohali", code: "MOH", city: "Mohali", state: "Punjab", postalCode: "12" }).success).toBe(false);
  });

  it("validates agency profile business details", () => {
    const base = { name: "Pathways", email: "a@b.in", phone: "9814012345", city: "Ludhiana", state: "Punjab" };
    expect(agencyProfileSchema.parse({ ...base, establishedYear: "2015", gstin: "03abcde1234f1z5" })).toMatchObject({ establishedYear: 2015, gstin: "03ABCDE1234F1Z5" });
    expect(agencyProfileSchema.safeParse({ ...base, establishedYear: "1800" }).success).toBe(false);
    expect(agencyProfileSchema.safeParse({ ...base, website: "javascript:alert(1)" }).success).toBe(false);
  });

  it("refuses to customise the owner role or accept unknown permissions", () => {
    expect(rolePolicySchema.safeParse({ role: "OWNER", permissions: [] }).success).toBe(false);
    expect(rolePolicySchema.safeParse({ role: "COUNSELLOR", permissions: ["leads:read", "root:all"] }).success).toBe(false);
    expect(rolePolicySchema.safeParse({ role: "COUNSELLOR", permissions: ["leads:read"] }).success).toBe(true);
  });

  it("reserves the /invite route from agency slugs", () => {
    expect(RESERVED_SLUGS.has("invite")).toBe(true);
  });
});

describe("schema idempotency (client parses, then the server parses the OUTPUT again)", async () => {
  const team = await import("@/lib/validations/team");
  const agency = await import("@/lib/validations/agency");
  const auth = await import("@/lib/validations/auth");

  const cases: [string, { parse: (v: unknown) => unknown }, unknown][] = [
    ["invite (no branch)", team.inviteSchema, { email: "A@B.in", role: "ACCOUNTANT", branchId: "" }],
    ["invite (branch)", team.inviteSchema, { email: "a@b.in", role: "COUNSELLOR", branchId: "0196f2a0-0000-7000-8000-000000000001" }],
    ["member access", team.updateMemberAccessSchema, { membershipId: "0196f2a0-0000-7000-8000-000000000001", role: "ADMIN", branchId: "" }],
    ["branch (empty optionals)", team.branchSchema, { name: "Mohali", code: "moh", city: "Mohali", state: "Punjab", phone: "", email: "", addressLine1: "", addressLine2: "", postalCode: "" }],
    ["branch (filled)", team.branchSchema, { name: "Mohali", code: "MOH", city: "Mohali", state: "Punjab", phone: "98140 12345", email: "M@x.in", postalCode: "160055" }],
    ["agency profile (empty optionals)", team.agencyProfileSchema, { name: "Pathways", email: "a@b.in", phone: "9814012345", city: "Ludhiana", state: "Punjab", legalName: "", website: "", gstin: "", registrationNumber: "", establishedYear: "", about: "", addressLine1: "", addressLine2: "", postalCode: "" }],
    ["agency profile (filled)", team.agencyProfileSchema, { name: "Pathways", email: "a@b.in", phone: "9814012345", city: "Ludhiana", state: "Punjab", gstin: "03abcde1234f1z5", establishedYear: "2015", website: "https://x.in", postalCode: "141001" }],
    ["assign manager (clear)", team.assignManagerSchema, { branchId: "0196f2a0-0000-7000-8000-000000000001", membershipId: "" }],
    ["create agency", agency.createAgencySchema, { name: "Pathways", slug: "pathways", email: "A@b.in", phone: "+91 98140 12345", city: "Mohali", state: "Punjab", gstin: "", website: "" }],
    ["register", auth.registerSchema, { name: "Harpreet", email: "H@x.in", password: "strongpass123", confirmPassword: "strongpass123", acceptTerms: true }],
    ["login", auth.loginSchema, { email: "H@x.in", password: "x" }],
  ];

  it.each(cases)("%s", (_name, schema, input) => {
    const once = schema.parse(input);
    expect(schema.parse(once)).toEqual(once);
  });
});
