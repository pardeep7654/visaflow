import type { Metadata } from "next";
import { Link2 } from "lucide-react";
import { AgencyProfileForm } from "@/features/agencies/components/agency-profile-form";
import { LogoUploader } from "@/features/agencies/components/logo-uploader";
import type { IndianState } from "@/lib/constants/regions";
import { requirePagePermission, requireTenant } from "@/lib/tenant";
import { getAgencyProfile } from "@/server/services/agency-settings.service";

export const metadata: Metadata = { title: "Agency settings" };

export default async function AgencySettingsPage({ params }: PageProps<"/[agencySlug]/settings">) {
  const { agencySlug } = await params;
  const ctx = await requireTenant(agencySlug);
  // Layouts and pages render concurrently: the page must guard itself too.
  requirePagePermission(ctx, "agency:settings");
  const profile = await getAgencyProfile(ctx);
  const logoUrl = profile.logo ? `/api/agencies/${profile.slug}/logo?v=${profile.logo.updatedAt.getTime()}` : null;

  return (
    <div className="grid gap-6">
      <LogoUploader agencySlug={ctx.agencySlug} agencyName={profile.name} logoUrl={logoUrl} />
      <div className="rounded-xl border bg-card p-5 shadow-xs sm:p-6">
        <p className="mb-6 flex items-center gap-2 text-xs text-muted-foreground">
          <Link2 className="size-3.5" /> Workspace URL: <span className="font-mono text-foreground">/{profile.slug}</span>
          <span>(fixed — links and bookmarks depend on it)</span>
        </p>
        <AgencyProfileForm
          agencySlug={ctx.agencySlug}
          defaults={{
            name: profile.name,
            legalName: profile.legalName ?? "",
            email: profile.email,
            phone: profile.phone,
            website: profile.website ?? "",
            gstin: profile.gstin ?? "",
            registrationNumber: profile.registrationNumber ?? "",
            establishedYear: profile.establishedYear ? String(profile.establishedYear) : "",
            about: profile.about ?? "",
            addressLine1: profile.addressLine1 ?? "",
            addressLine2: profile.addressLine2 ?? "",
            city: profile.city,
            state: profile.state as IndianState,
            postalCode: profile.postalCode ?? "",
          }}
        />
      </div>
    </div>
  );
}

