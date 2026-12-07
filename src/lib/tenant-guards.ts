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

// -----------------------------------------------------------------------------
// Record-level scope for leads and students (Phase 3)
// -----------------------------------------------------------------------------
// 1. Branch: members without `branches:all` only see their own branch.
// 2. Ownership: without `leads:read_all` / `students:read_all`, only records
//    ASSIGNED to the member. Unassigned records therefore need read_all.

type ScopedRecord = { branchId: string; assignedMembershipId: string | null };

function recordScope(ctx: TenantContext, readAll: boolean): Record<string, unknown> {
  return {
    agencyId: ctx.agencyId,
    ...branchScopeWhere(ctx),
    ...(readAll ? {} : { assignedMembershipId: ctx.membershipId }),
  };
}

/** Prisma `where` for leads the member may see. Requires `leads:read`. */
export function leadScopeWhere(ctx: TenantContext): Record<string, unknown> {
  if (!ctx.permissions.has("leads:read")) throw new ForbiddenError();
  return recordScope(ctx, ctx.permissions.has("leads:read_all"));
}

/** Prisma `where` for students the member may see. Requires `students:read`. */
export function studentScopeWhere(ctx: TenantContext): Record<string, unknown> {
  if (!ctx.permissions.has("students:read")) throw new ForbiddenError();
  return recordScope(ctx, ctx.permissions.has("students:read_all"));
}

function inRecordScope(ctx: TenantContext, record: ScopedRecord, readPermission: Permission, readAllPermission: Permission): boolean {
  if (!ctx.permissions.has(readPermission)) return false;
  if (!inBranchScope(ctx, record.branchId)) return false;
  if (ctx.permissions.has(readAllPermission)) return true;
  return record.assignedMembershipId !== null && record.assignedMembershipId === ctx.membershipId;
}

export function canSeeLead(ctx: TenantContext, lead: ScopedRecord): boolean {
  return inRecordScope(ctx, lead, "leads:read", "leads:read_all");
}

export function canSeeStudent(ctx: TenantContext, student: ScopedRecord): boolean {
  return inRecordScope(ctx, student, "students:read", "students:read_all");
}

// -----------------------------------------------------------------------------
// Record-level scope for applications and documents (Phase 4)
// -----------------------------------------------------------------------------
// Both follow the STUDENT: branch scope always applies (through the student),
// and without `students:read_all` a member sees the work of students assigned
// to them — plus any application assigned to them directly (and its documents).

/** Prisma `where` for applications the member may see. Requires `applications:read`. */
export function applicationScopeWhere(ctx: TenantContext): Record<string, unknown> {
  if (!ctx.permissions.has("applications:read")) throw new ForbiddenError();
  const base = { agencyId: ctx.agencyId, deletedAt: null, student: branchScopeWhere(ctx) };
  if (ctx.permissions.has("students:read_all")) return base;
  return {
    ...base,
    OR: [{ student: { assignedMembershipId: ctx.membershipId } }, { assignedMembershipId: ctx.membershipId }],
  };
}

/**
 * Prisma `where` for documents the member may see. Requires `documents:read`.
 * Passport documents additionally require `students:pii` (approved decision).
 * Only documents whose first upload has completed are ever listed.
 */
export function documentScopeWhere(ctx: TenantContext): Record<string, unknown> {
  if (!ctx.permissions.has("documents:read")) throw new ForbiddenError();
  const base: Record<string, unknown> = {
    agencyId: ctx.agencyId,
    deletedAt: null,
    currentVersion: { gt: 0 },
    student: branchScopeWhere(ctx),
    ...(ctx.permissions.has("students:pii") ? {} : { type: { not: "PASSPORT" } }),
  };
  if (ctx.permissions.has("students:read_all")) return base;
  return {
    ...base,
    OR: [
      { student: { assignedMembershipId: ctx.membershipId } },
      { application: { assignedMembershipId: ctx.membershipId, deletedAt: null } },
    ],
  };
}

/** True when the member may see documents of this type (passport scans need `students:pii`). */
export function canSeeDocumentType(ctx: TenantContext, type: string): boolean {
  return type !== "PASSPORT" || ctx.permissions.has("students:pii");
}
