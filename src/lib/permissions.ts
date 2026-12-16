import type { MembershipRole } from "@/generated/prisma/enums";

/**
 * Permission catalogue — format "<resource>:<action>".
 *
 * Server code checks PERMISSIONS, never role names. Each role has a default
 * permission set (below); an agency owner can customise non-owner roles per
 * agency (AgencyRolePolicy). Owner-only permissions can never be granted to
 * other roles.
 */
export const PERMISSION_GROUPS = [
  {
    key: "agency",
    label: "Agency",
    permissions: [
      { key: "agency:settings", label: "Edit agency profile & logo" },
      { key: "roles:manage", label: "Customise role permissions", ownerOnly: true },
      { key: "billing:manage", label: "Manage subscription & billing", ownerOnly: true },
      { key: "audit:read", label: "View audit log" },
    ],
  },
  {
    key: "team",
    label: "Team & branches",
    permissions: [
      { key: "team:read", label: "View team members" },
      { key: "team:manage", label: "Invite & manage staff" },
      { key: "branches:read", label: "View branches" },
      { key: "branches:manage", label: "Create & edit branches" },
      { key: "branches:all", label: "Access all branches (otherwise own branch only)" },
    ],
  },
  {
    key: "leads",
    label: "Leads & enquiries",
    permissions: [
      { key: "leads:create", label: "Create leads" },
      { key: "leads:read", label: "View assigned leads" },
      { key: "leads:read_all", label: "View all leads in scope" },
      { key: "leads:update", label: "Edit leads" },
      { key: "leads:delete", label: "Delete leads" },
      { key: "leads:assign", label: "Assign leads & students to counsellors" },
      { key: "leads:convert", label: "Convert leads into students" },
      { key: "leads:import_export", label: "Import / export CSV" },
    ],
  },
  {
    key: "clients",
    label: "Students & applications",
    permissions: [
      { key: "students:create", label: "Create student profiles" },
      { key: "students:read", label: "View assigned student profiles" },
      { key: "students:read_all", label: "View all students in scope" },
      { key: "students:pii", label: "View & edit passport details" },
      { key: "students:update", label: "Edit student profiles" },
      { key: "students:delete", label: "Delete student profiles" },
      { key: "applications:read", label: "View applications" },
      { key: "applications:manage", label: "Create & progress applications" },
      { key: "catalogue:manage", label: "Manage universities, courses & document checklists" },
    ],
  },
  {
    key: "documents",
    label: "Documents",
    permissions: [
      { key: "documents:read", label: "View documents" },
      { key: "documents:upload", label: "Upload documents" },
      { key: "documents:verify", label: "Verify documents" },
      { key: "documents:delete", label: "Delete documents" },
    ],
  },
  {
    key: "work",
    label: "Work & communication",
    permissions: [
      { key: "tasks:manage", label: "Manage follow-ups & tasks" },
      { key: "tasks:read_all", label: "View the team's tasks (in branch scope)" },
      { key: "whatsapp:use", label: "Use WhatsApp & SMS" },
      { key: "ai:use", label: "Use AI assistant" },
      { key: "automation:manage", label: "Manage automation rules" },
    ],
  },
  {
    key: "finance",
    label: "Finance & reports",
    permissions: [
      { key: "payments:read", label: "View invoices & payments" },
      { key: "payments:manage", label: "Create invoices & record payments" },
      { key: "payments:refund", label: "Record refunds" },
      { key: "invoices:void", label: "Void issued invoices" },
      { key: "expenses:manage", label: "Record & manage expenses" },
      { key: "reports:view", label: "View reports" },
    ],
  },
] as const;

type Group = (typeof PERMISSION_GROUPS)[number];
export type Permission = Group["permissions"][number]["key"];

export const PERMISSIONS: readonly Permission[] = PERMISSION_GROUPS.flatMap((g) =>
  g.permissions.map((p) => p.key),
);

export const OWNER_ONLY_PERMISSIONS: ReadonlySet<Permission> = new Set(
  PERMISSION_GROUPS.flatMap((g) =>
    g.permissions.filter((p) => "ownerOnly" in p && p.ownerOnly).map((p) => p.key),
  ),
);

export function isPermission(value: string): value is Permission {
  return (PERMISSIONS as readonly string[]).includes(value);
}

export const ROLES = [
  "OWNER",
  "ADMIN",
  "BRANCH_MANAGER",
  "COUNSELLOR",
  "ACCOUNTANT",
  "DOCUMENT_EXECUTIVE",
] as const satisfies readonly MembershipRole[];

export const ROLE_LABELS: Record<MembershipRole, string> = {
  OWNER: "Owner",
  ADMIN: "Admin",
  BRANCH_MANAGER: "Branch Manager",
  COUNSELLOR: "Counsellor",
  ACCOUNTANT: "Accountant",
  DOCUMENT_EXECUTIVE: "Document Executive",
};

export const ROLE_DESCRIPTIONS: Record<MembershipRole, string> = {
  OWNER: "Full control including billing and role permissions.",
  ADMIN: "Runs the agency day to day: team, branches and all client work.",
  BRANCH_MANAGER: "Leads a branch: its staff, leads and files.",
  COUNSELLOR: "Works their own leads, students and applications.",
  ACCOUNTANT: "Invoices, payments and financial reports across branches.",
  DOCUMENT_EXECUTIVE: "Collects, uploads and verifies client documents.",
};

const ADMIN_DEFAULTS = PERMISSIONS.filter((p) => !OWNER_ONLY_PERMISSIONS.has(p));

/** Default permission sets. OWNER always has every permission. */
export const DEFAULT_ROLE_PERMISSIONS: Record<MembershipRole, readonly Permission[]> = {
  OWNER: PERMISSIONS,
  ADMIN: ADMIN_DEFAULTS,
  BRANCH_MANAGER: [
    "team:read",
    "branches:read",
    "leads:create",
    "leads:read",
    "leads:read_all",
    "leads:update",
    "leads:assign",
    "leads:convert",
    "leads:import_export",
    "students:create",
    "students:read",
    "students:read_all",
    "students:pii",
    "students:update",
    "applications:read",
    "applications:manage",
    "catalogue:manage",
    "documents:read",
    "documents:upload",
    "documents:verify",
    "documents:delete",
    "tasks:manage",
    "tasks:read_all",
    "whatsapp:use",
    "ai:use",
    "payments:read",
    "expenses:manage",
    "reports:view",
  ],
  COUNSELLOR: [
    "branches:read",
    "leads:create",
    "leads:read",
    "leads:update",
    "leads:convert",
    "students:create",
    "students:read",
    "students:update",
    "applications:read",
    "applications:manage",
    "documents:read",
    "documents:upload",
    "tasks:manage",
    "whatsapp:use",
    "ai:use",
  ],
  ACCOUNTANT: [
    "branches:read",
    "branches:all",
    "students:read",
    "students:read_all",
    "payments:read",
    "payments:manage",
    "payments:refund",
    "invoices:void",
    "expenses:manage",
    "reports:view",
    "tasks:manage",
  ],
  DOCUMENT_EXECUTIVE: [
    "branches:read",
    "students:read",
    "students:read_all",
    "students:pii",
    "applications:read",
    "documents:read",
    "documents:upload",
    "documents:verify",
    "tasks:manage",
  ],
};

/**
 * Effective permissions for a role in an agency. `override` is the agency's
 * AgencyRolePolicy.permissions (if any). Unknown strings are dropped and
 * owner-only permissions can never be granted to non-owners.
 */
export function resolvePermissions(role: MembershipRole, override?: readonly string[] | null): ReadonlySet<Permission> {
  if (role === "OWNER") return new Set(PERMISSIONS);
  const source = override ?? DEFAULT_ROLE_PERMISSIONS[role];
  return new Set(source.filter(isPermission).filter((p) => !OWNER_ONLY_PERMISSIONS.has(p)));
}

/** Default-permission check (no agency customisation). Prefer `can(ctx, …)` at runtime. */
export function hasPermission(role: MembershipRole, permission: Permission): boolean {
  return resolvePermissions(role).has(permission);
}
