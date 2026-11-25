import type { MembershipRole } from "@/generated/prisma/enums";

/**
 * Permission catalogue. Format: "<resource>:<action>".
 * Roles map to permissions here, in one place; server code checks permissions,
 * never roles directly, so roles can evolve without touching business logic.
 */
export const PERMISSIONS = [
  "agency:read",
  "agency:update",
  "billing:manage",
  "integrations:manage",
  "team:read",
  "team:manage",
  "branches:read",
  "branches:manage",
  "leads:read",
  "leads:read_all",
  "leads:write",
  "leads:assign",
  "leads:delete",
  "leads:import_export",
  "students:read",
  "students:write",
  "applications:read",
  "applications:write",
  "documents:read",
  "documents:write",
  "documents:verify",
  "tasks:read",
  "tasks:write",
  "finance:read",
  "finance:write",
  "reports:read",
  "audit:read",
  "ai:use",
  "whatsapp:use",
] as const;

export type Permission = (typeof PERMISSIONS)[number];

const ALL: readonly Permission[] = PERMISSIONS;

const ADMIN: readonly Permission[] = PERMISSIONS.filter((p) => p !== "billing:manage");

const BRANCH_MANAGER: readonly Permission[] = [
  "agency:read",
  "team:read",
  "branches:read",
  "leads:read",
  "leads:read_all",
  "leads:write",
  "leads:assign",
  "leads:import_export",
  "students:read",
  "students:write",
  "applications:read",
  "applications:write",
  "documents:read",
  "documents:write",
  "documents:verify",
  "tasks:read",
  "tasks:write",
  "finance:read",
  "reports:read",
  "ai:use",
  "whatsapp:use",
];

const COUNSELLOR: readonly Permission[] = [
  "agency:read",
  "branches:read",
  "leads:read",
  "leads:write",
  "students:read",
  "students:write",
  "applications:read",
  "applications:write",
  "documents:read",
  "documents:write",
  "tasks:read",
  "tasks:write",
  "ai:use",
  "whatsapp:use",
];

const ACCOUNTANT: readonly Permission[] = [
  "agency:read",
  "branches:read",
  "students:read",
  "finance:read",
  "finance:write",
  "reports:read",
  "tasks:read",
  "tasks:write",
];

const DOCUMENT_EXECUTIVE: readonly Permission[] = [
  "agency:read",
  "branches:read",
  "students:read",
  "applications:read",
  "documents:read",
  "documents:write",
  "documents:verify",
  "tasks:read",
  "tasks:write",
];

export const ROLE_PERMISSIONS: Record<MembershipRole, ReadonlySet<Permission>> = {
  OWNER: new Set(ALL),
  ADMIN: new Set(ADMIN),
  BRANCH_MANAGER: new Set(BRANCH_MANAGER),
  COUNSELLOR: new Set(COUNSELLOR),
  ACCOUNTANT: new Set(ACCOUNTANT),
  DOCUMENT_EXECUTIVE: new Set(DOCUMENT_EXECUTIVE),
};

export const ROLE_LABELS: Record<MembershipRole, string> = {
  OWNER: "Owner",
  ADMIN: "Admin",
  BRANCH_MANAGER: "Branch Manager",
  COUNSELLOR: "Counsellor",
  ACCOUNTANT: "Accountant",
  DOCUMENT_EXECUTIVE: "Document Executive",
};

export function hasPermission(role: MembershipRole, permission: Permission): boolean {
  return ROLE_PERMISSIONS[role].has(permission);
}
