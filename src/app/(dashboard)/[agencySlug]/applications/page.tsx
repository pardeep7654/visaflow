import type { Metadata } from "next";
import Link from "next/link";
import { BookOpen, FolderKanban, ListChecks } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ApplicationStatusBadge } from "@/components/shared/badges";
import { EmptyState, PageHeader } from "@/components/shared/page-header";
import { Pagination } from "@/components/shared/pagination";
import { ApplicationFilters } from "@/features/applications/components/application-filters";
import { APPLICATION_STATUS_LABELS } from "@/lib/applications/constants";
import { PAGE_SIZE, VISA_TYPE_LABELS } from "@/lib/leads/constants";
import { can, requirePagePermission, requireTenant } from "@/lib/tenant";
import { applicationFiltersSchema } from "@/lib/validations/applications";
import { getApplicationBoard, listApplications, type ApplicationListRow } from "@/server/services/application.service";
import { getLeadFormOptions } from "@/server/services/lead.service";

export const metadata: Metadata = { title: "Applications" };

const dateFmt = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" });

function BoardCard({ slug, a }: { slug: string; a: ApplicationListRow }) {
  return (
    <Link href={`/${slug}/applications/${a.id}`} className="block rounded-lg border bg-card p-3 text-sm shadow-xs transition-colors hover:border-primary/50">
      <p className="font-medium">{a.student.fullName}</p>
      <p className="text-xs text-muted-foreground">
        {a.referenceNo} · {VISA_TYPE_LABELS[a.visaType]} · {a.country}
      </p>
      {a.university ? <p className="mt-1 truncate text-xs">{a.university.name}</p> : null}
      <p className="mt-1 text-xs text-muted-foreground">
        {a.assignee?.user.name ?? "Unassigned"} · since {dateFmt.format(a.statusChangedAt)}
      </p>
    </Link>
  );
}

export default async function ApplicationsPage({ params, searchParams }: PageProps<"/[agencySlug]/applications">) {
  const { agencySlug } = await params;
  const ctx = await requireTenant(agencySlug);
  requirePagePermission(ctx, "applications:read");
  const raw = Object.fromEntries(Object.entries(await searchParams).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v])) as Record<string, string | undefined>;
  const filters = applicationFiltersSchema.parse(raw);
  const view = filters.view ?? "list";
  const options = can(ctx, "leads:read") ? await getLeadFormOptions(ctx) : { branches: [], counsellors: [], sources: [] };
  const hasFilters = Object.keys(raw).some((k) => k !== "view");
  const base = `/${ctx.agencySlug}/applications`;

  return (
    <div className="grid gap-6">
      <PageHeader
        title="Applications"
        description="Admission and visa applications for your students, from draft to decision."
        actions={
          can(ctx, "catalogue:manage") ? (
            <>
              <Button asChild variant="outline">
                <Link href={`${base}/catalogue`}>
                  <BookOpen /> Universities & courses
                </Link>
              </Button>
              <Button asChild variant="outline">
                <Link href={`${base}/checklists`}>
                  <ListChecks /> Checklists
                </Link>
              </Button>
            </>
          ) : null
        }
      />
      <ApplicationFilters
        view={view}
        branches={options.branches.map((b) => ({ value: b.id, label: b.name }))}
        counsellors={options.counsellors.map((c) => ({ value: c.id, label: c.name }))}
        canFilterByCounsellor={can(ctx, "students:read_all")}
      />
      {view === "board" ? (
        <div className="flex gap-3 overflow-x-auto pb-2" aria-label="Applications by status">
          {(await getApplicationBoard(ctx, filters)).map((col) => (
            <section key={col.status} className="flex w-64 shrink-0 flex-col gap-2 rounded-xl bg-muted/40 p-2" aria-label={APPLICATION_STATUS_LABELS[col.status]}>
              <h2 className="flex items-center justify-between px-1 text-sm font-semibold">
                {APPLICATION_STATUS_LABELS[col.status]}
                <span className="rounded-full bg-background px-2 text-xs text-muted-foreground tabular-nums">{col.total}</span>
              </h2>
              {col.rows.map((a) => (
                <BoardCard key={a.id} slug={ctx.agencySlug} a={a} />
              ))}
              {col.total > col.rows.length ? <p className="px-1 text-xs text-muted-foreground">+{col.total - col.rows.length} more — use the list view</p> : null}
            </section>
          ))}
        </div>
      ) : (
        await (async () => {
          const { rows, total, page, pageCount } = await listApplications(ctx, filters);
          if (rows.length === 0) {
            return hasFilters ? (
              <EmptyState icon={FolderKanban} title="No applications match these filters" />
            ) : (
              <EmptyState icon={FolderKanban} title="No applications yet" description="Open a student's profile and choose “New application” to start one." />
            );
          }
          return (
            <div className="grid gap-3">
              <div className="overflow-hidden rounded-xl border bg-card shadow-xs">
                <Table>
                  <TableHeader>
                    <TableRow className="bg-muted/40 hover:bg-muted/40">
                      <TableHead className="pl-4">Application</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead className="hidden md:table-cell">Destination</TableHead>
                      <TableHead className="hidden lg:table-cell">Counsellor</TableHead>
                      <TableHead className="hidden lg:table-cell pr-4">Intake</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {rows.map((a) => (
                      <TableRow key={a.id}>
                        <TableCell className="pl-4">
                          <Link href={`${base}/${a.id}`} className="font-medium hover:text-primary hover:underline">
                            {a.student.fullName}
                          </Link>
                          <p className="text-xs text-muted-foreground">
                            {a.referenceNo} · {VISA_TYPE_LABELS[a.visaType]}
                          </p>
                        </TableCell>
                        <TableCell>
                          <ApplicationStatusBadge status={a.status} />
                        </TableCell>
                        <TableCell className="hidden md:table-cell text-sm">
                          {a.country}
                          {a.university ? <p className="max-w-64 truncate text-xs text-muted-foreground">{a.university.name}{a.course ? ` · ${a.course.name}` : ""}</p> : null}
                        </TableCell>
                        <TableCell className="hidden lg:table-cell text-sm">
                          {a.assignee?.user.name ?? <span className="text-muted-foreground">Unassigned</span>}
                          <p className="text-xs text-muted-foreground">{a.student.branch.name}</p>
                        </TableCell>
                        <TableCell className="hidden lg:table-cell pr-4 text-sm">{a.intake ?? "—"}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
              <Pagination basePath={base} query={raw} page={page} pageCount={pageCount} total={total} pageSize={PAGE_SIZE} />
            </div>
          );
        })()
      )}
    </div>
  );
}
