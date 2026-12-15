-- =============================================================================
-- Phase 6 security: Row Level Security on every new table and an append-only
-- delivery-attempt log. The background worker and the WhatsApp webhook reach
-- these tables only through reviewed system-mode modules.
-- =============================================================================
ALTER TABLE "Notification" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Notification" FORCE ROW LEVEL SECURITY;
CREATE POLICY "Notification_tenant_isolation" ON "Notification"
  USING (app_rls_allows("agencyId")) WITH CHECK (app_rls_allows("agencyId"));

ALTER TABLE "NotificationDelivery" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "NotificationDelivery" FORCE ROW LEVEL SECURITY;
CREATE POLICY "NotificationDelivery_tenant_isolation" ON "NotificationDelivery"
  USING (app_rls_allows("agencyId")) WITH CHECK (app_rls_allows("agencyId"));

ALTER TABLE "NotificationAttempt" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "NotificationAttempt" FORCE ROW LEVEL SECURITY;
CREATE POLICY "NotificationAttempt_tenant_isolation" ON "NotificationAttempt"
  USING (app_rls_allows("agencyId")) WITH CHECK (app_rls_allows("agencyId"));

ALTER TABLE "NotificationPreference" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "NotificationPreference" FORCE ROW LEVEL SECURITY;
CREATE POLICY "NotificationPreference_tenant_isolation" ON "NotificationPreference"
  USING (app_rls_allows("agencyId")) WITH CHECK (app_rls_allows("agencyId"));

ALTER TABLE "AgencyNotificationSettings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "AgencyNotificationSettings" FORCE ROW LEVEL SECURITY;
CREATE POLICY "AgencyNotificationSettings_tenant_isolation" ON "AgencyNotificationSettings"
  USING (app_rls_allows("agencyId")) WITH CHECK (app_rls_allows("agencyId"));

ALTER TABLE "WhatsAppConfiguration" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "WhatsAppConfiguration" FORCE ROW LEVEL SECURITY;
CREATE POLICY "WhatsAppConfiguration_tenant_isolation" ON "WhatsAppConfiguration"
  USING (app_rls_allows("agencyId")) WITH CHECK (app_rls_allows("agencyId"));

ALTER TABLE "WhatsAppTemplate" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "WhatsAppTemplate" FORCE ROW LEVEL SECURITY;
CREATE POLICY "WhatsAppTemplate_tenant_isolation" ON "WhatsAppTemplate"
  USING (app_rls_allows("agencyId")) WITH CHECK (app_rls_allows("agencyId"));

ALTER TABLE "WhatsAppMessage" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "WhatsAppMessage" FORCE ROW LEVEL SECURITY;
CREATE POLICY "WhatsAppMessage_tenant_isolation" ON "WhatsAppMessage"
  USING (app_rls_allows("agencyId")) WITH CHECK (app_rls_allows("agencyId"));

CREATE OR REPLACE FUNCTION notification_attempt_append_only()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'NotificationAttempt is append-only (% is not allowed)', TG_OP
    USING ERRCODE = 'insufficient_privilege';
END;
$$;

CREATE TRIGGER "NotificationAttempt_append_only" BEFORE UPDATE OR DELETE ON "NotificationAttempt"
  FOR EACH ROW EXECUTE FUNCTION notification_attempt_append_only();
