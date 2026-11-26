import "server-only";
import {
  DEFAULT_ROLE_PERMISSIONS,
  OWNER_ONLY_PERMISSIONS,
  ROLES,
  isPermission,
  resolvePermissions,
  type Permission,
} from "@/lib/permissions";
import type { RequestMeta } from "@/lib/security/request-meta";
import { requirePermission } from "@/lib/tenant-guards";
import type { TenantContext } from "@/server/services/tenant-resolver";
import { withTenant, type Tx } from "@/server/db/scoped";
import { recordAudit } from "@/server/services/audit.service";
import type { MembershipRole } from "@/generated/prisma/enums";

/** Effective permissions of a role in an agency (inside a tenant transaction). */
export async function effectiveRolePermissions(tx: Tx, agencyId: string, role: MembershipRole): Promise<ReadonlySet<Permission>> {
  if (role === "OWNER") return resolvePermissions("OWNER");
  const policy = await tx.agencyRolePolicy.findUnique({
    where: { agencyId_role: { agencyId, role } },
    select: { permissions: true },
  });
  return resolvePermissions(role, policy?.permissions ?? null);
}

/** Matrix for the permission management UI. */
export async function getRolePermissionMatrix(ctx: TenantContext) {
  requirePermission(ctx, "agency:settings");
  const policies = await withTenant(ctx.agencyId, (tx) =>
    tx.agencyRolePolicy.findMany({ where: { agencyId: ctx.agencyId }, select: { role: true, permissions: true, updatedAt: true } }),
  );
  const byRole = new Map(policies.map((p) => [p.role, p]));
  return ROLES.map((role) => {
    const policy = byRole.get(role);
    return {
      role,
      permissions: [...resolvePermissions(role, policy?.permissions ?? null)],
      customised: role !== "OWNER" && !!policy,
      updatedAt: policy?.updatedAt ?? null,
      editable: role !== "OWNER",
    };
  });
}

/** Owner-only: replaces a role's permission set for this agency. */
export async function updateRolePermissions(
  ctx: TenantContext,
  role: Exclude<MembershipRole, "OWNER">,
  permissions: readonly string[],
  meta: RequestMeta,
) {
  requirePermission(ctx, "roles:manage");
  const clean = [...new Set(permissions)].filter(isPermission).filter((p) => !OWNER_ONLY_PERMISSIONS.has(p)).sort();

  await withTenant(ctx.agencyId, async (tx) => {
    const before = await effectiveRolePermissions(tx, ctx.agencyId, role);
    await tx.agencyRolePolicy.upsert({
      where: { agencyId_role: { agencyId: ctx.agencyId, role } },
      update: { permissions: clean, updatedById: ctx.userId },
      create: { agencyId: ctx.agencyId, role, permissions: clean, updatedById: ctx.userId },
    });
    await recordAudit(
      {
        action: "roles.permissions_updated",
        entityType: "AgencyRolePolicy",
        entityId: role,
        agencyId: ctx.agencyId,
        actorUserId: ctx.userId,
        metadata: {
          role,
          granted: clean.filter((p) => !before.has(p)),
          revoked: [...before].filter((p) => !clean.includes(p)),
        },
        ...meta,
      },
      tx,
    );
  });
}

/** Owner-only: restores a role to the VisaFlow defaults. */
export async function resetRolePermissions(ctx: TenantContext, role: Exclude<MembershipRole, "OWNER">, meta: RequestMeta) {
  requirePermission(ctx, "roles:manage");
  await withTenant(ctx.agencyId, async (tx) => {
    const { count } = await tx.agencyRolePolicy.deleteMany({ where: { agencyId: ctx.agencyId, role } });
    if (count > 0) {
      await recordAudit(
        {
          action: "roles.permissions_reset",
          entityType: "AgencyRolePolicy",
          entityId: role,
          agencyId: ctx.agencyId,
          actorUserId: ctx.userId,
          metadata: { role, defaults: [...DEFAULT_ROLE_PERMISSIONS[role]] },
          ...meta,
        },
        tx,
      );
    }
  });
}
