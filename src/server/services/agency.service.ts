import "server-only";
import { notifyMembers } from "@/server/notifications/notify";
import { prisma } from "@/lib/prisma";
import { AppError } from "@/lib/errors";
import { isUniqueViolation } from "@/lib/db-errors";
import type { RequestMeta } from "@/lib/security/request-meta";
import type { TenantContext } from "@/server/services/tenant-resolver";
import { RESERVED_SLUGS, type CreateAgencyData } from "@/lib/validations/agency";
import { withSystem, withTenant } from "@/server/db/scoped";
import { recordAudit } from "@/server/services/audit.service";
import { createDefaultLeadSources } from "@/server/services/lead-source.service";
import { RATE_LIMITS, enforceRateLimit } from "@/server/services/rate-limit.service";

/** Agencies a user can open, for the workspace picker and agency switcher. */
export async function listUserWorkspaces(userId: string) {
  // System mode: lists the user's own memberships across agencies (filtered by userId).
  const memberships = await withSystem((tx) => tx.membership.findMany({
    where: { userId, status: "ACTIVE", agency: { deletedAt: null } },
    select: {
      role: true,
      agency: { select: { id: true, slug: true, name: true, city: true, state: true, status: true } },
    },
    orderBy: { createdAt: "asc" },
  }));
  return memberships.map((m) => ({ ...m.agency, role: m.role }));
}

export type Workspace = Awaited<ReturnType<typeof listUserWorkspaces>>[number];

export async function isSlugAvailable(slug: string): Promise<boolean> {
  if (RESERVED_SLUGS.has(slug)) return false;
  const existing = await withSystem((tx) => tx.agency.findUnique({ where: { slug }, select: { id: true } }));
  return !existing;
}

const DEFAULT_PLAN = "STARTER" as const;

/**
 * Agency onboarding. Atomically creates:
 *  - the Agency
 *  - a Head Office branch
 *  - an OWNER membership for the creating user (assigned to the head office)
 *  - a TRIALING subscription on the Starter plan
 *  - subscription + audit events
 */
export async function createAgency(userId: string, data: CreateAgencyData, meta: RequestMeta) {
  await enforceRateLimit(`agency:create:${userId}`, RATE_LIMITS.createAgencyPerUser);

  const plan = await prisma.plan.findUnique({ where: { code: DEFAULT_PLAN } });
  if (!plan || !plan.isActive) {
    // Plans are reference data created by `npm run db:seed`.
    throw new AppError("Agency sign-up is temporarily unavailable. Please contact support.", "PLAN_NOT_CONFIGURED");
  }

  const fieldError = (msg: string) => new AppError(msg, "SLUG_TAKEN", { slug: msg });
  if (!(await isSlugAvailable(data.slug))) throw fieldError("This URL is already taken");

  const now = new Date();
  const trialEndsAt = new Date(now.getTime() + plan.trialDays * 24 * 60 * 60 * 1000);

  try {
    // System mode: the agency does not exist yet, so there is no tenant to scope to.
    return await withSystem(async (tx) => {
      const agency = await tx.agency.create({
        data: {
          name: data.name,
          slug: data.slug,
          email: data.email,
          phone: data.phone,
          city: data.city,
          state: data.state,
          gstin: data.gstin ?? null,
          website: data.website ?? null,
          createdById: userId,
          onboardingCompletedAt: now,
        },
        select: { id: true, slug: true },
      });

      const branch = await tx.branch.create({
        data: {
          agencyId: agency.id,
          name: "Head Office",
          code: "HO",
          city: data.city,
          state: data.state,
          phone: data.phone,
          email: data.email,
          isHeadOffice: true,
        },
        select: { id: true },
      });

      await createDefaultLeadSources(tx, agency.id);

      const ownerMembership = await tx.membership.create({
        data: {
          agencyId: agency.id,
          userId,
          role: "OWNER",
          status: "ACTIVE",
          branchId: branch.id,
          joinedAt: now,
        },
        select: { id: true },
      });
      await notifyMembers(tx, { agencyId: agency.id, type: "member.welcome", membershipIds: [ownerMembership.id], payload: {}, dedupeKey: `welcome:${ownerMembership.id}` });

      const subscription = await tx.subscription.create({
        data: {
          agencyId: agency.id,
          planId: plan.id,
          status: "TRIALING",
          billingCycle: "MONTHLY",
          trialEndsAt,
          currentPeriodStart: now,
          currentPeriodEnd: trialEndsAt,
        },
        select: { id: true },
      });

      await tx.subscriptionEvent.create({
        data: {
          agencyId: agency.id,
          subscriptionId: subscription.id,
          type: "trial_started",
          data: { plan: plan.code, trialDays: plan.trialDays },
        },
      });

      await recordAudit(
        {
          action: "agency.created",
          entityType: "Agency",
          entityId: agency.id,
          agencyId: agency.id,
          actorUserId: userId,
          metadata: { slug: agency.slug, plan: plan.code },
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
        },
        tx,
      );

      return agency;
    });
  } catch (err) {
    if (isUniqueViolation(err)) throw fieldError("This URL is already taken");
    throw err;
  }
}

/** Phase 1 dashboard overview: only data that genuinely exists today. */
export async function getAgencyOverview(ctx: TenantContext) {
  return withTenant(ctx.agencyId, async (tx) => {
    const agency = await tx.agency.findUniqueOrThrow({
      where: { id: ctx.agencyId },
      select: { name: true, city: true, state: true, createdAt: true },
    });
    const activeMembers = await tx.membership.count({ where: { agencyId: ctx.agencyId, status: "ACTIVE" } });
    const branches = await tx.branch.count({ where: { agencyId: ctx.agencyId, deletedAt: null, isActive: true } });
    const subscription = await tx.subscription.findUnique({
      where: { agencyId: ctx.agencyId },
      select: {
        status: true,
        trialEndsAt: true,
        currentPeriodEnd: true,
        extraSeats: true,
        plan: { select: { name: true, maxStaff: true, maxBranches: true } },
      },
    });
    return { agency, activeMembers, branches, subscription };
  });
}
