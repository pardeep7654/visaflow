import "server-only";
import { fiscalYearOf } from "@/lib/finance/gst";
import { fromPaise, toPaise } from "@/lib/finance/money";
import { AppError, ForbiddenError } from "@/lib/errors";
import { branchScopeWhere, can, inBranchScope, requirePermission } from "@/lib/tenant-guards";
import type { ReportFilters } from "@/lib/validations/finance";
import { withTenant, type Tx } from "@/server/db/scoped";
import { assertPlanFeature, getPlanFeatures } from "@/server/services/plan-limits.service";
import type { TenantContext } from "@/server/services/tenant-resolver";
import type { Prisma } from "@/generated/prisma/client";

/*
 * Reports (`reports:view`), branch-scoped. Financial reports also need
 * `payments:read`. Basic reports on every plan; advanced reports (breakdowns
 * by counsellor / branch / method, GST summary, expenses & net, CSV export)
 * need the Pro plan's `advancedReports` feature.
 *
 * Totals come straight from the stored records, so they always reconcile.
 */

export type Period = { from: string; to: string; label: string };

/** Defaults to the current IST month. Dates are inclusive (YYYY-MM-DD). */
export function resolvePeriod(f: ReportFilters, now: Date): Period {
  const today = new Date(now.getTime() + 5.5 * 3_600_000).toISOString().slice(0, 10);
  if (f.from && f.to) return { from: f.from, to: f.to, label: `${f.from} to ${f.to}` };
  const monthStart = `${today.slice(0, 7)}-01`;
  return { from: f.from ?? monthStart, to: f.to ?? today, label: f.from || f.to ? `${f.from ?? monthStart} to ${f.to ?? today}` : "This month" };
}

const day = (d: string) => new Date(`${d}T00:00:00Z`);
const IST_OFFSET_MS = 5.5 * 3_600_000;
/** Inclusive IST date range → UTC instants for timestamp columns. */
const instantRange = (p: Period) => ({ gte: new Date(day(p.from).getTime() - IST_OFFSET_MS), lt: new Date(day(p.to).getTime() + 86_400_000 - IST_OFFSET_MS) });

function scopeBranch(ctx: TenantContext, branchId: string | undefined): Record<string, unknown> {
  if (branchId && !inBranchScope(ctx, branchId)) throw new AppError("Branch not found.", "NOT_FOUND");
  return branchId ? { branchId } : branchScopeWhere(ctx);
}

export async function getReportAccess(ctx: TenantContext) {
  requirePermission(ctx, "reports:view");
  return withTenant(ctx.agencyId, async (tx) => {
    const { features, planName } = await getPlanFeatures(tx, ctx.agencyId);
    return { advanced: features.advancedReports, finance: can(ctx, "payments:read") && features.invoicesAndInstalments, planName };
  });
}

// -----------------------------------------------------------------------------
// Basic reports (all plans)
// -----------------------------------------------------------------------------

/** Lead sources: leads created in the period and how many of them converted. */
export async function getLeadSourceReport(ctx: TenantContext, f: ReportFilters, now: Date) {
  requirePermission(ctx, "reports:view");
  const p = resolvePeriod(f, now);
  const where: Prisma.LeadWhereInput = { agencyId: ctx.agencyId, createdAt: instantRange(p), ...(scopeBranch(ctx, f.branchId) as Prisma.LeadWhereInput) };
  return withTenant(ctx.agencyId, async (tx) => {
    const all = await tx.lead.groupBy({ by: ["sourceId"], where, _count: { _all: true } });
    const converted = await tx.lead.groupBy({ by: ["sourceId"], where: { ...where, status: "CONVERTED" }, _count: { _all: true } });
    const sources = await tx.leadSource.findMany({ where: { agencyId: ctx.agencyId }, select: { id: true, name: true } });
    const rows = all
      .map((g) => {
        const conv = converted.find((c) => c.sourceId === g.sourceId)?._count._all ?? 0;
        return {
          source: sources.find((s) => s.id === g.sourceId)?.name ?? "No source",
          leads: g._count._all,
          converted: conv,
          rate: g._count._all ? Math.round((conv / g._count._all) * 1000) / 10 : 0,
        };
      })
      .sort((a, b) => b.leads - a.leads);
    const leads = rows.reduce((s, r) => s + r.leads, 0);
    const conv = rows.reduce((s, r) => s + r.converted, 0);
    return { period: p, rows, totals: { leads, converted: conv, rate: leads ? Math.round((conv / leads) * 1000) / 10 : 0 } };
  });
}

function financeWhere(ctx: TenantContext, f: ReportFilters): Prisma.InvoiceWhereInput {
  requirePermission(ctx, "reports:view");
  if (!can(ctx, "payments:read")) throw new ForbiddenError();
  return { agencyId: ctx.agencyId, ...(scopeBranch(ctx, f.branchId) as Prisma.InvoiceWhereInput) };
}

/** Collections (payments − refunds) by month within the period. */
export async function getCollectionsReport(ctx: TenantContext, f: ReportFilters, now: Date) {
  const inv = financeWhere(ctx, f);
  const p = resolvePeriod(f, now);
  return withTenant(ctx.agencyId, async (tx) => {
    const payments = await tx.payment.findMany({ where: { agencyId: ctx.agencyId, receivedOn: { gte: day(p.from), lte: day(p.to) }, invoice: inv }, select: { amount: true, receivedOn: true } });
    const refunds = await tx.refund.findMany({ where: { agencyId: ctx.agencyId, refundedOn: { gte: day(p.from), lte: day(p.to) }, invoice: inv }, select: { amount: true, refundedOn: true } });
    const byMonth = new Map<string, { received: number; refunded: number }>();
    for (const x of payments) {
      const k = x.receivedOn.toISOString().slice(0, 7);
      const m = byMonth.get(k) ?? { received: 0, refunded: 0 };
      m.received += toPaise(x.amount);
      byMonth.set(k, m);
    }
    for (const x of refunds) {
      const k = x.refundedOn.toISOString().slice(0, 7);
      const m = byMonth.get(k) ?? { received: 0, refunded: 0 };
      m.refunded += toPaise(x.amount);
      byMonth.set(k, m);
    }
    const months = [...byMonth.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([month, m]) => ({ month, received: m.received, refunded: m.refunded, net: m.received - m.refunded }));
    const received = months.reduce((s, m) => s + m.received, 0);
    const refunded = months.reduce((s, m) => s + m.refunded, 0);
    return { period: p, months, totals: { received, refunded, net: received - refunded, payments: payments.length } };
  });
}

/** Outstanding balances on issued invoices (as of today), with ageing past due. */
export async function getOutstandingReport(ctx: TenantContext, f: ReportFilters, now: Date) {
  const inv = financeWhere(ctx, f);
  const today = new Date(now.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
  return withTenant(ctx.agencyId, async (tx) => {
    const open = await tx.invoice.findMany({
      where: { AND: [inv, { status: { in: ["ISSUED", "PARTIALLY_PAID"] } }] },
      select: { id: true, number: true, dueDate: true, total: true, amountPaid: true, amountRefunded: true, student: { select: { fullName: true } } },
      orderBy: { dueDate: "asc" },
    });
    const buckets = { current: 0, d1_30: 0, d31_60: 0, d61_90: 0, d90plus: 0 };
    const rows = open.map((i) => {
      const balance = toPaise(i.total) - toPaise(i.amountPaid) + toPaise(i.amountRefunded);
      const daysLate = i.dueDate ? Math.floor((day(today).getTime() - i.dueDate.getTime()) / 86_400_000) : 0;
      if (daysLate <= 0) buckets.current += balance;
      else if (daysLate <= 30) buckets.d1_30 += balance;
      else if (daysLate <= 60) buckets.d31_60 += balance;
      else if (daysLate <= 90) buckets.d61_90 += balance;
      else buckets.d90plus += balance;
      return { id: i.id, number: i.number, student: i.student.fullName, dueDate: i.dueDate, balance, daysLate: Math.max(0, daysLate) };
    });
    const total = rows.reduce((s, r) => s + r.balance, 0);
    return { rows, buckets, total, overdue: total - buckets.current, overdueCount: rows.filter((r) => r.daysLate > 0).length };
  });
}

// -----------------------------------------------------------------------------
// Advanced reports (Pro)
// -----------------------------------------------------------------------------

async function requireAdvanced(tx: Tx, ctx: TenantContext) {
  await assertPlanFeature(tx, ctx.agencyId, "advancedReports");
}

/** Collections by counsellor, branch and method (net of refunds to those payments). */
export async function getCollectionsBreakdown(ctx: TenantContext, f: ReportFilters, now: Date) {
  const inv = financeWhere(ctx, f);
  const p = resolvePeriod(f, now);
  return withTenant(ctx.agencyId, async (tx) => {
    await requireAdvanced(tx, ctx);
    const payments = await tx.payment.findMany({
      where: { agencyId: ctx.agencyId, receivedOn: { gte: day(p.from), lte: day(p.to) }, invoice: inv },
      select: { amount: true, method: true, counsellor: { select: { user: { select: { name: true } } } }, invoice: { select: { branch: { select: { name: true } } } } },
    });
    const sum = (key: (x: (typeof payments)[number]) => string) => {
      const m = new Map<string, number>();
      for (const x of payments) m.set(key(x), (m.get(key(x)) ?? 0) + toPaise(x.amount));
      return [...m.entries()].map(([name, amount]) => ({ name, amount })).sort((a, b) => b.amount - a.amount);
    };
    return {
      period: p,
      byCounsellor: sum((x) => x.counsellor?.user.name ?? "No counsellor"),
      byBranch: sum((x) => x.invoice.branch.name),
      byMethod: sum((x) => x.method),
    };
  });
}

/** GST on invoices ISSUED in the period (void invoices excluded), by rate. */
export async function getGstSummary(ctx: TenantContext, f: ReportFilters, now: Date) {
  const inv = financeWhere(ctx, f);
  const p = resolvePeriod(f, now);
  return withTenant(ctx.agencyId, async (tx) => {
    await requireAdvanced(tx, ctx);
    const items = await tx.invoiceItem.findMany({
      where: { agencyId: ctx.agencyId, invoice: { AND: [inv, { status: { notIn: ["DRAFT", "VOID"] }, issueDate: { gte: day(p.from), lte: day(p.to) } }] } },
      select: { gstRate: true, taxableValue: true, cgstAmount: true, sgstAmount: true, igstAmount: true, invoice: { select: { gstType: true } } },
    });
    const m = new Map<string, { rate: string; taxable: number; cgst: number; sgst: number; igst: number }>();
    for (const i of items) {
      const rate = i.invoice.gstType === "NONE" ? "No GST" : `${Number(i.gstRate.toString())}%`;
      const r = m.get(rate) ?? { rate, taxable: 0, cgst: 0, sgst: 0, igst: 0 };
      r.taxable += toPaise(i.taxableValue);
      r.cgst += toPaise(i.cgstAmount);
      r.sgst += toPaise(i.sgstAmount);
      r.igst += toPaise(i.igstAmount);
      m.set(rate, r);
    }
    const rows = [...m.values()].sort((a, b) => a.rate.localeCompare(b.rate));
    const totals = rows.reduce((t, r) => ({ taxable: t.taxable + r.taxable, cgst: t.cgst + r.cgst, sgst: t.sgst + r.sgst, igst: t.igst + r.igst }), { taxable: 0, cgst: 0, sgst: 0, igst: 0 });
    return { period: p, rows, totals };
  });
}

/** Expenses by category and net = collections − refunds − expenses. */
export async function getExpenseReport(ctx: TenantContext, f: ReportFilters, now: Date) {
  requirePermission(ctx, "reports:view");
  const p = resolvePeriod(f, now);
  const collections = can(ctx, "payments:read") ? await getCollectionsReport(ctx, f, now) : null;
  return withTenant(ctx.agencyId, async (tx) => {
    await requireAdvanced(tx, ctx);
    const where: Prisma.ExpenseWhereInput = { agencyId: ctx.agencyId, deletedAt: null, spentOn: { gte: day(p.from), lte: day(p.to) }, ...(scopeBranch(ctx, f.branchId) as Prisma.ExpenseWhereInput) };
    const grouped = await tx.expense.groupBy({ by: ["category"], where, _sum: { amount: true } });
    const rows = grouped.map((g) => ({ category: g.category, amount: toPaise(g._sum.amount ?? 0) })).sort((a, b) => b.amount - a.amount);
    const total = rows.reduce((s, r) => s + r.amount, 0);
    return { period: p, rows, total, net: collections ? collections.totals.net - total : null };
  });
}

// -----------------------------------------------------------------------------
// Dashboard
// -----------------------------------------------------------------------------

/** Finance KPIs and the last 6 months of net collections (for the dashboard chart). */
export async function getFinanceDashboard(ctx: TenantContext, now: Date) {
  if (!can(ctx, "payments:read")) return null;
  const today = new Date(now.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
  const start = new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 6, 1)).toISOString().slice(0, 10);
  const collections = await getCollectionsReport(ctx, { from: start, to: today }, now);
  const outstanding = await getOutstandingReport(ctx, {}, now);
  const months: { month: string; net: number }[] = [];
  for (let i = 5; i >= 0; i--) {
    const d = new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 1 - i, 1));
    const key = d.toISOString().slice(0, 7);
    months.push({ month: key, net: collections.months.find((m) => m.month === key)?.net ?? 0 });
  }
  return {
    collectedThisMonth: months.at(-1)!.net,
    outstanding: outstanding.total,
    overdue: outstanding.overdue,
    overdueCount: outstanding.overdueCount,
    months,
    fiscalYear: fiscalYearOf(now),
  };
}

/** For CSV export (Pro): rows of a report as plain strings. */
export function toCsv(header: string[], rows: (string | number)[][]): string {
  const esc = (v: string | number) => {
    const s = String(v);
    // Neutralise spreadsheet formulas and quote when needed.
    const safe = /^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s) ? `'${s}` : s;
    return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  return [header, ...rows].map((r) => r.map(esc).join(",")).join("\r\n");
}

export { fromPaise };
