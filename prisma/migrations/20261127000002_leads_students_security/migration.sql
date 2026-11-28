-- =============================================================================
-- Phase 3 security: Row Level Security, append-only activity log, and default
-- lead sources for existing agencies.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Default lead sources for EXISTING agencies (new agencies get them during
--    onboarding). "Agency" is RLS-protected (default deny), so this data step
--    runs in system mode and resets the setting afterwards.
-- -----------------------------------------------------------------------------
SELECT set_config('app.rls_mode', 'system', false);

INSERT INTO "LeadSource" ("id", "agencyId", "name", "sortOrder", "isActive", "createdAt", "updatedAt")
SELECT gen_random_uuid(), a."id", s.name, s.ord, true, now(), now()
FROM "Agency" a
CROSS JOIN (VALUES
  ('Walk-in', 1), ('Phone call', 2), ('Website', 3), ('Facebook', 4), ('Instagram', 5),
  ('Google Ads', 6), ('Referral', 7), ('Education fair', 8), ('WhatsApp', 9), ('Other', 10)
) AS s(name, ord)
ON CONFLICT ("agencyId", "name") DO NOTHING;

SELECT set_config('app.rls_mode', '', false);

-- -----------------------------------------------------------------------------
-- 2. Row Level Security — same default-deny model as Phase 2
--    (see migration 20261125000003_row_level_security).
-- -----------------------------------------------------------------------------
ALTER TABLE "LeadSource" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "LeadSource" FORCE ROW LEVEL SECURITY;
CREATE POLICY "LeadSource_tenant_isolation" ON "LeadSource"
  USING (app_rls_allows("agencyId")) WITH CHECK (app_rls_allows("agencyId"));

ALTER TABLE "Lead" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Lead" FORCE ROW LEVEL SECURITY;
CREATE POLICY "Lead_tenant_isolation" ON "Lead"
  USING (app_rls_allows("agencyId")) WITH CHECK (app_rls_allows("agencyId"));

ALTER TABLE "LeadStatusChange" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "LeadStatusChange" FORCE ROW LEVEL SECURITY;
CREATE POLICY "LeadStatusChange_tenant_isolation" ON "LeadStatusChange"
  USING (app_rls_allows("agencyId")) WITH CHECK (app_rls_allows("agencyId"));

ALTER TABLE "LeadAssignment" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "LeadAssignment" FORCE ROW LEVEL SECURITY;
CREATE POLICY "LeadAssignment_tenant_isolation" ON "LeadAssignment"
  USING (app_rls_allows("agencyId")) WITH CHECK (app_rls_allows("agencyId"));

ALTER TABLE "FollowUp" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "FollowUp" FORCE ROW LEVEL SECURITY;
CREATE POLICY "FollowUp_tenant_isolation" ON "FollowUp"
  USING (app_rls_allows("agencyId")) WITH CHECK (app_rls_allows("agencyId"));

ALTER TABLE "Student" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Student" FORCE ROW LEVEL SECURITY;
CREATE POLICY "Student_tenant_isolation" ON "Student"
  USING (app_rls_allows("agencyId")) WITH CHECK (app_rls_allows("agencyId"));

ALTER TABLE "StudentPassport" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "StudentPassport" FORCE ROW LEVEL SECURITY;
CREATE POLICY "StudentPassport_tenant_isolation" ON "StudentPassport"
  USING (app_rls_allows("agencyId")) WITH CHECK (app_rls_allows("agencyId"));

ALTER TABLE "Education" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Education" FORCE ROW LEVEL SECURITY;
CREATE POLICY "Education_tenant_isolation" ON "Education"
  USING (app_rls_allows("agencyId")) WITH CHECK (app_rls_allows("agencyId"));

ALTER TABLE "TestScore" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "TestScore" FORCE ROW LEVEL SECURITY;
CREATE POLICY "TestScore_tenant_isolation" ON "TestScore"
  USING (app_rls_allows("agencyId")) WITH CHECK (app_rls_allows("agencyId"));

ALTER TABLE "Note" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Note" FORCE ROW LEVEL SECURITY;
CREATE POLICY "Note_tenant_isolation" ON "Note"
  USING (app_rls_allows("agencyId")) WITH CHECK (app_rls_allows("agencyId"));

ALTER TABLE "ActivityLog" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ActivityLog" FORCE ROW LEVEL SECURITY;
CREATE POLICY "ActivityLog_tenant_isolation" ON "ActivityLog"
  USING (app_rls_allows("agencyId")) WITH CHECK (app_rls_allows("agencyId"));

ALTER TABLE "ConsentRecord" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ConsentRecord" FORCE ROW LEVEL SECURITY;
CREATE POLICY "ConsentRecord_tenant_isolation" ON "ConsentRecord"
  USING (app_rls_allows("agencyId")) WITH CHECK (app_rls_allows("agencyId"));

-- -----------------------------------------------------------------------------
-- 3. ActivityLog is APPEND-ONLY: no updates or deletes, even by the app role.
--    (TRUNCATE, used only by the test suite on the test database, is not a
--    row-level operation and is unaffected.)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION activity_log_append_only()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'ActivityLog is append-only (% is not allowed)', TG_OP
    USING ERRCODE = 'insufficient_privilege';
END;
$$;

CREATE TRIGGER "ActivityLog_append_only"
  BEFORE UPDATE OR DELETE ON "ActivityLog"
  FOR EACH ROW EXECUTE FUNCTION activity_log_append_only();
