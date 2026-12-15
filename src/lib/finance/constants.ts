import type {
  ExpenseCategory,
  InstalmentStatus,
  InvoiceStatus,
  PaymentMethod,
  TaskPriority,
  TaskStatus,
  TaxMode,
} from "@/generated/prisma/enums";

// -----------------------------------------------------------------------------
// Tasks
// -----------------------------------------------------------------------------

export const TASK_STATUSES = ["OPEN", "IN_PROGRESS", "DONE", "CANCELLED"] as const satisfies readonly TaskStatus[];
export const TASK_STATUS_LABELS: Record<TaskStatus, string> = { OPEN: "Open", IN_PROGRESS: "In progress", DONE: "Done", CANCELLED: "Cancelled" };
export const OPEN_TASK_STATUSES: readonly TaskStatus[] = ["OPEN", "IN_PROGRESS"];

export const TASK_PRIORITIES = ["LOW", "MEDIUM", "HIGH", "URGENT"] as const satisfies readonly TaskPriority[];
export const TASK_PRIORITY_LABELS: Record<TaskPriority, string> = { LOW: "Low", MEDIUM: "Medium", HIGH: "High", URGENT: "Urgent" };

/** Allowed status changes (Done/Cancelled can be reopened). */
export const TASK_TRANSITIONS: Record<TaskStatus, readonly TaskStatus[]> = {
  OPEN: ["IN_PROGRESS", "DONE", "CANCELLED"],
  IN_PROGRESS: ["OPEN", "DONE", "CANCELLED"],
  DONE: ["OPEN"],
  CANCELLED: ["OPEN"],
};

// -----------------------------------------------------------------------------
// Finance
// -----------------------------------------------------------------------------

export const TAX_MODES = ["GST_REGISTERED", "NOT_REGISTERED"] as const satisfies readonly TaxMode[];
export const TAX_MODE_LABELS: Record<TaxMode, string> = {
  GST_REGISTERED: "Registered under GST — charge GST on invoices",
  NOT_REGISTERED: "Not registered under GST — no GST charged",
};

export const INVOICE_STATUSES = ["DRAFT", "ISSUED", "PARTIALLY_PAID", "PAID", "VOID"] as const satisfies readonly InvoiceStatus[];
export const INVOICE_STATUS_LABELS: Record<InvoiceStatus, string> = {
  DRAFT: "Draft",
  ISSUED: "Issued",
  PARTIALLY_PAID: "Partially paid",
  PAID: "Paid",
  VOID: "Void",
};
/** Invoices that still expect money. */
export const OPEN_INVOICE_STATUSES: readonly InvoiceStatus[] = ["ISSUED", "PARTIALLY_PAID"];

export const INSTALMENT_STATUS_LABELS: Record<InstalmentStatus, string> = { PENDING: "Pending", PARTIALLY_PAID: "Partially paid", PAID: "Paid" };

export const PAYMENT_METHODS = ["CASH", "UPI", "BANK_TRANSFER", "CARD", "CHEQUE", "OTHER"] as const satisfies readonly PaymentMethod[];
export const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  CASH: "Cash",
  UPI: "UPI",
  BANK_TRANSFER: "Bank transfer",
  CARD: "Card",
  CHEQUE: "Cheque",
  OTHER: "Other",
};

export const EXPENSE_CATEGORIES = [
  "RENT",
  "SALARIES",
  "MARKETING",
  "UTILITIES",
  "TRAVEL",
  "OFFICE_SUPPLIES",
  "SOFTWARE",
  "PROFESSIONAL_FEES",
  "TAXES_AND_FEES",
  "OTHER",
] as const satisfies readonly ExpenseCategory[];
export const EXPENSE_CATEGORY_LABELS: Record<ExpenseCategory, string> = {
  RENT: "Rent",
  SALARIES: "Salaries",
  MARKETING: "Marketing",
  UTILITIES: "Utilities",
  TRAVEL: "Travel",
  OFFICE_SUPPLIES: "Office supplies",
  SOFTWARE: "Software & subscriptions",
  PROFESSIONAL_FEES: "Professional fees",
  TAXES_AND_FEES: "Taxes & government fees",
  OTHER: "Other",
};
