-- =============================================================================
-- Phase 5 security: Row Level Security on every new table; immutable issued
-- invoices; append-only payments and refunds; never-reused number series.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Row Level Security — same default-deny model as Phases 2–4.
-- -----------------------------------------------------------------------------
ALTER TABLE "Task" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Task" FORCE ROW LEVEL SECURITY;
CREATE POLICY "Task_tenant_isolation" ON "Task"
  USING (app_rls_allows("agencyId")) WITH CHECK (app_rls_allows("agencyId"));

ALTER TABLE "FinanceSettings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "FinanceSettings" FORCE ROW LEVEL SECURITY;
CREATE POLICY "FinanceSettings_tenant_isolation" ON "FinanceSettings"
  USING (app_rls_allows("agencyId")) WITH CHECK (app_rls_allows("agencyId"));

ALTER TABLE "BillableService" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "BillableService" FORCE ROW LEVEL SECURITY;
CREATE POLICY "BillableService_tenant_isolation" ON "BillableService"
  USING (app_rls_allows("agencyId")) WITH CHECK (app_rls_allows("agencyId"));

ALTER TABLE "DocumentSequence" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "DocumentSequence" FORCE ROW LEVEL SECURITY;
CREATE POLICY "DocumentSequence_tenant_isolation" ON "DocumentSequence"
  USING (app_rls_allows("agencyId")) WITH CHECK (app_rls_allows("agencyId"));

ALTER TABLE "Invoice" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Invoice" FORCE ROW LEVEL SECURITY;
CREATE POLICY "Invoice_tenant_isolation" ON "Invoice"
  USING (app_rls_allows("agencyId")) WITH CHECK (app_rls_allows("agencyId"));

ALTER TABLE "InvoiceItem" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "InvoiceItem" FORCE ROW LEVEL SECURITY;
CREATE POLICY "InvoiceItem_tenant_isolation" ON "InvoiceItem"
  USING (app_rls_allows("agencyId")) WITH CHECK (app_rls_allows("agencyId"));

ALTER TABLE "InvoiceInstalment" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "InvoiceInstalment" FORCE ROW LEVEL SECURITY;
CREATE POLICY "InvoiceInstalment_tenant_isolation" ON "InvoiceInstalment"
  USING (app_rls_allows("agencyId")) WITH CHECK (app_rls_allows("agencyId"));

ALTER TABLE "Payment" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Payment" FORCE ROW LEVEL SECURITY;
CREATE POLICY "Payment_tenant_isolation" ON "Payment"
  USING (app_rls_allows("agencyId")) WITH CHECK (app_rls_allows("agencyId"));

ALTER TABLE "Refund" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Refund" FORCE ROW LEVEL SECURITY;
CREATE POLICY "Refund_tenant_isolation" ON "Refund"
  USING (app_rls_allows("agencyId")) WITH CHECK (app_rls_allows("agencyId"));

ALTER TABLE "Expense" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Expense" FORCE ROW LEVEL SECURITY;
CREATE POLICY "Expense_tenant_isolation" ON "Expense"
  USING (app_rls_allows("agencyId")) WITH CHECK (app_rls_allows("agencyId"));

-- -----------------------------------------------------------------------------
-- 2. Payments and refunds are APPEND-ONLY (no updates or deletes, even by the
--    app role). Corrections are new records (a refund), never edits.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION finance_append_only()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION '% is append-only (% is not allowed)', TG_TABLE_NAME, TG_OP
    USING ERRCODE = 'insufficient_privilege';
END;
$$;

CREATE TRIGGER "Payment_append_only" BEFORE UPDATE OR DELETE ON "Payment"
  FOR EACH ROW EXECUTE FUNCTION finance_append_only();
CREATE TRIGGER "Refund_append_only" BEFORE UPDATE OR DELETE ON "Refund"
  FOR EACH ROW EXECUTE FUNCTION finance_append_only();

-- -----------------------------------------------------------------------------
-- 3. Issued invoices are IMMUTABLE: once out of DRAFT, only the payment
--    tracking columns (status, amountPaid, amountRefunded) and voiding may
--    change. Issued invoices can never be deleted or returned to DRAFT, and a
--    VOID invoice can't change at all.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION invoice_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD."status" <> 'DRAFT' THEN
      RAISE EXCEPTION 'Issued invoices cannot be deleted' USING ERRCODE = 'insufficient_privilege';
    END IF;
    RETURN OLD;
  END IF;
  IF OLD."status" = 'DRAFT' THEN
    RETURN NEW;
  END IF;
  IF OLD."status" = 'VOID' OR NEW."status" = 'DRAFT' THEN
    RAISE EXCEPTION 'Issued invoices are immutable (void and reissue to correct)' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF (NEW."agencyId", NEW."branchId", NEW."studentId", NEW."applicationId", NEW."number", NEW."fiscalYear", NEW."issueDate", NEW."dueDate",
      NEW."taxMode", NEW."documentTitle", NEW."gstType", NEW."placeOfSupply", NEW."sellerSnapshot", NEW."buyerSnapshot", NEW."currency",
      NEW."subtotal", NEW."cgstTotal", NEW."sgstTotal", NEW."igstTotal", NEW."taxTotal", NEW."total", NEW."notes",
      NEW."createdByUserId", NEW."issuedAt", NEW."issuedByUserId")
     IS DISTINCT FROM
     (OLD."agencyId", OLD."branchId", OLD."studentId", OLD."applicationId", OLD."number", OLD."fiscalYear", OLD."issueDate", OLD."dueDate",
      OLD."taxMode", OLD."documentTitle", OLD."gstType", OLD."placeOfSupply", OLD."sellerSnapshot", OLD."buyerSnapshot", OLD."currency",
      OLD."subtotal", OLD."cgstTotal", OLD."sgstTotal", OLD."igstTotal", OLD."taxTotal", OLD."total", OLD."notes",
      OLD."createdByUserId", OLD."issuedAt", OLD."issuedByUserId") THEN
    RAISE EXCEPTION 'Issued invoices are immutable (void and reissue to correct)' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "Invoice_immutable_after_issue" BEFORE UPDATE OR DELETE ON "Invoice"
  FOR EACH ROW EXECUTE FUNCTION invoice_guard();

-- Lines can only be added, changed or removed while the invoice is a DRAFT.
-- (If the parent row is gone, it was a draft being deleted — see invoice_guard.)
CREATE OR REPLACE FUNCTION invoice_item_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  parent_status "InvoiceStatus";
BEGIN
  SELECT "status" INTO parent_status FROM "Invoice"
   WHERE "id" = CASE WHEN TG_OP = 'DELETE' THEN OLD."invoiceId" ELSE NEW."invoiceId" END;
  IF parent_status IS NOT NULL AND parent_status <> 'DRAFT' THEN
    RAISE EXCEPTION 'Lines of an issued invoice are immutable' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF TG_OP = 'UPDATE' AND NEW."invoiceId" <> OLD."invoiceId" THEN
    RAISE EXCEPTION 'Invoice lines cannot move between invoices' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$;

CREATE TRIGGER "InvoiceItem_draft_only" BEFORE INSERT OR UPDATE OR DELETE ON "InvoiceItem"
  FOR EACH ROW EXECUTE FUNCTION invoice_item_guard();

-- The instalment schedule (seq, due dates, amounts) is fixed at issue; only
-- paidAmount and status follow the payments afterwards.
CREATE OR REPLACE FUNCTION invoice_instalment_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  parent_status "InvoiceStatus";
BEGIN
  SELECT "status" INTO parent_status FROM "Invoice"
   WHERE "id" = CASE WHEN TG_OP = 'DELETE' THEN OLD."invoiceId" ELSE NEW."invoiceId" END;
  IF parent_status IS NULL OR parent_status = 'DRAFT' THEN
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  END IF;
  IF TG_OP <> 'UPDATE'
     OR (NEW."invoiceId", NEW."seq", NEW."dueDate", NEW."amount") IS DISTINCT FROM (OLD."invoiceId", OLD."seq", OLD."dueDate", OLD."amount") THEN
    RAISE EXCEPTION 'The instalment schedule of an issued invoice is immutable' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "InvoiceInstalment_schedule_fixed" BEFORE INSERT OR UPDATE OR DELETE ON "InvoiceInstalment"
  FOR EACH ROW EXECUTE FUNCTION invoice_instalment_guard();

-- -----------------------------------------------------------------------------
-- 4. Number series only move forward and are never deleted, so an invoice,
--    receipt or refund number is never reused — not even after a void.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION document_sequence_forward_only()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'DELETE' OR NEW."lastValue" < OLD."lastValue"
     OR (NEW."agencyId", NEW."kind", NEW."fiscalYear") IS DISTINCT FROM (OLD."agencyId", OLD."kind", OLD."fiscalYear") THEN
    RAISE EXCEPTION 'Number series can only move forward' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "DocumentSequence_forward_only" BEFORE UPDATE OR DELETE ON "DocumentSequence"
  FOR EACH ROW EXECUTE FUNCTION document_sequence_forward_only();
