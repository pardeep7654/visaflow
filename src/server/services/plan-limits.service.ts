import "server-only";
import { AppError } from "@/lib/errors";
import { seatLimit } from "@/lib/billing/catalogue";
import type { Tx } from "@/server/db/scoped";

export type PlanLimits = {
  planName: string;
  seatLimit: number;
  maxBranches: number;
};

/**
 * Loads plan limits and LOCKS the agency's subscription row for the rest of
 * the transaction, serialising concurrent seat/branch changes (two invitations
 * racing for the last seat cannot both succeed).
 */
export async function lockPlanLimits(tx: Tx, agencyId: string): Promise<PlanLimits> {
  await tx.$queryRaw`SELECT id FROM "Subscription" WHERE "agencyId" = ${agencyId}::uuid FOR UPDATE`;
  const sub = await tx.subscription.findUnique({
    where: { agencyId },
    select: { extraSeats: true, plan: { select: { name: true, maxStaff: true, maxBranches: true } } },
  });
  if (!sub) throw new AppError("This agency has no subscription. Please contact support.", "NO_SUBSCRIPTION");
  return { planName: sub.plan.name, seatLimit: seatLimit(sub.plan, sub), maxBranches: sub.plan.maxBranches };
}

/** Seats in use = active members + open, unexpired invitations. */
export async function seatsInUse(tx: Tx, agencyId: string, opts: { excludeInvitationId?: string } = {}): Promise<number> {
  // Sequential on purpose: a transaction is one connection; parallel queries on it are unsafe.
  const members = await tx.membership.count({ where: { agencyId, status: "ACTIVE" } });
  const invites = await tx.invitation.count({
    where: {
      agencyId,
      acceptedAt: null,
      revokedAt: null,
      expiresAt: { gt: new Date() },
      ...(opts.excludeInvitationId ? { id: { not: opts.excludeInvitationId } } : {}),
    },
  });
  return members + invites;
}

export async function assertSeatAvailable(tx: Tx, agencyId: string, opts: { excludeInvitationId?: string } = {}) {
  const limits = await lockPlanLimits(tx, agencyId);
  const used = await seatsInUse(tx, agencyId, opts);
  if (used >= limits.seatLimit) {
    throw new AppError(
      `Your ${limits.planName} plan includes ${limits.seatLimit} users and all seats are in use (including pending invitations). Deactivate a member, revoke an invitation, or add extra users.`,
      "SEAT_LIMIT",
    );
  }
}

export async function assertBranchCapacity(tx: Tx, agencyId: string) {
  const limits = await lockPlanLimits(tx, agencyId);
  const active = await tx.branch.count({ where: { agencyId, isActive: true, deletedAt: null } });
  if (active >= limits.maxBranches) {
    throw new AppError(
      `Your ${limits.planName} plan allows ${limits.maxBranches} active branch${limits.maxBranches === 1 ? "" : "es"}. Upgrade to Pro for multiple branches.`,
      "BRANCH_LIMIT",
    );
  }
}

/**
 * Active-client limit (approved rule: only students with status ACTIVE count).
 * Called when a lead is converted AND whenever a student becomes ACTIVE again.
 * Locks the agency's subscription row (same lock as seat/branch checks), so
 * concurrent conversions/activations cannot exceed the plan limit.
 */
export async function assertActiveClientCapacity(tx: Tx, agencyId: string) {
  await tx.$queryRaw`SELECT id FROM "Subscription" WHERE "agencyId" = ${agencyId}::uuid FOR UPDATE`;
  const sub = await tx.subscription.findUnique({
    where: { agencyId },
    select: { plan: { select: { name: true, maxActiveClients: true } } },
  });
  if (!sub) throw new AppError("This agency has no subscription. Please contact support.", "NO_SUBSCRIPTION");
  const max = sub.plan.maxActiveClients;
  if (max === null) return;
  const active = await tx.student.count({ where: { agencyId, status: "ACTIVE" } });
  if (active >= max) {
    throw new AppError(
      `Your ${sub.plan.name} plan allows ${max} active clients and all are in use. Mark finished students as Completed or Withdrawn, or upgrade to Growth for unlimited clients.`,
      "ACTIVE_CLIENT_LIMIT",
    );
  }
}

// -----------------------------------------------------------------------------
// Plan features (Phase 5): invoices & instalments on Growth/Pro, advanced
// reports on Pro. Read from the agency's plan (seeded from the catalogue).
// -----------------------------------------------------------------------------

export type GatedFeature = "invoicesAndInstalments" | "advancedReports";

export async function getPlanFeatures(tx: Tx, agencyId: string): Promise<{ planName: string; features: Record<GatedFeature, boolean> }> {
  const sub = await tx.subscription.findUnique({ where: { agencyId }, select: { plan: { select: { name: true, features: true } } } });
  const raw = (sub?.plan.features ?? {}) as Partial<Record<GatedFeature, unknown>>;
  return {
    planName: sub?.plan.name ?? "",
    features: { invoicesAndInstalments: raw.invoicesAndInstalments === true, advancedReports: raw.advancedReports === true },
  };
}

const FEATURE_MESSAGES: Record<GatedFeature, (plan: string) => string> = {
  invoicesAndInstalments: (plan) => `Invoices, payments and instalments are included in the Growth and Pro plans. Your agency is on ${plan || "a plan without them"}.`,
  advancedReports: (plan) => `Advanced reports are included in the Pro plan. Your agency is on ${plan || "another plan"}.`,
};

/** Throws PLAN_FEATURE when the agency's plan doesn't include the feature. */
export async function assertPlanFeature(tx: Tx, agencyId: string, feature: GatedFeature): Promise<void> {
  const { planName, features } = await getPlanFeatures(tx, agencyId);
  if (!features[feature]) throw new AppError(FEATURE_MESSAGES[feature](planName), "PLAN_FEATURE");
}

// -----------------------------------------------------------------------------
// AI allowance (Phase 7): Growth and Pro, with a monthly token cap.
// -----------------------------------------------------------------------------

export async function getAiPlan(tx: Tx, agencyId: string): Promise<{ planName: string; included: boolean; monthlyTokens: number }> {
  const sub = await tx.subscription.findUnique({ where: { agencyId }, select: { plan: { select: { name: true, features: true } } } });
  const raw = (sub?.plan.features ?? {}) as { aiAssistant?: unknown; aiMonthlyTokens?: unknown };
  const monthlyTokens = typeof raw.aiMonthlyTokens === "number" && Number.isFinite(raw.aiMonthlyTokens) ? Math.max(0, Math.floor(raw.aiMonthlyTokens)) : 0;
  return { planName: sub?.plan.name ?? "", included: raw.aiAssistant === true && monthlyTokens > 0, monthlyTokens };
}
