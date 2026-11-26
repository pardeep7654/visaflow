import { describe, expect, it } from "vitest";
import {
  DEFAULT_ROLE_PERMISSIONS,
  OWNER_ONLY_PERMISSIONS,
  PERMISSIONS,
  ROLES,
  hasPermission,
  isPermission,
  resolvePermissions,
} from "@/lib/permissions";
import { assignableRoles, canAssignRole, canManageMember } from "@/lib/team-rules";

describe("permission catalogue", () => {
  it("contains the required granular permissions", () => {
    for (const p of [
      "leads:create",
      "leads:read",
      "leads:update",
      "leads:delete",
      "students:read",
      "students:update",
      "applications:manage",
      "documents:verify",
      "payments:manage",
      "reports:view",
      "team:manage",
      "branches:manage",
      "agency:settings",
    ]) {
      expect(isPermission(p), p).toBe(true);
    }
  });

  it("has no duplicates and only well-formed keys", () => {
    expect(new Set(PERMISSIONS).size).toBe(PERMISSIONS.length);
    for (const p of PERMISSIONS) expect(p).toMatch(/^[a-z]+:[a-z_]+$/);
  });

  it("role defaults only reference known permissions", () => {
    for (const role of ROLES) for (const p of DEFAULT_ROLE_PERMISSIONS[role]) expect(isPermission(p)).toBe(true);
  });
});

describe("role defaults", () => {
  it("grants the owner every permission", () => {
    for (const p of PERMISSIONS) expect(hasPermission("OWNER", p)).toBe(true);
  });

  it("reserves owner-only permissions (billing, role management) to the owner", () => {
    expect([...OWNER_ONLY_PERMISSIONS].sort()).toEqual(["billing:manage", "roles:manage"]);
    for (const role of ROLES.filter((r) => r !== "OWNER")) {
      expect(hasPermission(role, "billing:manage")).toBe(false);
      expect(hasPermission(role, "roles:manage")).toBe(false);
    }
  });

  it("gives admins everything except owner-only permissions", () => {
    for (const p of PERMISSIONS) expect(hasPermission("ADMIN", p)).toBe(!OWNER_ONLY_PERMISSIONS.has(p));
  });

  it("keeps counsellors to their own leads, no deletes, no finance, no team admin", () => {
    expect(hasPermission("COUNSELLOR", "leads:create")).toBe(true);
    expect(hasPermission("COUNSELLOR", "leads:read_all")).toBe(false);
    expect(hasPermission("COUNSELLOR", "leads:delete")).toBe(false);
    expect(hasPermission("COUNSELLOR", "payments:read")).toBe(false);
    expect(hasPermission("COUNSELLOR", "team:manage")).toBe(false);
    expect(hasPermission("COUNSELLOR", "branches:all")).toBe(false);
  });

  it("limits accountants to finance, across all branches", () => {
    expect(hasPermission("ACCOUNTANT", "payments:manage")).toBe(true);
    expect(hasPermission("ACCOUNTANT", "branches:all")).toBe(true);
    expect(hasPermission("ACCOUNTANT", "leads:read")).toBe(false);
    expect(hasPermission("ACCOUNTANT", "documents:read")).toBe(false);
  });

  it("restricts branch managers to their branch and lets document executives verify", () => {
    expect(hasPermission("BRANCH_MANAGER", "branches:all")).toBe(false);
    expect(hasPermission("BRANCH_MANAGER", "team:read")).toBe(true);
    expect(hasPermission("BRANCH_MANAGER", "team:manage")).toBe(false);
    expect(hasPermission("DOCUMENT_EXECUTIVE", "documents:verify")).toBe(true);
    expect(hasPermission("DOCUMENT_EXECUTIVE", "team:manage")).toBe(false);
  });
});

describe("agency customisation (resolvePermissions)", () => {
  it("applies an agency override for a non-owner role", () => {
    const perms = resolvePermissions("COUNSELLOR", ["leads:read", "leads:delete"]);
    expect([...perms].sort()).toEqual(["leads:delete", "leads:read"]);
  });

  it("never lets an override grant owner-only permissions", () => {
    const perms = resolvePermissions("ADMIN", ["billing:manage", "roles:manage", "team:manage"]);
    expect(perms.has("billing:manage")).toBe(false);
    expect(perms.has("roles:manage")).toBe(false);
    expect(perms.has("team:manage")).toBe(true);
  });

  it("drops unknown permission strings", () => {
    expect([...resolvePermissions("COUNSELLOR", ["leads:read", "root:everything"])]).toEqual(["leads:read"]);
  });

  it("ignores overrides for the owner", () => {
    expect(resolvePermissions("OWNER", []).size).toBe(PERMISSIONS.length);
  });

  it("falls back to defaults when there is no override", () => {
    expect([...resolvePermissions("ACCOUNTANT", null)].sort()).toEqual([...DEFAULT_ROLE_PERMISSIONS.ACCOUNTANT].sort());
  });
});

describe("role hierarchy (team-rules)", () => {
  it("lets owners assign and manage every role", () => {
    for (const r of ROLES) {
      expect(canAssignRole("OWNER", r)).toBe(true);
      expect(canManageMember("OWNER", r)).toBe(true);
    }
  });

  it("stops admins from creating or managing owners and other admins", () => {
    expect(assignableRoles("ADMIN", ROLES)).toEqual(["BRANCH_MANAGER", "COUNSELLOR", "ACCOUNTANT", "DOCUMENT_EXECUTIVE"]);
    expect(canManageMember("ADMIN", "OWNER")).toBe(false);
    expect(canManageMember("ADMIN", "ADMIN")).toBe(false);
    expect(canManageMember("ADMIN", "COUNSELLOR")).toBe(true);
  });

  it("lets branch managers handle only front-line roles", () => {
    expect(assignableRoles("BRANCH_MANAGER", ROLES)).toEqual(["COUNSELLOR", "ACCOUNTANT", "DOCUMENT_EXECUTIVE"]);
    expect(canManageMember("BRANCH_MANAGER", "BRANCH_MANAGER")).toBe(false);
  });

  it("gives front-line roles nothing to assign", () => {
    expect(assignableRoles("COUNSELLOR", ROLES)).toEqual([]);
  });
});
