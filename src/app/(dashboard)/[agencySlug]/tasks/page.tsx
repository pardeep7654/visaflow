import type { Metadata } from "next";
import Link from "next/link";
import { ListChecks } from "lucide-react";
import { Button } from "@/components/ui/button";
import { LinkTabs } from "@/components/shared/link-tabs";
import { EmptyState, PageHeader } from "@/components/shared/page-header";
import { Pagination } from "@/components/shared/pagination";
import { TaskDialog } from "@/features/tasks/components/task-dialog";
import { TaskList } from "@/features/tasks/components/task-list";
import { toTaskItem } from "@/features/tasks/serialize";
import { TASK_PRIORITY_LABELS, TASK_STATUS_LABELS, TASK_STATUSES } from "@/lib/finance/constants";
import { PAGE_SIZE } from "@/lib/leads/constants";
import { can, requirePagePermission, requireTenant } from "@/lib/tenant";
import { requestNow } from "@/lib/time";
import { cn } from "@/lib/utils";
import { taskFiltersSchema } from "@/lib/validations/tasks";
import { getTaskFormOptions, listTasks } from "@/server/services/task.service";

export const metadata: Metadata = { title: "Tasks" };

export default async function TasksPage({ params, searchParams }: PageProps<"/[agencySlug]/tasks">) {
  const { agencySlug } = await params;
  const ctx = await requireTenant(agencySlug);
  requirePagePermission(ctx, "tasks:manage");
  const raw = Object.fromEntries(Object.entries(await searchParams).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v])) as Record<string, string | undefined>;
  const f = taskFiltersSchema.parse(raw);
  const team = can(ctx, "tasks:read_all");
  const view = f.view === "team" && !team ? "mine" : (f.view ?? "mine");
  const now = requestNow();
  const [{ rows, total, page, pageCount }, options] = [await listTasks(ctx, { ...f, view }, new Date(now)), await getTaskFormOptions(ctx)];
  const base = `/${ctx.agencySlug}/tasks`;
  const href = (patch: Record<string, string | undefined>) => {
    const qs = new URLSearchParams(Object.entries({ view: view === "mine" ? undefined : view, status: raw.status, due: raw.due, priority: raw.priority, assignee: raw.assignee, ...patch }).filter((e): e is [string, string] => !!e[1]));
    return `${base}${qs.size ? `?${qs}` : ""}`;
  };
  const chip = (active: boolean, label: string, to: string) => (
    <Button key={label} asChild size="xs" variant={active ? "default" : "outline"}>
      <Link href={to} aria-current={active ? "true" : undefined}>
        {label}
      </Link>
    </Button>
  );

  return (
    <div className="grid gap-6">
      <PageHeader
        title="Tasks"
        description={
          <>
            Internal to-dos for the team. Calls and meetings with clients are{" "}
            <Link href={`/${ctx.agencySlug}/follow-ups`} className="text-primary hover:underline">
              follow-ups
            </Link>
            ; both appear together there by day and on the calendar.
          </>
        }
        actions={<TaskDialog agencySlug={ctx.agencySlug} assignees={options.assignees} branches={options.branches} />}
      />
      <LinkTabs
        active={view}
        tabs={[
          { key: "mine", label: "Assigned to me", href: href({ view: undefined, assignee: undefined }) },
          { key: "created", label: "Created by me", href: href({ view: "created", assignee: undefined }) },
          ...(team ? [{ key: "team", label: "Team", href: href({ view: "team" }) }] : []),
        ]}
      />
      <div className="flex flex-wrap items-center gap-1.5 text-sm">
        <span className="mr-1 text-muted-foreground">Status</span>
        {chip(!raw.status, "Open", href({ status: undefined }))}
        {TASK_STATUSES.filter((s) => s !== "OPEN").map((s) => chip(raw.status === s, TASK_STATUS_LABELS[s], href({ status: s })))}
        <span className="mr-1 ml-3 text-muted-foreground">Due</span>
        {chip(!raw.due, "Any", href({ due: undefined }))}
        {chip(raw.due === "overdue", "Overdue", href({ due: "overdue" }))}
        {chip(raw.due === "today", "By today", href({ due: "today" }))}
        {chip(raw.due === "week", "This week", href({ due: "week" }))}
        {raw.priority ? <span className={cn("ml-3 text-xs")}>Priority: {TASK_PRIORITY_LABELS[f.priority!]} · <Link href={href({ priority: undefined })} className="text-primary hover:underline">clear</Link></span> : null}
      </div>
      {view === "team" && options.assignees.length ? (
        <div className="flex flex-wrap items-center gap-1.5 text-sm">
          <span className="mr-1 text-muted-foreground">Counsellor</span>
          {chip(!raw.assignee, "Everyone", href({ assignee: undefined }))}
          {options.assignees.map((a) => chip(raw.assignee === a.id, a.name, href({ assignee: a.id })))}
        </div>
      ) : null}
      {rows.length === 0 ? (
        <EmptyState icon={ListChecks} title={total === 0 && !raw.status && !raw.due ? "No open tasks" : "No tasks match"} description="Create a task for yourself or a colleague, or add one from a lead, student or application." />
      ) : (
        <div className="grid gap-3">
          <TaskList agencySlug={ctx.agencySlug} now={now} assignees={options.assignees} tasks={rows.map((t) => toTaskItem(t, ctx.agencySlug))} />
          <Pagination basePath={base} query={raw} page={page} pageCount={pageCount} total={total} pageSize={PAGE_SIZE} />
        </div>
      )}
    </div>
  );
}
