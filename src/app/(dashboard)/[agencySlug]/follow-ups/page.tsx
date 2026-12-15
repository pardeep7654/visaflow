import type { Metadata } from "next";
import Link from "next/link";
import { CalendarDays, ChevronLeft, ChevronRight, List } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/shared/page-header";
import { FollowUpList, type FollowUpItem } from "@/features/follow-ups/components/follow-up-list";
import { FOLLOW_UP_TYPE_LABELS } from "@/lib/leads/constants";
import { requestNow } from "@/lib/time";
import { cn } from "@/lib/utils";
import { requirePagePermission, requireTenant } from "@/lib/tenant";
import { followUpFiltersSchema } from "@/lib/validations/leads";
import { getFollowUpBoard, getFollowUpCalendar, type FollowUpRow } from "@/server/services/follow-up.service";
import { getTaskBoard, getTaskCalendar, getTaskFormOptions, type TaskRow } from "@/server/services/task.service";
import { TaskDialog } from "@/features/tasks/components/task-dialog";
import { TaskList } from "@/features/tasks/components/task-list";
import { toTaskItem } from "@/features/tasks/serialize";
import { can } from "@/lib/tenant";

export const metadata: Metadata = { title: "Follow-ups & tasks" };

const IST_OFFSET_MS = 5.5 * 3_600_000;
const timeFmt = new Intl.DateTimeFormat("en-IN", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });
const monthFmt = new Intl.DateTimeFormat("en-IN", { month: "long", year: "numeric", timeZone: "UTC" });

function toItem(f: FollowUpRow): FollowUpItem {
  const parent = f.lead
    ? { kind: "lead" as const, id: f.lead.id, name: f.lead.fullName, phone: f.lead.phone }
    : f.student
      ? { kind: "student" as const, id: f.student.id, name: f.student.fullName, phone: f.student.phone }
      : undefined;
  return {
    id: f.id,
    type: f.type,
    status: f.status,
    outcome: f.outcome,
    scheduledAt: f.scheduledAt.toISOString(),
    completedAt: f.completedAt?.toISOString() ?? null,
    notes: f.notes,
    assignee: f.assignee?.user.name ?? null,
    completedBy: f.completedBy?.name ?? null,
    parent,
  };
}

function currentIstMonth() {
  const d = new Date(Date.now() + IST_OFFSET_MS);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

function shiftMonth(month: string, delta: number) {
  const [y, m] = month.split("-").map(Number) as [number, number];
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

export default async function FollowUpsPage({ params, searchParams }: PageProps<"/[agencySlug]/follow-ups">) {
  const { agencySlug } = await params;
  const ctx = await requireTenant(agencySlug);
  requirePagePermission(ctx, "tasks:manage");
  const raw = await searchParams;
  const f = followUpFiltersSchema.parse(Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v])));
  const view = f.view ?? "list";
  const mine = f.mine === "1";
  // One counsellor's work: only for members who can see the team's tasks.
  const team = can(ctx, "tasks:read_all");
  const assignee = team ? f.assignee : undefined;
  const options = await getTaskFormOptions(ctx);
  const base = `/${ctx.agencySlug}/follow-ups`;
  const qs = (patch: Record<string, string | undefined>) => {
    const next = new URLSearchParams(Object.entries({ view: view === "calendar" ? "calendar" : undefined, mine: mine ? "1" : undefined, month: f.month, assignee, ...patch }).filter((e): e is [string, string] => !!e[1]));
    const s = next.toString();
    return s ? `${base}?${s}` : base;
  };

  return (
    <div className="grid gap-6">
      <PageHeader
        title="Follow-ups & tasks"
        description="Your work by day: client follow-ups (calls, meetings, messages) and internal tasks, across the records you can access."
        actions={
          <div className="flex flex-wrap gap-2">
            <TaskDialog agencySlug={ctx.agencySlug} assignees={options.assignees} branches={options.branches} />
            <Button asChild variant={mine ? "secondary" : "outline"} size="sm">
              <Link href={qs({ mine: mine ? undefined : "1", assignee: undefined })}>{mine ? "Showing: mine" : "Show only mine"}</Link>
            </Button>
            <div className="flex rounded-lg border p-0.5" role="group" aria-label="View">
              <Link href={qs({ view: undefined })} aria-current={view === "list" ? "page" : undefined} className={cn("flex items-center gap-1.5 rounded-md px-2.5 py-1 text-sm", view === "list" ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground")}>
                <List className="size-4" /> List
              </Link>
              <Link href={qs({ view: "calendar" })} aria-current={view === "calendar" ? "page" : undefined} className={cn("flex items-center gap-1.5 rounded-md px-2.5 py-1 text-sm", view === "calendar" ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground")}>
                <CalendarDays className="size-4" /> Calendar
              </Link>
            </div>
          </div>
        }
      />
      {team && options.assignees.length ? (
        <div className="flex flex-wrap items-center gap-1.5 text-sm" aria-label="Counsellor">
          <span className="mr-1 text-muted-foreground">Counsellor</span>
          <Button asChild size="xs" variant={!assignee ? "default" : "outline"}>
            <Link href={qs({ assignee: undefined })}>Everyone</Link>
          </Button>
          {options.assignees.map((a) => (
            <Button key={a.id} asChild size="xs" variant={assignee === a.id ? "default" : "outline"}>
              <Link href={qs({ assignee: a.id, mine: undefined })}>{a.name}</Link>
            </Button>
          ))}
        </div>
      ) : null}
      {view === "list" ? (
        <ListView agencySlug={ctx.agencySlug} ctx={ctx} mine={mine} assignee={assignee} assignees={options.assignees} />
      ) : (
        <CalendarView ctx={ctx} mine={mine} assignee={assignee} month={f.month ?? currentIstMonth()} qs={qs} />
      )}
    </div>
  );
}

async function ListView({ agencySlug, ctx, mine, assignee, assignees }: { agencySlug: string; ctx: Awaited<ReturnType<typeof requireTenant>>; mine: boolean; assignee?: string; assignees: { id: string; name: string }[] }) {
  const now = requestNow();
  const board = await getFollowUpBoard(ctx, { mine, assignee });
  const tasks = await getTaskBoard(ctx, { mine, assignee }, new Date(now));
  const sections = [
    { key: "overdue", title: "Overdue", items: board.overdue, tasks: tasks.overdue, tone: "text-destructive" },
    { key: "today", title: "Today", items: board.today, tasks: tasks.today, tone: "" },
    { key: "upcoming", title: "Upcoming", items: board.upcoming, tasks: tasks.upcoming, tone: "" },
  ];
  return (
    <div className="grid gap-6">
      {sections.map((s) => (
        <section key={s.key} aria-labelledby={`fu-${s.key}`} className="grid gap-2">
          <h2 id={`fu-${s.key}`} className={cn("text-sm font-semibold", s.tone)}>
            {s.title} <span className="font-normal text-muted-foreground">({s.items.length + s.tasks.length})</span>
          </h2>
          <FollowUpList agencySlug={agencySlug} now={now} canManage items={s.items.map(toItem)} emptyText={s.key === "overdue" ? "No overdue follow-ups — nice work." : "No follow-ups scheduled."} />
          {s.tasks.length ? <TaskList agencySlug={agencySlug} now={now} assignees={assignees} tasks={s.tasks.map((t) => toTaskItem(t, agencySlug))} /> : null}
        </section>
      ))}
    </div>
  );
}

async function CalendarView({ ctx, mine, assignee, month, qs }: { ctx: Awaited<ReturnType<typeof requireTenant>>; mine: boolean; assignee?: string; month: string; qs: (p: Record<string, string | undefined>) => string }) {
  const rows = await getFollowUpCalendar(ctx, { month, mine, assignee });
  const taskRows = await getTaskCalendar(ctx, { month, mine, assignee });
  const tasksByDay = new Map<number, TaskRow[]>();
  for (const t of taskRows) {
    const day = new Date(t.dueAt!.getTime() + IST_OFFSET_MS).getUTCDate();
    tasksByDay.set(day, [...(tasksByDay.get(day) ?? []), t]);
  }
  const [y, m] = month.split("-").map(Number) as [number, number];
  const first = new Date(Date.UTC(y, m - 1, 1));
  const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const lead = (first.getUTCDay() + 6) % 7; // Monday-first grid
  const byDay = new Map<number, FollowUpRow[]>();
  for (const r of rows) {
    const day = new Date(r.scheduledAt.getTime() + IST_OFFSET_MS).getUTCDate();
    byDay.set(day, [...(byDay.get(day) ?? []), r]);
  }
  const now = requestNow();
  const todayKey = currentIstMonth() === month ? new Date(now + IST_OFFSET_MS).getUTCDate() : -1;
  const cells = [...Array.from({ length: lead }, () => null), ...Array.from({ length: daysInMonth }, (_, i) => i + 1)];

  return (
    <section className="grid gap-3" aria-label={`Follow-ups in ${monthFmt.format(first)}`}>
      <div className="flex items-center justify-between">
        <Button asChild variant="outline" size="sm">
          <Link href={qs({ month: shiftMonth(month, -1) })} aria-label="Previous month">
            <ChevronLeft /> Prev
          </Link>
        </Button>
        <h2 className="font-semibold">{monthFmt.format(first)}</h2>
        <Button asChild variant="outline" size="sm">
          <Link href={qs({ month: shiftMonth(month, 1) })} aria-label="Next month">
            Next <ChevronRight />
          </Link>
        </Button>
      </div>
      <div className="overflow-x-auto">
        <div className="grid min-w-[44rem] grid-cols-7 overflow-hidden rounded-xl border bg-card text-sm shadow-xs">
          {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => (
            <div key={d} className="border-b bg-muted/40 px-2 py-1.5 text-xs font-semibold text-muted-foreground">
              {d}
            </div>
          ))}
          {cells.map((day, i) => (
            <div key={i} className={cn("min-h-24 border-r border-b p-1.5 [&:nth-child(7n)]:border-r-0", !day && "bg-muted/20")}>
              {day ? (
                <>
                  <p className={cn("mb-1 text-xs font-medium", day === todayKey && "inline-flex size-5 items-center justify-center rounded-full bg-primary text-primary-foreground")}>{day}</p>
                  <ul className="grid gap-1">
                    {(byDay.get(day) ?? []).slice(0, 4).map((r) => {
                      const name = r.lead?.fullName ?? r.student?.fullName ?? "";
                      const href = r.lead ? `/${ctx.agencySlug}/leads/${r.lead.id}?tab=follow-ups` : `/${ctx.agencySlug}/students/${r.student?.id}?tab=follow-ups`;
                      const overdue = r.status === "PENDING" && r.scheduledAt.getTime() < now;
                      return (
                        <li key={r.id}>
                          <Link
                            href={href}
                            title={`${FOLLOW_UP_TYPE_LABELS[r.type]} · ${name}`}
                            className={cn(
                              "block truncate rounded px-1.5 py-0.5 text-[0.7rem]",
                              r.status === "COMPLETED" ? "bg-success/10 text-success line-through" : overdue ? "bg-destructive/10 text-destructive" : "bg-primary/10 text-primary",
                            )}
                          >
                            {timeFmt.format(r.scheduledAt)} {name}
                          </Link>
                        </li>
                      );
                    })}
                    {(byDay.get(day)?.length ?? 0) > 4 ? <li className="px-1 text-[0.7rem] text-muted-foreground">+{(byDay.get(day)?.length ?? 0) - 4} more</li> : null}
                    {(tasksByDay.get(day) ?? []).slice(0, 3).map((t) => {
                      const overdue = (t.status === "OPEN" || t.status === "IN_PROGRESS") && t.dueAt!.getTime() < now;
                      return (
                        <li key={t.id}>
                          <Link
                            href={`/${ctx.agencySlug}/tasks`}
                            title={`Task · ${t.title}`}
                            className={cn(
                              "block truncate rounded border border-dashed px-1.5 py-0.5 text-[0.7rem]",
                              t.status === "DONE" ? "border-success/40 text-success line-through" : overdue ? "border-destructive/50 text-destructive" : "border-primary/40 text-foreground",
                            )}
                          >
                            ✓ {t.title}
                          </Link>
                        </li>
                      );
                    })}
                    {(tasksByDay.get(day)?.length ?? 0) > 3 ? <li className="px-1 text-[0.7rem] text-muted-foreground">+{(tasksByDay.get(day)?.length ?? 0) - 3} more tasks</li> : null}
                  </ul>
                </>
              ) : null}
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
