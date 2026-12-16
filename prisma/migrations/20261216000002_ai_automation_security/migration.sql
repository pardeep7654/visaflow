-- =============================================================================
-- Phase 7 security: Row Level Security on every new table, a settle-once AI
-- usage ledger, review-once AI suggestions and a permanent automation log.
-- The automation runner reaches executions only through a reviewed
-- system-mode module (src/server/automation/engine.ts).
-- =============================================================================
ALTER TABLE "AgencyAiSettings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "AgencyAiSettings" FORCE ROW LEVEL SECURITY;
CREATE POLICY "AgencyAiSettings_tenant_isolation" ON "AgencyAiSettings"
  USING (app_rls_allows("agencyId")) WITH CHECK (app_rls_allows("agencyId"));

ALTER TABLE "AiRequest" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "AiRequest" FORCE ROW LEVEL SECURITY;
CREATE POLICY "AiRequest_tenant_isolation" ON "AiRequest"
  USING (app_rls_allows("agencyId")) WITH CHECK (app_rls_allows("agencyId"));

ALTER TABLE "AiSuggestion" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "AiSuggestion" FORCE ROW LEVEL SECURITY;
CREATE POLICY "AiSuggestion_tenant_isolation" ON "AiSuggestion"
  USING (app_rls_allows("agencyId")) WITH CHECK (app_rls_allows("agencyId"));

ALTER TABLE "AutomationRule" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "AutomationRule" FORCE ROW LEVEL SECURITY;
CREATE POLICY "AutomationRule_tenant_isolation" ON "AutomationRule"
  USING (app_rls_allows("agencyId")) WITH CHECK (app_rls_allows("agencyId"));

ALTER TABLE "AutomationExecution" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "AutomationExecution" FORCE ROW LEVEL SECURITY;
CREATE POLICY "AutomationExecution_tenant_isolation" ON "AutomationExecution"
  USING (app_rls_allows("agencyId")) WITH CHECK (app_rls_allows("agencyId"));

-- AI usage ledger: a PENDING reservation is settled exactly once; identity and
-- the reservation never change; rows are never deleted (the monthly cap and
-- the usage history depend on them).
CREATE OR REPLACE FUNCTION ai_request_settle_once()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'AiRequest rows are permanent' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD."status" <> 'PENDING' THEN
    RAISE EXCEPTION 'AiRequest % is already settled', OLD."id" USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NEW."agencyId" IS DISTINCT FROM OLD."agencyId" OR NEW."userId" IS DISTINCT FROM OLD."userId"
     OR NEW."feature" IS DISTINCT FROM OLD."feature" OR NEW."leadId" IS DISTINCT FROM OLD."leadId"
     OR NEW."studentId" IS DISTINCT FROM OLD."studentId" OR NEW."documentId" IS DISTINCT FROM OLD."documentId"
     OR NEW."provider" IS DISTINCT FROM OLD."provider" OR NEW."model" IS DISTINCT FROM OLD."model"
     OR NEW."reservedTokens" IS DISTINCT FROM OLD."reservedTokens" OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt" THEN
    RAISE EXCEPTION 'AiRequest identity and reservation are immutable' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "AiRequest_settle_once" BEFORE UPDATE OR DELETE ON "AiRequest"
  FOR EACH ROW EXECUTE FUNCTION ai_request_settle_once();

-- AI suggestions: the output is immutable; a suggestion is reviewed once.
CREATE OR REPLACE FUNCTION ai_suggestion_review_once()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'AiSuggestion rows are permanent' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD."status" <> 'PENDING' THEN
    RAISE EXCEPTION 'AiSuggestion % was already reviewed', OLD."id" USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NEW."output" IS DISTINCT FROM OLD."output" OR NEW."feature" IS DISTINCT FROM OLD."feature"
     OR NEW."requestId" IS DISTINCT FROM OLD."requestId" OR NEW."agencyId" IS DISTINCT FROM OLD."agencyId"
     OR NEW."leadId" IS DISTINCT FROM OLD."leadId" OR NEW."studentId" IS DISTINCT FROM OLD."studentId"
     OR NEW."documentId" IS DISTINCT FROM OLD."documentId" OR NEW."createdByUserId" IS DISTINCT FROM OLD."createdByUserId" THEN
    RAISE EXCEPTION 'AiSuggestion output is immutable' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "AiSuggestion_review_once" BEFORE UPDATE OR DELETE ON "AiSuggestion"
  FOR EACH ROW EXECUTE FUNCTION ai_suggestion_review_once();

-- Automation executions are the audit trail of what rules did: never deleted,
-- and final once completed.
CREATE OR REPLACE FUNCTION automation_execution_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'AutomationExecution rows are permanent' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD."status" IN ('SUCCEEDED', 'SKIPPED') THEN
    RAISE EXCEPTION 'AutomationExecution % is final', OLD."id" USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NEW."ruleId" IS DISTINCT FROM OLD."ruleId" OR NEW."eventKey" IS DISTINCT FROM OLD."eventKey"
     OR NEW."agencyId" IS DISTINCT FROM OLD."agencyId" OR NEW."payload" IS DISTINCT FROM OLD."payload" THEN
    RAISE EXCEPTION 'AutomationExecution event is immutable' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "AutomationExecution_guard" BEFORE UPDATE OR DELETE ON "AutomationExecution"
  FOR EACH ROW EXECUTE FUNCTION automation_execution_guard();
