import "server-only";
import { AppError } from "@/lib/errors";
import { isUniqueViolation } from "@/lib/db-errors";
import { ROLE_LABELS } from "@/lib/permissions";
import { hashPassword } from "@/lib/security/password";
import type { RequestMeta } from "@/lib/security/request-meta";
import { hashToken } from "@/lib/security/tokens";
import { withSystem, type Tx } from "@/server/db/scoped";
import { recordAudit } from "@/server/services/audit.service";
import { assertSeatAvailable } from "@/server/services/plan-limits.service";
import { RATE_LIMITS, enforceRateLimit } from "@/server/services/rate-limit.service";
import type { MembershipRole } from "@/generated/prisma/enums";

/**
 * Invitation acceptance runs in RLS SYSTEM mode: the invitee is not yet a
 * member, so there is no tenant context. Access is authorised by possession
 * of the single-use token (only its SHA-256 hash is stored) PLUS, for existing
 * accounts, a verified session whose email matches the invitation.
 */

export type InvitationPreview =
  | { status: "invalid" }
  | { status: "expired" | "accepted" | "revoked"; agencyName: string }
  | {
      status: "open";
      email: string;
      role: MembershipRole;
      roleLabel: string;
      agencyName: string;
      agencySlug: string;
      branchName: string | null;
      inviterName: string;
      expiresAt: Date;
      accountExists: boolean;
    };

async function findByToken(tx: Tx, token: string) {
  return tx.invitation.findUnique({
    where: { tokenHash: hashToken(token) },
    select: {
      id: true,
      agencyId: true,
      email: true,
      role: true,
      branchId: true,
      expiresAt: true,
      acceptedAt: true,
      revokedAt: true,
      agency: { select: { name: true, slug: true, status: true, deletedAt: true } },
      branch: { select: { name: true, isActive: true, deletedAt: true } },
      invitedBy: { select: { name: true } },
    },
  });
}

type InvitationRow = NonNullable<Awaited<ReturnType<typeof findByToken>>>;

function statusOf(inv: InvitationRow): "open" | "expired" | "accepted" | "revoked" {
  if (inv.acceptedAt) return "accepted";
  if (inv.revokedAt) return "revoked";
  if (inv.expiresAt.getTime() <= Date.now()) return "expired";
  return "open";
}

export async function getInvitationPreview(token: string): Promise<InvitationPreview> {
  return withSystem(async (tx) => {
    const inv = await findByToken(tx, token);
    if (!inv || inv.agency.deletedAt || inv.agency.status !== "ACTIVE") return { status: "invalid" };
    const status = statusOf(inv);
    if (status !== "open") return { status, agencyName: inv.agency.name };
    const account = await tx.user.findFirst({ where: { email: inv.email, deletedAt: null }, select: { id: true } });
    return {
      status: "open",
      email: inv.email,
      role: inv.role,
      roleLabel: ROLE_LABELS[inv.role],
      agencyName: inv.agency.name,
      agencySlug: inv.agency.slug,
      branchName: inv.branch?.name ?? null,
      inviterName: inv.invitedBy.name,
      expiresAt: inv.expiresAt,
      accountExists: !!account,
    };
  });
}

/** Validates the invitation and atomically marks it accepted, then grants membership. */
async function acceptInTx(tx: Tx, token: string, user: { id: string; email: string }, meta: RequestMeta) {
  const inv = await findByToken(tx, token);
  if (!inv || inv.agency.deletedAt || inv.agency.status !== "ACTIVE") throw new AppError("This invitation is invalid.", "INVALID");
  const status = statusOf(inv);
  if (status === "expired") throw new AppError("This invitation has expired. Ask your agency to send a new one.", "EXPIRED");
  if (status !== "open") throw new AppError("This invitation has already been used or was cancelled.", "USED");
  if (inv.email !== user.email.toLowerCase()) {
    throw new AppError(`This invitation was sent to ${inv.email}. Sign in with that account to accept it.`, "EMAIL_MISMATCH");
  }
  if (inv.branch && (!inv.branch.isActive || inv.branch.deletedAt)) {
    throw new AppError("The branch for this invitation is no longer active. Ask your agency to send a new invitation.", "BRANCH_INACTIVE");
  }

  // Single use: only one concurrent request can flip acceptedAt.
  const { count } = await tx.invitation.updateMany({
    where: { id: inv.id, acceptedAt: null, revokedAt: null, expiresAt: { gt: new Date() } },
    data: { acceptedAt: new Date(), acceptedByUserId: user.id },
  });
  if (count !== 1) throw new AppError("This invitation has already been used or was cancelled.", "USED");

  // The invitation already held a seat; re-check in case limits changed since.
  await assertSeatAvailable(tx, inv.agencyId, { excludeInvitationId: inv.id });

  const existing = await tx.membership.findUnique({
    where: { agencyId_userId: { agencyId: inv.agencyId, userId: user.id } },
    select: { id: true, status: true },
  });
  if (existing?.status === "ACTIVE") throw new AppError("You're already a member of this agency.", "ALREADY_MEMBER");

  const now = new Date();
  const membership = existing
    ? await tx.membership.update({
        where: { id: existing.id },
        data: { role: inv.role, branchId: inv.branchId, status: "ACTIVE", joinedAt: now, deactivatedAt: null, removedAt: null, invitedById: null },
        select: { id: true },
      })
    : await tx.membership.create({
        data: { agencyId: inv.agencyId, userId: user.id, role: inv.role, branchId: inv.branchId, status: "ACTIVE", joinedAt: now },
        select: { id: true },
      });

  await recordAudit(
    {
      action: "invitation.accepted",
      entityType: "Invitation",
      entityId: inv.id,
      agencyId: inv.agencyId,
      actorUserId: user.id,
      metadata: { membershipId: membership.id, role: inv.role, rejoined: !!existing },
      ...meta,
    },
    tx,
  );
  return { agencySlug: inv.agency.slug };
}

/** Accepts for a signed-in, verified user whose email matches the invitation. */
export async function acceptInvitation(token: string, user: { id: string; email: string }, meta: RequestMeta) {
  await enforceRateLimit(`invite:accept:${meta.ipAddress ?? "unknown"}`, RATE_LIMITS.acceptInvitationPerIp);
  return withSystem((tx) => acceptInTx(tx, token, user, meta));
}

/**
 * Creates an account for the invited email and accepts in one transaction.
 * The email is marked verified: receiving the single-use link proves control
 * of the mailbox.
 */
export async function acceptInvitationWithNewAccount(
  input: { token: string; name: string; password: string },
  meta: RequestMeta,
): Promise<{ agencySlug: string; email: string }> {
  await enforceRateLimit(`invite:accept:${meta.ipAddress ?? "unknown"}`, RATE_LIMITS.acceptInvitationPerIp);
  const passwordHash = await hashPassword(input.password);

  try {
    return await withSystem(async (tx) => {
      const inv = await findByToken(tx, input.token);
      if (!inv) throw new AppError("This invitation is invalid.", "INVALID");
      const existing = await tx.user.findFirst({ where: { email: inv.email }, select: { id: true } });
      if (existing) throw new AppError("An account already exists for this email. Sign in to accept the invitation.", "ACCOUNT_EXISTS");

      const user = await tx.user.create({
        data: { name: input.name, email: inv.email, passwordHash, emailVerifiedAt: new Date() },
        select: { id: true, email: true },
      });
      await recordAudit(
        { action: "auth.registered", entityType: "User", entityId: user.id, actorUserId: user.id, metadata: { via: "invitation" }, ...meta },
        tx,
      );
      const { agencySlug } = await acceptInTx(tx, input.token, user, meta);
      return { agencySlug, email: user.email };
    });
  } catch (err) {
    if (isUniqueViolation(err)) throw new AppError("An account already exists for this email. Sign in to accept the invitation.", "ACCOUNT_EXISTS");
    throw err;
  }
}
