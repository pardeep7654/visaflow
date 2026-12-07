-- =============================================================================
-- Phase 4 security: Row Level Security on every new table, append-only
-- application status history, and immutable completed document versions.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Row Level Security — same default-deny model as Phases 2 and 3
--    (see migration 20261125000003_row_level_security).
-- -----------------------------------------------------------------------------
ALTER TABLE "University" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "University" FORCE ROW LEVEL SECURITY;
CREATE POLICY "University_tenant_isolation" ON "University"
  USING (app_rls_allows("agencyId")) WITH CHECK (app_rls_allows("agencyId"));

ALTER TABLE "Course" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Course" FORCE ROW LEVEL SECURITY;
CREATE POLICY "Course_tenant_isolation" ON "Course"
  USING (app_rls_allows("agencyId")) WITH CHECK (app_rls_allows("agencyId"));

ALTER TABLE "Application" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Application" FORCE ROW LEVEL SECURITY;
CREATE POLICY "Application_tenant_isolation" ON "Application"
  USING (app_rls_allows("agencyId")) WITH CHECK (app_rls_allows("agencyId"));

ALTER TABLE "ApplicationStageHistory" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ApplicationStageHistory" FORCE ROW LEVEL SECURITY;
CREATE POLICY "ApplicationStageHistory_tenant_isolation" ON "ApplicationStageHistory"
  USING (app_rls_allows("agencyId")) WITH CHECK (app_rls_allows("agencyId"));

ALTER TABLE "DocumentChecklist" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "DocumentChecklist" FORCE ROW LEVEL SECURITY;
CREATE POLICY "DocumentChecklist_tenant_isolation" ON "DocumentChecklist"
  USING (app_rls_allows("agencyId")) WITH CHECK (app_rls_allows("agencyId"));

ALTER TABLE "DocumentChecklistItem" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "DocumentChecklistItem" FORCE ROW LEVEL SECURITY;
CREATE POLICY "DocumentChecklistItem_tenant_isolation" ON "DocumentChecklistItem"
  USING (app_rls_allows("agencyId")) WITH CHECK (app_rls_allows("agencyId"));

ALTER TABLE "ApplicationChecklistItem" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ApplicationChecklistItem" FORCE ROW LEVEL SECURITY;
CREATE POLICY "ApplicationChecklistItem_tenant_isolation" ON "ApplicationChecklistItem"
  USING (app_rls_allows("agencyId")) WITH CHECK (app_rls_allows("agencyId"));

ALTER TABLE "Document" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Document" FORCE ROW LEVEL SECURITY;
CREATE POLICY "Document_tenant_isolation" ON "Document"
  USING (app_rls_allows("agencyId")) WITH CHECK (app_rls_allows("agencyId"));

ALTER TABLE "DocumentVersion" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "DocumentVersion" FORCE ROW LEVEL SECURITY;
CREATE POLICY "DocumentVersion_tenant_isolation" ON "DocumentVersion"
  USING (app_rls_allows("agencyId")) WITH CHECK (app_rls_allows("agencyId"));

-- -----------------------------------------------------------------------------
-- 2. ApplicationStageHistory is APPEND-ONLY (no updates or deletes, even by the
--    app role). TRUNCATE, used only by the test suite, is unaffected.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION application_stage_history_append_only()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'ApplicationStageHistory is append-only (% is not allowed)', TG_OP
    USING ERRCODE = 'insufficient_privilege';
END;
$$;

CREATE TRIGGER "ApplicationStageHistory_append_only"
  BEFORE UPDATE OR DELETE ON "ApplicationStageHistory"
  FOR EACH ROW EXECUTE FUNCTION application_stage_history_append_only();

-- -----------------------------------------------------------------------------
-- 3. Version history integrity: a COMPLETED document version can never be
--    changed or deleted. Only abandoned PENDING uploads may be updated
--    (completion) or removed (cleanup).
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION document_version_immutable()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF OLD."state" = 'AVAILABLE' THEN
    RAISE EXCEPTION 'Completed document versions are immutable (% is not allowed)', TG_OP
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "DocumentVersion_immutable"
  BEFORE UPDATE OR DELETE ON "DocumentVersion"
  FOR EACH ROW EXECUTE FUNCTION document_version_immutable();
