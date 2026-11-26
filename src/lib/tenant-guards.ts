import { notFound } from "next/navigation";
import { ForbiddenError } from "@/lib/errors";
import type { Permission } from "@/lib/permissions";
import type { TenantContext } from "@/server/services/tenant-resolver";

/**
 * Pure authorization helpers over a resolved TenantContext (no session or
 * database access), shared by pages, actions and services.
 */

export function can(ctx: TenantContext, permission: Permission): boolean {
  return ctx.permissions.has(permission);
}

/** Throws ForbiddenError when the member lacks the permission. */
export function requirePermission(ctx: TenantContext, ...permissions: Permission[]): void {
  for (const p of permissions) if (!ctx.permissions.has(p)) throw new ForbiddenError();
}

/** Page guard: render 404 when a permission is missing (no information leak). */
export function requirePagePermission(ctx: TenantContext, permission: Permission): void {
  if (!ctx.permissions.has(permission)) notFound();
}

/** True when the member may act on data belonging to `branchId`. */
export function inBranchScope(ctx: TenantContext, branchId: string | null): boolean {
  if (ctx.branchScope.all) return true;
  return branchId !== null && branchId === ctx.branchScope.branchId;
}

/** Prisma `where` fragment restricting a branch-owned model to the member's scope. */
export function branchScopeWhere(ctx: TenantContext, field = "branchId"): Record<string, unknown> {
  if (ctx.branchScope.all) return {};
  // A member without a branch sees nothing branch-scoped.
  return { [field]: ctx.branchScope.branchId ?? "00000000-0000-0000-0000-000000000000" };
}
