import type { Metadata } from "next";
import Link from "next/link";
import { CalendarClock, Plus, TrendingUp, UserRoundPlus, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState, PageHeader } from "@/components/shared/page-header";
import { Pagination } from "@/components/shared/pagination";
import { StatCard } from "@/components/shared/stat-card";
import { KanbanBoard } from "@/features/leads/components/kanban-board";
import { LeadFilters } from "@/features/leads/components/lead-filters";
import { LeadsTable } from "@/features/leads/components/leads-table";
import { PAGE_SIZE } from "@/lib/leads/constants";
import { can, requirePagePermission, requireTenant } from "@/lib/tenant";
import { requestNow } from "@/lib/time";
import { leadFiltersSchema } from "@/lib/validations/leads";
import { getLeadFormOptions, getLeadStats, getPipeline, listLeads } from "@/server/services/lead.service";

export const metadata: Metadata = { title: "Leads" };

export default async function LeadsPage({ params, searchParams }: PageProps<"/[agencySlug]/leads">) {
  const { agencySlug } = await params;
  const sp = await searchParams;
  const ctx = await requireTenant(agencySlug);
  requirePagePermission(ctx, "leads:read");

  const view = sp.view === "board" ? "board" : "list";
  const filters = leadFiltersSchema.parse(Object.fromEntries(Object.entries(sp).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v])));
  const [stats, options] = await Promise.all([getLeadStats(ctx), getLeadFormOptions(ctx)]);
  const readAll = can(ctx, "leads:read_all");

  const query = Object.fromEntries(Object.entries(sp).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v])) as Record<string, string | undefined>;

  return (
    <div className="grid gap-6">
      <PageHeader
        title="Leads"
        description={readAll ? (ctx.branchScope.all ? "Every enquiry across your agency." : "Enquiries in your branch.") : "Leads assigned to you."}
        actions={
          can(ctx, "leads:create") ? (
            <Button asChild>
              <Link href={`/${ctx.agencySlug}/leads/new`}>
                <Plus /> New lead
              </Link>
            </Button>
          ) : null
        }
      />

      <section aria-label="Lead summary" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Open leads" value={stats.total} icon={Users} sub={`${stats.byStatus.find((s) => s.status === "NEW")?.count ?? 0} new · ${stats.byStatus.find((s) => s.status === "INTERESTED")?.count ?? 0} interested`} />
        <StatCard label="New this month" value={stats.newThisMonth} icon={UserRoundPlus} />
        <StatCard label="Overdue follow-ups" value={stats.overdueFollowUps} icon={CalendarClock} sub={stats.overdueFollowUps ? "Needs attention" : "All on track"} />
        <StatCard
          label="Conversion rate"
          value={`${stats.conversionRate}%`}
          icon={TrendingUp}
          sub={stats.topSources[0] ? `Top source: ${stats.topSources[0].name} (${stats.topSources[0].count})` : undefined}
        />
      </section>

      <LeadFilters
        view={view}
        sources={options.sources.map((s) => ({ value: s.id, label: s.name }))}
        branches={options.branches.map((b) => ({ value: b.id, label: b.name }))}
        counsellors={options.counsellors.map((c) => ({ value: c.id, label: c.name }))}
        canSeeArchived={can(ctx, "leads:delete")}
        canFilterByCounsellor={readAll}
      />

      {view === "board" ? (
        <KanbanBoard
          key={JSON.stringify(query)}
          agencySlug={ctx.agencySlug}
          now={requestNow()}
          canUpdate={can(ctx, "leads:update")}
          canConvert={can(ctx, "leads:convert")}
          columns={(await getPipeline(ctx, filters)).map((c) => ({
            status: c.status,
            total: c.total,
            leads: c.leads.map((l) => ({
              id: l.id,
              fullName: l.fullName,
              phone: l.phone,
              priority: l.priority,
              countryOfInterest: l.countryOfInterest,
              assignee: l.assignee?.user.name ?? null,
              nextFollowUpAt: l.nextFollowUpAt?.toISOString() ?? null,
            })),
          }))}
        />
      ) : (
        <LeadsList ctxSlug={ctx.agencySlug} filters={filters} query={query} hasAnyLead={stats.total > 0} canCreate={can(ctx, "leads:create")} tenant={ctx} />
      )}
    </div>
  );
}

async function LeadsList({
  ctxSlug,
  filters,
  query,
  hasAnyLead,
  canCreate,
  tenant,
}: {
  ctxSlug: string;
  filters: ReturnType<typeof leadFiltersSchema.parse>;
  query: Record<string, string | undefined>;
  hasAnyLead: boolean;
  canCreate: boolean;
  tenant: Awaited<ReturnType<typeof requireTenant>>;
}) {
  const { rows, total, page, pageCount } = await listLeads(tenant, filters);
  if (rows.length === 0) {
    return hasAnyLead || filters.archived ? (
      <EmptyState icon={Users} title="No leads match these filters" description="Try a different search or clear the filters." />
    ) : (
      <EmptyState
        icon={UserRoundPlus}
        title="No leads yet"
        description="Capture your first enquiry — walk-in, call, website or campaign."
        action={
          canCreate ? (
            <Button asChild>
              <Link href={`/${ctxSlug}/leads/new`}>
                <Plus /> New lead
              </Link>
            </Button>
          ) : undefined
        }
      />
    );
  }
  return (
    <div className="grid gap-3">
      <LeadsTable agencySlug={ctxSlug} rows={rows} />
      <Pagination basePath={`/${ctxSlug}/leads`} query={query} page={page} pageCount={pageCount} total={total} pageSize={PAGE_SIZE} />
    </div>
  );
}
