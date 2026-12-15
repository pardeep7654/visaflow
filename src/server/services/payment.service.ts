import "server-only";
import { notifyClient } from "@/server/notifications/notify";
import { allocateToInstalments, fiscalYearOf, formatDocumentNumber } from "@/lib/finance/gst";
import { formatInr, fromPaise, toPaise } from "@/lib/finance/money";
import { AppError } from "@/lib/errors";
import { PAGE_SIZE } from "@/lib/leads/constants";
import type { RequestMeta } from "@/lib/security/request-meta";
import { requirePermission } from "@/lib/tenant-guards";
import type { InvoiceFilters } from "@/lib/validations/finance";
import { withTenant, type Tx } from "@/server/db/scoped";
import { recordActivity } from "@/server/services/activity.service";
import { recordAudit } from "@/server/services/audit.service";
import { loadFinanceSettings } from "@/server/services/finance-settings.service";
import { allocateNumber, financeScopeWhere, istToday, loadScopedInvoice, statusFor } from "@/server/services/invoice.service";
import { assertPlanFeature } from "@/server/services/plan-limits.service";
import type { TenantContext } from "@/server/services/tenant-resolver";
import type { PaymentMethod } from "@/generated/prisma/enums";
import type { Prisma } from "@/generated/prisma/client";

/*
 * Payments and refunds are APPEND-ONLY (database triggers). Every write locks
 * the invoice row first, so concurrent payments/refunds on one invoice are
 * serialised and can never overpay or over-refund (also enforced by CHECKs).
 */

const dateOnly = (d: string) => new Date(`${d}T00:00:00Z`);

/** Re-applies the invoice's net payments to its instalment schedule (oldest first). */
async function syncInstalments(tx: Tx, agencyId: string, invoiceId: string, netPaid: number) {
  const instalments = await tx.invoiceInstalment.findMany({ where: { agencyId, invoiceId }, orderBy: { seq: "asc" } });
  if (!instalments.length) return;
  const allocation = allocateToInstalments(netPaid, instalments.map((i) => toPaise(i.amount)));
  for (const [i, ins] of instalments.entries()) {
    const next = allocation[i]!;
    if (toPaise(ins.paidAmount) !== next.paid || ins.status !== next.status) {
      await tx.invoiceInstalment.update({ where: { id: ins.id }, data: { paidAmount: fromPaise(next.paid), status: next.status } });
    }
  }
}

function assertNotFuture(date: string, field: string) {
  if (date > istToday()) throw new AppError("The date can't be in the future.", "FUTURE_DATE", { [field]: "In the future" });
}

export async function recordPayment(
  ctx: TenantContext,
  input: { invoiceId: string; amount: number; method: PaymentMethod; reference: string | null; receivedOn: string; notes: string | null },
  meta: RequestMeta,
) {
  requirePermission(ctx, "payments:manage");
  assertNotFuture(input.receivedOn, "receivedOn");
  return withTenant(ctx.agencyId, async (tx) => {
    const invoice = await loadScopedInvoice(tx, ctx, input.invoiceId, { lock: true });
    await assertPlanFeature(tx, ctx.agencyId, "invoicesAndInstalments");
    if (invoice.status !== "ISSUED" && invoice.status !== "PARTIALLY_PAID") {
      throw new AppError(invoice.status === "PAID" ? "This invoice is already fully paid." : "Payments can only be recorded against issued, unpaid invoices.", "NOT_PAYABLE");
    }
    const total = toPaise(invoice.total);
    const paid = toPaise(invoice.amountPaid);
    const refunded = toPaise(invoice.amountRefunded);
    const amount = toPaise(input.amount);
    const balance = total - (paid - refunded);
    if (amount > balance) {
      throw new AppError(`That's more than the outstanding balance of ${formatInr(balance)}.`, "OVERPAYMENT", { amount: `At most ${fromPaise(balance)}` });
    }
    const settings = await loadFinanceSettings(tx, ctx.agencyId);
    const fiscalYear = fiscalYearOf(new Date(`${input.receivedOn}T12:00:00+05:30`));
    const receiptNumber = formatDocumentNumber(settings?.receiptPrefix ?? "RCPT", fiscalYear, await allocateNumber(tx, ctx.agencyId, "RECEIPT", fiscalYear));
    const student = await tx.student.findUniqueOrThrow({ where: { id: invoice.studentId }, select: { assignedMembershipId: true } });

    const payment = await tx.payment.create({
      data: {
        agencyId: ctx.agencyId,
        invoiceId: invoice.id,
        receiptNumber,
        fiscalYear,
        amount: fromPaise(amount),
        method: input.method,
        reference: input.reference,
        receivedOn: dateOnly(input.receivedOn),
        notes: input.notes,
        counsellorMembershipId: student.assignedMembershipId,
        recordedByUserId: ctx.userId,
      },
      select: { id: true },
    });
    const netPaid = paid + amount - refunded;
    await tx.invoice.update({ where: { id: invoice.id }, data: { amountPaid: fromPaise(paid + amount), status: statusFor(total, netPaid) } });
    await syncInstalments(tx, ctx.agencyId, invoice.id, netPaid);

    const data = { invoiceId: invoice.id, invoiceNumber: invoice.number, receiptNumber, amount: fromPaise(amount), method: input.method };
    await recordActivity(tx, { agencyId: ctx.agencyId, studentId: invoice.studentId, applicationId: invoice.applicationId, type: "PAYMENT_RECORDED", actorUserId: ctx.userId, data });
    await recordAudit({ action: "payment.recorded", entityType: "Payment", entityId: payment.id, agencyId: ctx.agencyId, actorUserId: ctx.userId, metadata: data, ...meta }, tx);
    await notifyClient(tx, { agencyId: ctx.agencyId, type: "client.payment_received", target: { studentId: invoice.studentId }, payload: { paymentId: payment.id, receiptNumber, amount: fromPaise(amount) }, dedupeKey: `payment:${payment.id}` });
    return { paymentId: payment.id, receiptNumber };
  });
}

/**
 * Refunds part or all of ONE payment. Not gated by the plan: money already
 * collected can always be returned, even after a downgrade.
 */
export async function recordRefund(
  ctx: TenantContext,
  input: { paymentId: string; amount: number; method: PaymentMethod; reference: string | null; refundedOn: string; reason: string },
  meta: RequestMeta,
) {
  requirePermission(ctx, "payments:refund");
  assertNotFuture(input.refundedOn, "refundedOn");
  return withTenant(ctx.agencyId, async (tx) => {
    const payment = await tx.payment.findFirst({ where: { id: input.paymentId, agencyId: ctx.agencyId } });
    if (!payment) throw new AppError("Payment not found.", "NOT_FOUND");
    // Lock the invoice (scope check included) BEFORE reading earlier refunds.
    const invoice = await loadScopedInvoice(tx, ctx, payment.invoiceId, { lock: true });
    if (input.refundedOn < payment.receivedOn.toISOString().slice(0, 10)) {
      throw new AppError("A refund can't be dated before the payment.", "INVALID_DATE", { refundedOn: "Before the payment" });
    }
    const already = await tx.refund.aggregate({ where: { agencyId: ctx.agencyId, paymentId: payment.id }, _sum: { amount: true } });
    const refundable = toPaise(payment.amount) - toPaise(already._sum.amount ?? 0);
    const amount = toPaise(input.amount);
    if (amount > refundable) {
      throw new AppError(`At most ${formatInr(refundable)} of this payment can still be refunded.`, "OVER_REFUND", { amount: `At most ${fromPaise(refundable)}` });
    }
    const settings = await loadFinanceSettings(tx, ctx.agencyId);
    const fiscalYear = fiscalYearOf(new Date(`${input.refundedOn}T12:00:00+05:30`));
    const refundNumber = formatDocumentNumber(settings?.refundPrefix ?? "RFND", fiscalYear, await allocateNumber(tx, ctx.agencyId, "REFUND", fiscalYear));
    const refund = await tx.refund.create({
      data: {
        agencyId: ctx.agencyId,
        invoiceId: invoice.id,
        paymentId: payment.id,
        refundNumber,
        fiscalYear,
        amount: fromPaise(amount),
        method: input.method,
        reference: input.reference,
        refundedOn: dateOnly(input.refundedOn),
        reason: input.reason,
        recordedByUserId: ctx.userId,
      },
      select: { id: true },
    });
    const total = toPaise(invoice.total);
    const paid = toPaise(invoice.amountPaid);
    const refunded = toPaise(invoice.amountRefunded) + amount;
    await tx.invoice.update({ where: { id: invoice.id }, data: { amountRefunded: fromPaise(refunded), status: statusFor(total, paid - refunded) } });
    await syncInstalments(tx, ctx.agencyId, invoice.id, paid - refunded);

    const data = { invoiceId: invoice.id, invoiceNumber: invoice.number, receiptNumber: payment.receiptNumber, refundNumber, amount: fromPaise(amount), reason: input.reason };
    await recordActivity(tx, { agencyId: ctx.agencyId, studentId: invoice.studentId, applicationId: invoice.applicationId, type: "REFUND_RECORDED", actorUserId: ctx.userId, data });
    await recordAudit({ action: "refund.recorded", entityType: "Refund", entityId: refund.id, agencyId: ctx.agencyId, actorUserId: ctx.userId, metadata: data, ...meta }, tx);
    return { refundId: refund.id, refundNumber };
  });
}

// -----------------------------------------------------------------------------
// Lists
// -----------------------------------------------------------------------------

export async function listPayments(ctx: TenantContext, f: InvoiceFilters) {
  const page = f.page ?? 1;
  const where: Prisma.PaymentWhereInput = {
    agencyId: ctx.agencyId,
    invoice: { AND: [financeScopeWhere(ctx), f.branchId ? { branchId: f.branchId } : {}] },
    ...(f.q
      ? { OR: [{ receiptNumber: { contains: f.q.toUpperCase() } }, { invoice: { number: { contains: f.q.toUpperCase() } } }, { invoice: { student: { fullName: { contains: f.q, mode: "insensitive" } } } }] }
      : {}),
  };
  return withTenant(ctx.agencyId, async (tx) => {
    const total = await tx.payment.count({ where });
    const rows = await tx.payment.findMany({
      where,
      orderBy: [{ receivedOn: "desc" }, { createdAt: "desc" }],
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
      select: {
        id: true,
        receiptNumber: true,
        amount: true,
        method: true,
        reference: true,
        receivedOn: true,
        recordedBy: { select: { name: true } },
        refunds: { select: { amount: true } },
        invoice: { select: { id: true, number: true, student: { select: { id: true, fullName: true } } } },
      },
    });
    return { rows, total, page, pageCount: Math.max(1, Math.ceil(total / PAGE_SIZE)) };
  });
}

export async function listRefunds(ctx: TenantContext, f: InvoiceFilters) {
  const page = f.page ?? 1;
  const where: Prisma.RefundWhereInput = { agencyId: ctx.agencyId, invoice: { AND: [financeScopeWhere(ctx), f.branchId ? { branchId: f.branchId } : {}] } };
  return withTenant(ctx.agencyId, async (tx) => {
    const total = await tx.refund.count({ where });
    const rows = await tx.refund.findMany({
      where,
      orderBy: [{ refundedOn: "desc" }, { createdAt: "desc" }],
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
      select: {
        id: true,
        refundNumber: true,
        amount: true,
        method: true,
        refundedOn: true,
        reason: true,
        recordedBy: { select: { name: true } },
        payment: { select: { receiptNumber: true } },
        invoice: { select: { id: true, number: true, student: { select: { id: true, fullName: true } } } },
      },
    });
    return { rows, total, page, pageCount: Math.max(1, Math.ceil(total / PAGE_SIZE)) };
  });
}

/** One payment with its invoice context (receipt PDF). */
export async function getPaymentForReceipt(ctx: TenantContext, paymentId: string) {
  return withTenant(ctx.agencyId, async (tx) => {
    const payment = await tx.payment.findFirst({
      where: { id: paymentId, agencyId: ctx.agencyId, invoice: financeScopeWhere(ctx) },
      include: {
        recordedBy: { select: { name: true } },
        invoice: { select: { number: true, total: true, amountPaid: true, amountRefunded: true, sellerSnapshot: true, buyerSnapshot: true, documentTitle: true } },
        refunds: { select: { amount: true } },
      },
    });
    if (!payment) throw new AppError("Payment not found.", "NOT_FOUND");
    return payment;
  });
}
