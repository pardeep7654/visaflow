import "server-only";
import { AppError } from "@/lib/errors";
import { isUniqueViolation } from "@/lib/db-errors";
import type { RequestMeta } from "@/lib/security/request-meta";
import { branchScopeWhere, inBranchScope, requirePermission } from "@/lib/tenant-guards";
import type { TenantContext } from "@/server/services/tenant-resolver";
import type { BranchData } from "@/lib/validations/team";
import { withTenant, type Tx } from "@/server/db/scoped";
import { recordAudit } from "@/server/services/audit.service";
import { assertBranchCapacity } from "@/server/services/plan-limits.service";

const notFound = () => new AppError("Branch not found.", "NOT_FOUND");

function audit(ctx: TenantContext, meta: RequestMeta, action: Parameters<typeof recordAudit>[0]["action"], branchId: string, metadata?: Record<string, unknown>) {
  return { action, entityType: "Branch", entityId: branchId, agencyId: ctx.agencyId, actorUserId: ctx.userId, metadata, ...meta };
}

/** Loads a branch of the CURRENT agency that the member may act on. */
async function loadScopedBranch(tx: Tx, ctx: TenantContext, branchId: string) {
  const branch = await tx.branch.findFirst({ where: { id: branchId, agencyId: ctx.agencyId, deletedAt: null } });
  // Out-of-scope and other-agency branches look identical: "not found".
  if (!branch || !inBranchScope(ctx, branch.id)) throw notFound();
  return branch;
}

export async function listBranches(ctx: TenantContext) {
  requirePermission(ctx, "branches:read");
  return withTenant(ctx.agencyId, (tx) =>
    tx.branch.findMany({
      where: { agencyId: ctx.agencyId, deletedAt: null, ...branchScopeWhere(ctx, "id") },
      orderBy: [{ isHeadOffice: "desc" }, { isActive: "desc" }, { name: "asc" }],
      select: {
        id: true,
        name: true,
        code: true,
        phone: true,
        email: true,
        addressLine1: true,
        addressLine2: true,
        city: true,
        state: true,
        postalCode: true,
        isHeadOffice: true,
        isActive: true,
        manager: { select: { id: true, user: { select: { name: true, email: true } } } },
        _count: { select: { memberships: { where: { status: "ACTIVE" } } } },
      },
    }),
  );
}

export type BranchListItem = Awaited<ReturnType<typeof listBranches>>[number];

/** Active branches the member may assign people to (for selects). */
export async function listBranchOptions(ctx: TenantContext) {
  return withTenant(ctx.agencyId, (tx) =>
    tx.branch.findMany({
      where: { agencyId: ctx.agencyId, deletedAt: null, isActive: true, ...branchScopeWhere(ctx, "id") },
      orderBy: [{ isHeadOffice: "desc" }, { name: "asc" }],
      select: { id: true, name: true, code: true },
    }),
  );
}

export async function createBranch(ctx: TenantContext, data: BranchData, meta: RequestMeta) {
  // Creating branches is an agency-wide action.
  requirePermission(ctx, "branches:manage", "branches:all");
  try {
    return await withTenant(ctx.agencyId, async (tx) => {
      await assertBranchCapacity(tx, ctx.agencyId);
      const branch = await tx.branch.create({ data: { ...data, agencyId: ctx.agencyId }, select: { id: true } });
      await recordAudit(audit(ctx, meta, "branch.created", branch.id, { code: data.code }), tx);
      return branch;
    });
  } catch (err) {
    if (isUniqueViolation(err)) throw new AppError("A branch with this code already exists.", "CODE_TAKEN", { code: "This code is already used" });
    throw err;
  }
}

export async function updateBranch(ctx: TenantContext, branchId: string, data: BranchData, meta: RequestMeta) {
  requirePermission(ctx, "branches:manage");
  try {
    await withTenant(ctx.agencyId, async (tx) => {
      await loadScopedBranch(tx, ctx, branchId);
      await tx.branch.update({ where: { id: branchId }, data });
      await recordAudit(audit(ctx, meta, "branch.updated", branchId, { code: data.code }), tx);
    });
  } catch (err) {
    if (isUniqueViolation(err)) throw new AppError("A branch with this code already exists.", "CODE_TAKEN", { code: "This code is already used" });
    throw err;
  }
}

export async function setHeadOffice(ctx: TenantContext, branchId: string, meta: RequestMeta) {
  requirePermission(ctx, "branches:manage", "branches:all");
  await withTenant(ctx.agencyId, async (tx) => {
    const branch = await loadScopedBranch(tx, ctx, branchId);
    if (branch.isHeadOffice) return;
    if (!branch.isActive) throw new AppError("Activate the branch before making it the head office.", "BRANCH_INACTIVE");
    // Order matters: the partial unique index allows only one head office.
    await tx.branch.updateMany({ where: { agencyId: ctx.agencyId, isHeadOffice: true }, data: { isHeadOffice: false } });
    await tx.branch.update({ where: { id: branchId }, data: { isHeadOffice: true } });
    await recordAudit(audit(ctx, meta, "branch.head_office_changed", branchId), tx);
  });
}

export async function setBranchActive(ctx: TenantContext, branchId: string, active: boolean, meta: RequestMeta) {
  requirePermission(ctx, "branches:manage", "branches:all");
  await withTenant(ctx.agencyId, async (tx) => {
    const branch = await loadScopedBranch(tx, ctx, branchId);
    if (branch.isActive === active) return;

    if (active) {
      await assertBranchCapacity(tx, ctx.agencyId);
    } else {
      if (branch.isHeadOffice) throw new AppError("The head office cannot be deactivated. Set another head office first.", "HEAD_OFFICE");
      const members = await tx.membership.count({ where: { agencyId: ctx.agencyId, branchId, status: "ACTIVE" } });
      if (members > 0) {
        throw new AppError(
          `${members} active team member${members === 1 ? " is" : "s are"} assigned to this branch. Move them to another branch first.`,
          "BRANCH_HAS_MEMBERS",
        );
      }
      // Open invitations for this branch can no longer be accepted.
      await tx.invitation.updateMany({
        where: { agencyId: ctx.agencyId, branchId, acceptedAt: null, revokedAt: null },
        data: { revokedAt: new Date() },
      });
    }

    await tx.branch.update({
      where: { id: branchId },
      data: { isActive: active, ...(active ? {} : { managerMembershipId: null }) },
    });
    await recordAudit(audit(ctx, meta, active ? "branch.activated" : "branch.deactivated", branchId), tx);
  });
}

/** Assigns (or clears) the branch manager. The manager is moved to that branch. */
export async function assignBranchManager(ctx: TenantContext, branchId: string, membershipId: string | null, meta: RequestMeta) {
  requirePermission(ctx, "branches:manage", "branches:all");
  await withTenant(ctx.agencyId, async (tx) => {
    const branch = await loadScopedBranch(tx, ctx, branchId);
    if (!branch.isActive) throw new AppError("Activate the branch before assigning a manager.", "BRANCH_INACTIVE");

    if (membershipId === null) {
      await tx.branch.update({ where: { id: branchId }, data: { managerMembershipId: null } });
      await recordAudit(audit(ctx, meta, "branch.manager_assigned", branchId, { manager: null }), tx);
      return;
    }

    const member = await tx.membership.findFirst({
      where: { id: membershipId, agencyId: ctx.agencyId, status: "ACTIVE" },
      select: { id: true, role: true },
    });
    if (!member) throw new AppError("Team member not found.", "NOT_FOUND");
    if (member.role !== "BRANCH_MANAGER") {
      throw new AppError("Only members with the Branch Manager role can manage a branch.", "INVALID_ROLE");
    }

    // A member manages at most one branch: release any previous assignment.
    await tx.branch.updateMany({
      where: { agencyId: ctx.agencyId, managerMembershipId: membershipId, id: { not: branchId } },
      data: { managerMembershipId: null },
    });
    await tx.membership.update({ where: { id: membershipId }, data: { branchId } });
    await tx.branch.update({ where: { id: branchId }, data: { managerMembershipId: membershipId } });
    await recordAudit(audit(ctx, meta, "branch.manager_assigned", branchId, { managerMembershipId: membershipId }), tx);
  });
}

/** Active Branch Managers who can be assigned to a branch. */
export async function listManagerCandidates(ctx: TenantContext) {
  requirePermission(ctx, "branches:manage", "branches:all");
  return withTenant(ctx.agencyId, (tx) =>
    tx.membership.findMany({
      where: { agencyId: ctx.agencyId, status: "ACTIVE", role: "BRANCH_MANAGER" },
      orderBy: { createdAt: "asc" },
      select: { id: true, user: { select: { name: true, email: true } }, managedBranch: { select: { id: true, name: true } } },
    }),
  );
}
