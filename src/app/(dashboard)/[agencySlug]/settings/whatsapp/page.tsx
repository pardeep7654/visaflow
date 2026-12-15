import type { Metadata } from "next";
import { WhatsAppConnectionForm, WhatsAppTemplates } from "@/features/notifications/components/whatsapp-settings";
import { requirePagePermission, requireTenant } from "@/lib/tenant";
import { getWhatsAppSetup } from "@/server/notifications/whatsapp-config";

export const metadata: Metadata = { title: "WhatsApp settings" };

export default async function WhatsAppSettingsPage({ params }: PageProps<"/[agencySlug]/settings/whatsapp">) {
  const { agencySlug } = await params;
  const ctx = await requireTenant(agencySlug);
  requirePagePermission(ctx, "agency:settings");
  const { config, templates, sendingEnabledOnServer } = await getWhatsAppSetup(ctx);
  return (
    <div className="grid gap-6">
      <div>
        <h2 className="font-semibold">WhatsApp Business</h2>
        <p className="text-sm text-muted-foreground">Official WhatsApp Business Platform (Meta Cloud API). Messages to clients use your approved templates and need the client&apos;s WhatsApp consent; replying STOP opts them out.</p>
      </div>
      <WhatsAppConnectionForm
        agencySlug={ctx.agencySlug}
        sendingEnabledOnServer={sendingEnabledOnServer}
        config={config ? { ...config, lastWebhookAt: config.lastWebhookAt?.toISOString() ?? null, webhookVerifiedAt: config.webhookVerifiedAt?.toISOString() ?? null } : null}
      />
      {config ? <WhatsAppTemplates agencySlug={ctx.agencySlug} templates={templates.map((t) => ({ id: t.id, purpose: t.purpose, templateName: t.templateName, language: t.language, category: t.category, parameters: t.parameters, isActive: t.isActive }))} /> : null}
    </div>
  );
}
