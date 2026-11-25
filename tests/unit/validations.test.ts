import { describe, expect, it } from "vitest";
import { createAgencySchema, slugify, agencySlugSchema } from "@/lib/validations/agency";
import { loginSchema, registerSchema } from "@/lib/validations/auth";

describe("registerSchema", () => {
  const valid = {
    name: "Harpreet Kaur",
    email: "  Harpreet@Agency.IN ",
    password: "strongpass123",
    confirmPassword: "strongpass123",
    acceptTerms: true as const,
  };

  it("normalises email to trimmed lowercase", () => {
    expect(registerSchema.parse(valid).email).toBe("harpreet@agency.in");
  });

  it.each([
    ["too short", "short1"],
    ["no digit", "onlyletterspassword"],
    ["no letter", "12345678901"],
  ])("rejects weak password (%s)", (_, password) => {
    expect(registerSchema.safeParse({ ...valid, password, confirmPassword: password }).success).toBe(false);
  });

  it("requires matching confirmation", () => {
    const r = registerSchema.safeParse({ ...valid, confirmPassword: "different123" });
    expect(r.success).toBe(false);
    expect(r.error?.issues[0]?.path).toEqual(["confirmPassword"]);
  });

  it("requires accepting terms", () => {
    expect(registerSchema.safeParse({ ...valid, acceptTerms: false }).success).toBe(false);
  });
});

describe("loginSchema", () => {
  it("does not apply the new-password policy to login", () => {
    expect(loginSchema.safeParse({ email: "a@b.in", password: "x" }).success).toBe(true);
  });
});

describe("agency slug", () => {
  it("slugifies names", () => {
    expect(slugify("Global Pathways & Visa Co.")).toBe("global-pathways-and-visa-co");
    expect(slugify("  --Ludhiana   Study Abroad-- ")).toBe("ludhiana-study-abroad");
  });

  it.each(["login", "api", "super-admin", "workspaces"])("rejects reserved slug %s", (s) => {
    expect(agencySlugSchema.safeParse(s).success).toBe(false);
  });

  it.each(["ab", "-abc", "abc-", "a--b", "has space", "UPPER_case"])("rejects invalid slug %s", (s) => {
    expect(agencySlugSchema.safeParse(s).success).toBe(false);
  });

  it("accepts a valid slug", () => {
    expect(agencySlugSchema.parse("pathways-jalandhar")).toBe("pathways-jalandhar");
  });
});

describe("createAgencySchema", () => {
  const base = {
    name: "Pathways",
    slug: "pathways",
    email: "office@pathways.in",
    phone: "+91 98140 12345",
    city: "Jalandhar",
    state: "Punjab",
    gstin: "",
    website: "",
  };

  it("normalises phone and drops empty optionals", () => {
    const out = createAgencySchema.parse(base);
    expect(out.phone).toBe("+919814012345");
    expect(out.gstin).toBeUndefined();
    expect(out.website).toBeUndefined();
  });

  it("validates GSTIN format", () => {
    expect(createAgencySchema.safeParse({ ...base, gstin: "03ABCDE1234F1Z5" }).success).toBe(true);
    expect(createAgencySchema.safeParse({ ...base, gstin: "INVALID" }).success).toBe(false);
  });

  it("rejects non-Indian phone numbers and unknown states", () => {
    expect(createAgencySchema.safeParse({ ...base, phone: "12345" }).success).toBe(false);
    expect(createAgencySchema.safeParse({ ...base, state: "California" }).success).toBe(false);
  });
});
