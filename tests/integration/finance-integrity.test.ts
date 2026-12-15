import { beforeEach, describe, expect, inject, it, vi } from "vitest";
import { prisma } from "@/lib/prisma";
import { addMember, makeAgency, makeLead, makeStudent, meta, resetDatabase, seedPlans, sys } from "./helpers";

vi.mock("@/server/services/email/email.service", () => ({ sendEmail: vi.fn(async () => true) }));

/*
 * Database-level integrity of the Phase 5 tables: these tests bypass the
 * services (RLS system mode) to prove the DATABASE refuses invalid states.
 */

const { withTenant } = await import("@/server/db/scoped");
const settings = await import("@/server/services/finance-settings.service");
const invoices = await import("@/server/services/invoice.service");
const payments = await import("@/server/services/payment.service");
const expenses = await import("@/server/services/expense.service");
const tasks = await import("@/server/services/task.service");
const branches = await import("@/server/services/branch.service");
const apps = await import("@/server/services/application.service");
const { branchSchema } = await import("@/lib/validations/team");
const { taskSchema } = await import("@/lib/validations/tasks");
const { applicationCreateSchema } = await import("@/lib/validations/applications");
const v = await import("@/lib/validations/finance");

const ready = inject("dbAvailable");
const fails = (p: Promise<unknown>) => p.then(() => "OK", (e: unknown) => String(e instanceof Error ? e.message : e));

beforeEach(async () => {
  if (!ready) return;
  await resetDatabase();
  await seedPlans();
});

const TABLES = ["Task", "FinanceSettings", "BillableService", "DocumentSequence", "Invoice", "InvoiceItem", "InvoiceInstalment", "Payment", "Refund", "Expense"] as const;
type Agency = Awaited<ReturnType<typeof makeAgency>>;

async function setupFinance(A: Agency) {
  await sys((tx) => tx.agency.update({ where: { id: A.agency.id }, data: { gstin: "03AAAAA0000A1Z5" } }));
  await settings.saveFinanceSettings(A.ownerCtx, v.financeSettingsSchema.parse({ taxMode: "GST_REGISTERED", documentTitle: "Tax Invoice", invoicePrefix: "INV", receiptPrefix: "RCPT", refundPrefix: "RFND", paymentTermsDays: 7, confirmReviewed: true }), meta);
}

/** Issued invoice of 29,500 (25,000 + 18% intra-state) with two instalments and one 12,000 payment. */
async function issuedInvoice(A: Agency) {
  const studentId = await makeStudent(A.ownerCtx);
  const { invoiceId } = await invoices.saveInvoiceDraft(
    A.ownerCtx,
    v.invoiceDraftSchema.parse({ studentId, placeOfSupply: "Punjab", lines: [{ description: "Fee", quantity: "1", unitPrice: "25000", gstRate: "18" }], instalments: [{ dueDate: "2027-01-01", amount: "10000" }, { dueDate: "2027-02-01", amount: "19500" }] }),
  );
  const draft = await sys((tx) => tx.invoice.findUniqueOrThrow({ where: { id: invoiceId } }));
  await invoices.issueInvoice(A.ownerCtx, { invoiceId, expectedVersion: draft.version, issueDate: "2026-12-10", dueDate: null }, meta);
  const { paymentId } = await payments.recordPayment(A.ownerCtx, v.paymentSchema.parse({ invoiceId, amount: "12000", method: "UPI", receivedOn: "2026-12-11" }), meta);
  return { studentId, invoiceId, paymentId };
}

// =============================================================================
describe.skipIf(!ready)("relationships", () => {
  it("every foreign key from a Phase 5 table to tenant data includes agencyId on both sides", async () => {
    const fks = await prisma.$queryRaw<{ tbl: string; cols: string; ref: string; refcols: string }[]>`
      SELECT conrelid::regclass::text AS tbl,
        (SELECT string_agg(a.attname, ',') FROM unnest(conkey) k(n) JOIN pg_attribute a ON a.attrelid = conrelid AND a.attnum = k.n) AS cols,
        confrelid::regclass::text AS ref,
        (SELECT string_agg(a.attname, ',') FROM unnest(confkey) k(n) JOIN pg_attribute a ON a.attrelid = confrelid AND a.attnum = k.n) AS refcols
      FROM pg_constraint WHERE contype = 'f' AND conrelid::regclass::text = ANY(${TABLES.map((t) => `"${t}"`)})`;
    const tenantRefs = fks.filter((f) => !['"User"', '"Agency"'].includes(f.ref));
    expect(tenantRefs.length).toBeGreaterThanOrEqual(15);
    for (const f of tenantRefs) {
      expect(f.cols.split(","), `${f.tbl}(${f.cols}) -> ${f.ref}`).toContain("agencyId");
      expect(f.refcols.split(","), `${f.tbl} -> ${f.ref}(${f.refcols})`).toContain("agencyId");
    }
    // Agency references are the agencyId itself; user references are platform identities.
    for (const f of fks.filter((x) => x.ref === '"Agency"')) expect(f.cols).toBe("agencyId");
  });

  it("tasks: at most one parent, application tasks carry the matching student, branch matches the parent", async () => {
    const A = await makeAgency("int-task", "PRO");
    const moh = await branches.createBranch(A.ownerCtx, branchSchema.parse({ name: "Mohali", code: "MOH", city: "Mohali", state: "Punjab" }), meta);
    const studentId = await makeStudent(A.ownerCtx);
    const other = await makeStudent(A.ownerCtx);
    const leadId = await makeLead(A.ownerCtx);
    const { applicationId } = await apps.createApplication(A.ownerCtx, applicationCreateSchema.parse({ studentId, visaType: "STUDY", country: "Canada" }), meta);
    const base = { agencyId: A.agency.id, title: "x", createdByUserId: A.owner.id };
    const insert = (data: Record<string, unknown>) => fails(sys((tx) => tx.task.create({ data: { ...base, branchId: A.headOffice.id, ...data } as never })));

    expect(await insert({ studentId, leadId })).toMatch(/Task_at_most_one_parent/);
    expect(await insert({ applicationId })).toMatch(/Task_application_needs_student/);
    expect(await insert({ studentId: other, applicationId })).toMatch(/foreign key/i);
    expect(await insert({ studentId, branchId: moh.id })).toMatch(/must match the branch/);
    expect(await insert({ leadId, branchId: moh.id })).toMatch(/must match the branch/);
    expect(await insert({ studentId, applicationId })).toBe("OK");
    expect(await insert({ branchId: moh.id })).toBe("OK"); // standalone task: any branch of the agency
    // Moving an existing linked task to another branch is refused too.
    const t = await tasks.createTask(A.ownerCtx, taskSchema.parse({ title: "Linked", studentId }));
    expect(await fails(sys((tx) => tx.task.update({ where: { id: t.id }, data: { branchId: moh.id } })))).toMatch(/must match the branch/);
  });

  it("invoices belong to their student's branch and their application's student", async () => {
    const A = await makeAgency("int-inv-branch", "PRO");
    const moh = await branches.createBranch(A.ownerCtx, branchSchema.parse({ name: "Mohali", code: "MOH", city: "Mohali", state: "Punjab" }), meta);
    const studentId = await makeStudent(A.ownerCtx);
    const other = await makeStudent(A.ownerCtx);
    const { applicationId } = await apps.createApplication(A.ownerCtx, applicationCreateSchema.parse({ studentId: other, visaType: "STUDY", country: "Canada" }), meta);
    const insert = (data: Record<string, unknown>) => fails(sys((tx) => tx.invoice.create({ data: { agencyId: A.agency.id, branchId: A.headOffice.id, studentId, createdByUserId: A.owner.id, ...data } as never })));
    expect(await insert({ branchId: moh.id })).toMatch(/must match the branch/);
    expect(await insert({ applicationId })).toMatch(/foreign key/i);
    expect(await insert({})).toBe("OK");
  });
});

// =============================================================================
describe.skipIf(!ready)("issued invoices, money and instalments", () => {
  it("money held, status and instalments can't be changed without matching payment/refund records", async () => {
    const A = await makeAgency("int-money", "GROWTH");
    await setupFinance(A);
    const { invoiceId, paymentId } = await issuedInvoice(A);
    const before = await sys((tx) => tx.invoice.findUniqueOrThrow({ where: { id: invoiceId }, include: { instalments: { orderBy: { seq: "asc" } } } }));
    expect([String(before.amountPaid), before.status, before.instalments.map((i) => String(i.paidAmount))]).toEqual(["12000", "PARTIALLY_PAID", ["10000", "2000"]]);

    const attempts: [string, () => Promise<unknown>][] = [
      ["amountPaid alone", () => sys((tx) => tx.invoice.update({ where: { id: invoiceId }, data: { amountPaid: "13000" } }))],
      ["amountRefunded alone", () => sys((tx) => tx.invoice.update({ where: { id: invoiceId }, data: { amountRefunded: "500" } }))],
      ["status without money", () => sys((tx) => tx.invoice.update({ where: { id: invoiceId }, data: { status: "PAID" } }))],
      ["payment without updating the invoice", () => sys((tx) => tx.payment.create({ data: { agencyId: A.agency.id, invoiceId, receiptNumber: "X/1", fiscalYear: "2026-27", amount: "100", method: "CASH", receivedOn: new Date("2026-12-12"), recordedByUserId: A.owner.id } }))],
      ["refund without updating the invoice", () => sys((tx) => tx.refund.create({ data: { agencyId: A.agency.id, invoiceId, paymentId, refundNumber: "X/1", fiscalYear: "2026-27", amount: "100", method: "CASH", refundedOn: new Date("2026-12-12"), reason: "x", recordedByUserId: A.owner.id } }))],
      ["instalment paid amount alone", () => sys((tx) => tx.invoiceInstalment.updateMany({ where: { invoiceId, seq: 2 }, data: { paidAmount: "3000", status: "PARTIALLY_PAID" } }))],
      [
        "instalments paid out of order",
        () =>
          sys(async (tx) => {
            await tx.invoiceInstalment.updateMany({ where: { invoiceId, seq: 1 }, data: { paidAmount: "2000", status: "PARTIALLY_PAID" } });
            await tx.invoiceInstalment.updateMany({ where: { invoiceId, seq: 2 }, data: { paidAmount: "10000", status: "PARTIALLY_PAID" } });
          }),
      ],
    ];
    for (const [label, attempt] of attempts) expect(await fails(attempt()), label).toMatch(/must equal|must match|oldest first/);

    // A consistent manual change (payment + invoice + schedule together) is accepted — the rule is reconciliation, not "never".
    expect(
      await fails(
        sys(async (tx) => {
          await tx.payment.create({ data: { agencyId: A.agency.id, invoiceId, receiptNumber: "M/1", fiscalYear: "2026-27", amount: "500", method: "CASH", receivedOn: new Date("2026-12-12"), recordedByUserId: A.owner.id } });
          await tx.invoice.update({ where: { id: invoiceId }, data: { amountPaid: "12500" } });
          await tx.invoiceInstalment.updateMany({ where: { invoiceId, seq: 2 }, data: { paidAmount: "2500" } });
        }),
      ),
    ).toBe("OK");
  });

  it("issued lines, totals and the schedule are frozen; drafts can't hold payments", async () => {
    const A = await makeAgency("int-frozen", "GROWTH");
    await setupFinance(A);
    const { invoiceId, studentId } = await issuedInvoice(A);
    for (const attempt of [
      () => sys((tx) => tx.invoiceItem.create({ data: { agencyId: A.agency.id, invoiceId, description: "Extra", quantity: "1", unitPrice: "1", taxableValue: "1", gstRate: "0", lineTotal: "1" } })),
      () => sys((tx) => tx.invoiceInstalment.create({ data: { agencyId: A.agency.id, invoiceId, seq: 3, dueDate: new Date("2027-03-01"), amount: "1" } })),
      () => sys((tx) => tx.invoiceInstalment.deleteMany({ where: { invoiceId } })),
      () => sys((tx) => tx.invoice.update({ where: { id: invoiceId }, data: { placeOfSupply: "Haryana" } })),
    ]) {
      expect(await fails(attempt())).toMatch(/immutable/);
    }
    const { invoiceId: draftId } = await invoices.saveInvoiceDraft(A.ownerCtx, v.invoiceDraftSchema.parse({ studentId, placeOfSupply: "Punjab", lines: [{ description: "Fee", quantity: "1", unitPrice: "1000", gstRate: "18" }] }));
    expect(
      await fails(
        sys(async (tx) => {
          await tx.payment.create({ data: { agencyId: A.agency.id, invoiceId: draftId, receiptNumber: "D/1", fiscalYear: "2026-27", amount: "100", method: "CASH", receivedOn: new Date("2026-12-12"), recordedByUserId: A.owner.id } });
          await tx.invoice.update({ where: { id: draftId }, data: { amountPaid: "100" } });
        }),
      ),
    ).toMatch(/Draft invoices cannot hold payments/);
  });

  it("totals reconcile with the lines, including per-component GST rounding", async () => {
    const A = await makeAgency("int-totals", "GROWTH");
    await setupFinance(A);
    const studentId = await makeStudent(A.ownerCtx);
    const lines = [
      { description: "Odd price", quantity: "3", unitPrice: "99.99", gstRate: "18" },
      { description: "Fractional qty", quantity: "2.5", unitPrice: "333.33", gstRate: "5" },
      { description: "Tiny", quantity: "1", unitPrice: "0.05", gstRate: "28" },
      { description: "Exempt", quantity: "1", unitPrice: "2000", gstRate: "0" },
    ];
    for (const placeOfSupply of ["Punjab", "Haryana"]) {
      const { invoiceId } = await invoices.saveInvoiceDraft(A.ownerCtx, v.invoiceDraftSchema.parse({ studentId, placeOfSupply, lines }));
      const inv = await sys((tx) => tx.invoice.findUniqueOrThrow({ where: { id: invoiceId }, include: { items: true } }));
      const p = (x: { toString(): string }) => Math.round(Number(x.toString()) * 100);
      // Independent recomputation of every component from the stored line.
      for (const it of inv.items) {
        const taxable = Math.round(Number(it.quantity) * p(it.unitPrice));
        expect(p(it.taxableValue)).toBe(taxable);
        expect(p(it.cgstAmount)).toBe(Math.round((taxable * Number(it.cgstRate)) / 100));
        expect(p(it.igstAmount)).toBe(Math.round((taxable * Number(it.igstRate)) / 100));
      }
      expect(p(inv.total)).toBe(inv.items.reduce((s, it) => s + p(it.lineTotal), 0));
      expect(p(inv.taxTotal)).toBe(inv.items.reduce((s, it) => s + p(it.taxAmount), 0));
      // The database refuses a draft whose header no longer matches its lines…
      expect(await fails(sys((tx) => tx.invoice.update({ where: { id: invoiceId }, data: { subtotal: "1.00", total: (Number(inv.taxTotal) + 1).toFixed(2) } })))).toMatch(/sum of its lines/);
      // …and a line with mis-rounded GST or inconsistent rates.
      const item = inv.items[0]!;
      expect(await fails(sys((tx) => tx.invoiceItem.update({ where: { id: item.id }, data: { cgstAmount: (Number(item.cgstAmount) + 0.01).toFixed(2), taxAmount: (Number(item.taxAmount) + 0.01).toFixed(2), lineTotal: (Number(item.lineTotal) + 0.01).toFixed(2) } })))).toMatch(/InvoiceItem_gst_rounding|InvoiceItem_amounts/);
      expect(await fails(sys((tx) => tx.invoiceItem.update({ where: { id: item.id }, data: { taxableValue: (Number(item.taxableValue) + 0.01).toFixed(2) } })))).toMatch(/InvoiceItem_/);
    }
    // A line applying IGST on an intra-state invoice is refused at commit.
    const { invoiceId } = await invoices.saveInvoiceDraft(A.ownerCtx, v.invoiceDraftSchema.parse({ studentId, placeOfSupply: "Punjab", lines: [{ description: "Fee", quantity: "1", unitPrice: "1000", gstRate: "18" }] }));
    expect(
      await fails(
        sys(async (tx) => {
          const it = await tx.invoiceItem.findFirstOrThrow({ where: { invoiceId } });
          await tx.invoiceItem.update({ where: { id: it.id }, data: { cgstRate: "0", sgstRate: "0", igstRate: "18", cgstAmount: "0", sgstAmount: "0", igstAmount: "180", taxAmount: "180", lineTotal: "1180" } });
          await tx.invoice.update({ where: { id: invoiceId }, data: { cgstTotal: "90", sgstTotal: "90", igstTotal: "0", taxTotal: "180", total: "1180" } });
        }),
      ),
    ).toMatch(/sum of its lines|GST type/);
  });

  it("payments and refunds are append-only, even in system mode", async () => {
    const A = await makeAgency("int-append", "GROWTH");
    await setupFinance(A);
    const { invoiceId, paymentId } = await issuedInvoice(A);
    await payments.recordRefund(A.ownerCtx, v.refundSchema.parse({ paymentId, amount: "100", method: "UPI", refundedOn: "2026-12-12", reason: "Adjustment" }), meta);
    for (const attempt of [
      () => sys((tx) => tx.payment.update({ where: { id: paymentId }, data: { reference: "edited" } })),
      () => sys((tx) => tx.payment.deleteMany({ where: { invoiceId } })),
      () => sys((tx) => tx.refund.updateMany({ where: { invoiceId }, data: { reason: "edited" } })),
      () => sys((tx) => tx.refund.deleteMany({ where: { invoiceId } })),
      () => sys((tx) => tx.$executeRaw`UPDATE "Payment" SET "amount" = 1 WHERE "invoiceId" = ${invoiceId}::uuid`),
    ]) {
      expect(await fails(attempt())).toMatch(/append-only/);
    }
  });
});

// =============================================================================
describe.skipIf(!ready)("number sequences", () => {
  it("allocation is gap-free across rollbacks, unique under concurrency, and never moves back", async () => {
    const A = await makeAgency("int-seq", "GROWTH");
    const next = () => withTenant(A.agency.id, (tx) => invoices.allocateNumber(tx, A.agency.id, "INVOICE", "2026-27"));
    expect(await next()).toBe(1);
    // A transaction that allocates and then fails releases its number.
    expect(await fails(withTenant(A.agency.id, async (tx) => {
      expect(await invoices.allocateNumber(tx, A.agency.id, "INVOICE", "2026-27")).toBe(2);
      throw new Error("rolled back");
    }))).toBe("rolled back");
    expect(await next()).toBe(2);
    // 20 concurrent allocations: all distinct and contiguous.
    const values = await Promise.all(Array.from({ length: 20 }, () => next()));
    expect([...values].sort((a, b) => a - b)).toEqual(Array.from({ length: 20 }, (_, i) => i + 3));
    // Other kinds and financial years are independent series.
    expect(await withTenant(A.agency.id, (tx) => invoices.allocateNumber(tx, A.agency.id, "RECEIPT", "2026-27"))).toBe(1);
    expect(await withTenant(A.agency.id, (tx) => invoices.allocateNumber(tx, A.agency.id, "INVOICE", "2027-28"))).toBe(1);
    // Never backwards, never deleted (so a number can't be handed out twice).
    expect(await fails(sys((tx) => tx.documentSequence.updateMany({ where: { agencyId: A.agency.id, kind: "INVOICE", fiscalYear: "2026-27" }, data: { lastValue: 5 } })))).toMatch(/only move forward/);
    expect(await fails(sys((tx) => tx.documentSequence.deleteMany({ where: { agencyId: A.agency.id } })))).toMatch(/only move forward/);
    // Issued numbers are also unique per agency at the table level.
    const idx = await prisma.$queryRaw<{ indexdef: string }[]>`SELECT indexdef FROM pg_indexes WHERE tablename = 'Invoice' AND indexdef LIKE '%UNIQUE%number%'`;
    expect(idx[0]?.indexdef).toMatch(/\("agencyId", number\)/);
  });
});

// =============================================================================
describe.skipIf(!ready)("row level security on the Phase 5 tables", () => {
  it("FORCE RLS is on for all ten tables; another agency (and no mode) sees and writes nothing", async () => {
    const flags = await prisma.$queryRaw<{ relname: string; on: boolean; force: boolean }[]>`
      SELECT relname, relrowsecurity AS on, relforcerowsecurity AS force FROM pg_class WHERE relname = ANY(${[...TABLES]})`;
    expect(flags).toHaveLength(10);
    for (const f of flags) expect([f.relname, f.on, f.force]).toEqual([f.relname, true, true]);

    // Agency A has a row in every table.
    const A = await makeAgency("int-rls-a", "PRO");
    await setupFinance(A);
    const { studentId } = await issuedInvoice(A);
    await settings.saveBillableService(A.ownerCtx, v.billableServiceSchema.parse({ name: "Counselling", sacCode: "999293", gstRate: "18" }), meta);
    const { paymentId } = await payments.recordPayment(A.ownerCtx, v.paymentSchema.parse({ invoiceId: (await sys((tx) => tx.invoice.findFirstOrThrow({ where: { agencyId: A.agency.id } }))).id, amount: "100", method: "UPI", receivedOn: "2026-12-12" }), meta);
    await payments.recordRefund(A.ownerCtx, v.refundSchema.parse({ paymentId, amount: "50", method: "UPI", refundedOn: "2026-12-12", reason: "Adjustment" }), meta);
    await expenses.saveExpense(A.ownerCtx, v.expenseSchema.parse({ branchId: A.headOffice.id, category: "RENT", description: "Rent", amount: "1000", spentOn: "2026-12-01" }), meta);
    await tasks.createTask(A.ownerCtx, taskSchema.parse({ title: "Task", studentId }));
    const B = await makeAgency("int-rls-b", "PRO");
    void (await addMember(B.agency.id, "int-rls-b", "ACCOUNTANT", null));

    const delegates = {
      Task: "task", FinanceSettings: "financeSettings", BillableService: "billableService", DocumentSequence: "documentSequence", Invoice: "invoice",
      InvoiceItem: "invoiceItem", InvoiceInstalment: "invoiceInstalment", Payment: "payment", Refund: "refund", Expense: "expense",
    } as const;
    type Delegate = { findMany: (a: unknown) => Promise<Record<string, unknown>[]>; count: (a: unknown) => Promise<number>; create: (a: unknown) => Promise<unknown>; updateMany: (a: unknown) => Promise<{ count: number }>; deleteMany: (a: unknown) => Promise<{ count: number }> };
    const d = (tx: unknown, t: (typeof TABLES)[number]) => (tx as Record<string, Delegate>)[delegates[t]]!;

    for (const t of TABLES) {
      const rowsA = await sys((tx) => d(tx, t).findMany({ where: { agencyId: A.agency.id } }));
      expect(rowsA.length, `${t} has data for A`).toBeGreaterThan(0);
      // B's tenant transaction: invisible, unchangeable, and can't be written with A's agencyId.
      expect(await withTenant(B.agency.id, (tx) => d(tx, t).count({ where: { agencyId: A.agency.id } })), `${t} read`).toBe(0);
      expect(await withTenant(B.agency.id, (tx) => d(tx, t).count({})), `${t} read all`).toBe(0);
      if (t !== "Payment" && t !== "Refund") {
        // A no-op UPDATE of every row B could touch: RLS leaves none (table names are a fixed list).
        expect(await withTenant(B.agency.id, (tx) => tx.$executeRawUnsafe(`UPDATE "${t}" SET "agencyId" = "agencyId"`)), `${t} update`).toBe(0);
        expect(await withTenant(B.agency.id, (tx) => tx.$executeRawUnsafe(`DELETE FROM "${t}" WHERE "agencyId" = '${A.agency.id}'::uuid`)), `${t} delete`).toBe(0);
      }
      // Refused by the RLS policy — or, for Invoice/Task, even earlier by the branch trigger,
      // which itself can't see A's student/lead under B's RLS context.
      expect(await fails(withTenant(B.agency.id, (tx) => d(tx, t).create({ data: rowsA[0] }))), `${t} insert`).toMatch(/row-level security|must match the branch/);
      // No RLS mode at all (a query outside withTenant/withSystem): default deny.
      expect(await d(prisma, t).count({}), `${t} without a mode`).toBe(0);
    }
  });
});
