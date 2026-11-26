import { PageHeader } from "@/components/shared/page-header";
import { SettingsTabs } from "@/features/agencies/components/settings-tabs";
import { requirePagePermission, requireTenant } from "@/lib/tenant";

export default async function SettingsLayout({ children, params }: LayoutProps<"/[agencySlug]/settings">) {
  const { agencySlug } = await params;
  const ctx = await requireTenant(agencySlug);
  requirePagePermission(ctx, "agency:settings");
  return (
    <div className="grid gap-6">
      <PageHeader title="Settings" description="Your agency's profile, branding and role permissions." />
      <SettingsTabs agencySlug={ctx.agencySlug} />
      {children}
    </div>
  );
}
