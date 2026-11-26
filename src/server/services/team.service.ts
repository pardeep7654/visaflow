import "server-only";
import { env } from "@/lib/env";
import { AppError, ForbiddenError } from "@/lib/errors";
import { isUniqueViolation } from "@/lib/db-errors";
import { logger } from "@/lib/logger";
import { ROLE_LABELS, ROLES } from "@/lib/permissions";
import type { RequestMeta } from "@/lib/security/request-meta";
import { generateToken, hashToken } from "@/lib/security/tokens";
import { canAssignRole, canManageMember } from "@/lib/team-rules";
import { branchScopeWhere, can, inBranchScope, requirePermission } from "@/lib/tenant-guards";
import type { TenantContext } from "@/server/services/tenant-resolver";
import { withTenant, type Tx } from "@/server/db/scoped";
import { recordAudit } from "@/server/services/audit.service";
import { sendEmail } from "@/server/services/email/email.service";
import { invitationTemplate } from "@/server/services/email/templates";
import { assertSeatAvailable, lockPlanLimits, seatsInUse } from "@/server/services/plan-limits.service";
import { RATE_LIMITS, enforceRateLimit } from "@/server/services/rate-limit.service";
import { effectiveRolePermissions } from "@/server/services/role-policy.service";
import type { MembershipRole } from "@/generated/prisma/enums";

export const INVITATION_TTL_DAYS = 7;

// -----------------------------------------------------------------------------
// Shared guards
// -----------------------------------------------------------------------------

type ManagedMember = { id: string; role: MembershipRole; status: string; branchId: string | null; userId: string };

/** Loads a member of the CURRENT agency the actor is allowed to manage. */
async function loadManageableMember(tx: Tx, ctx: TenantContext, membershipId: string): Promise<ManagedMember> {
  const member = await tx.membership.findFirst({
    where: { id: membershipId, agencyId: ctx.agencyId, status: { not: "REMOVED" } },
    select: { id: true, role: true, status: true, branchId: true, userId: true },
  });
  // Other agencies' members and out-of-scope members are indistinguishable.
  if (!member || !inBranchScope(ctx, member.branchId)) throw new AppError("Team member not found.", "NOT_FOUND");
  if (member.userId === ctx.userId) throw new ForbiddenError("You can't change your own access. Ask another owner or admin.");
  if (!canManageMember(ctx.role, member.role)) {
    throw new ForbiddenError(`Only an owner can manage a member with the ${ROLE_LABELS[member.role]} role.`);
  }
  return member;
}

/** An agency must always keep at least one active owner. */
async function assertNotLastOwner(tx: Tx, agencyId: string, member: ManagedMember) {
  if (member.role !== "OWNER" || member.status !== "ACTIVE") return;
  const owners = await tx.membership.count({ where: { agencyId, role: "OWNER", status: "ACTIVE" } });
  if (owners <= 1) throw new AppError("An agency must keep at least one active owner. Make someone else an owner first.", "LAST_OWNER");
}

/**
 * Validates the branch for a role assignment: it must be an active branch of
 * this agency inside the actor's scope, and roles that are branch-restricted
 * (no `branches:all`) must have one.
 */
async function assertBranchAssignment(tx: Tx, ctx: TenantContext, role: MembershipRole, branchId: string | null) {
  if (branchId) {
    const branch = await tx.branch.findFirst({
      where: { id: branchId, agencyId: ctx.agencyId, deletedAt: null },
      select: { id: true, isActive: true },
    });
    if (!branch || !inBranchScope(ctx, branch.id)) throw new AppError("Branch not found.", "NOT_FOUND", { branchId: "Select a valid branch" });
    if (!branch.isActive) throw new AppError("That branch is inactive.", "BRANCH_INACTIVE", { branchId: "This branch is inactive" });
    return;
  }
  if (!ctx.branchScope.all) {
    throw new AppError("Select your branch.", "BRANCH_REQUIRED", { branchId: "Select a branch" });
  }
  const rolePerms = await effectiveRolePermissions(tx, ctx.agencyId, role);
  if (!rolePerms.has("branches:all")) {
    throw new AppError(`${ROLE_LABELS[role]}s work within one branch — select a branch.`, "BRANCH_REQUIRED", {
      branchId: "Select a branch for this role",
    });
  }
}

function auditEntry(ctx: TenantContext, meta: RequestMeta, action: Parameters<typeof recordAudit>[0]["action"], entityType: string, entityId: string, metadata?: Record<string, unknown>) {
  return { action, entityType, entityId, agencyId: ctx.agencyId, actorUserId: ctx.userId, metadata, ...meta };
}

// -----------------------------------------------------------------------------
// Reads
// -----------------------------------------------------------------------------

/** Team dashboard figures, restricted to the viewer's branch scope. */
export async function getTeamOverview(ctx: TenantContext) {
  requirePermission(ctx, "team:read");
  return withTenant(ctx.agencyId, async (tx) => {
    const scope = { agencyId: ctx.agencyId, status: { not: "REMOVED" as const }, ...branchScopeWhere(ctx) };
    // Sequential on purpose: a transaction is one connection; parallel queries on it are unsafe.
    const byStatus = await tx.membership.groupBy({ by: ["status"], where: scope, _count: { _all: true } });
    const byRole = await tx.membership.groupBy({ by: ["role"], where: { ...scope, status: "ACTIVE" }, _count: { _all: true } });
    const byBranchRaw = await tx.membership.groupBy({ by: ["branchId"], where: { ...scope, status: "ACTIVE" }, _count: { _all: true } });
    const branches = await tx.branch.findMany({
      where: { agencyId: ctx.agencyId, deletedAt: null, ...branchScopeWhere(ctx, "id") },
      select: { id: true, name: true, isActive: true },
      orderBy: [{ isHeadOffice: "desc" }, { name: "asc" }],
    });
    const pendingInvitations = await tx.invitation.count({
      where: { agencyId: ctx.agencyId, acceptedAt: null, revokedAt: null, expiresAt: { gt: new Date() }, ...branchScopeWhere(ctx) },
    });

    const statusCount = (s: string) => byStatus.find((r) => r.status === s)?._count._all ?? 0;
    const branchCounts = new Map(byBranchRaw.map((r) => [r.branchId, r._count._all]));
    const seats = can(ctx, "team:manage")
      ? { used: await seatsInUse(tx, ctx.agencyId), limit: (await lockPlanLimits(tx, ctx.agencyId)).seatLimit }
      : null;

    return {
      total: byStatus.reduce((n, r) => n + r._count._all, 0),
      active: statusCount("ACTIVE"),
      deactivated: statusCount("SUSPENDED"),
      pendingInvitations,
      seats,
      byRole: ROLES.map((role) => ({ role, count: byRole.find((r) => r.role === role)?._count._all ?? 0 })),
      byBranch: [
        ...branches.map((b) => ({ branchId: b.id, name: b.name, isActive: b.isActive, count: branchCounts.get(b.id) ?? 0 })),
        ...(ctx.branchScope.all && (branchCounts.get(null) ?? 0) > 0
          ? [{ branchId: null, name: "No branch (agency-wide)", isActive: true, count: branchCounts.get(null) ?? 0 }]
          : []),
      ],
    };
  });
}

export async function listMembers(ctx: TenantContext) {
  requirePermission(ctx, "team:read");
  const members = await withTenant(ctx.agencyId, (tx) =>
    tx.membership.findMany({
      where: { agencyId: ctx.agencyId, status: { not: "REMOVED" }, ...branchScopeWhere(ctx) },
      orderBy: [{ status: "asc" }, { createdAt: "asc" }],
      select: {
        id: true,
        role: true,
        status: true,
        joinedAt: true,
        deactivatedAt: true,
        userId: true,
        user: { select: { name: true, email: true, lastLoginAt: true } },
        branch: { select: { id: true, name: true } },
        managedBranch: { select: { id: true, name: true } },
      },
    }),
  );
  const manage = can(ctx, "team:manage");
  return members.map(({ userId, ...m }) => ({
    ...m,
    isSelf: userId === ctx.userId,
    // UI hint only — every action re-checks on the server.
    canManage: manage && userId !== ctx.userId && canManageMember(ctx.role, m.role),
  }));
}

export type MemberListItem = Awaited<ReturnType<typeof listMembers>>[number];

export async function listOpenInvitations(ctx: TenantContext) {
  requirePermission(ctx, "team:read");
  const rows = await withTenant(ctx.agencyId, (tx) =>
    tx.invitation.findMany({
      where: { agencyId: ctx.agencyId, acceptedAt: null, revokedAt: null, ...branchScopeWhere(ctx) },
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        email: true,
        role: true,
        expiresAt: true,
        createdAt: true,
        branch: { select: { id: true, name: true } },
        invitedBy: { select: { name: true } },
      },
    }),
  );
  const now = Date.now();
  const manage = can(ctx, "team:manage");
  return rows.map((r) => ({ ...r, expired: r.expiresAt.getTime() <= now, canManage: manage && canAssignRole(ctx.role, r.role) }));
}

export type InvitationListItem = Awaited<ReturnType<typeof listOpenInvitations>>[number];

// -----------------------------------------------------------------------------
// Invitations
// -----------------------------------------------------------------------------

async function sendInvitationEmail(ctx: TenantContext, invitationId: string, token: string) {
  const details = await withTenant(ctx.agencyId, (tx) =>
    tx.invitation.findUniqueOrThrow({
      where: { id: invitationId },
      select: { email: true, role: true, branch: { select: { name: true } }, invitedBy: { select: { name: true } } },
    }),
  );
  const url = new URL(`/invite?token=${encodeURIComponent(token)}`, env().APP_URL).toString();
  const sent = await sendEmail(
    details.email,
    invitationTemplate({
      inviterName: details.invitedBy.name,
      agencyName: ctx.agencyName,
      roleLabel: ROLE_LABELS[details.role],
      branchName: details.branch?.name ?? null,
      url,
      expiresInDays: INVITATION_TTL_DAYS,
    }),
  );
  if (!sent) logger.warn("team.invitation_email_not_sent", { invitationId });
  return sent;
}

export async function inviteMember(
  ctx: TenantContext,
  input: { email: string; role: MembershipRole; branchId: string | null },
  meta: RequestMeta,
) {
  requirePermission(ctx, "team:manage");
  if (!canAssignRole(ctx.role, input.role)) {
    throw new ForbiddenError(`You can't invite someone as ${ROLE_LABELS[input.role]}.`);
  }
  await enforceRateLimit(`invite:agency:${ctx.agencyId}`, RATE_LIMITS.invitationsPerAgency);

  const token = generateToken();
  let invitationId: string;
  try {
    invitationId = await withTenant(ctx.agencyId, async (tx) => {
      await assertBranchAssignment(tx, ctx, input.role, input.branchId);

      const existing = await tx.membership.findFirst({
        where: { agencyId: ctx.agencyId, status: { in: ["ACTIVE", "SUSPENDED"] }, user: { email: input.email } },
        select: { status: true },
      });
      if (existing) {
        throw new AppError(
          existing.status === "ACTIVE" ? "This person is already a member of your agency." : "This person is a deactivated member — reactivate them instead.",
          "ALREADY_MEMBER",
          { email: "Already a member" },
        );
      }

      // Replacing an open invitation for the same email frees its seat first.
      await tx.invitation.updateMany({
        where: { agencyId: ctx.agencyId, email: input.email, acceptedAt: null, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      await assertSeatAvailable(tx, ctx.agencyId);

      const invitation = await tx.invitation.create({
        data: {
          agencyId: ctx.agencyId,
          email: input.email,
          role: input.role,
          branchId: input.branchId,
          tokenHash: hashToken(token),
          invitedById: ctx.userId,
          expiresAt: new Date(Date.now() + INVITATION_TTL_DAYS * 86_400_000),
        },
        select: { id: true },
      });
      // Invitee email is deliberately NOT logged in metadata.
      await recordAudit(auditEntry(ctx, meta, "invitation.created", "Invitation", invitation.id, { role: input.role, branchId: input.branchId }), tx);
      return invitation.id;
    });
  } catch (err) {
    if (isUniqueViolation(err)) throw new AppError("An invitation for this email was just created.", "DUPLICATE_INVITE");
    throw err;
  }

  const emailed = await sendInvitationEmail(ctx, invitationId, token);
  return { invitationId, emailed };
}

/** Issues a fresh token (old link stops working) and extends the expiry. */
export async function resendInvitation(ctx: TenantContext, invitationId: string, meta: RequestMeta) {
  requirePermission(ctx, "team:manage");
  await enforceRateLimit(`invite:agency:${ctx.agencyId}`, RATE_LIMITS.invitationsPerAgency);
  const token = generateToken();
  await withTenant(ctx.agencyId, async (tx) => {
    const inv = await tx.invitation.findFirst({
      where: { id: invitationId, agencyId: ctx.agencyId, acceptedAt: null, revokedAt: null },
      select: { id: true, role: true, branchId: true, expiresAt: true },
    });
    if (!inv || !inBranchScope(ctx, inv.branchId)) throw new AppError("Invitation not found.", "NOT_FOUND");
    if (!canAssignRole(ctx.role, inv.role)) throw new ForbiddenError();
    // An expired invitation no longer holds a seat; resending re-reserves one.
    if (inv.expiresAt.getTime() <= Date.now()) await assertSeatAvailable(tx, ctx.agencyId, { excludeInvitationId: inv.id });
    await tx.invitation.update({
      where: { id: inv.id },
      data: { tokenHash: hashToken(token), expiresAt: new Date(Date.now() + INVITATION_TTL_DAYS * 86_400_000), invitedById: ctx.userId },
    });
    await recordAudit(auditEntry(ctx, meta, "invitation.resent", "Invitation", inv.id), tx);
  });
  return { emailed: await sendInvitationEmail(ctx, invitationId, token) };
}

export async function revokeInvitation(ctx: TenantContext, invitationId: string, meta: RequestMeta) {
  requirePermission(ctx, "team:manage");
  await withTenant(ctx.agencyId, async (tx) => {
    const inv = await tx.invitation.findFirst({
      where: { id: invitationId, agencyId: ctx.agencyId, acceptedAt: null, revokedAt: null },
      select: { id: true, role: true, branchId: true },
    });
    if (!inv || !inBranchScope(ctx, inv.branchId)) throw new AppError("Invitation not found.", "NOT_FOUND");
    if (!canAssignRole(ctx.role, inv.role)) throw new ForbiddenError();
    await tx.invitation.update({ where: { id: inv.id }, data: { revokedAt: new Date() } });
    await recordAudit(auditEntry(ctx, meta, "invitation.revoked", "Invitation", inv.id), tx);
  });
}

// -----------------------------------------------------------------------------
// Member management
// -----------------------------------------------------------------------------

export async function updateMemberAccess(
  ctx: TenantContext,
  input: { membershipId: string; role: MembershipRole; branchId: string | null },
  meta: RequestMeta,
) {
  requirePermission(ctx, "team:manage");
  if (!canAssignRole(ctx.role, input.role)) throw new ForbiddenError(`You can't assign the ${ROLE_LABELS[input.role]} role.`);

  await withTenant(ctx.agencyId, async (tx) => {
    const member = await loadManageableMember(tx, ctx, input.membershipId);
    if (member.role === input.role && member.branchId === input.branchId) return;
    if (member.role === "OWNER" && input.role !== "OWNER") await assertNotLastOwner(tx, ctx.agencyId, member);
    await assertBranchAssignment(tx, ctx, input.role, input.branchId);

    // A manager who changes role or branch stops managing their old branch.
    if (input.role !== "BRANCH_MANAGER" || input.branchId !== member.branchId) {
      await tx.branch.updateMany({ where: { agencyId: ctx.agencyId, managerMembershipId: member.id }, data: { managerMembershipId: null } });
    }
    await tx.membership.update({ where: { id: member.id }, data: { role: input.role, branchId: input.branchId } });
    await recordAudit(
      auditEntry(ctx, meta, "member.access_changed", "Membership", member.id, {
        from: { role: member.role, branchId: member.branchId },
        to: { role: input.role, branchId: input.branchId },
      }),
      tx,
    );
  });
}

export async function setMemberActive(ctx: TenantContext, membershipId: string, active: boolean, meta: RequestMeta) {
  requirePermission(ctx, "team:manage");
  await withTenant(ctx.agencyId, async (tx) => {
    const member = await loadManageableMember(tx, ctx, membershipId);
    if (active) {
      if (member.status !== "SUSPENDED") return;
      await assertSeatAvailable(tx, ctx.agencyId);
      await tx.membership.update({ where: { id: member.id }, data: { status: "ACTIVE", deactivatedAt: null } });
      await recordAudit(auditEntry(ctx, meta, "member.reactivated", "Membership", member.id), tx);
      return;
    }
    if (member.status !== "ACTIVE") return;
    await assertNotLastOwner(tx, ctx.agencyId, member);
    await tx.branch.updateMany({ where: { agencyId: ctx.agencyId, managerMembershipId: member.id }, data: { managerMembershipId: null } });
    // Takes effect on the member's next request: every request re-checks ACTIVE membership.
    await tx.membership.update({ where: { id: member.id }, data: { status: "SUSPENDED", deactivatedAt: new Date() } });
    await recordAudit(auditEntry(ctx, meta, "member.deactivated", "Membership", member.id), tx);
  });
}

/**
 * Removes a member from the agency. The membership row is kept (status
 * REMOVED) so history and authorship stay intact; the user account and any
 * other agency memberships are untouched.
 */
export async function removeMember(ctx: TenantContext, membershipId: string, meta: RequestMeta) {
  requirePermission(ctx, "team:manage");
  await withTenant(ctx.agencyId, async (tx) => {
    const member = await loadManageableMember(tx, ctx, membershipId);
    await assertNotLastOwner(tx, ctx.agencyId, member);
    await tx.branch.updateMany({ where: { agencyId: ctx.agencyId, managerMembershipId: member.id }, data: { managerMembershipId: null } });
    await tx.membership.update({ where: { id: member.id }, data: { status: "REMOVED", removedAt: new Date() } });
    await recordAudit(auditEntry(ctx, meta, "member.removed", "Membership", member.id, { role: member.role }), tx);
  });
}

/** Roles that must be tied to a branch under this agency's current policy (no `branches:all`). */
export async function rolesRequiringBranch(ctx: TenantContext): Promise<MembershipRole[]> {
  requirePermission(ctx, "team:read");
  return withTenant(ctx.agencyId, async (tx) => {
    const result: MembershipRole[] = [];
    for (const role of ROLES) {
      if (!(await effectiveRolePermissions(tx, ctx.agencyId, role)).has("branches:all")) result.push(role);
    }
    return result;
  });
}
