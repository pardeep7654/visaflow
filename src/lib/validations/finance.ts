import { z } from "zod";
import { INDIAN_STATES } from "@/lib/constants/regions";
import { EXPENSE_CATEGORIES, INVOICE_STATUSES, PAYMENT_METHODS, TAX_MODES } from "@/lib/finance/constants";
import { isoDate, money, optionalId, text, uuid } from "@/lib/validations/leads";

/*
 * IMPORTANT: every schema here must be IDEMPOTENT (accept its own output).
 * See ARCHITECTURE.md ADR-010. Amounts leave these schemas as JS numbers with
 * at most 2 decimals; services convert them to integer paise (toPaise).
 */

const requiredDate = z
  .string()
  .trim()
  .refine((v) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)), "Enter a valid date");

const positiveMoney = money.refine((v) => v !== null && v > 0, "Enter an amount greater than zero").transform((v) => v as number);

const requiredMoney = money.refine((v) => v !== null, "Enter an amount").transform((v) => v as number);

/**
 * GST rate in percent, 0–100, at most 2 decimals, and its CGST/SGST halves
 * must also fit in 2 decimals (e.g. 18, 5, 12, 28, 40, 1.5, 0.1). There is no
 * default rate: every service states its own.
 */
export const gstRate = z
  .union([z.string(), z.number()])
  .transform((v) => (typeof v === "number" ? v : v.trim() === "" ? Number.NaN : Number(v)))
  .refine((v) => Number.isFinite(v) && v >= 0 && v <= 100, "Enter a rate between 0 and 100")
  .refine((v) => Number.isInteger(Math.round(v * 100)) && Math.abs(v * 100 - Math.round(v * 100)) < 1e-9, "Use at most 2 decimals")
  .refine((v) => Math.round(v * 100) % 2 === 0, "This rate can't be split equally into CGST and SGST with 2 decimals")
  .transform((v) => Math.round(v * 100) / 100);

const sacCode = z
  .string()
  .trim()
  .nullish()
  .transform((v) => (v ? v : null))
  .refine((v) => v === null || /^\d{4,8}$/.test(v), "SAC codes are 4–8 digits");

const prefix = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9]{1,4}$/, "1–4 letters or digits");

// -----------------------------------------------------------------------------
// Settings & services
// -----------------------------------------------------------------------------

export const financeSettingsSchema = z.object({
  taxMode: z.enum(TAX_MODES, { error: "Choose your GST registration status" }),
  documentTitle: z.string().trim().min(2, "Enter the document heading").max(60),
  invoicePrefix: prefix,
  receiptPrefix: prefix,
  refundPrefix: prefix,
  paymentTermsDays: z.coerce.number().int("Whole days").min(0).max(365),
  bankDetails: text(500),
  upiId: text(100),
  footerNote: text(1000),
  /** The agency confirms its accountant reviewed this tax setup. */
  confirmReviewed: z.literal(true, { error: "Confirm that your accountant has reviewed this setup" }),
});
export type FinanceSettingsInput = z.input<typeof financeSettingsSchema>;

export const billableServiceSchema = z.object({
  serviceId: optionalId,
  name: z.string().trim().min(2, "Enter a name").max(120),
  sacCode,
  gstRate,
  defaultPrice: money,
});
export type BillableServiceInput = z.input<typeof billableServiceSchema>;

export const serviceActiveSchema = z.object({ id: uuid, isActive: z.boolean() });

// -----------------------------------------------------------------------------
// Invoices
// -----------------------------------------------------------------------------

const quantity = z
  .union([z.string(), z.number()])
  .transform((v) => (typeof v === "number" ? v : Number(v)))
  .refine((v) => Number.isFinite(v) && v > 0 && v <= 100_000, "Enter a quantity")
  .refine((v) => Math.abs(v * 100 - Math.round(v * 100)) < 1e-9, "Use at most 2 decimals");

export const invoiceLineSchema = z.object({
  serviceId: optionalId,
  description: z.string().trim().min(2, "Describe the item").max(200),
  sacCode,
  quantity,
  unitPrice: requiredMoney,
  gstRate,
});

export const invoiceDraftSchema = z.object({
  invoiceId: optionalId,
  studentId: uuid,
  applicationId: optionalId,
  placeOfSupply: z.enum(INDIAN_STATES, { error: "Select the place of supply" }),
  notes: text(1000),
  lines: z.array(invoiceLineSchema).min(1, "Add at least one item").max(50),
  /** Optional instalment schedule; must add up to the invoice total (checked on save). */
  instalments: z.array(z.object({ dueDate: requiredDate, amount: positiveMoney })).max(24).default([]),
  /** Draft edits: the version the user was editing. */
  expectedVersion: z.number().int().min(0).nullish().transform((v) => v ?? null),
});
export type InvoiceDraftInput = z.input<typeof invoiceDraftSchema>;

export const invoiceIssueSchema = z.object({
  invoiceId: uuid,
  expectedVersion: z.number().int().min(0),
  issueDate: isoDate,
  dueDate: isoDate,
});
export type InvoiceIssueInput = z.input<typeof invoiceIssueSchema>;

export const invoiceVoidSchema = z.object({ invoiceId: uuid, reason: z.string().trim().min(3, "Give a reason").max(500) });

export const paymentSchema = z.object({
  invoiceId: uuid,
  amount: positiveMoney,
  method: z.enum(PAYMENT_METHODS, { error: "Choose how it was paid" }),
  reference: text(100),
  receivedOn: requiredDate,
  notes: text(500),
});
export type PaymentInput = z.input<typeof paymentSchema>;

export const refundSchema = z.object({
  paymentId: uuid,
  amount: positiveMoney,
  method: z.enum(PAYMENT_METHODS, { error: "Choose how it was refunded" }),
  reference: text(100),
  refundedOn: requiredDate,
  reason: z.string().trim().min(3, "Give a reason").max(500),
});
export type RefundInput = z.input<typeof refundSchema>;

export const invoiceFiltersSchema = z.object({
  tab: z.enum(["invoices", "payments", "refunds", "expenses"]).optional().catch(undefined),
  q: z.string().trim().max(100).optional().catch(undefined),
  status: z.enum(INVOICE_STATUSES).optional().catch(undefined),
  branchId: uuid.optional().catch(undefined),
  overdue: z.enum(["1"]).optional().catch(undefined),
  page: z.coerce.number().int().min(1).max(10_000).optional().catch(undefined),
});
export type InvoiceFilters = z.output<typeof invoiceFiltersSchema>;

// -----------------------------------------------------------------------------
// Expenses
// -----------------------------------------------------------------------------

export const expenseSchema = z.object({
  expenseId: optionalId,
  branchId: uuid,
  category: z.enum(EXPENSE_CATEGORIES, { error: "Choose a category" }),
  description: z.string().trim().min(2, "Describe the expense").max(200),
  amount: positiveMoney,
  spentOn: requiredDate,
  vendor: text(120),
  reference: text(100),
  notes: text(500),
});
export type ExpenseInput = z.input<typeof expenseSchema>;

// -----------------------------------------------------------------------------
// Reports
// -----------------------------------------------------------------------------

export const reportFiltersSchema = z
  .object({
    from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().catch(undefined),
    to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().catch(undefined),
    branchId: uuid.optional().catch(undefined),
  })
  .transform((f) => (f.from && f.to && f.from > f.to ? { ...f, from: f.to, to: f.from } : f));
export type ReportFilters = z.output<typeof reportFiltersSchema>;

export const expenseFiltersSchema = z.object({
  category: z.enum(EXPENSE_CATEGORIES).optional().catch(undefined),
  branchId: uuid.optional().catch(undefined),
  page: z.coerce.number().int().min(1).max(10_000).optional().catch(undefined),
});
export type ExpenseFilters = z.output<typeof expenseFiltersSchema>;
