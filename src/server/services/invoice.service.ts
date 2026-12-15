import "server-only";
import { notifyClient } from "@/server/notifications/notify";
import { OPEN_INVOICE_STATUSES } from "@/lib/finance/constants";
import { computeInvoice, fiscalYearOf, formatDocumentNumber, gstTypeFor, rateToDecimal } from "@/lib/finance/gst";
import { fromPaise, toPaise } from "@/lib/finance/money";
import { AppError } from "@/lib/errors";
import { PAGE_SIZE } from "@/lib/leads/constants";
import type { RequestMeta } from "@/lib/security/request-meta";
import { branchScopeWhere, can, requirePermission } from "@/lib/tenant-guards";
import type { InvoiceFilters, invoiceDraftSchema } from "@/lib/validations/finance";
import { withTenant, type Tx } from "@/server/db/scoped";
import { recordActivity } from "@/server/services/activity.service";
import { recordAudit } from "@/server/services/audit.service";
import { loadFinanceSettings } from "@/server/services/finance-settings.service";
import { loadScopedStudent } from "@/server/services/follow-up.service";
import { assertPlanFeature } from "@/server/services/plan-limits.service";
import type { TenantContext } from "@/server/services/tenant-resolver";
import type { InvoiceStatus, SequenceKind } from "@/generated/prisma/enums";
import type { Prisma } from "@/generated/prisma/client";
import type { z } from "zod";

/*
 * Invoices. Finance visibility is BRANCH-scoped (`payments:read` + branch
 * scope), independent of who the student's counsellor is. Counsellors have no
 * finance permissions by default. Writes need the plan's invoice feature.
 */

type DraftInput = z.output<typeof invoiceDraftSchema>;

const notFound = () => new AppError("Invoice not found.", "NOT_FOUND");

export function financeScopeWhere(ctx: TenantContext): Prisma.InvoiceWhereInput {
  requirePermission(ctx, "payments:read");
  return { agencyId: ctx.agencyId, ...(branchScopeWhere(ctx) as Prisma.InvoiceWhereInput) };
}

export async function loadScopedInvoice(tx: Tx, ctx: TenantContext, invoiceId: string, opts: { lock?: boolean } = {}) {
  if (opts.lock) await tx.$queryRaw`SELECT id FROM "Invoice" WHERE id = ${invoiceId}::uuid AND "agencyId" = ${ctx.agencyId}::uuid FOR UPDATE`;
  const invoice = await tx.invoice.findFirst({ where: { AND: [financeScopeWhere(ctx), { id: invoiceId }] } });
  if (!invoice) throw notFound();
  return invoice;
}

/** Status from the money held: nothing, part, or all of the total. */
export function statusFor(totalPaise: number, netPaidPaise: number): InvoiceStatus {
  if (netPaidPaise <= 0) return totalPaise === 0 ? "PAID" : "ISSUED";
  return netPaidPaise >= totalPaise ? "PAID" : "PARTIALLY_PAID";
}

/**
 * Next number in a gap-free series (per agency, kind, financial year). The
 * row is created or incremented atomically inside the caller's transaction,
 * so concurrent issues serialise on it and a rollback releases the number.
 */
export async function allocateNumber(tx: Tx, agencyId: string, kind: SequenceKind, fiscalYear: string): Promise<number> {
  const rows = await tx.$queryRaw<{ lastValue: number }[]>`
    INSERT INTO "DocumentSequence" ("agencyId", "kind", "fiscalYear", "lastValue", "updatedAt")
    VALUES (${agencyId}::uuid, ${kind}::"SequenceKind", ${fiscalYear}, 1, now())
    ON CONFLICT ("agencyId", "kind", "fiscalYear") DO UPDATE SET "lastValue" = "DocumentSequence"."lastValue" + 1, "updatedAt" = now()
    RETURNING "lastValue"`;
  return Number(rows[0]!.lastValue);
}

/** Today's date in IST as YYYY-MM-DD. */
export function istToday(now = new Date()): string {
  return new Date(now.getTime() + 5.5 * 3_600_000).toISOString().slice(0, 10);
}

const dateOnly = (d: string) => new Date(`${d}T00:00:00Z`);

async function requireSettings(tx: Tx, agencyId: string) {
  const settings = await loadFinanceSettings(tx, agencyId);
  if (!settings) throw new AppError("Set up finance first: choose your GST registration status and invoice details in Settings → Finance (reviewed by your accountant).", "FINANCE_NOT_CONFIGURED");
  return settings;
}

// -----------------------------------------------------------------------------
// Drafts
// -----------------------------------------------------------------------------

/** Creates or replaces a DRAFT invoice (lines and instalments are recalculated). */
export async function saveInvoiceDraft(ctx: TenantContext, input: DraftInput) {
  requirePermission(ctx, "payments:manage");
  return withTenant(ctx.agencyId, async (tx) => {
    // Scope first: another agency's or branch's student is simply "not found".
    const student = await loadScopedStudent(tx, ctx, input.studentId);
    await assertPlanFeature(tx, ctx.agencyId, "invoicesAndInstalments");
    const settings = await requireSettings(tx, ctx.agencyId);
    if (input.applicationId) {
      const app = await tx.application.findFirst({ where: { id: input.applicationId, agencyId: ctx.agencyId, studentId: student.id, deletedAt: null } });
      if (!app) throw new AppError("Application not found.", "NOT_FOUND");
    }
    const agency = await tx.agency.findUniqueOrThrow({ where: { id: ctx.agencyId }, select: { state: true } });
    const gstType = gstTypeFor({ taxMode: settings.taxMode, agencyState: agency.state, placeOfSupply: input.placeOfSupply });

    // A catalogue service's SAC code and rate are authoritative for its lines.
    const serviceIds = [...new Set(input.lines.map((l) => l.serviceId).filter((v): v is string => !!v))];
    const services = serviceIds.length ? await tx.billableService.findMany({ where: { agencyId: ctx.agencyId, id: { in: serviceIds } } }) : [];
    const lines = input.lines.map((l) => {
      const svc = l.serviceId ? services.find((s) => s.id === l.serviceId) : undefined;
      if (l.serviceId && (!svc || !svc.isActive)) throw new AppError("One of the services is no longer available.", "INVALID_SERVICE");
      return { ...l, sacCode: svc ? svc.sacCode : l.sacCode, gstRate: svc ? svc.gstRate.toString() : String(l.gstRate) };
    });
    const { lines: amounts, totals } = computeInvoice(lines, gstType);

    // Instalments (optional) must add up exactly to the invoice total.
    const instalments = [...input.instalments].sort((a, b) => a.dueDate.localeCompare(b.dueDate));
    if (instalments.length) {
      const sum = instalments.reduce((s, i) => s + toPaise(i.amount), 0);
      if (sum !== totals.total) {
        throw new AppError(`Instalments add up to ${fromPaise(sum)} but the invoice total is ${fromPaise(totals.total)}.`, "INSTALMENTS_MISMATCH", { instalments: "Must equal the total" });
      }
      if (new Set(instalments.map((i) => i.dueDate)).size !== instalments.length) {
        throw new AppError("Each instalment needs a different due date.", "INSTALMENTS_DUPLICATE_DATE", { instalments: "Duplicate due date" });
      }
    }

    const header = {
      applicationId: input.applicationId,
      notes: input.notes,
      gstType,
      placeOfSupply: input.placeOfSupply,
      subtotal: fromPaise(totals.subtotal),
      cgstTotal: fromPaise(totals.cgst),
      sgstTotal: fromPaise(totals.sgst),
      igstTotal: fromPaise(totals.igst),
      taxTotal: fromPaise(totals.tax),
      total: fromPaise(totals.total),
    };
    let invoiceId = input.invoiceId;
    if (invoiceId) {
      const existing = await loadScopedInvoice(tx, ctx, invoiceId, { lock: true });
      if (existing.status !== "DRAFT") throw new AppError("Issued invoices can't be edited. Void it and issue a new one.", "READ_ONLY");
      if (existing.studentId !== student.id) throw notFound();
      if (input.expectedVersion !== null && existing.version !== input.expectedVersion) throw new AppError("This draft was just changed by someone else. Refresh and try again.", "CONFLICT");
      await tx.invoice.update({ where: { id: existing.id }, data: { ...header, version: { increment: 1 } } });
      await tx.invoiceItem.deleteMany({ where: { agencyId: ctx.agencyId, invoiceId: existing.id } });
      await tx.invoiceInstalment.deleteMany({ where: { agencyId: ctx.agencyId, invoiceId: existing.id } });
    } else {
      const created = await tx.invoice.create({
        data: { agencyId: ctx.agencyId, branchId: student.branchId, studentId: student.id, createdByUserId: ctx.userId, ...header },
        select: { id: true },
      });
      invoiceId = created.id;
    }
    await tx.invoiceItem.createMany({
      data: lines.map((l, i) => {
        const a = amounts[i]!;
        return {
          agencyId: ctx.agencyId,
          invoiceId: invoiceId!,
          sortOrder: i + 1,
          serviceId: l.serviceId,
          description: l.description,
          sacCode: l.sacCode,
          quantity: String(l.quantity),
          unitPrice: fromPaise(toPaise(l.unitPrice)),
          taxableValue: fromPaise(a.taxable),
          // The configured rate is kept even when no GST applies (tax mode NONE);
          // the APPLIED rates are the cgst/sgst/igst columns.
          gstRate: Number(l.gstRate).toFixed(2),
          cgstRate: rateToDecimal(a.cgstRateBp),
          sgstRate: rateToDecimal(a.sgstRateBp),
          igstRate: rateToDecimal(a.igstRateBp),
          cgstAmount: fromPaise(a.cgst),
          sgstAmount: fromPaise(a.sgst),
          igstAmount: fromPaise(a.igst),
          taxAmount: fromPaise(a.tax),
          lineTotal: fromPaise(a.total),
        };
      }),
    });
    if (instalments.length) {
      await tx.invoiceInstalment.createMany({
        data: instalments.map((ins, i) => ({ agencyId: ctx.agencyId, invoiceId: invoiceId!, seq: i + 1, dueDate: dateOnly(ins.dueDate), amount: fromPaise(toPaise(ins.amount)) })),
      });
    }
    return { invoiceId: invoiceId!, total: fromPaise(totals.total) };
  });
}

export async function deleteInvoiceDraft(ctx: TenantContext, invoiceId: string, meta: RequestMeta) {
  requirePermission(ctx, "payments:manage");
  await withTenant(ctx.agencyId, async (tx) => {
    const invoice = await loadScopedInvoice(tx, ctx, invoiceId, { lock: true });
    if (invoice.status !== "DRAFT") throw new AppError("Issued invoices can't be deleted. Void it instead.", "READ_ONLY");
    await tx.invoice.delete({ where: { id: invoice.id } });
    await recordAudit({ action: "invoice.draft_deleted", entityType: "Invoice", entityId: invoice.id, agencyId: ctx.agencyId, actorUserId: ctx.userId, metadata: { studentId: invoice.studentId, total: invoice.total.toString() }, ...meta }, tx);
  });
}

// -----------------------------------------------------------------------------
// Issue & void
// -----------------------------------------------------------------------------

/**
 * Issues a draft: recalculates it with the CURRENT finance settings, snapshots
 * seller/buyer/tax details, and allocates the next invoice number — all in one
 * transaction. From here on the invoice is immutable (database trigger).
 */
export async function issueInvoice(ctx: TenantContext, input: { invoiceId: string; expectedVersion: number; issueDate: string | null; dueDate: string | null }, meta: RequestMeta) {
  requirePermission(ctx, "payments:manage");
  return withTenant(ctx.agencyId, async (tx) => {
    const invoice = await loadScopedInvoice(tx, ctx, input.invoiceId, { lock: true });
    await assertPlanFeature(tx, ctx.agencyId, "invoicesAndInstalments");
    const settings = await requireSettings(tx, ctx.agencyId);
    if (invoice.status !== "DRAFT") throw new AppError("This invoice has already been issued.", "ALREADY_ISSUED");
    if (invoice.version !== input.expectedVersion) throw new AppError("This draft was just changed by someone else. Refresh and review it before issuing.", "CONFLICT");

    const agency = await tx.agency.findUniqueOrThrow({
      where: { id: ctx.agencyId },
      select: { name: true, legalName: true, gstin: true, state: true, addressLine1: true, addressLine2: true, city: true, postalCode: true, phone: true, email: true },
    });
    if (settings.taxMode === "GST_REGISTERED" && !agency.gstin) {
      throw new AppError("Your finance settings say you're GST-registered, but the agency profile has no GSTIN. Add it before issuing.", "GSTIN_REQUIRED");
    }
    const student = await tx.student.findUniqueOrThrow({
      where: { id: invoice.studentId },
      select: { fullName: true, referenceNo: true, addressLine1: true, addressLine2: true, city: true, state: true, postalCode: true, phone: true, email: true },
    });
    const items = await tx.invoiceItem.findMany({ where: { agencyId: ctx.agencyId, invoiceId: invoice.id }, orderBy: { sortOrder: "asc" } });
    if (!items.length) throw new AppError("Add at least one item before issuing.", "EMPTY_INVOICE");

    // Recalculate with the current settings so the issued numbers are exact.
    const gstType = gstTypeFor({ taxMode: settings.taxMode, agencyState: agency.state, placeOfSupply: invoice.placeOfSupply ?? agency.state });
    const { lines, totals } = computeInvoice(items.map((i) => ({ quantity: i.quantity.toString(), unitPrice: i.unitPrice.toString(), gstRate: i.gstRate.toString() })), gstType);
    for (const [i, item] of items.entries()) {
      const a = lines[i]!;
      await tx.invoiceItem.update({
        where: { id: item.id },
        data: {
          taxableValue: fromPaise(a.taxable),
          cgstRate: rateToDecimal(a.cgstRateBp),
          sgstRate: rateToDecimal(a.sgstRateBp),
          igstRate: rateToDecimal(a.igstRateBp),
          cgstAmount: fromPaise(a.cgst),
          sgstAmount: fromPaise(a.sgst),
          igstAmount: fromPaise(a.igst),
          taxAmount: fromPaise(a.tax),
          lineTotal: fromPaise(a.total),
        },
      });
    }
    const instalments = await tx.invoiceInstalment.findMany({ where: { agencyId: ctx.agencyId, invoiceId: invoice.id }, orderBy: { seq: "asc" } });
    if (instalments.length && instalments.reduce((s, i) => s + toPaise(i.amount), 0) !== totals.total) {
      throw new AppError("The instalments no longer add up to the total (the tax settings changed). Edit the draft and save it again.", "INSTALMENTS_MISMATCH");
    }

    const issueDate = input.issueDate ?? istToday();
    const lastInstalment = instalments.at(-1)?.dueDate.toISOString().slice(0, 10);
    const dueDate = input.dueDate ?? lastInstalment ?? new Date(dateOnly(issueDate).getTime() + settings.paymentTermsDays * 86_400_000).toISOString().slice(0, 10);
    if (dueDate < issueDate) throw new AppError("The due date can't be before the issue date.", "INVALID_DUE_DATE", { dueDate: "Before the issue date" });
    if (instalments.length && instalments[0]!.dueDate.toISOString().slice(0, 10) < issueDate) {
      throw new AppError("An instalment is due before the issue date.", "INVALID_DUE_DATE", { issueDate: "After the first instalment" });
    }

    const fiscalYear = fiscalYearOf(new Date(`${issueDate}T12:00:00+05:30`));
    const seq = await allocateNumber(tx, ctx.agencyId, "INVOICE", fiscalYear);
    const number = formatDocumentNumber(settings.invoicePrefix, fiscalYear, seq);
    const now = new Date();
    await tx.invoice.update({
      where: { id: invoice.id },
      data: {
        status: totals.total === 0 ? "PAID" : "ISSUED",
        number,
        fiscalYear,
        issueDate: dateOnly(issueDate),
        dueDate: dateOnly(dueDate),
        taxMode: settings.taxMode,
        documentTitle: settings.documentTitle,
        gstType,
        sellerSnapshot: {
          name: agency.legalName || agency.name,
          tradeName: agency.name,
          gstin: settings.taxMode === "GST_REGISTERED" ? agency.gstin : null,
          address: [agency.addressLine1, agency.addressLine2, agency.city, agency.postalCode].filter(Boolean).join(", "),
          state: agency.state,
          phone: agency.phone,
          email: agency.email,
          bankDetails: settings.bankDetails,
          upiId: settings.upiId,
          footerNote: settings.footerNote,
        },
        buyerSnapshot: {
          name: student.fullName,
          reference: student.referenceNo,
          address: [student.addressLine1, student.addressLine2, student.city, student.postalCode].filter(Boolean).join(", "),
          state: student.state,
          phone: student.phone,
          email: student.email,
        },
        subtotal: fromPaise(totals.subtotal),
        cgstTotal: fromPaise(totals.cgst),
        sgstTotal: fromPaise(totals.sgst),
        igstTotal: fromPaise(totals.igst),
        taxTotal: fromPaise(totals.tax),
        total: fromPaise(totals.total),
        issuedAt: now,
        issuedByUserId: ctx.userId,
        version: { increment: 1 },
      },
    });
    const data = { invoiceId: invoice.id, number, total: fromPaise(totals.total) };
    await recordActivity(tx, { agencyId: ctx.agencyId, studentId: invoice.studentId, applicationId: invoice.applicationId, type: "INVOICE_ISSUED", actorUserId: ctx.userId, data });
    await recordAudit({ action: "invoice.issued", entityType: "Invoice", entityId: invoice.id, agencyId: ctx.agencyId, actorUserId: ctx.userId, metadata: { ...data, gstType, taxMode: settings.taxMode }, ...meta }, tx);
    await notifyClient(tx, { agencyId: ctx.agencyId, type: "client.invoice_issued", target: { studentId: invoice.studentId }, payload: { invoiceId: invoice.id, number, total: fromPaise(totals.total), dueDate }, dedupeKey: `invoice-issued:${invoice.id}` });
    return { invoiceId: invoice.id, number };
  });
}

/** Voids an issued invoice that holds no money (refund payments first). The number is never reused. */
export async function voidInvoice(ctx: TenantContext, input: { invoiceId: string; reason: string }, meta: RequestMeta) {
  requirePermission(ctx, "invoices:void");
  await withTenant(ctx.agencyId, async (tx) => {
    const invoice = await loadScopedInvoice(tx, ctx, input.invoiceId, { lock: true });
    if (invoice.status === "DRAFT") throw new AppError("Drafts aren't issued — delete the draft instead.", "NOT_ISSUED");
    if (invoice.status === "VOID") throw new AppError("This invoice is already void.", "ALREADY_VOID");
    if (toPaise(invoice.amountPaid) !== toPaise(invoice.amountRefunded)) {
      throw new AppError("This invoice still holds payments. Refund them before voiding.", "HAS_PAYMENTS");
    }
    await tx.invoice.update({ where: { id: invoice.id }, data: { status: "VOID", voidedAt: new Date(), voidedByUserId: ctx.userId, voidReason: input.reason } });
    const data = { invoiceId: invoice.id, number: invoice.number, reason: input.reason };
    await recordActivity(tx, { agencyId: ctx.agencyId, studentId: invoice.studentId, applicationId: invoice.applicationId, type: "INVOICE_VOIDED", actorUserId: ctx.userId, data });
    await recordAudit({ action: "invoice.voided", entityType: "Invoice", entityId: invoice.id, agencyId: ctx.agencyId, actorUserId: ctx.userId, metadata: data, ...meta }, tx);
  });
}

// -----------------------------------------------------------------------------
// Reads
// -----------------------------------------------------------------------------

const listSelect = {
  id: true,
  number: true,
  status: true,
  issueDate: true,
  dueDate: true,
  total: true,
  amountPaid: true,
  amountRefunded: true,
  createdAt: true,
  student: { select: { id: true, fullName: true, referenceNo: true } },
  application: { select: { id: true, referenceNo: true } },
  branch: { select: { name: true } },
} satisfies Prisma.InvoiceSelect;

export type InvoiceListRow = Prisma.InvoiceGetPayload<{ select: typeof listSelect }>;

export async function listInvoices(ctx: TenantContext, f: InvoiceFilters, now: Date) {
  const page = f.page ?? 1;
  const where: Prisma.InvoiceWhereInput = {};
  if (f.status) where.status = f.status;
  if (f.branchId) where.branchId = f.branchId;
  if (f.overdue) {
    where.status = { in: [...OPEN_INVOICE_STATUSES] };
    where.dueDate = { lt: dateOnly(istToday(now)) };
  }
  if (f.q) {
    where.OR = [
      { number: { contains: f.q.toUpperCase() } },
      { student: { fullName: { contains: f.q, mode: "insensitive" } } },
      { student: { referenceNo: { contains: f.q.toUpperCase() } } },
    ];
  }
  const finalWhere: Prisma.InvoiceWhereInput = { AND: [financeScopeWhere(ctx), where] };
  return withTenant(ctx.agencyId, async (tx) => {
    const total = await tx.invoice.count({ where: finalWhere });
    const rows = await tx.invoice.findMany({ where: finalWhere, orderBy: [{ createdAt: "desc" }], skip: (page - 1) * PAGE_SIZE, take: PAGE_SIZE, select: listSelect });
    return { rows, total, page, pageCount: Math.max(1, Math.ceil(total / PAGE_SIZE)) };
  });
}

export async function getInvoiceDetail(ctx: TenantContext, invoiceId: string) {
  return withTenant(ctx.agencyId, async (tx) => {
    const scoped = await loadScopedInvoice(tx, ctx, invoiceId);
    return tx.invoice.findUniqueOrThrow({
      where: { id: scoped.id },
      include: {
        student: { select: { id: true, fullName: true, referenceNo: true, state: true, branchId: true } },
        application: { select: { id: true, referenceNo: true } },
        branch: { select: { name: true } },
        items: { orderBy: { sortOrder: "asc" } },
        instalments: { orderBy: { seq: "asc" } },
        payments: { orderBy: { createdAt: "asc" }, include: { recordedBy: { select: { name: true } }, refunds: { select: { amount: true } } } },
        refunds: { orderBy: { createdAt: "asc" }, include: { recordedBy: { select: { name: true } }, payment: { select: { receiptNumber: true } } } },
        createdBy: { select: { name: true } },
        issuedBy: { select: { name: true } },
        voidedBy: { select: { name: true } },
      },
    });
  });
}

export type InvoiceDetail = Awaited<ReturnType<typeof getInvoiceDetail>>;

/** Fees summary for a student (student page "Fees" tab). */
export async function listStudentInvoices(ctx: TenantContext, studentId: string) {
  if (!can(ctx, "payments:read")) return null;
  return withTenant(ctx.agencyId, (tx) =>
    tx.invoice.findMany({ where: { AND: [financeScopeWhere(ctx), { studentId }] }, orderBy: { createdAt: "desc" }, select: listSelect }),
  );
}
