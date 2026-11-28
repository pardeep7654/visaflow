import "server-only";
import { AppError } from "@/lib/errors";
import { isUniqueViolation } from "@/lib/db-errors";
import { DEFAULT_LEAD_SOURCES } from "@/lib/leads/constants";
import type { RequestMeta } from "@/lib/security/request-meta";
import { requirePermission } from "@/lib/tenant-guards";
import type { TenantContext } from "@/server/services/tenant-resolver";
import { withTenant, type Tx } from "@/server/db/scoped";
import { recordAudit } from "@/server/services/audit.service";

/** Creates the default lead sources for a new agency (called during onboarding). */
export async function createDefaultLeadSources(tx: Tx, agencyId: string) {
  await tx.leadSource.createMany({
    data: DEFAULT_LEAD_SOURCES.map((name, i) => ({ agencyId, name, sortOrder: i + 1 })),
    skipDuplicates: true,
  });
}

/** Sources for selects and filters (active only unless asked). */
export async function listLeadSources(ctx: TenantContext, opts: { includeInactive?: boolean } = {}) {
  return withTenant(ctx.agencyId, (tx) =>
    tx.leadSource.findMany({
      where: { agencyId: ctx.agencyId, ...(opts.includeInactive ? {} : { isActive: true }) },
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
      select: { id: true, name: true, isActive: true, _count: { select: { leads: true } } },
    }),
  );
}

export async function createLeadSource(ctx: TenantContext, name: string, meta: RequestMeta) {
  requirePermission(ctx, "agency:settings");
  try {
    return await withTenant(ctx.agencyId, async (tx) => {
      const max = await tx.leadSource.aggregate({ where: { agencyId: ctx.agencyId }, _max: { sortOrder: true } });
      const source = await tx.leadSource.create({
        data: { agencyId: ctx.agencyId, name, sortOrder: (max._max.sortOrder ?? 0) + 1 },
        select: { id: true },
      });
      await recordAudit({ action: "lead_source.created", entityType: "LeadSource", entityId: source.id, agencyId: ctx.agencyId, actorUserId: ctx.userId, metadata: { name }, ...meta }, tx);
      return source;
    });
  } catch (err) {
    if (isUniqueViolation(err)) throw new AppError("A source with this name already exists.", "DUPLICATE", { name: "Already exists" });
    throw err;
  }
}

export async function updateLeadSource(ctx: TenantContext, sourceId: string, input: { name?: string; isActive?: boolean }, meta: RequestMeta) {
  requirePermission(ctx, "agency:settings");
  try {
    await withTenant(ctx.agencyId, async (tx) => {
      const source = await tx.leadSource.findFirst({ where: { id: sourceId, agencyId: ctx.agencyId } });
      if (!source) throw new AppError("Lead source not found.", "NOT_FOUND");
      await tx.leadSource.update({ where: { id: sourceId }, data: input });
      await recordAudit({ action: "lead_source.updated", entityType: "LeadSource", entityId: sourceId, agencyId: ctx.agencyId, actorUserId: ctx.userId, metadata: input, ...meta }, tx);
    });
  } catch (err) {
    if (isUniqueViolation(err)) throw new AppError("A source with this name already exists.", "DUPLICATE", { name: "Already exists" });
    throw err;
  }
}
