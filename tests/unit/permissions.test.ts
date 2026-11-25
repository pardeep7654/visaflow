import { describe, expect, it } from "vitest";
import { PERMISSIONS, ROLE_PERMISSIONS, hasPermission } from "@/lib/permissions";

describe("RBAC permission matrix", () => {
  it("grants the owner every permission", () => {
    for (const p of PERMISSIONS) expect(hasPermission("OWNER", p)).toBe(true);
  });

  it("reserves billing to the owner", () => {
    expect(hasPermission("ADMIN", "billing:manage")).toBe(false);
    expect(hasPermission("ACCOUNTANT", "billing:manage")).toBe(false);
  });

  it("keeps counsellors to their own leads and away from finance", () => {
    expect(hasPermission("COUNSELLOR", "leads:write")).toBe(true);
    expect(hasPermission("COUNSELLOR", "leads:read_all")).toBe(false);
    expect(hasPermission("COUNSELLOR", "leads:delete")).toBe(false);
    expect(hasPermission("COUNSELLOR", "finance:read")).toBe(false);
  });

  it("limits accountants to finance-related access", () => {
    expect(hasPermission("ACCOUNTANT", "finance:write")).toBe(true);
    expect(hasPermission("ACCOUNTANT", "leads:read")).toBe(false);
    expect(hasPermission("ACCOUNTANT", "documents:read")).toBe(false);
  });

  it("lets document executives verify documents but not manage the team", () => {
    expect(hasPermission("DOCUMENT_EXECUTIVE", "documents:verify")).toBe(true);
    expect(hasPermission("DOCUMENT_EXECUTIVE", "team:manage")).toBe(false);
  });

  it("only references known permissions", () => {
    const known = new Set<string>(PERMISSIONS);
    for (const set of Object.values(ROLE_PERMISSIONS)) {
      for (const p of set) expect(known.has(p)).toBe(true);
    }
  });
});
