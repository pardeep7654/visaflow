-- =============================================================================
-- Row Level Security (defence in depth for tenant isolation)
-- =============================================================================
-- Model: DEFAULT DENY. A transaction must declare its access mode with
-- transaction-local settings (set_config(..., true)):
--
--   app.rls_mode = 'tenant' + app.agency_id = <uuid>  → only that agency's rows
--   app.rls_mode = 'system'                           → vetted cross-tenant code
--                                                        (login membership lookup,
--                                                        onboarding, invitations)
--   (nothing set)                                     → NO rows visible/writable
--
-- The application sets these in src/server/db/scoped.ts. FORCE is required
-- because the app connects as the table owner, which otherwise bypasses RLS.
-- Foreign-key checks bypass RLS by design, so composite tenant FKs still work.
--
-- NOTE for future data migrations touching these tables: start them with
--   SELECT set_config('app.rls_mode', 'system', true);
-- inside a transaction, or they will see zero rows.
-- =============================================================================

CREATE OR REPLACE FUNCTION app_rls_allows(row_agency_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
AS $$
  SELECT CASE current_setting('app.rls_mode', true)
    WHEN 'system' THEN true
    WHEN 'tenant' THEN row_agency_id IS NOT NULL
                   AND row_agency_id = NULLIF(current_setting('app.agency_id', true), '')::uuid
    ELSE false
  END
$$;

-- Agency: the tenant row itself (keyed by "id").
ALTER TABLE "Agency" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Agency" FORCE ROW LEVEL SECURITY;
CREATE POLICY "Agency_tenant_isolation" ON "Agency"
  USING (app_rls_allows("id")) WITH CHECK (app_rls_allows("id"));

-- Tenant-owned tables (keyed by "agencyId").
ALTER TABLE "Branch" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Branch" FORCE ROW LEVEL SECURITY;
CREATE POLICY "Branch_tenant_isolation" ON "Branch"
  USING (app_rls_allows("agencyId")) WITH CHECK (app_rls_allows("agencyId"));

ALTER TABLE "Membership" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Membership" FORCE ROW LEVEL SECURITY;
CREATE POLICY "Membership_tenant_isolation" ON "Membership"
  USING (app_rls_allows("agencyId")) WITH CHECK (app_rls_allows("agencyId"));

ALTER TABLE "Invitation" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Invitation" FORCE ROW LEVEL SECURITY;
CREATE POLICY "Invitation_tenant_isolation" ON "Invitation"
  USING (app_rls_allows("agencyId")) WITH CHECK (app_rls_allows("agencyId"));

ALTER TABLE "AgencyRolePolicy" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "AgencyRolePolicy" FORCE ROW LEVEL SECURITY;
CREATE POLICY "AgencyRolePolicy_tenant_isolation" ON "AgencyRolePolicy"
  USING (app_rls_allows("agencyId")) WITH CHECK (app_rls_allows("agencyId"));

ALTER TABLE "AgencyLogo" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "AgencyLogo" FORCE ROW LEVEL SECURITY;
CREATE POLICY "AgencyLogo_tenant_isolation" ON "AgencyLogo"
  USING (app_rls_allows("agencyId")) WITH CHECK (app_rls_allows("agencyId"));

ALTER TABLE "Subscription" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Subscription" FORCE ROW LEVEL SECURITY;
CREATE POLICY "Subscription_tenant_isolation" ON "Subscription"
  USING (app_rls_allows("agencyId")) WITH CHECK (app_rls_allows("agencyId"));

ALTER TABLE "SubscriptionEvent" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "SubscriptionEvent" FORCE ROW LEVEL SECURITY;
CREATE POLICY "SubscriptionEvent_tenant_isolation" ON "SubscriptionEvent"
  USING (app_rls_allows("agencyId")) WITH CHECK (app_rls_allows("agencyId"));

ALTER TABLE "UsageRecord" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "UsageRecord" FORCE ROW LEVEL SECURITY;
CREATE POLICY "UsageRecord_tenant_isolation" ON "UsageRecord"
  USING (app_rls_allows("agencyId")) WITH CHECK (app_rls_allows("agencyId"));

-- AuditLog: platform-level rows (agencyId NULL, e.g. login events) are only
-- visible/writable in system mode; tenants see only their agency's rows.
ALTER TABLE "AuditLog" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "AuditLog" FORCE ROW LEVEL SECURITY;
CREATE POLICY "AuditLog_tenant_isolation" ON "AuditLog"
  USING (app_rls_allows("agencyId")) WITH CHECK (app_rls_allows("agencyId"));
