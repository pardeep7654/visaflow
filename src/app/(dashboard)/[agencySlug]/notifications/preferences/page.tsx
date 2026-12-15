import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { PageHeader } from "@/components/shared/page-header";
import { PreferencesForm } from "@/features/notifications/components/preferences-form";
import { requireTenant } from "@/lib/tenant";
import { getMyPreferences } from "@/server/notifications/service";

export const metadata: Metadata = { title: "Notification preferences" };

export default async function PreferencesPage({ params }: PageProps<"/[agencySlug]/notifications/preferences">) {
  const { agencySlug } = await params;
  const ctx = await requireTenant(agencySlug);
  const prefs = await getMyPreferences(ctx);
  return (
    <div className="grid max-w-3xl gap-6">
      <Link href={`/${ctx.agencySlug}/notifications`} className="flex w-fit items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" /> Notifications
      </Link>
      <PageHeader title="Notification preferences" description="Choose how you hear about each kind of update in this agency." />
      <PreferencesForm
        agencySlug={ctx.agencySlug}
        agency={prefs.agency}
        hasPhone={prefs.hasPhone}
        initial={prefs.categories.map((c) => ({ category: c.category, inApp: c.inApp, email: c.email, whatsapp: c.whatsapp, reminderFrequency: c.reminderFrequency }))}
      />
    </div>
  );
}
