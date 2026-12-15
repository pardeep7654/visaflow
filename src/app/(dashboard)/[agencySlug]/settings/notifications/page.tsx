import type { Metadata } from "next";
import { AgencyNotificationSettingsForm } from "@/features/notifications/components/agency-settings-form";
import { requirePagePermission, requireTenant } from "@/lib/tenant";
import { getAgencyNotificationSettings } from "@/server/notifications/service";
import { getWhatsAppSetup } from "@/server/notifications/whatsapp-config";

export const metadata: Metadata = { title: "Notification settings" };

export default async function NotificationSettingsPage({ params }: PageProps<"/[agencySlug]/settings/notifications">) {
  const { agencySlug } = await params;
  const ctx = await requireTenant(agencySlug);
  requirePagePermission(ctx, "agency:settings");
  const [s, wa] = [await getAgencyNotificationSettings(ctx), await getWhatsAppSetup(ctx)];
  return (
    <div className="grid gap-4">
      <div>
        <h2 className="font-semibold">Notifications</h2>
        <p className="text-sm text-muted-foreground">Which channels your agency uses, what clients receive, and when reminders go out.</p>
      </div>
      <AgencyNotificationSettingsForm
        agencySlug={ctx.agencySlug}
        whatsappConnected={!!wa.config?.isEnabled}
        initial={{
          inAppEnabled: s.inAppEnabled,
          emailEnabled: s.emailEnabled,
          whatsappEnabled: s.whatsappEnabled,
          clientEmailEnabled: s.clientEmailEnabled,
          clientWhatsappEnabled: s.clientWhatsappEnabled,
          emailFromName: s.emailFromName ?? "",
          emailReplyTo: s.emailReplyTo ?? "",
          taskDueLeadMinutes: s.taskDueLeadMinutes,
          followUpLeadMinutes: s.followUpLeadMinutes,
          documentExpiryDays: s.documentExpiryDays.join(", "),
          applicationDeadlineDays: s.applicationDeadlineDays.join(", "),
          missingDocumentIntervalDays: s.missingDocumentIntervalDays,
        }}
      />
    </div>
  );
}
