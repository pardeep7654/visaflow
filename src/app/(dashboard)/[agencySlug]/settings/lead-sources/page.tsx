import type { Metadata } from "next";
import { LeadSourcesManager } from "@/features/leads/components/lead-sources-manager";
import { requirePagePermission, requireTenant } from "@/lib/tenant";
import { listLeadSources } from "@/server/services/lead-source.service";

export const metadata: Metadata = { title: "Lead sources" };

export default async function LeadSourcesPage({ params }: PageProps<"/[agencySlug]/settings/lead-sources">) {
  const { agencySlug } = await params;
  const ctx = await requireTenant(agencySlug);
  // Layouts and pages render concurrently: the page must guard itself too.
  requirePagePermission(ctx, "agency:settings");
  const sources = await listLeadSources(ctx, { includeInactive: true });
  return (
    <div className="grid gap-4">
      <div>
        <h2 className="font-semibold">Lead sources</h2>
        <p className="text-sm text-muted-foreground">Where your enquiries come from. Used on every lead and in source analytics.</p>
      </div>
      <LeadSourcesManager agencySlug={ctx.agencySlug} sources={sources.map((s) => ({ id: s.id, name: s.name, isActive: s.isActive, leadCount: s._count.leads }))} />
    </div>
  );
}
