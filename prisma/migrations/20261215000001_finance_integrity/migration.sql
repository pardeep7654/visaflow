-- =============================================================================
-- Phase 5 integrity hardening (database review). Additive only: no existing
-- constraint, trigger or policy is changed or removed.
--
-- 1. Line arithmetic and GST rounding are verified per invoice line.
-- 2. Invoice totals, money held, status and the instalment schedule must
--    reconcile with their lines / payments / refunds at COMMIT (deferred
--    constraint triggers), so amountPaid, amountRefunded, status or paid
--    instalment amounts can't be set independently of the real records.
-- 3. An invoice's or task's branch must match its student's / lead's branch.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Per-line arithmetic: taxable = qty × price, each GST component = taxable ×
--    rate, rounded half-up to the paisa (PostgreSQL round() on numeric rounds
--    half away from zero, i.e. half-up for these non-negative values), and the
--    applied rates are consistent with the configured rate.
-- -----------------------------------------------------------------------------
ALTER TABLE "InvoiceItem" ADD CONSTRAINT "InvoiceItem_taxable_rounding" CHECK ("taxableValue" = round("quantity" * "unitPrice", 2));
ALTER TABLE "InvoiceItem" ADD CONSTRAINT "InvoiceItem_gst_rounding" CHECK (
  "cgstAmount" = round("taxableValue" * "cgstRate" / 100, 2)
  AND "sgstAmount" = round("taxableValue" * "sgstRate" / 100, 2)
  AND "igstAmount" = round("taxableValue" * "igstRate" / 100, 2)
);
ALTER TABLE "InvoiceItem" ADD CONSTRAINT "InvoiceItem_rates_consistent" CHECK (
  ("cgstRate" = 0 AND "sgstRate" = 0 AND "igstRate" = 0)
  OR ("igstRate" = 0 AND "cgstRate" = "sgstRate" AND "cgstRate" * 2 = "gstRate")
  OR ("cgstRate" = 0 AND "sgstRate" = 0 AND "igstRate" = "gstRate")
);

-- -----------------------------------------------------------------------------
-- 2. Invoice reconciliation, checked at commit.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION finance_check_invoice(inv_id uuid)
RETURNS void
LANGUAGE plpgsql
AS $$
DECLARE
  inv "Invoice"%ROWTYPE;
  n_items int; s_taxable numeric; s_cgst numeric; s_sgst numeric; s_igst numeric; s_total numeric;
  bad_rates int;
  n_payments int; s_paid numeric; s_refunded numeric; net numeric;
  n_inst int; s_inst numeric; s_inst_paid numeric;
  prev_full boolean := true;
  r record;
BEGIN
  SELECT * INTO inv FROM "Invoice" WHERE "id" = inv_id;
  IF NOT FOUND THEN
    RETURN; -- a draft deleted in this transaction (deletion is guarded by invoice_guard)
  END IF;

  -- Totals = sum of lines.
  SELECT count(*), coalesce(sum("taxableValue"), 0), coalesce(sum("cgstAmount"), 0), coalesce(sum("sgstAmount"), 0), coalesce(sum("igstAmount"), 0), coalesce(sum("lineTotal"), 0)
    INTO n_items, s_taxable, s_cgst, s_sgst, s_igst, s_total
    FROM "InvoiceItem" WHERE "invoiceId" = inv_id;
  IF (s_taxable, s_cgst, s_sgst, s_igst, s_total) IS DISTINCT FROM (inv."subtotal", inv."cgstTotal", inv."sgstTotal", inv."igstTotal", inv."total") THEN
    RAISE EXCEPTION 'Invoice totals must equal the sum of its lines' USING ERRCODE = 'check_violation';
  END IF;
  IF inv."status" <> 'DRAFT' AND n_items = 0 THEN
    RAISE EXCEPTION 'An issued invoice must have at least one line' USING ERRCODE = 'check_violation';
  END IF;

  -- Every line applies GST the way the invoice says.
  SELECT count(*) INTO bad_rates FROM "InvoiceItem"
   WHERE "invoiceId" = inv_id AND (
     (inv."gstType" = 'NONE' AND ("cgstRate" <> 0 OR "sgstRate" <> 0 OR "igstRate" <> 0))
     OR (inv."gstType" = 'INTRA_STATE' AND "igstRate" <> 0)
     OR (inv."gstType" = 'INTER_STATE' AND ("cgstRate" <> 0 OR "sgstRate" <> 0)));
  IF bad_rates > 0 THEN
    RAISE EXCEPTION 'Invoice lines must apply GST as the invoice GST type says' USING ERRCODE = 'check_violation';
  END IF;

  -- Money held = recorded payments − recorded refunds.
  SELECT count(*), coalesce(sum("amount"), 0) INTO n_payments, s_paid FROM "Payment" WHERE "invoiceId" = inv_id;
  SELECT coalesce(sum("amount"), 0) INTO s_refunded FROM "Refund" WHERE "invoiceId" = inv_id;
  IF s_paid <> inv."amountPaid" OR s_refunded <> inv."amountRefunded" THEN
    RAISE EXCEPTION 'amountPaid / amountRefunded must equal the recorded payments / refunds' USING ERRCODE = 'check_violation';
  END IF;
  IF inv."status" = 'DRAFT' AND n_payments > 0 THEN
    RAISE EXCEPTION 'Draft invoices cannot hold payments' USING ERRCODE = 'check_violation';
  END IF;
  net := s_paid - s_refunded;
  IF inv."status" IN ('ISSUED', 'PARTIALLY_PAID', 'PAID')
     AND inv."status"::text <> (CASE WHEN net >= inv."total" THEN 'PAID' WHEN net > 0 THEN 'PARTIALLY_PAID' ELSE 'ISSUED' END) THEN
    RAISE EXCEPTION 'Invoice status must match the money received' USING ERRCODE = 'check_violation';
  END IF;

  -- Instalments add up to the total and are paid oldest-first with the net amount.
  SELECT count(*), coalesce(sum("amount"), 0), coalesce(sum("paidAmount"), 0) INTO n_inst, s_inst, s_inst_paid
    FROM "InvoiceInstalment" WHERE "invoiceId" = inv_id;
  IF n_inst > 0 THEN
    IF s_inst <> inv."total" THEN
      RAISE EXCEPTION 'Instalments must add up to the invoice total' USING ERRCODE = 'check_violation';
    END IF;
    IF s_inst_paid <> net THEN
      RAISE EXCEPTION 'Instalment payments must equal the net amount received' USING ERRCODE = 'check_violation';
    END IF;
    FOR r IN SELECT "amount", "paidAmount" FROM "InvoiceInstalment" WHERE "invoiceId" = inv_id ORDER BY "seq" LOOP
      IF NOT prev_full AND r."paidAmount" > 0 THEN
        RAISE EXCEPTION 'Instalments are paid oldest first' USING ERRCODE = 'check_violation';
      END IF;
      prev_full := r."paidAmount" = r."amount";
    END LOOP;
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION finance_reconcile_trigger()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_TABLE_NAME = 'Invoice' THEN
    PERFORM finance_check_invoice(NEW."id");
  ELSE
    PERFORM finance_check_invoice(CASE WHEN TG_OP = 'DELETE' THEN OLD."invoiceId" ELSE NEW."invoiceId" END);
  END IF;
  RETURN NULL;
END;
$$;

-- DEFERRABLE INITIALLY DEFERRED: a payment and its invoice update (or a draft's
-- header and its lines) are written in one transaction; they must agree at COMMIT.
CREATE CONSTRAINT TRIGGER "Invoice_reconciles" AFTER INSERT OR UPDATE ON "Invoice"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION finance_reconcile_trigger();
CREATE CONSTRAINT TRIGGER "InvoiceItem_reconciles" AFTER INSERT OR UPDATE OR DELETE ON "InvoiceItem"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION finance_reconcile_trigger();
CREATE CONSTRAINT TRIGGER "InvoiceInstalment_reconciles" AFTER INSERT OR UPDATE OR DELETE ON "InvoiceInstalment"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION finance_reconcile_trigger();
CREATE CONSTRAINT TRIGGER "Payment_reconciles" AFTER INSERT ON "Payment"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION finance_reconcile_trigger();
CREATE CONSTRAINT TRIGGER "Refund_reconciles" AFTER INSERT ON "Refund"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION finance_reconcile_trigger();

-- -----------------------------------------------------------------------------
-- 3. Branch integrity: when written, an invoice belongs to its student's
--    branch, and a linked task to its lead's / student's branch. (Records keep
--    their branch if the student later moves — history is not rewritten.)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION finance_branch_matches_parent()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  parent_branch uuid;
BEGIN
  IF TG_TABLE_NAME = 'Invoice' OR NEW."studentId" IS NOT NULL THEN
    SELECT "branchId" INTO parent_branch FROM "Student" WHERE "id" = NEW."studentId";
  ELSIF NEW."leadId" IS NOT NULL THEN
    SELECT "branchId" INTO parent_branch FROM "Lead" WHERE "id" = NEW."leadId";
  ELSE
    RETURN NEW; -- standalone task: any branch of the agency (composite FK)
  END IF;
  IF parent_branch IS DISTINCT FROM NEW."branchId" THEN
    RAISE EXCEPTION '%.branchId must match the branch of its student or lead', TG_TABLE_NAME USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "Invoice_branch_matches_student" BEFORE INSERT OR UPDATE OF "branchId", "studentId" ON "Invoice"
  FOR EACH ROW EXECUTE FUNCTION finance_branch_matches_parent();
CREATE TRIGGER "Task_branch_matches_parent" BEFORE INSERT OR UPDATE OF "branchId", "leadId", "studentId" ON "Task"
  FOR EACH ROW EXECUTE FUNCTION finance_branch_matches_parent();
