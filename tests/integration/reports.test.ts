import { beforeEach, describe, expect, inject, it, vi } from "vitest";
import { addMember, makeAgency, makeLead, makeStudent, meta, resetDatabase, seedPlans, sys } from "./helpers";

vi.mock("@/server/services/email/email.service", () => ({ sendEmail: vi.fn(async () => true) }));

const reports = await import("@/server/services/report.service");
const settings = await import("@/server/services/finance-settings.service");
const invoices = await import("@/server/services/invoice.service");
const payments = await import("@/server/services/payment.service");
const expenses = await import("@/server/services/expense.service");
const v = await import("@/lib/validations/finance");

const ready = inject("dbAvailable");
const code = (p: Promise<unknown>) => p.then(() => "OK", (e: unknown) => (e as { code?: string }).code ?? String(e));

beforeEach(async () => {
  if (!ready) return;
  await resetDatabase();
  await seedPlans();
});

type Agency = Awaited<ReturnType<typeof makeAgency>>;
const NOW = new Date("2026-12-20T06:00:00Z");
const DEC = { from: "2026-12-01", to: "2026-12-31" };

async function billAndCollect(A: Agency) {
  await sys((tx) => tx.agency.update({ where: { id: A.agency.id }, data: { gstin: "03AAAAA0000A1Z5" } }));
  await settings.saveFinanceSettings(A.ownerCtx, v.financeSettingsSchema.parse({ taxMode: "GST_REGISTERED", documentTitle: "Tax Invoice", invoicePrefix: "INV", receiptPrefix: "RCPT", refundPrefix: "RFND", paymentTermsDays: 7, confirmReviewed: true }), meta);
  const studentId = await makeStudent(A.ownerCtx);
  const ids: string[] = [];
  for (const [pos, price, rate] of [["Punjab", "10000", "18"], ["Haryana", "20000", "18"], ["Punjab", "5000", "5"]] as const) {
    const { invoiceId } = await invoices.saveInvoiceDraft(A.ownerCtx, v.invoiceDraftSchema.parse({ studentId, placeOfSupply: pos, lines: [{ description: "Fee", quantity: "1", unitPrice: price, gstRate: rate }] }));
    const inv = await sys((tx) => tx.invoice.findUniqueOrThrow({ where: { id: invoiceId } }));
    await invoices.issueInvoice(A.ownerCtx, { invoiceId, expectedVersion: inv.version, issueDate: "2026-12-05", dueDate: "2026-12-10" }, meta);
    ids.push(invoiceId);
  }
  const p1 = await payments.recordPayment(A.ownerCtx, v.paymentSchema.parse({ invoiceId: ids[0], amount: "11800", method: "UPI", receivedOn: "2026-12-06" }), meta);
  await payments.recordPayment(A.ownerCtx, v.paymentSchema.parse({ invoiceId: ids[1], amount: "5000", method: "CASH", receivedOn: "2026-11-28" }), meta);
  await payments.recordRefund(A.ownerCtx, v.refundSchema.parse({ paymentId: p1.paymentId, amount: "800", method: "UPI", refundedOn: "2026-12-07", reason: "Discount agreed" }), meta);
  return { studentId, ids };
}

describe.skipIf(!ready)("reports", () => {
  it("collections, outstanding and GST reconcile exactly with the stored records", async () => {
    const A = await makeAgency("rep-recon", "PRO");
    await billAndCollect(A);
    const c = await reports.getCollectionsReport(A.ownerCtx, DEC, NOW);
    expect(c.totals).toEqual({ received: 1_180_000, refunded: 80_000, net: 1_100_000, payments: 1 });
    const nov = await reports.getCollectionsReport(A.ownerCtx, { from: "2026-11-01", to: "2026-12-31" }, NOW);
    expect(nov.months.map((m) => [m.month, m.net])).toEqual([["2026-11", 500_000], ["2026-12", 1_100_000]]);

    // Totals issued: 11,800 + 23,600 + 5,250 = 40,650; net received 16,000 → 24,650 outstanding (all past due on 20 Dec).
    const o = await reports.getOutstandingReport(A.ownerCtx, {}, NOW);
    expect([o.total, o.overdue, o.overdueCount, o.buckets.d1_30]).toEqual([2_465_000, 2_465_000, 3, 2_465_000]);
    const db = await sys((tx) => tx.invoice.findMany({ where: { agencyId: A.agency.id } }));
    const expected = db.reduce((s, i) => s + Math.round(Number(i.total) * 100) - Math.round(Number(i.amountPaid) * 100) + Math.round(Number(i.amountRefunded) * 100), 0);
    expect(o.total).toBe(expected);

    const g = await reports.getGstSummary(A.ownerCtx, DEC, NOW);
    expect(g.rows.map((r) => [r.rate, r.taxable, r.cgst, r.sgst, r.igst])).toEqual([
      ["18%", 3_000_000, 90_000, 90_000, 360_000],
      ["5%", 500_000, 12_500, 12_500, 0],
    ]);
    const b = await reports.getCollectionsBreakdown(A.ownerCtx, DEC, NOW);
    expect(b.byMethod).toEqual([{ name: "UPI", amount: 1_180_000 }]);

    await expenses.saveExpense(A.ownerCtx, v.expenseSchema.parse({ branchId: A.headOffice.id, category: "RENT", description: "Rent", amount: "3000", spentOn: "2026-12-01" }), meta);
    const e = await reports.getExpenseReport(A.ownerCtx, DEC, NOW);
    expect([e.total, e.net]).toEqual([300_000, 800_000]);
  });

  it("lead-source conversion counts only leads created in the period", async () => {
    const A = await makeAgency("rep-leads", "STARTER");
    const sources = await sys((tx) => tx.leadSource.findMany({ where: { agencyId: A.agency.id }, orderBy: { sortOrder: "asc" } }));
    const [walkIn, web] = [sources[0]!, sources[2]!];
    await makeStudent(A.ownerCtx, { sourceId: walkIn.id });
    await makeLead(A.ownerCtx, { sourceId: walkIn.id });
    await makeLead(A.ownerCtx, { sourceId: web.id });
    const r = await reports.getLeadSourceReport(A.ownerCtx, {}, new Date());
    expect(r.rows.find((x) => x.source === walkIn.name)).toMatchObject({ leads: 2, converted: 1, rate: 50 });
    expect(r.totals).toEqual({ leads: 3, converted: 1, rate: 33.3 });
    expect((await reports.getLeadSourceReport(A.ownerCtx, { from: "2020-01-01", to: "2020-12-31" }, new Date())).rows).toEqual([]);
  });

  it("advanced reports need Pro; reports need reports:view; finance figures need payments:read; scope is enforced", async () => {
    const G = await makeAgency("rep-growth", "GROWTH");
    expect(await code(reports.getGstSummary(G.ownerCtx, DEC, NOW))).toBe("PLAN_FEATURE");
    expect(await code(reports.getCollectionsBreakdown(G.ownerCtx, DEC, NOW))).toBe("PLAN_FEATURE");
    expect(await code(reports.getExpenseReport(G.ownerCtx, DEC, NOW))).toBe("PLAN_FEATURE");
    expect((await reports.getReportAccess(G.ownerCtx)).advanced).toBe(false);
    expect(await code(reports.getCollectionsReport(G.ownerCtx, DEC, NOW))).toBe("OK"); // basic on every plan

    const A = await makeAgency("rep-scope", "PRO");
    await billAndCollect(A);
    const counsellor = await addMember(A.agency.id, "rep-scope", "COUNSELLOR", A.headOffice.id);
    expect(await code(reports.getLeadSourceReport(counsellor.ctx, {}, NOW))).toBe("FORBIDDEN");
    expect(await code(reports.getCollectionsReport(counsellor.ctx, DEC, NOW))).toBe("FORBIDDEN");
    expect(await reports.getFinanceDashboard(counsellor.ctx, NOW)).toBeNull();
    const B = await makeAgency("rep-scope-b", "PRO");
    expect((await reports.getCollectionsReport(B.ownerCtx, DEC, NOW)).totals.net).toBe(0);
    // Naming another agency's branch yields nothing: every query is also bound to the caller's agency.
    expect((await reports.getCollectionsReport(B.ownerCtx, { ...DEC, branchId: A.headOffice.id }, NOW)).totals.net).toBe(0);
    expect((await reports.getOutstandingReport(B.ownerCtx, { branchId: A.headOffice.id }, NOW)).rows).toEqual([]);

    const dash = await reports.getFinanceDashboard(A.ownerCtx, NOW);
    expect(dash?.months).toHaveLength(6);
    expect(dash?.collectedThisMonth).toBe(1_100_000);
  });

  it("CSV export neutralises spreadsheet formulas", () => {
    const csv = reports.toCsv(["Source", "Amount"], [["=HYPERLINK(\"x\")", "-12.50"], ["Walk-in, Mohali", "@SUM(A1)"]]);
    expect(csv).toBe('Source,Amount\r\n"\'=HYPERLINK(""x"")",-12.50\r\n"Walk-in, Mohali",\'@SUM(A1)');
  });
});
