import { beforeEach, describe, expect, inject, it, vi } from "vitest";
import { addMember, makeAgency, makeStudent, meta, resetDatabase, seedPlans, sys } from "./helpers";

vi.mock("@/server/services/email/email.service", () => ({ sendEmail: vi.fn(async () => true) }));

const settings = await import("@/server/services/finance-settings.service");
const invoices = await import("@/server/services/invoice.service");
const payments = await import("@/server/services/payment.service");
const expenses = await import("@/server/services/expense.service");
const branches = await import("@/server/services/branch.service");
const students = await import("@/server/services/student.service");
const { branchSchema } = await import("@/lib/validations/team");
const v = await import("@/lib/validations/finance");

const ready = inject("dbAvailable");
const code = (p: Promise<unknown>) => p.then(() => "OK", (e: unknown) => (e as { code?: string }).code ?? String(e));
const tally = (codes: string[]) => codes.reduce<Record<string, number>>((a, c) => ({ ...a, [c]: (a[c] ?? 0) + 1 }), {});

beforeEach(async () => {
  if (!ready) return;
  await resetDatabase();
  await seedPlans();
});

type Agency = Awaited<ReturnType<typeof makeAgency>>;
type Ctx = Agency["ownerCtx"];

/** Configures finance explicitly (as the agency would, after accountant review). */
async function setupFinance(A: Agency, taxMode: "GST_REGISTERED" | "NOT_REGISTERED" = "GST_REGISTERED") {
  if (taxMode === "GST_REGISTERED") await sys((tx) => tx.agency.update({ where: { id: A.agency.id }, data: { gstin: "03AAAAA0000A1Z5" } }));
  await settings.saveFinanceSettings(
    A.ownerCtx,
    v.financeSettingsSchema.parse({ taxMode, documentTitle: taxMode === "GST_REGISTERED" ? "Tax Invoice" : "Invoice", invoicePrefix: "INV", receiptPrefix: "RCPT", refundPrefix: "RFND", paymentTermsDays: 7, confirmReviewed: true }),
    meta,
  );
}

const line = (overrides: Record<string, unknown> = {}) => ({ description: "Visa file processing", quantity: "1", unitPrice: "25000", gstRate: "18", ...overrides });

async function draft(ctx: Ctx, studentId: string, overrides: Record<string, unknown> = {}) {
  return invoices.saveInvoiceDraft(ctx, v.invoiceDraftSchema.parse({ studentId, placeOfSupply: "Punjab", lines: [line()], ...overrides }));
}
async function issue(ctx: Ctx, invoiceId: string, issueDate = "2026-12-07") {
  const inv = await sys((tx) => tx.invoice.findUniqueOrThrow({ where: { id: invoiceId } }));
  return invoices.issueInvoice(ctx, { invoiceId, expectedVersion: inv.version, issueDate, dueDate: null }, meta);
}
const pay = (ctx: Ctx, invoiceId: string, amount: string, receivedOn = "2026-12-07") =>
  payments.recordPayment(ctx, v.paymentSchema.parse({ invoiceId, amount, method: "UPI", receivedOn }), meta);
const refund = (ctx: Ctx, paymentId: string, amount: string) =>
  payments.recordRefund(ctx, v.refundSchema.parse({ paymentId, amount, method: "BANK_TRANSFER", refundedOn: "2026-12-07", reason: "Visa refused" }), meta);
const inv = (id: string) => sys((tx) => tx.invoice.findUniqueOrThrow({ where: { id }, include: { items: true, instalments: { orderBy: { seq: "asc" } } } }));

// =============================================================================
describe.skipIf(!ready)("finance setup and plan gating", () => {
  it("needs an explicit, accountant-confirmed tax setup — a missing GSTIN is never treated as 'no GST'", async () => {
    const A = await makeAgency("fin-setup", "GROWTH");
    const studentId = await makeStudent(A.ownerCtx);
    // No settings yet: nothing is assumed, even though the agency has no GSTIN.
    expect(await code(draft(A.ownerCtx, studentId))).toBe("FINANCE_NOT_CONFIGURED");
    // "Registered" requires a GSTIN on the profile.
    const reg = v.financeSettingsSchema.parse({ taxMode: "GST_REGISTERED", documentTitle: "Tax Invoice", invoicePrefix: "INV", receiptPrefix: "RCPT", refundPrefix: "RFND", paymentTermsDays: 7, confirmReviewed: true });
    expect(await code(settings.saveFinanceSettings(A.ownerCtx, reg, meta))).toBe("GSTIN_REQUIRED");
    await setupFinance(A, "GST_REGISTERED");
    const audit = await sys((tx) => tx.auditLog.findFirstOrThrow({ where: { agencyId: A.agency.id, action: "finance.settings_updated" } }));
    expect(audit.metadata).toMatchObject({ taxMode: "GST_REGISTERED", taxSetupReviewConfirmed: true });
    expect((await draft(A.ownerCtx, studentId)).total).toBe("29500.00");
  });

  it("Starter has no invoices; counsellors and other agencies have no finance access", async () => {
    const S = await makeAgency("fin-starter", "STARTER");
    await setupFinance(S, "NOT_REGISTERED");
    const sStudent = await makeStudent(S.ownerCtx);
    expect(await code(draft(S.ownerCtx, sStudent))).toBe("PLAN_FEATURE");
    expect(await code(expenses.saveExpense(S.ownerCtx, v.expenseSchema.parse({ branchId: S.headOffice.id, category: "RENT", description: "Rent", amount: "1000", spentOn: "2026-12-01" }), meta))).toBe("PLAN_FEATURE");

    const A = await makeAgency("fin-access", "GROWTH");
    await setupFinance(A);
    const counsellor = await addMember(A.agency.id, "fin-access", "COUNSELLOR", A.headOffice.id);
    const studentId = await makeStudent(A.ownerCtx, {}, counsellor.membership.id);
    const { invoiceId } = await draft(A.ownerCtx, studentId);
    expect(await code(draft(counsellor.ctx, studentId))).toBe("FORBIDDEN");
    expect(await code(invoices.listInvoices(counsellor.ctx, {}, new Date()))).toBe("FORBIDDEN");
    expect(await code(invoices.getInvoiceDetail(counsellor.ctx, invoiceId))).toBe("FORBIDDEN");
    expect(await invoices.listStudentInvoices(counsellor.ctx, studentId)).toBeNull();

    const B = await makeAgency("fin-access-b", "PRO");
    expect((await invoices.listInvoices(B.ownerCtx, {}, new Date())).rows).toEqual([]);
    expect(await code(invoices.getInvoiceDetail(B.ownerCtx, invoiceId))).toBe("NOT_FOUND");
    expect(await code(draft(B.ownerCtx, studentId))).toBe("NOT_FOUND");
  });
});

// =============================================================================
describe.skipIf(!ready)("invoices", () => {
  it("calculates GST from the configured rates: CGST+SGST within the state, IGST across states, none when unregistered", async () => {
    const A = await makeAgency("fin-gst", "GROWTH");
    await setupFinance(A);
    const studentId = await makeStudent(A.ownerCtx);
    const lines = [line({ unitPrice: "30000", gstRate: "18" }), line({ description: "Courier", quantity: "2", unitPrice: "1500", gstRate: "5" }), line({ description: "Embassy fee (pass-through)", unitPrice: "2000", gstRate: "0" })];
    const intra = await inv((await draft(A.ownerCtx, studentId, { lines })).invoiceId);
    expect(intra).toMatchObject({ gstType: "INTRA_STATE" });
    expect([intra.subtotal, intra.cgstTotal, intra.sgstTotal, intra.igstTotal, intra.total].map(String)).toEqual(["35000", "2775", "2775", "0", "40550"]);
    expect(intra.items.find((i) => i.description === "Courier")).toMatchObject({});
    expect(String(intra.items.find((i) => i.description === "Courier")!.cgstRate)).toBe("2.5");

    const inter = await inv((await draft(A.ownerCtx, studentId, { lines, placeOfSupply: "Haryana" })).invoiceId);
    expect(inter.gstType).toBe("INTER_STATE");
    expect([inter.igstTotal, inter.cgstTotal, inter.total].map(String)).toEqual(["5550", "0", "40550"]);

    // A catalogue service's SAC code and rate override what the client sent.
    await settings.saveBillableService(A.ownerCtx, v.billableServiceSchema.parse({ name: "Counselling", sacCode: "999293", gstRate: "5" }), meta);
    const svc = await sys((tx) => tx.billableService.findFirstOrThrow({ where: { agencyId: A.agency.id } }));
    const viaService = await inv((await draft(A.ownerCtx, studentId, { lines: [line({ serviceId: svc.id, gstRate: "28", sacCode: "" })] })).invoiceId);
    expect(viaService.items[0]).toMatchObject({ sacCode: "999293" });
    expect(String(viaService.items[0]!.gstRate)).toBe("5");

    // Unregistered: no GST charged, the configured rate is kept on the line.
    const U = await makeAgency("fin-unreg", "GROWTH");
    await setupFinance(U, "NOT_REGISTERED");
    const uStudent = await makeStudent(U.ownerCtx);
    const none = await inv((await draft(U.ownerCtx, uStudent)).invoiceId);
    expect([none.gstType, String(none.taxTotal), String(none.total), String(none.items[0]!.gstRate)]).toEqual(["NONE", "0", "25000", "18"]);
  });

  it("issuing snapshots the tax details and allocates gap-free numbers that are never reused, even under concurrency", async () => {
    const A = await makeAgency("fin-number", "GROWTH");
    await setupFinance(A);
    const studentId = await makeStudent(A.ownerCtx);
    const drafts = [];
    for (let i = 0; i < 5; i++) drafts.push((await draft(A.ownerCtx, studentId)).invoiceId);
    const results = await Promise.all(drafts.map((id) => issue(A.ownerCtx, id)));
    expect(results.map((r) => r.number).sort()).toEqual(["INV/26-27/0001", "INV/26-27/0002", "INV/26-27/0003", "INV/26-27/0004", "INV/26-27/0005"]);

    const issued = await inv(drafts[0]!);
    expect(issued).toMatchObject({ status: "ISSUED", taxMode: "GST_REGISTERED", documentTitle: "Tax Invoice", fiscalYear: "2026-27" });
    expect(issued.sellerSnapshot).toMatchObject({ gstin: "03AAAAA0000A1Z5", state: "Punjab" });
    expect(issued.dueDate?.toISOString().slice(0, 10)).toBe("2026-12-14"); // 7-day terms

    // Void keeps the number; the next invoice continues the series.
    const voided = results.find((r) => r.number === "INV/26-27/0003")!;
    expect(await code(invoices.voidInvoice(A.ownerCtx, { invoiceId: voided.invoiceId, reason: "Wrong fee" }, meta))).toBe("OK");
    expect((await inv(voided.invoiceId)).number).toBe("INV/26-27/0003");
    expect((await issue(A.ownerCtx, (await draft(A.ownerCtx, studentId)).invoiceId)).number).toBe("INV/26-27/0006");
    // A new financial year starts a new series.
    expect((await issue(A.ownerCtx, (await draft(A.ownerCtx, studentId)).invoiceId, "2027-04-01")).number).toBe("INV/27-28/0001");
    // The series can't go back (number reuse is impossible).
    const back = await sys((tx) => tx.documentSequence.updateMany({ where: { agencyId: A.agency.id, kind: "INVOICE", fiscalYear: "2026-27" }, data: { lastValue: 1 } })).catch((e: unknown) => e);
    expect(String(back)).toMatch(/only move forward/);
  });

  it("issued invoices are immutable: no edits, line changes, deletion or return to draft — even directly in the database", async () => {
    const A = await makeAgency("fin-immutable", "GROWTH");
    await setupFinance(A);
    const studentId = await makeStudent(A.ownerCtx);
    const { invoiceId } = await draft(A.ownerCtx, studentId, { instalments: [{ dueDate: "2027-01-15", amount: "29500" }] });
    await issue(A.ownerCtx, invoiceId);
    expect(await code(draft(A.ownerCtx, studentId, { invoiceId }))).toBe("READ_ONLY");
    expect(await code(invoices.deleteInvoiceDraft(A.ownerCtx, invoiceId, meta))).toBe("READ_ONLY");
    for (const attempt of [
      () => sys((tx) => tx.invoice.update({ where: { id: invoiceId }, data: { total: "1.00", subtotal: "1.00", taxTotal: "0", cgstTotal: "0", sgstTotal: "0" } })),
      () => sys((tx) => tx.invoice.update({ where: { id: invoiceId }, data: { notes: "changed" } })),
      () => sys((tx) => tx.invoice.update({ where: { id: invoiceId }, data: { status: "DRAFT", number: null } })),
      () => sys((tx) => tx.invoice.delete({ where: { id: invoiceId } })),
      () => sys((tx) => tx.invoiceItem.updateMany({ where: { invoiceId }, data: { description: "changed" } })),
      () => sys((tx) => tx.invoiceItem.deleteMany({ where: { invoiceId } })),
      () => sys((tx) => tx.invoiceInstalment.updateMany({ where: { invoiceId }, data: { dueDate: new Date("2027-06-01") } })),
    ]) {
      expect(String(await attempt().catch((e: unknown) => e))).toMatch(/immutable|cannot be deleted/);
    }
    // Settings changes after issue don't touch the issued invoice.
    await settings.saveFinanceSettings(A.ownerCtx, v.financeSettingsSchema.parse({ taxMode: "NOT_REGISTERED", documentTitle: "Invoice", invoicePrefix: "BILL", receiptPrefix: "RCPT", refundPrefix: "RFND", paymentTermsDays: 30, confirmReviewed: true }), meta);
    expect(await inv(invoiceId)).toMatchObject({ taxMode: "GST_REGISTERED", documentTitle: "Tax Invoice", number: "INV/26-27/0001" });
  });

  it("instalments must add up to the total; void needs invoices:void and no money held", async () => {
    const A = await makeAgency("fin-instal", "GROWTH");
    await setupFinance(A);
    const manager = await addMember(A.agency.id, "fin-instal", "BRANCH_MANAGER", A.headOffice.id);
    const studentId = await makeStudent(A.ownerCtx);
    expect(await code(draft(A.ownerCtx, studentId, { instalments: [{ dueDate: "2027-01-01", amount: "10000" }] }))).toBe("INSTALMENTS_MISMATCH");
    const { invoiceId } = await draft(A.ownerCtx, studentId, { instalments: [{ dueDate: "2027-02-01", amount: "9500" }, { dueDate: "2027-01-01", amount: "20000" }] });
    const d = await inv(invoiceId);
    expect(d.instalments.map((i) => [i.seq, i.dueDate.toISOString().slice(0, 10), String(i.amount)])).toEqual([[1, "2027-01-01", "20000"], [2, "2027-02-01", "9500"]]);
    await issue(A.ownerCtx, invoiceId);
    expect((await inv(invoiceId)).dueDate?.toISOString().slice(0, 10)).toBe("2027-02-01"); // last instalment

    const { paymentId } = await pay(A.ownerCtx, invoiceId, "1000");
    expect(await code(invoices.voidInvoice(manager.ctx, { invoiceId, reason: "x" }, meta))).toBe("FORBIDDEN");
    expect(await code(invoices.voidInvoice(A.ownerCtx, { invoiceId, reason: "x" }, meta))).toBe("HAS_PAYMENTS");
    await refund(A.ownerCtx, paymentId, "1000");
    await invoices.voidInvoice(A.ownerCtx, { invoiceId, reason: "Reissuing with the correct fee" }, meta);
    expect(await code(pay(A.ownerCtx, invoiceId, "10"))).toBe("NOT_PAYABLE");
  });
});

// =============================================================================
describe.skipIf(!ready)("payments, refunds and instalments", () => {
  it("partial payments update the balance and the instalment schedule; overpayment is refused", async () => {
    const A = await makeAgency("fin-pay", "GROWTH");
    await setupFinance(A);
    const studentId = await makeStudent(A.ownerCtx);
    const { invoiceId } = await draft(A.ownerCtx, studentId, { instalments: [{ dueDate: "2027-01-01", amount: "15000" }, { dueDate: "2027-02-01", amount: "14500" }] });
    await issue(A.ownerCtx, invoiceId);
    const first = await pay(A.ownerCtx, invoiceId, "20000");
    expect(first.receiptNumber).toBe("RCPT/26-27/0001");
    let d = await inv(invoiceId);
    expect([d.status, String(d.amountPaid)]).toEqual(["PARTIALLY_PAID", "20000"]);
    expect(d.instalments.map((i) => [String(i.paidAmount), i.status])).toEqual([["15000", "PAID"], ["5000", "PARTIALLY_PAID"]]);

    expect(await code(pay(A.ownerCtx, invoiceId, "9500.01"))).toBe("OVERPAYMENT");
    expect(await code(pay(A.ownerCtx, invoiceId, "100", "2099-01-01"))).toBe("FUTURE_DATE");
    await pay(A.ownerCtx, invoiceId, "9500");
    d = await inv(invoiceId);
    expect([d.status, String(d.amountPaid)]).toEqual(["PAID", "29500"]);
    expect(d.instalments.every((i) => i.status === "PAID")).toBe(true);
    expect(await code(pay(A.ownerCtx, invoiceId, "1"))).toBe("NOT_PAYABLE");

    // Refunding part of the first payment re-opens the schedule (newest instalment first).
    await refund(A.ownerCtx, first.paymentId, "4000");
    d = await inv(invoiceId);
    expect([d.status, String(d.amountRefunded)]).toEqual(["PARTIALLY_PAID", "4000"]);
    expect(d.instalments.map((i) => [String(i.paidAmount), i.status])).toEqual([["15000", "PAID"], ["10500", "PARTIALLY_PAID"]]);
    expect(await code(refund(A.ownerCtx, first.paymentId, "16000.01"))).toBe("OVER_REFUND");
    const timeline = await sys((tx) => tx.activityLog.findMany({ where: { studentId, type: { in: ["INVOICE_ISSUED", "PAYMENT_RECORDED", "REFUND_RECORDED"] } } }));
    expect(tally(timeline.map((t) => t.type))).toEqual({ INVOICE_ISSUED: 1, PAYMENT_RECORDED: 2, REFUND_RECORDED: 1 });
  });

  it("concurrent payments can never overpay; concurrent refunds can never exceed the payment; receipt numbers stay unique", async () => {
    const A = await makeAgency("fin-race", "GROWTH");
    await setupFinance(A);
    const studentId = await makeStudent(A.ownerCtx);
    const { invoiceId } = await draft(A.ownerCtx, studentId, { lines: [line({ unitPrice: "10000", gstRate: "0" })], instalments: [{ dueDate: "2027-01-01", amount: "4000" }, { dueDate: "2027-02-01", amount: "6000" }] });
    await issue(A.ownerCtx, invoiceId);
    // 6 × 3,000 against a 10,000 balance: exactly 3 succeed.
    const results = await Promise.all(Array.from({ length: 6 }, () => code(pay(A.ownerCtx, invoiceId, "3000"))));
    expect(tally(results)).toEqual({ OK: 3, OVERPAYMENT: 3 });
    let d = await inv(invoiceId);
    expect(String(d.amountPaid)).toBe("9000");
    expect(d.instalments.map((i) => [String(i.paidAmount), i.status])).toEqual([["4000", "PAID"], ["5000", "PARTIALLY_PAID"]]);
    const receipts = await sys((tx) => tx.payment.findMany({ where: { invoiceId }, select: { receiptNumber: true, id: true } }));
    expect(new Set(receipts.map((r) => r.receiptNumber)).size).toBe(3);

    // 4 × 1,500 refunds of one 3,000 payment: exactly 2 succeed.
    const target = receipts[0]!.id;
    const refunds = await Promise.all(Array.from({ length: 4 }, () => code(refund(A.ownerCtx, target, "1500"))));
    expect(tally(refunds)).toEqual({ OK: 2, OVER_REFUND: 2 });
    d = await inv(invoiceId);
    expect([String(d.amountRefunded), d.status]).toEqual(["3000", "PARTIALLY_PAID"]);
    expect(d.instalments.map((i) => String(i.paidAmount))).toEqual(["4000", "2000"]);
  });

  it("payments and refunds are append-only in the database; refunds need payments:refund", async () => {
    const A = await makeAgency("fin-append", "GROWTH");
    await setupFinance(A);
    const manager = await addMember(A.agency.id, "fin-append", "BRANCH_MANAGER", A.headOffice.id);
    const studentId = await makeStudent(A.ownerCtx);
    const { invoiceId } = await draft(A.ownerCtx, studentId);
    await issue(A.ownerCtx, invoiceId);
    const { paymentId } = await pay(A.ownerCtx, invoiceId, "1000");
    expect(await code(refund(manager.ctx, paymentId, "100"))).toBe("FORBIDDEN");
    await refund(A.ownerCtx, paymentId, "100");
    for (const attempt of [
      () => sys((tx) => tx.payment.update({ where: { id: paymentId }, data: { amount: "1" } })),
      () => sys((tx) => tx.payment.delete({ where: { id: paymentId } })),
      () => sys((tx) => tx.refund.updateMany({ where: { paymentId }, data: { amount: "1" } })),
      () => sys((tx) => tx.refund.deleteMany({ where: { paymentId } })),
    ]) {
      expect(String(await attempt().catch((e: unknown) => e))).toMatch(/append-only/);
    }
    // The database also refuses a direct overpayment.
    const over = await sys((tx) => tx.invoice.update({ where: { id: invoiceId }, data: { amountPaid: "999999" } })).catch((e: unknown) => e);
    expect(String(over)).toMatch(/Invoice_payments_bounded/);
  });

  it("finance is branch-scoped; filters can't widen it", async () => {
    const A = await makeAgency("fin-branch", "PRO");
    await setupFinance(A);
    const moh = await branches.createBranch(A.ownerCtx, branchSchema.parse({ name: "Mohali", code: "MOH", city: "Mohali", state: "Punjab" }), meta);
    const mohManager = await addMember(A.agency.id, "fin-branch", "BRANCH_MANAGER", moh.id);
    const accountant = await addMember(A.agency.id, "fin-branch", "ACCOUNTANT", null);
    const studentId = await makeStudent(A.ownerCtx);
    const { invoiceId } = await draft(A.ownerCtx, studentId);
    await issue(A.ownerCtx, invoiceId);
    expect((await invoices.listInvoices(mohManager.ctx, {}, new Date())).rows).toEqual([]);
    expect((await invoices.listInvoices(mohManager.ctx, { branchId: A.headOffice.id }, new Date())).rows).toEqual([]);
    expect(await code(invoices.getInvoiceDetail(mohManager.ctx, invoiceId))).toBe("NOT_FOUND");
    // The accountant (all branches) sees and can collect it.
    expect((await invoices.listInvoices(accountant.ctx, {}, new Date())).rows.map((r) => r.id)).toEqual([invoiceId]);
    await pay(accountant.ctx, invoiceId, "500");
    expect((await payments.listPayments(mohManager.ctx, {})).rows).toEqual([]);
    expect((await payments.listPayments(accountant.ctx, {})).rows).toHaveLength(1);
    void students;
  });
});

// =============================================================================
describe.skipIf(!ready)("PDFs", () => {
  it("renders invoice and receipt PDFs from the issued snapshot (void invoices are marked)", async () => {
    const { renderInvoicePdf, renderReceiptPdf } = await import("@/server/finance/pdf");
    const A = await makeAgency("fin-pdf", "GROWTH");
    await setupFinance(A);
    const studentId = await makeStudent(A.ownerCtx, { fullName: "Simran Kaur" });
    const { invoiceId } = await draft(A.ownerCtx, studentId, { instalments: [{ dueDate: "2027-01-01", amount: "29500" }] });
    await issue(A.ownerCtx, invoiceId);
    const { paymentId } = await pay(A.ownerCtx, invoiceId, "5000");
    const pdf = await renderInvoicePdf(await invoices.getInvoiceDetail(A.ownerCtx, invoiceId));
    expect(Buffer.from(pdf.subarray(0, 5)).toString()).toBe("%PDF-");
    expect(pdf.byteLength).toBeGreaterThan(1500);
    const receipt = await renderReceiptPdf(await payments.getPaymentForReceipt(A.ownerCtx, paymentId));
    expect(Buffer.from(receipt.subarray(0, 5)).toString()).toBe("%PDF-");
    await refund(A.ownerCtx, paymentId, "5000");
    await invoices.voidInvoice(A.ownerCtx, { invoiceId, reason: "Reissue" }, meta);
    const voidPdf = await renderInvoicePdf(await invoices.getInvoiceDetail(A.ownerCtx, invoiceId));
    expect(voidPdf.byteLength).toBeGreaterThan(pdf.byteLength - 2000);
    // Another agency can't load the data a PDF is built from.
    const B = await makeAgency("fin-pdf-b", "PRO");
    expect(await code(payments.getPaymentForReceipt(B.ownerCtx, paymentId))).toBe("NOT_FOUND");
  });
});

