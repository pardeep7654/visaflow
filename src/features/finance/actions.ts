"use server";

import { z } from "zod";
import {
  billableServiceSchema,
  expenseSchema,
  financeSettingsSchema,
  invoiceDraftSchema,
  invoiceIssueSchema,
  invoiceVoidSchema,
  paymentSchema,
  refundSchema,
  serviceActiveSchema,
  type BillableServiceInput,
  type ExpenseInput,
  type FinanceSettingsInput,
  type InvoiceDraftInput,
  type InvoiceIssueInput,
  type PaymentInput,
  type RefundInput,
} from "@/lib/validations/finance";
import { parseInput, runTenantAction } from "@/server/actions/tenant-action";
import { deleteExpense, saveExpense } from "@/server/services/expense.service";
import { saveBillableService, saveFinanceSettings, setBillableServiceActive } from "@/server/services/finance-settings.service";
import { deleteInvoiceDraft, issueInvoice, saveInvoiceDraft, voidInvoice } from "@/server/services/invoice.service";
import { recordPayment, recordRefund } from "@/server/services/payment.service";

const id = z.uuid();

// Settings ---------------------------------------------------------------------

export async function saveFinanceSettingsAction(agencySlug: string, input: FinanceSettingsInput) {
  return runTenantAction(agencySlug, "finance.settings_failed", (ctx, meta) => saveFinanceSettings(ctx, parseInput(financeSettingsSchema, input), meta));
}

export async function saveBillableServiceAction(agencySlug: string, input: BillableServiceInput) {
  return runTenantAction(agencySlug, "finance.service_failed", (ctx, meta) => saveBillableService(ctx, parseInput(billableServiceSchema, input), meta));
}

export async function setBillableServiceActiveAction(agencySlug: string, input: { id: string; isActive: boolean }) {
  return runTenantAction(agencySlug, "finance.service_toggle_failed", (ctx) => setBillableServiceActive(ctx, parseInput(serviceActiveSchema, input)));
}

// Invoices ---------------------------------------------------------------------

export async function saveInvoiceDraftAction(agencySlug: string, input: InvoiceDraftInput) {
  return runTenantAction(agencySlug, "invoice.draft_failed", (ctx) => saveInvoiceDraft(ctx, parseInput(invoiceDraftSchema, input)));
}

export async function deleteInvoiceDraftAction(agencySlug: string, invoiceId: string) {
  return runTenantAction(agencySlug, "invoice.draft_delete_failed", (ctx, meta) => deleteInvoiceDraft(ctx, parseInput(id, invoiceId), meta));
}

export async function issueInvoiceAction(agencySlug: string, input: InvoiceIssueInput) {
  return runTenantAction(agencySlug, "invoice.issue_failed", (ctx, meta) => issueInvoice(ctx, parseInput(invoiceIssueSchema, input), meta));
}

export async function voidInvoiceAction(agencySlug: string, input: { invoiceId: string; reason: string }) {
  return runTenantAction(agencySlug, "invoice.void_failed", (ctx, meta) => voidInvoice(ctx, parseInput(invoiceVoidSchema, input), meta));
}

// Payments & refunds -------------------------------------------------------------

export async function recordPaymentAction(agencySlug: string, input: PaymentInput) {
  return runTenantAction(agencySlug, "payment.record_failed", (ctx, meta) => recordPayment(ctx, parseInput(paymentSchema, input), meta));
}

export async function recordRefundAction(agencySlug: string, input: RefundInput) {
  return runTenantAction(agencySlug, "refund.record_failed", (ctx, meta) => recordRefund(ctx, parseInput(refundSchema, input), meta));
}

// Expenses -----------------------------------------------------------------------

export async function saveExpenseAction(agencySlug: string, input: ExpenseInput) {
  return runTenantAction(agencySlug, "expense.save_failed", (ctx, meta) => saveExpense(ctx, parseInput(expenseSchema, input), meta));
}

export async function deleteExpenseAction(agencySlug: string, expenseId: string) {
  return runTenantAction(agencySlug, "expense.delete_failed", (ctx, meta) => deleteExpense(ctx, parseInput(id, expenseId), meta));
}
