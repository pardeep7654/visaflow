-- CreateEnum
CREATE TYPE "TaskStatus" AS ENUM ('OPEN', 'IN_PROGRESS', 'DONE', 'CANCELLED');

-- CreateEnum
CREATE TYPE "TaskPriority" AS ENUM ('LOW', 'MEDIUM', 'HIGH', 'URGENT');

-- CreateEnum
CREATE TYPE "TaxMode" AS ENUM ('GST_REGISTERED', 'NOT_REGISTERED');

-- CreateEnum
CREATE TYPE "GstType" AS ENUM ('INTRA_STATE', 'INTER_STATE', 'NONE');

-- CreateEnum
CREATE TYPE "InvoiceStatus" AS ENUM ('DRAFT', 'ISSUED', 'PARTIALLY_PAID', 'PAID', 'VOID');

-- CreateEnum
CREATE TYPE "InstalmentStatus" AS ENUM ('PENDING', 'PARTIALLY_PAID', 'PAID');

-- CreateEnum
CREATE TYPE "PaymentMethod" AS ENUM ('CASH', 'UPI', 'BANK_TRANSFER', 'CARD', 'CHEQUE', 'OTHER');

-- CreateEnum
CREATE TYPE "SequenceKind" AS ENUM ('INVOICE', 'RECEIPT', 'REFUND');

-- CreateEnum
CREATE TYPE "ExpenseCategory" AS ENUM ('RENT', 'SALARIES', 'MARKETING', 'UTILITIES', 'TRAVEL', 'OFFICE_SUPPLIES', 'SOFTWARE', 'PROFESSIONAL_FEES', 'TAXES_AND_FEES', 'OTHER');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "ActivityType" ADD VALUE 'TASK_CREATED';
ALTER TYPE "ActivityType" ADD VALUE 'TASK_COMPLETED';
ALTER TYPE "ActivityType" ADD VALUE 'INVOICE_ISSUED';
ALTER TYPE "ActivityType" ADD VALUE 'INVOICE_VOIDED';
ALTER TYPE "ActivityType" ADD VALUE 'PAYMENT_RECORDED';
ALTER TYPE "ActivityType" ADD VALUE 'REFUND_RECORDED';

-- CreateTable
CREATE TABLE "Task" (
    "id" UUID NOT NULL,
    "agencyId" UUID NOT NULL,
    "branchId" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "priority" "TaskPriority" NOT NULL DEFAULT 'MEDIUM',
    "status" "TaskStatus" NOT NULL DEFAULT 'OPEN',
    "dueAt" TIMESTAMP(3),
    "assignedMembershipId" UUID,
    "leadId" UUID,
    "studentId" UUID,
    "applicationId" UUID,
    "completedAt" TIMESTAMP(3),
    "completedByUserId" UUID,
    "completionNote" TEXT,
    "createdByUserId" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Task_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FinanceSettings" (
    "agencyId" UUID NOT NULL,
    "taxMode" "TaxMode" NOT NULL,
    "documentTitle" TEXT NOT NULL,
    "invoicePrefix" TEXT NOT NULL DEFAULT 'INV',
    "receiptPrefix" TEXT NOT NULL DEFAULT 'RCPT',
    "refundPrefix" TEXT NOT NULL DEFAULT 'RFND',
    "paymentTermsDays" INTEGER NOT NULL DEFAULT 7,
    "bankDetails" TEXT,
    "upiId" TEXT,
    "footerNote" TEXT,
    "taxSetupConfirmedAt" TIMESTAMP(3) NOT NULL,
    "taxSetupConfirmedByUserId" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FinanceSettings_pkey" PRIMARY KEY ("agencyId")
);

-- CreateTable
CREATE TABLE "BillableService" (
    "id" UUID NOT NULL,
    "agencyId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "sacCode" TEXT,
    "gstRate" DECIMAL(5,2) NOT NULL,
    "defaultPrice" DECIMAL(12,2),
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BillableService_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DocumentSequence" (
    "agencyId" UUID NOT NULL,
    "kind" "SequenceKind" NOT NULL,
    "fiscalYear" TEXT NOT NULL,
    "lastValue" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DocumentSequence_pkey" PRIMARY KEY ("agencyId","kind","fiscalYear")
);

-- CreateTable
CREATE TABLE "Invoice" (
    "id" UUID NOT NULL,
    "agencyId" UUID NOT NULL,
    "branchId" UUID NOT NULL,
    "studentId" UUID NOT NULL,
    "applicationId" UUID,
    "status" "InvoiceStatus" NOT NULL DEFAULT 'DRAFT',
    "number" TEXT,
    "fiscalYear" TEXT,
    "issueDate" DATE,
    "dueDate" DATE,
    "taxMode" "TaxMode",
    "documentTitle" TEXT,
    "gstType" "GstType" NOT NULL DEFAULT 'NONE',
    "placeOfSupply" TEXT,
    "sellerSnapshot" JSONB,
    "buyerSnapshot" JSONB,
    "currency" TEXT NOT NULL DEFAULT 'INR',
    "subtotal" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "cgstTotal" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "sgstTotal" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "igstTotal" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "taxTotal" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "total" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "amountPaid" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "amountRefunded" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "notes" TEXT,
    "version" INTEGER NOT NULL DEFAULT 0,
    "createdByUserId" UUID NOT NULL,
    "issuedAt" TIMESTAMP(3),
    "issuedByUserId" UUID,
    "voidedAt" TIMESTAMP(3),
    "voidedByUserId" UUID,
    "voidReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Invoice_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "InvoiceItem" (
    "id" UUID NOT NULL,
    "agencyId" UUID NOT NULL,
    "invoiceId" UUID NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "serviceId" UUID,
    "description" TEXT NOT NULL,
    "sacCode" TEXT,
    "quantity" DECIMAL(10,2) NOT NULL,
    "unitPrice" DECIMAL(12,2) NOT NULL,
    "taxableValue" DECIMAL(12,2) NOT NULL,
    "gstRate" DECIMAL(5,2) NOT NULL,
    "cgstRate" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "sgstRate" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "igstRate" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "cgstAmount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "sgstAmount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "igstAmount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "taxAmount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "lineTotal" DECIMAL(12,2) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "InvoiceItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "InvoiceInstalment" (
    "id" UUID NOT NULL,
    "agencyId" UUID NOT NULL,
    "invoiceId" UUID NOT NULL,
    "seq" INTEGER NOT NULL,
    "dueDate" DATE NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "paidAmount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "status" "InstalmentStatus" NOT NULL DEFAULT 'PENDING',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "InvoiceInstalment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Payment" (
    "id" UUID NOT NULL,
    "agencyId" UUID NOT NULL,
    "invoiceId" UUID NOT NULL,
    "receiptNumber" TEXT NOT NULL,
    "fiscalYear" TEXT NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "method" "PaymentMethod" NOT NULL,
    "reference" TEXT,
    "receivedOn" DATE NOT NULL,
    "notes" TEXT,
    "counsellorMembershipId" UUID,
    "recordedByUserId" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Payment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Refund" (
    "id" UUID NOT NULL,
    "agencyId" UUID NOT NULL,
    "invoiceId" UUID NOT NULL,
    "paymentId" UUID NOT NULL,
    "refundNumber" TEXT NOT NULL,
    "fiscalYear" TEXT NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "method" "PaymentMethod" NOT NULL,
    "reference" TEXT,
    "refundedOn" DATE NOT NULL,
    "reason" TEXT NOT NULL,
    "recordedByUserId" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Refund_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Expense" (
    "id" UUID NOT NULL,
    "agencyId" UUID NOT NULL,
    "branchId" UUID NOT NULL,
    "category" "ExpenseCategory" NOT NULL,
    "description" TEXT NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "spentOn" DATE NOT NULL,
    "vendor" TEXT,
    "reference" TEXT,
    "notes" TEXT,
    "recordedByUserId" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),
    "deletedByUserId" UUID,

    CONSTRAINT "Expense_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Task_agencyId_status_dueAt_idx" ON "Task"("agencyId", "status", "dueAt");

-- CreateIndex
CREATE INDEX "Task_agencyId_assignedMembershipId_status_dueAt_idx" ON "Task"("agencyId", "assignedMembershipId", "status", "dueAt");

-- CreateIndex
CREATE INDEX "Task_agencyId_branchId_status_idx" ON "Task"("agencyId", "branchId", "status");

-- CreateIndex
CREATE INDEX "Task_agencyId_createdByUserId_idx" ON "Task"("agencyId", "createdByUserId");

-- CreateIndex
CREATE INDEX "Task_agencyId_leadId_idx" ON "Task"("agencyId", "leadId");

-- CreateIndex
CREATE INDEX "Task_agencyId_studentId_idx" ON "Task"("agencyId", "studentId");

-- CreateIndex
CREATE UNIQUE INDEX "Task_agencyId_id_key" ON "Task"("agencyId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "BillableService_agencyId_id_key" ON "BillableService"("agencyId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "BillableService_agencyId_name_key" ON "BillableService"("agencyId", "name");

-- CreateIndex
CREATE INDEX "Invoice_agencyId_status_dueDate_idx" ON "Invoice"("agencyId", "status", "dueDate");

-- CreateIndex
CREATE INDEX "Invoice_agencyId_studentId_idx" ON "Invoice"("agencyId", "studentId");

-- CreateIndex
CREATE INDEX "Invoice_agencyId_branchId_issueDate_idx" ON "Invoice"("agencyId", "branchId", "issueDate");

-- CreateIndex
CREATE UNIQUE INDEX "Invoice_agencyId_id_key" ON "Invoice"("agencyId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "Invoice_agencyId_number_key" ON "Invoice"("agencyId", "number");

-- CreateIndex
CREATE INDEX "InvoiceItem_agencyId_invoiceId_idx" ON "InvoiceItem"("agencyId", "invoiceId");

-- CreateIndex
CREATE INDEX "InvoiceInstalment_agencyId_dueDate_idx" ON "InvoiceInstalment"("agencyId", "dueDate");

-- CreateIndex
CREATE UNIQUE INDEX "InvoiceInstalment_agencyId_invoiceId_seq_key" ON "InvoiceInstalment"("agencyId", "invoiceId", "seq");

-- CreateIndex
CREATE INDEX "Payment_agencyId_receivedOn_idx" ON "Payment"("agencyId", "receivedOn");

-- CreateIndex
CREATE INDEX "Payment_agencyId_invoiceId_idx" ON "Payment"("agencyId", "invoiceId");

-- CreateIndex
CREATE UNIQUE INDEX "Payment_agencyId_id_key" ON "Payment"("agencyId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "Payment_agencyId_invoiceId_id_key" ON "Payment"("agencyId", "invoiceId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "Payment_agencyId_receiptNumber_key" ON "Payment"("agencyId", "receiptNumber");

-- CreateIndex
CREATE INDEX "Refund_agencyId_refundedOn_idx" ON "Refund"("agencyId", "refundedOn");

-- CreateIndex
CREATE INDEX "Refund_agencyId_paymentId_idx" ON "Refund"("agencyId", "paymentId");

-- CreateIndex
CREATE UNIQUE INDEX "Refund_agencyId_refundNumber_key" ON "Refund"("agencyId", "refundNumber");

-- CreateIndex
CREATE INDEX "Expense_agencyId_spentOn_idx" ON "Expense"("agencyId", "spentOn");

-- CreateIndex
CREATE INDEX "Expense_agencyId_branchId_spentOn_idx" ON "Expense"("agencyId", "branchId", "spentOn");

-- AddForeignKey
ALTER TABLE "Task" ADD CONSTRAINT "Task_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "Agency"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Task" ADD CONSTRAINT "Task_agencyId_branchId_fkey" FOREIGN KEY ("agencyId", "branchId") REFERENCES "Branch"("agencyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Task" ADD CONSTRAINT "Task_agencyId_assignedMembershipId_fkey" FOREIGN KEY ("agencyId", "assignedMembershipId") REFERENCES "Membership"("agencyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Task" ADD CONSTRAINT "Task_agencyId_leadId_fkey" FOREIGN KEY ("agencyId", "leadId") REFERENCES "Lead"("agencyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Task" ADD CONSTRAINT "Task_agencyId_studentId_fkey" FOREIGN KEY ("agencyId", "studentId") REFERENCES "Student"("agencyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Task" ADD CONSTRAINT "Task_agencyId_studentId_applicationId_fkey" FOREIGN KEY ("agencyId", "studentId", "applicationId") REFERENCES "Application"("agencyId", "studentId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Task" ADD CONSTRAINT "Task_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Task" ADD CONSTRAINT "Task_completedByUserId_fkey" FOREIGN KEY ("completedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FinanceSettings" ADD CONSTRAINT "FinanceSettings_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "Agency"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FinanceSettings" ADD CONSTRAINT "FinanceSettings_taxSetupConfirmedByUserId_fkey" FOREIGN KEY ("taxSetupConfirmedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BillableService" ADD CONSTRAINT "BillableService_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "Agency"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DocumentSequence" ADD CONSTRAINT "DocumentSequence_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "Agency"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Invoice" ADD CONSTRAINT "Invoice_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "Agency"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Invoice" ADD CONSTRAINT "Invoice_agencyId_branchId_fkey" FOREIGN KEY ("agencyId", "branchId") REFERENCES "Branch"("agencyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Invoice" ADD CONSTRAINT "Invoice_agencyId_studentId_fkey" FOREIGN KEY ("agencyId", "studentId") REFERENCES "Student"("agencyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Invoice" ADD CONSTRAINT "Invoice_agencyId_studentId_applicationId_fkey" FOREIGN KEY ("agencyId", "studentId", "applicationId") REFERENCES "Application"("agencyId", "studentId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Invoice" ADD CONSTRAINT "Invoice_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Invoice" ADD CONSTRAINT "Invoice_issuedByUserId_fkey" FOREIGN KEY ("issuedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Invoice" ADD CONSTRAINT "Invoice_voidedByUserId_fkey" FOREIGN KEY ("voidedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InvoiceItem" ADD CONSTRAINT "InvoiceItem_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "Agency"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InvoiceItem" ADD CONSTRAINT "InvoiceItem_agencyId_invoiceId_fkey" FOREIGN KEY ("agencyId", "invoiceId") REFERENCES "Invoice"("agencyId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InvoiceItem" ADD CONSTRAINT "InvoiceItem_agencyId_serviceId_fkey" FOREIGN KEY ("agencyId", "serviceId") REFERENCES "BillableService"("agencyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InvoiceInstalment" ADD CONSTRAINT "InvoiceInstalment_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "Agency"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InvoiceInstalment" ADD CONSTRAINT "InvoiceInstalment_agencyId_invoiceId_fkey" FOREIGN KEY ("agencyId", "invoiceId") REFERENCES "Invoice"("agencyId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "Agency"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_agencyId_invoiceId_fkey" FOREIGN KEY ("agencyId", "invoiceId") REFERENCES "Invoice"("agencyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_agencyId_counsellorMembershipId_fkey" FOREIGN KEY ("agencyId", "counsellorMembershipId") REFERENCES "Membership"("agencyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_recordedByUserId_fkey" FOREIGN KEY ("recordedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Refund" ADD CONSTRAINT "Refund_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "Agency"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Refund" ADD CONSTRAINT "Refund_agencyId_invoiceId_fkey" FOREIGN KEY ("agencyId", "invoiceId") REFERENCES "Invoice"("agencyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Refund" ADD CONSTRAINT "Refund_agencyId_invoiceId_paymentId_fkey" FOREIGN KEY ("agencyId", "invoiceId", "paymentId") REFERENCES "Payment"("agencyId", "invoiceId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Refund" ADD CONSTRAINT "Refund_recordedByUserId_fkey" FOREIGN KEY ("recordedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Expense" ADD CONSTRAINT "Expense_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "Agency"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Expense" ADD CONSTRAINT "Expense_agencyId_branchId_fkey" FOREIGN KEY ("agencyId", "branchId") REFERENCES "Branch"("agencyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Expense" ADD CONSTRAINT "Expense_recordedByUserId_fkey" FOREIGN KEY ("recordedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Expense" ADD CONSTRAINT "Expense_deletedByUserId_fkey" FOREIGN KEY ("deletedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- =============================================================================
-- Integrity rules (CHECK constraints) — not expressible in the Prisma schema.
-- =============================================================================

-- Tasks: at most one parent; application tasks carry the student (same-student FK).
ALTER TABLE "Task" ADD CONSTRAINT "Task_at_most_one_parent" CHECK (num_nonnulls("leadId", "studentId") <= 1);
ALTER TABLE "Task" ADD CONSTRAINT "Task_application_needs_student" CHECK ("applicationId" IS NULL OR "studentId" IS NOT NULL);
ALTER TABLE "Task" ADD CONSTRAINT "Task_title_not_blank" CHECK (length(btrim("title")) > 0);
ALTER TABLE "Task" ADD CONSTRAINT "Task_completion_consistent" CHECK (("status" = 'DONE') = ("completedAt" IS NOT NULL) AND ("completedAt" IS NULL) = ("completedByUserId" IS NULL));

-- Finance settings
ALTER TABLE "FinanceSettings" ADD CONSTRAINT "FinanceSettings_prefixes" CHECK ("invoicePrefix" ~ '^[A-Z0-9]{1,4}$' AND "receiptPrefix" ~ '^[A-Z0-9]{1,4}$' AND "refundPrefix" ~ '^[A-Z0-9]{1,4}$');
ALTER TABLE "FinanceSettings" ADD CONSTRAINT "FinanceSettings_terms" CHECK ("paymentTermsDays" BETWEEN 0 AND 365);
ALTER TABLE "FinanceSettings" ADD CONSTRAINT "FinanceSettings_title_not_blank" CHECK (length(btrim("documentTitle")) > 0);

-- Billable services: explicit rate per service (no universal rate).
ALTER TABLE "BillableService" ADD CONSTRAINT "BillableService_rate_range" CHECK ("gstRate" >= 0 AND "gstRate" <= 100);
ALTER TABLE "BillableService" ADD CONSTRAINT "BillableService_price_nonnegative" CHECK ("defaultPrice" IS NULL OR "defaultPrice" >= 0);
ALTER TABLE "BillableService" ADD CONSTRAINT "BillableService_sac_format" CHECK ("sacCode" IS NULL OR "sacCode" ~ '^[0-9]{4,8}$');

ALTER TABLE "DocumentSequence" ADD CONSTRAINT "DocumentSequence_values" CHECK ("lastValue" >= 0 AND "fiscalYear" ~ '^[0-9]{4}-[0-9]{2}$');

-- Invoices
ALTER TABLE "Invoice" ADD CONSTRAINT "Invoice_amounts_nonnegative" CHECK (
  "subtotal" >= 0 AND "cgstTotal" >= 0 AND "sgstTotal" >= 0 AND "igstTotal" >= 0 AND "taxTotal" >= 0 AND "total" >= 0 AND "amountPaid" >= 0 AND "amountRefunded" >= 0
);
ALTER TABLE "Invoice" ADD CONSTRAINT "Invoice_totals_consistent" CHECK ("taxTotal" = "cgstTotal" + "sgstTotal" + "igstTotal" AND "total" = "subtotal" + "taxTotal");
-- Never overpaid, never over-refunded.
ALTER TABLE "Invoice" ADD CONSTRAINT "Invoice_payments_bounded" CHECK ("amountRefunded" <= "amountPaid" AND "amountPaid" - "amountRefunded" <= "total");
ALTER TABLE "Invoice" ADD CONSTRAINT "Invoice_number_iff_issued" CHECK (("status" = 'DRAFT') = ("number" IS NULL));
ALTER TABLE "Invoice" ADD CONSTRAINT "Invoice_issue_snapshot" CHECK (
  "status" = 'DRAFT' OR ("fiscalYear" IS NOT NULL AND "issueDate" IS NOT NULL AND "dueDate" IS NOT NULL AND "issuedAt" IS NOT NULL AND "issuedByUserId" IS NOT NULL AND "taxMode" IS NOT NULL AND "documentTitle" IS NOT NULL AND "sellerSnapshot" IS NOT NULL AND "buyerSnapshot" IS NOT NULL)
);
ALTER TABLE "Invoice" ADD CONSTRAINT "Invoice_due_after_issue" CHECK ("dueDate" IS NULL OR "issueDate" IS NULL OR "dueDate" >= "issueDate");
ALTER TABLE "Invoice" ADD CONSTRAINT "Invoice_void_consistent" CHECK (
  ("status" = 'VOID') = ("voidedAt" IS NOT NULL) AND ("voidedAt" IS NULL) = ("voidedByUserId" IS NULL) AND ("voidedAt" IS NULL) = ("voidReason" IS NULL)
);
-- A void invoice holds no money (refund first).
ALTER TABLE "Invoice" ADD CONSTRAINT "Invoice_void_unpaid" CHECK ("status" <> 'VOID' OR "amountPaid" = "amountRefunded");
-- GST split matches the type applied.
ALTER TABLE "Invoice" ADD CONSTRAINT "Invoice_gst_split" CHECK (
  ("gstType" = 'NONE' AND "taxTotal" = 0) OR
  ("gstType" = 'INTRA_STATE' AND "igstTotal" = 0 AND "cgstTotal" = "sgstTotal") OR
  ("gstType" = 'INTER_STATE' AND "cgstTotal" = 0 AND "sgstTotal" = 0)
);
ALTER TABLE "Invoice" ADD CONSTRAINT "Invoice_unregistered_no_gst" CHECK ("taxMode" IS DISTINCT FROM 'NOT_REGISTERED' OR "gstType" = 'NONE');

ALTER TABLE "InvoiceItem" ADD CONSTRAINT "InvoiceItem_amounts" CHECK (
  "quantity" > 0 AND "unitPrice" >= 0 AND "taxableValue" >= 0 AND "gstRate" >= 0 AND "gstRate" <= 100
  AND "cgstAmount" >= 0 AND "sgstAmount" >= 0 AND "igstAmount" >= 0
  AND "taxAmount" = "cgstAmount" + "sgstAmount" + "igstAmount" AND "lineTotal" = "taxableValue" + "taxAmount"
);
ALTER TABLE "InvoiceItem" ADD CONSTRAINT "InvoiceItem_description_not_blank" CHECK (length(btrim("description")) > 0);
ALTER TABLE "InvoiceItem" ADD CONSTRAINT "InvoiceItem_sac_format" CHECK ("sacCode" IS NULL OR "sacCode" ~ '^[0-9]{4,8}$');

ALTER TABLE "InvoiceInstalment" ADD CONSTRAINT "InvoiceInstalment_amounts" CHECK ("seq" >= 1 AND "amount" > 0 AND "paidAmount" >= 0 AND "paidAmount" <= "amount");
ALTER TABLE "InvoiceInstalment" ADD CONSTRAINT "InvoiceInstalment_status_consistent" CHECK (
  ("status" = 'PENDING' AND "paidAmount" = 0) OR ("status" = 'PARTIALLY_PAID' AND "paidAmount" > 0 AND "paidAmount" < "amount") OR ("status" = 'PAID' AND "paidAmount" = "amount")
);

ALTER TABLE "Payment" ADD CONSTRAINT "Payment_amount_positive" CHECK ("amount" > 0);
ALTER TABLE "Refund" ADD CONSTRAINT "Refund_amount_positive" CHECK ("amount" > 0);
ALTER TABLE "Refund" ADD CONSTRAINT "Refund_reason_not_blank" CHECK (length(btrim("reason")) > 0);

ALTER TABLE "Expense" ADD CONSTRAINT "Expense_amount_positive" CHECK ("amount" > 0);
ALTER TABLE "Expense" ADD CONSTRAINT "Expense_description_not_blank" CHECK (length(btrim("description")) > 0);
ALTER TABLE "Expense" ADD CONSTRAINT "Expense_deletion_consistent" CHECK (("deletedAt" IS NULL) = ("deletedByUserId" IS NULL));
