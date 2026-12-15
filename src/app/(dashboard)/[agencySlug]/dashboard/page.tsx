import type { Metadata } from "next";
import Link from "next/link";
import { BadgeCheck, Building, IndianRupee, ListChecks, Wallet, CalendarClock, CircleCheck, CircleDashed, CreditCard, FileClock, FolderKanban, GraduationCap, PartyPopper, Send, TrendingUp, UserRoundPlus, Users } from "lucide-react";
import { StatCard } from "@/components/shared/stat-card";
import { FormAlert } from "@/components/shared/form-alert";
import { ROLE_LABELS } from "@/lib/permissions";
import { can, requireTenant } from "@/lib/tenant";
import { getAgencyOverview } from "@/server/services/agency.service";
import { getLeadStats } from "@/server/services/lead.service";
import { getActiveClientUsage } from "@/server/services/student.service";
import { getApplicationStats } from "@/server/services/application.service";
import { getDocumentStats } from "@/server/services/document.service";
import { APPLICATION_STATUS_LABELS, APPLICATION_STATUSES, OPEN_APPLICATION_STATUSES } from "@/lib/applications/constants";
import { SimpleBarChart } from "@/components/charts/simple-bar-chart";
import { formatInr } from "@/lib/finance/money";
import { getFinanceDashboard } from "@/server/services/report.service";
import { getTaskStats } from "@/server/services/task.service";
import { requestNow } from "@/lib/time";

export const metadata: Metadata = { title: "Dashboard" };

const chartMonth = new Intl.DateTimeFormat("en-IN", { month: "short", timeZone: "UTC" });

const SUBSCRIPTION_LABEL: Record<string, string> = {
  TRIALING: "Free trial",
  ACTIVE: "Active",
  PAST_DUE: "Payment overdue",
  PAUSED: "Paused",
  CANCELLED: "Cancelled",
  EXPIRED: "Expired",
};

function daysUntil(date: Date | null | undefined): number | null {
  if (!date) return null;
  return Math.max(0, Math.ceil((date.getTime() - Date.now()) / 86_400_000));
}

function greeting(): string {
  const hour = Number(
    new Intl.DateTimeFormat("en-IN", { hour: "numeric", hour12: false, timeZone: "Asia/Kolkata" }).format(new Date()),
  );
  if (hour < 12) return "Good morning";
  if (hour < 17) return "Good afternoon";
  return "Good evening";
}

export default async function DashboardPage({ params, searchParams }: PageProps<"/[agencySlug]/dashboard">) {
  const { agencySlug } = await params;
  const { welcome, joined } = await searchParams;
  const tenant = await requireTenant(agencySlug);
  const { agency, activeMembers, branches, subscription } = await getAgencyOverview(tenant);
  const [leadStats, clientUsage] = await Promise.all([
    can(tenant, "leads:read") ? getLeadStats(tenant) : Promise.resolve(null),
    can(tenant, "students:read") ? getActiveClientUsage(tenant) : Promise.resolve(null),
  ]);
  const appStats = can(tenant, "applications:read") ? await getApplicationStats(tenant) : null;
  const docStats = await getDocumentStats(tenant, new Date(requestNow()));
  const totalApplications = appStats ? Object.values(appStats).reduce((a, b) => a + b, 0) : 0;
  const nowDate = new Date(requestNow());
  const finance = await getFinanceDashboard(tenant, nowDate);
  const taskStats = await getTaskStats(tenant, nowDate);

  const trialDays = subscription?.status === "TRIALING" ? daysUntil(subscription.trialEndsAt) : null;
  const showBilling = can(tenant, "billing:manage") || can(tenant, "agency:settings");

  const seatLimit = subscription ? subscription.plan.maxStaff + subscription.extraSeats : null;
  const checklist: { label: string; done: boolean; phase?: number; href?: string }[] = [
    { label: "Create your account and verify your email", done: true },
    { label: "Set up your agency workspace", done: true },
    {
      label: "Invite your team",
      done: activeMembers > 1,
      href: can(tenant, "team:manage") ? `/${tenant.agencySlug}/team` : undefined,
    },
    {
      label: "Capture your first lead",
      done: (leadStats?.total ?? 0) > 0,
      href: can(tenant, "leads:create") ? `/${tenant.agencySlug}/leads/new` : undefined,
    },
    {
      label: "Convert a lead into a student",
      done: (clientUsage?.active ?? 0) > 0,
      href: can(tenant, "leads:read") ? `/${tenant.agencySlug}/leads?view=board` : undefined,
    },
    {
      label: "Open your first visa application",
      done: totalApplications > 0,
      href: can(tenant, "students:read") ? `/${tenant.agencySlug}/students` : undefined,
    },
  ];

  return (
    <div className="grid gap-8">
      {welcome === "1" ? (
        <FormAlert tone="success">
          <span className="inline-flex items-center gap-1.5 font-semibold">
            <PartyPopper className="size-4" /> {agency.name} is ready.
          </span>{" "}
          Your Head Office branch has been created and your trial has started.
        </FormAlert>
      ) : null}
      {joined === "1" ? (
        <FormAlert tone="success">
          <span className="inline-flex items-center gap-1.5 font-semibold">
            <PartyPopper className="size-4" /> Welcome to {agency.name}!
          </span>{" "}
          You&apos;ve joined the team as {ROLE_LABELS[tenant.role]}.
        </FormAlert>
      ) : null}

      <div>
        <p className="text-sm font-medium text-muted-foreground">{greeting()}</p>
        <h1 className="mt-0.5 text-2xl font-bold tracking-tight sm:text-3xl">{agency.name}</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {agency.city}, {agency.state} · Workspace since{" "}
          {new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeZone: "Asia/Kolkata" }).format(agency.createdAt)}
        </p>
      </div>

      <section aria-label="Agency summary" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="Active team members"
          value={activeMembers}
          icon={Users}
          sub={seatLimit !== null ? `${seatLimit} user${seatLimit === 1 ? "" : "s"} on your plan` : undefined}
        />
        <StatCard
          label="Branches"
          value={branches}
          icon={Building}
          sub={subscription ? `Plan allows ${subscription.plan.maxBranches}` : undefined}
        />
        {showBilling && subscription ? (
          <>
            <StatCard
              label="Plan"
              value={subscription.plan.name}
              icon={CreditCard}
              sub={SUBSCRIPTION_LABEL[subscription.status] ?? subscription.status}
            />
            <StatCard
              label={trialDays !== null ? "Trial remaining" : "Renews"}
              value={
                trialDays !== null
                  ? `${trialDays} day${trialDays === 1 ? "" : "s"}`
                  : subscription.currentPeriodEnd
                    ? new Intl.DateTimeFormat("en-IN", { dateStyle: "medium" }).format(subscription.currentPeriodEnd)
                    : "—"
              }
              icon={CalendarClock}
              sub={
                trialDays !== null && subscription.trialEndsAt
                  ? `Ends ${new Intl.DateTimeFormat("en-IN", { dateStyle: "medium" }).format(subscription.trialEndsAt)}`
                  : undefined
              }
            />
          </>
        ) : null}
      </section>

      {leadStats || clientUsage ? (
        <section aria-label="Leads and students" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {leadStats ? (
            <>
              <Link href={`/${tenant.agencySlug}/leads`} className="rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-ring">
                <StatCard label="Open leads" value={leadStats.total} icon={UserRoundPlus} sub={`${leadStats.newThisMonth} new this month`} className="h-full transition-colors hover:border-primary/40" />
              </Link>
              <Link href={`/${tenant.agencySlug}/follow-ups`} className="rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-ring">
                <StatCard label="Overdue follow-ups" value={leadStats.overdueFollowUps} icon={CalendarClock} sub={leadStats.overdueFollowUps ? "Needs attention" : "All on track"} className="h-full transition-colors hover:border-primary/40" />
              </Link>
              <StatCard label="Conversion rate" value={`${leadStats.conversionRate}%`} icon={TrendingUp} sub={leadStats.topSources[0] ? `Top source: ${leadStats.topSources[0].name}` : undefined} />
            </>
          ) : null}
          {clientUsage ? (
            <Link href={`/${tenant.agencySlug}/students`} className="rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-ring">
              <StatCard
                label="Active students"
                value={clientUsage.limit !== null ? `${clientUsage.active} / ${clientUsage.limit}` : clientUsage.active}
                icon={GraduationCap}
                sub={clientUsage.limit !== null ? `Active-client limit on ${clientUsage.planName}` : "Unlimited clients"}
                className="h-full transition-colors hover:border-primary/40"
              />
            </Link>
          ) : null}
        </section>
      ) : null}

      {appStats || docStats ? (
        <section aria-label="Applications and documents" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {appStats ? (
            <>
              <Link href={`/${tenant.agencySlug}/applications`} className="rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-ring">
                <StatCard
                  label="Open applications"
                  value={OPEN_APPLICATION_STATUSES.reduce((sum, st) => sum + appStats[st], 0)}
                  icon={FolderKanban}
                  sub={`${appStats.DOCUMENTS_PENDING} waiting for documents`}
                  className="h-full transition-colors hover:border-primary/40"
                />
              </Link>
              <Link href={`/${tenant.agencySlug}/applications?view=board`} className="rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-ring">
                <StatCard label="Submitted / visa filed" value={appStats.SUBMITTED + appStats.OFFER_RECEIVED + appStats.VISA_FILED} icon={Send} sub={`${appStats.OFFER_RECEIVED} with offers`} className="h-full transition-colors hover:border-primary/40" />
              </Link>
              <StatCard label="Visas approved" value={appStats.APPROVED} icon={BadgeCheck} sub={`${appStats.REFUSED} refused`} />
            </>
          ) : null}
          {docStats ? (
            <Link href={`/${tenant.agencySlug}/documents`} className="rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-ring">
              <StatCard
                label="Documents to verify"
                value={docStats.awaitingReview}
                icon={FileClock}
                sub={docStats.expiringSoon ? `${docStats.expiringSoon} expiring within 30 days` : "None expiring soon"}
                className="h-full transition-colors hover:border-primary/40"
              />
            </Link>
          ) : null}
        </section>
      ) : null}

      {finance || taskStats ? (
        <section aria-label="Finance and tasks" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {finance ? (
            <>
              <Link href={`/${tenant.agencySlug}/reports?tab=collections`} className="rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-ring">
                <StatCard label="Collected this month" value={formatInr(finance.collectedThisMonth)} icon={IndianRupee} sub="Net of refunds" className="h-full transition-colors hover:border-primary/40" />
              </Link>
              <Link href={`/${tenant.agencySlug}/reports?tab=outstanding`} className="rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-ring">
                <StatCard label="Outstanding" value={formatInr(finance.outstanding)} icon={Wallet} sub={finance.overdueCount ? `${formatInr(finance.overdue)} overdue on ${finance.overdueCount} invoice${finance.overdueCount === 1 ? "" : "s"}` : "Nothing overdue"} className="h-full transition-colors hover:border-primary/40" />
              </Link>
            </>
          ) : null}
          {taskStats ? (
            <Link href={`/${tenant.agencySlug}/follow-ups`} className="rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-ring">
              <StatCard label="My tasks due" value={taskStats.dueToday + taskStats.overdue} icon={ListChecks} sub={taskStats.overdue ? `${taskStats.overdue} overdue · ${taskStats.open} open in total` : `${taskStats.open} open in total`} className="h-full transition-colors hover:border-primary/40" />
            </Link>
          ) : null}
        </section>
      ) : null}

      {finance || (appStats && totalApplications) ? (
        <section aria-label="Charts" className="grid gap-4 lg:grid-cols-2">
          {finance ? (
            <div className="rounded-xl border bg-card p-4 shadow-xs">
              <h2 className="mb-2 text-sm font-semibold">Net collections, last 6 months</h2>
              <SimpleBarChart title="Net collections" format="inr-paise" data={finance.months.map((m) => ({ label: chartMonth.format(new Date(`${m.month}-01`)), value: m.net }))} />
            </div>
          ) : null}
          {appStats && totalApplications ? (
            <div className="rounded-xl border bg-card p-4 shadow-xs">
              <h2 className="mb-2 text-sm font-semibold">Applications by status</h2>
              <SimpleBarChart
                title="Applications"
                format="count"
                data={APPLICATION_STATUSES.filter((st) => appStats[st] > 0).map((st) => ({ label: APPLICATION_STATUS_LABELS[st], value: appStats[st] }))}
              />
            </div>
          ) : null}
        </section>
      ) : null}

      <section aria-labelledby="getting-started" className="rounded-xl border bg-card shadow-xs">
        <div className="border-b px-5 py-4">
          <h2 id="getting-started" className="font-semibold">
            Getting started
          </h2>
          <p className="text-sm text-muted-foreground">The core client journey, from first enquiry to visa application.</p>
        </div>
        <ol className="divide-y">
          {checklist.map((item) => (
            <li key={item.label} className="flex items-center gap-3 px-5 py-3.5 text-sm">
              {item.done ? (
                <CircleCheck className="size-5 shrink-0 text-success" aria-label="Done" />
              ) : (
                <CircleDashed className="size-5 shrink-0 text-muted-foreground" aria-label="Not yet available" />
              )}
              {item.href && !item.done ? (
                <Link href={item.href} className="font-medium text-primary hover:underline">
                  {item.label}
                </Link>
              ) : (
                <span className={item.done ? "text-muted-foreground line-through decoration-muted-foreground/40" : ""}>
                  {item.label}
                </span>
              )}
              {!item.done && item.phase ? (
                <span className="ml-auto rounded-md bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">
                  Phase {item.phase}
                </span>
              ) : null}
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}
