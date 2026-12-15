import "server-only";
import { isUniqueViolation } from "@/lib/db-errors";
import { AppError, ForbiddenError } from "@/lib/errors";
import type { RequestMeta } from "@/lib/security/request-meta";
import { can, requirePermission } from "@/lib/tenant-guards";
import type { billableServiceSchema, financeSettingsSchema } from "@/lib/validations/finance";
import { withTenant, type Tx } from "@/server/db/scoped";
import { recordAudit } from "@/server/services/audit.service";
import { getPlanFeatures } from "@/server/services/plan-limits.service";
import type { TenantContext } from "@/server/services/tenant-resolver";
import type { z } from "zod";

/*
 * Finance settings. The GST position (registered or not), the document
 * heading and every service's SAC code and rate are explicit agency choices,
 * confirmed as reviewed by the agency's accountant. Nothing is inferred —
 * in particular, a missing GSTIN never switches invoices to "no GST".
 */

type SettingsInput = z.output<typeof financeSettingsSchema>;
type ServiceInput = z.output<typeof billableServiceSchema>;

export async function loadFinanceSettings(tx: Tx, agencyId: string) {
  return tx.financeSettings.findUnique({ where: { agencyId } });
}

/** Settings + agency tax identity, for the settings page and invoice forms. */
export async function getFinanceSetup(ctx: TenantContext) {
  if (!can(ctx, "agency:settings") && !can(ctx, "payments:read")) throw new ForbiddenError();
  return withTenant(ctx.agencyId, async (tx) => {
    const settings = await loadFinanceSettings(tx, ctx.agencyId);
    const agency = await tx.agency.findUniqueOrThrow({ where: { id: ctx.agencyId }, select: { name: true, legalName: true, gstin: true, state: true } });
    const services = await tx.billableService.findMany({ where: { agencyId: ctx.agencyId }, orderBy: [{ isActive: "desc" }, { name: "asc" }] });
    const plan = await getPlanFeatures(tx, ctx.agencyId);
    return { settings, agency, services, plan };
  });
}

export async function saveFinanceSettings(ctx: TenantContext, input: SettingsInput, meta: RequestMeta) {
  requirePermission(ctx, "agency:settings");
  await withTenant(ctx.agencyId, async (tx) => {
    const agency = await tx.agency.findUniqueOrThrow({ where: { id: ctx.agencyId }, select: { gstin: true } });
    if (input.taxMode === "GST_REGISTERED" && !agency.gstin) {
      throw new AppError("Add your GSTIN to the agency profile before choosing “Registered under GST”.", "GSTIN_REQUIRED", { taxMode: "GSTIN missing in the agency profile" });
    }
    // `confirmReviewed` is always true here (the schema requires it); it is
    // recorded as taxSetupConfirmedAt / taxSetupConfirmedByUserId.
    const { taxMode, documentTitle, invoicePrefix, receiptPrefix, refundPrefix, paymentTermsDays, bankDetails, upiId, footerNote } = input;
    const data = { taxMode, documentTitle, invoicePrefix, receiptPrefix, refundPrefix, paymentTermsDays, bankDetails, upiId, footerNote };
    const values = { ...data, taxSetupConfirmedAt: new Date(), taxSetupConfirmedByUserId: ctx.userId };
    const before = await loadFinanceSettings(tx, ctx.agencyId);
    await tx.financeSettings.upsert({ where: { agencyId: ctx.agencyId }, update: values, create: { agencyId: ctx.agencyId, ...values } });
    await recordAudit(
      {
        action: "finance.settings_updated",
        entityType: "Agency",
        entityId: ctx.agencyId,
        agencyId: ctx.agencyId,
        actorUserId: ctx.userId,
        metadata: { taxMode: data.taxMode, previousTaxMode: before?.taxMode ?? null, documentTitle: data.documentTitle, taxSetupReviewConfirmed: true },
        ...meta,
      },
      tx,
    );
  });
}

export async function saveBillableService(ctx: TenantContext, input: ServiceInput, meta: RequestMeta) {
  requirePermission(ctx, "agency:settings");
  const { serviceId, ...rest } = input;
  const data = { name: rest.name, sacCode: rest.sacCode, gstRate: rest.gstRate.toFixed(2), defaultPrice: rest.defaultPrice === null ? null : rest.defaultPrice.toFixed(2) };
  try {
    await withTenant(ctx.agencyId, async (tx) => {
      if (serviceId) {
        const { count } = await tx.billableService.updateMany({ where: { id: serviceId, agencyId: ctx.agencyId }, data });
        if (!count) throw new AppError("Service not found.", "NOT_FOUND");
      } else {
        await tx.billableService.create({ data: { agencyId: ctx.agencyId, ...data } });
      }
      // Rates affect future invoices only: issued invoices keep their own snapshot.
      await recordAudit({ action: "finance.service_saved", entityType: "BillableService", entityId: serviceId, agencyId: ctx.agencyId, actorUserId: ctx.userId, metadata: { name: data.name, sacCode: data.sacCode, gstRate: data.gstRate }, ...meta }, tx);
    });
  } catch (err) {
    if (isUniqueViolation(err)) throw new AppError("A service with this name already exists.", "DUPLICATE", { name: "Already exists" });
    throw err;
  }
}

export async function setBillableServiceActive(ctx: TenantContext, input: { id: string; isActive: boolean }) {
  requirePermission(ctx, "agency:settings");
  await withTenant(ctx.agencyId, async (tx) => {
    const { count } = await tx.billableService.updateMany({ where: { id: input.id, agencyId: ctx.agencyId }, data: { isActive: input.isActive } });
    if (!count) throw new AppError("Service not found.", "NOT_FOUND");
  });
}
