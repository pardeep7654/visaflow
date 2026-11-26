import { AppSidebar } from "@/components/layout/app-sidebar";
import { Topbar } from "@/components/layout/topbar";
import { ROLE_LABELS } from "@/lib/permissions";
import { requireTenant } from "@/lib/tenant";
import { requireUser } from "@/server/auth/session";
import { listUserWorkspaces } from "@/server/services/agency.service";
import { getAgencyLogoVersion } from "@/server/services/agency-settings.service";

export default async function AgencyLayout({ children, params }: LayoutProps<"/[agencySlug]">) {
  const { agencySlug } = await params;
  // Resolves session + ACTIVE membership on EVERY navigation (including agency
  // switches); non-members get 404.
  const tenant = await requireTenant(agencySlug);
  const user = await requireUser();
  const [workspaces, logoVersion] = await Promise.all([
    listUserWorkspaces(user.id),
    getAgencyLogoVersion(tenant),
  ]);
  const switcher = workspaces.filter((w) => w.status === "ACTIVE").map(({ slug, name, city }) => ({ slug, name, city }));
  const permissions = [...tenant.permissions];
  const logoUrl = logoVersion ? `/api/agencies/${tenant.agencySlug}/logo?v=${logoVersion}` : null;

  return (
    <div className="min-h-dvh">
      <AppSidebar agencySlug={tenant.agencySlug} agencyName={tenant.agencyName} permissions={permissions} logoUrl={logoUrl} />
      <div className="lg:pl-64">
        <Topbar
          agencySlug={tenant.agencySlug}
          agencyName={tenant.agencyName}
          workspaces={switcher}
          user={{ name: user.name, email: user.email }}
          roleLabel={ROLE_LABELS[tenant.role]}
          permissions={permissions}
        />
        <main className="mx-auto w-full max-w-7xl px-4 py-6 sm:px-6 lg:py-8">{children}</main>
      </div>
    </div>
  );
}
