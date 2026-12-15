import type { Metadata } from "next";
import Link from "next/link";
import { BarChart3, Download, Lock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { SimpleBarChart } from "@/components/charts/simple-bar-chart";
import { StatCard } from "@/components/shared/stat-card";
import { FormAlert } from "@/components/shared/form-alert";
import { LinkTabs } from "@/components/shared/link-tabs";
import { EmptyState, PageHeader } from "@/components/shared/page-header";
import { EXPENSE_CATEGORY_LABELS, PAYMENT_METHOD_LABELS } from "@/lib/finance/constants";
import { formatInr } from "@/lib/finance/money";
import { requirePagePermission, requireTenant } from "@/lib/tenant";
import { requestNow } from "@/lib/time";
import { reportFiltersSchema } from "@/lib/validations/finance";
import {
  getCollectionsBreakdown,
  getCollectionsReport,
  getExpenseReport,
  getGstSummary,
  getLeadSourceReport,
  getOutstandingReport,
  getReportAccess,
  resolvePeriod,
} from "@/server/services/report.service";
import { getTaskFormOptions } from "@/server/services/task.service";
import type { PaymentMethod } from "@/generated/prisma/enums";
import { z } from "zod";

export const metadata: Metadata = { title: "Reports" };

const monthFmt = new Intl.DateTimeFormat("en-IN", { month: "short", year: "2-digit", timeZone: "UTC" });
const dateFmt = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const TABS = ["leads", "collections", "outstanding", "gst", "expenses"] as const;
const ADVANCED: readonly string[] = ["gst", "expenses"];

function Table({ head, rows, foot }: { head: string[]; rows: (string | number)[][]; foot?: (string | number)[] }) {
  return (
    <div className="overflow-x-auto rounded-xl border bg-card shadow-xs">
      <table className="w-full text-sm">
        <thead className="bg-muted/40 text-left text-xs text-muted-foreground">
          <tr>
            {head.map((h, i) => (
              <th key={h} className={i ? "px-3 py-2 text-right font-medium" : "px-4 py-2 font-medium"}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y">
          {rows.map((r, i) => (
            <tr key={i}>
              {r.map((c, j) => (
                <td key={j} className={j ? "px-3 py-2 text-right tabular-nums" : "px-4 py-2"}>
                  {c}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
        {foot ? (
          <tfoot className="border-t font-semibold">
            <tr>
              {foot.map((c, j) => (
                <td key={j} className={j ? "px-3 py-2 text-right tabular-nums" : "px-4 py-2"}>
                  {c}
                </td>
              ))}
            </tr>
          </tfoot>
        ) : null}
      </table>
    </div>
  );
}

function ProOnly({ planName }: { planName: string }) {
  return <EmptyState icon={Lock} title="Advanced reports are part of the Pro plan" description={`Your agency is on ${planName || "another plan"}. Basic reports (lead sources, collections by month, outstanding) are always available.`} />;
}

export default async function ReportsPage({ params, searchParams }: PageProps<"/[agencySlug]/reports">) {
  const { agencySlug } = await params;
  const ctx = await requireTenant(agencySlug);
  requirePagePermission(ctx, "reports:view");
  const raw = Object.fromEntries(Object.entries(await searchParams).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v])) as Record<string, string | undefined>;
  const f = reportFiltersSchema.parse(raw);
  const tabParam = z.enum(TABS).safeParse(raw.tab);
  const tab = tabParam.success ? tabParam.data : "leads";
  const now = new Date(requestNow());
  const access = await getReportAccess(ctx);
  const period = resolvePeriod(f, now);
  const branches = (await getTaskFormOptions(ctx).catch(() => ({ branches: [] as { id: string; name: string }[] }))).branches;
  const base = `/${ctx.agencySlug}/reports`;
  const q = (patch: Record<string, string | undefined>) => {
    const s = new URLSearchParams(Object.entries({ tab: tab === "leads" ? undefined : tab, from: f.from, to: f.to, branchId: f.branchId, ...patch }).filter((e): e is [string, string] => !!e[1]));
    return s.size ? `${base}?${s}` : base;
  };
  const today = new Date(now.getTime() + 5.5 * 3_600_000).toISOString().slice(0, 10);
  const fyStart = `${Number(today.slice(5, 7)) >= 4 ? today.slice(0, 4) : Number(today.slice(0, 4)) - 1}-04-01`;
  const lastMonthEnd = new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 1, 0)).toISOString().slice(0, 10);
  const presets = [
    { label: "This month", from: undefined, to: undefined },
    { label: "Last month", from: `${lastMonthEnd.slice(0, 7)}-01`, to: lastMonthEnd },
    { label: "This financial year", from: fyStart, to: today },
  ];
  const csv = (report: string) => `/api/agencies/${ctx.agencySlug}/reports/${report}?${new URLSearchParams(Object.entries({ from: period.from, to: period.to, branchId: f.branchId }).filter((e): e is [string, string] => !!e[1]))}`;
  const exportButton = (report: string) =>
    access.advanced ? (
      <Button asChild size="sm" variant="outline">
        <a href={csv(report)} download>
          <Download /> Export CSV
        </a>
      </Button>
    ) : null;

  return (
    <div className="grid gap-6">
      <PageHeader title="Reports" description={`${period.label} (${dateFmt.format(new Date(period.from))} – ${dateFmt.format(new Date(period.to))}). Figures come straight from your records.`} />
      <div className="flex flex-wrap items-center gap-1.5 text-sm">
        {presets.map((p) => (
          <Button key={p.label} asChild size="xs" variant={(f.from ?? undefined) === p.from && (f.to ?? undefined) === p.to ? "default" : "outline"}>
            <Link href={q({ from: p.from, to: p.to })}>{p.label}</Link>
          </Button>
        ))}
        <form className="ml-2 flex flex-wrap items-center gap-1.5" action={base}>
          {tab !== "leads" ? <input type="hidden" name="tab" value={tab} /> : null}
          {f.branchId ? <input type="hidden" name="branchId" value={f.branchId} /> : null}
          <label className="text-xs text-muted-foreground" htmlFor="r-from">
            From
          </label>
          <input id="r-from" name="from" type="date" defaultValue={period.from} className="h-7 rounded-md border bg-transparent px-2 text-xs" />
          <label className="text-xs text-muted-foreground" htmlFor="r-to">
            to
          </label>
          <input id="r-to" name="to" type="date" defaultValue={period.to} className="h-7 rounded-md border bg-transparent px-2 text-xs" />
          <Button type="submit" size="xs" variant="outline">
            Apply
          </Button>
        </form>
        {branches.length > 1 ? (
          <span className="ml-auto flex flex-wrap gap-1.5">
            <Button asChild size="xs" variant={!f.branchId ? "default" : "outline"}>
              <Link href={q({ branchId: undefined })}>All branches</Link>
            </Button>
            {branches.map((b) => (
              <Button key={b.id} asChild size="xs" variant={f.branchId === b.id ? "default" : "outline"}>
                <Link href={q({ branchId: b.id })}>{b.name}</Link>
              </Button>
            ))}
          </span>
        ) : null}
      </div>
      <LinkTabs
        active={tab}
        tabs={[
          { key: "leads", label: "Lead sources", href: q({ tab: undefined }) },
          ...(access.finance
            ? [
                { key: "collections", label: "Collections", href: q({ tab: "collections" }) },
                { key: "outstanding", label: "Outstanding", href: q({ tab: "outstanding" }) },
                { key: "gst", label: `GST summary${access.advanced ? "" : " (Pro)"}`, href: q({ tab: "gst" }) },
              ]
            : []),
          { key: "expenses", label: `Expenses & net${access.advanced ? "" : " (Pro)"}`, href: q({ tab: "expenses" }) },
        ]}
      />

      {ADVANCED.includes(tab) && !access.advanced ? <ProOnly planName={access.planName} /> : null}

      {tab === "leads"
        ? await (async () => {
            const r = await getLeadSourceReport(ctx, f, now);
            if (!r.rows.length) return <EmptyState icon={BarChart3} title="No leads in this period" />;
            return (
              <div className="grid gap-4">
                <div className="grid gap-4 sm:grid-cols-3">
                  <StatCard label="Leads" value={r.totals.leads} icon={BarChart3} />
                  <StatCard label="Converted to students" value={r.totals.converted} icon={BarChart3} />
                  <StatCard label="Conversion rate" value={`${r.totals.rate}%`} icon={BarChart3} sub="Of leads created in the period" />
                </div>
                <section className="rounded-xl border bg-card p-4 shadow-xs">
                  <h2 className="mb-2 text-sm font-semibold">Conversion rate by source</h2>
                  <SimpleBarChart title="Conversion rate" format="percent" data={r.rows.map((x) => ({ label: x.source, value: x.rate }))} />
                </section>
                <div className="flex justify-end">{exportButton("lead-sources")}</div>
                <Table head={["Source", "Leads", "Converted", "Conversion rate"]} rows={r.rows.map((x) => [x.source, x.leads, x.converted, `${x.rate}%`])} foot={["Total", r.totals.leads, r.totals.converted, `${r.totals.rate}%`]} />
              </div>
            );
          })()
        : null}

      {tab === "collections" && access.finance
        ? await (async () => {
            const r = await getCollectionsReport(ctx, f, now);
            const breakdown = access.advanced ? await getCollectionsBreakdown(ctx, f, now) : null;
            return (
              <div className="grid gap-4">
                <div className="grid gap-4 sm:grid-cols-3">
                  <StatCard label="Received" value={formatInr(r.totals.received)} icon={BarChart3} sub={`${r.totals.payments} payments`} />
                  <StatCard label="Refunded" value={formatInr(r.totals.refunded)} icon={BarChart3} />
                  <StatCard label="Net collections" value={formatInr(r.totals.net)} icon={BarChart3} />
                </div>
                {r.months.length ? (
                  <section className="rounded-xl border bg-card p-4 shadow-xs">
                    <h2 className="mb-2 text-sm font-semibold">Net collections by month</h2>
                    <SimpleBarChart title="Net collections" format="inr-paise" data={r.months.map((m) => ({ label: monthFmt.format(new Date(`${m.month}-01`)), value: m.net }))} />
                  </section>
                ) : null}
                <div className="flex justify-end">{exportButton("collections")}</div>
                <Table head={["Month", "Received", "Refunded", "Net"]} rows={r.months.map((m) => [monthFmt.format(new Date(`${m.month}-01`)), formatInr(m.received), formatInr(m.refunded), formatInr(m.net)])} foot={["Total", formatInr(r.totals.received), formatInr(r.totals.refunded), formatInr(r.totals.net)]} />
                {breakdown ? (
                  <div className="grid gap-4 lg:grid-cols-3">
                    <Table head={["Counsellor", "Received"]} rows={breakdown.byCounsellor.map((x) => [x.name, formatInr(x.amount)])} />
                    <Table head={["Branch", "Received"]} rows={breakdown.byBranch.map((x) => [x.name, formatInr(x.amount)])} />
                    <Table head={["Method", "Received"]} rows={breakdown.byMethod.map((x) => [PAYMENT_METHOD_LABELS[x.name as PaymentMethod] ?? x.name, formatInr(x.amount)])} />
                  </div>
                ) : (
                  <p className="text-xs text-muted-foreground">Breakdowns by counsellor, branch and payment method are available on the Pro plan.</p>
                )}
              </div>
            );
          })()
        : null}

      {tab === "outstanding" && access.finance
        ? await (async () => {
            const r = await getOutstandingReport(ctx, f, now);
            return (
              <div className="grid gap-4">
                <div className="grid gap-4 sm:grid-cols-3">
                  <StatCard label="Outstanding" value={formatInr(r.total)} icon={BarChart3} sub={`${r.rows.length} open invoices`} />
                  <StatCard label="Overdue" value={formatInr(r.overdue)} icon={BarChart3} sub={`${r.overdueCount} invoices past due`} />
                </div>
                <FormAlert tone="info">Outstanding is as of today and ignores the date range.</FormAlert>
                <Table
                  head={["Age past due", "Amount"]}
                  rows={[
                    ["Not yet due", formatInr(r.buckets.current)],
                    ["1–30 days", formatInr(r.buckets.d1_30)],
                    ["31–60 days", formatInr(r.buckets.d31_60)],
                    ["61–90 days", formatInr(r.buckets.d61_90)],
                    ["Over 90 days", formatInr(r.buckets.d90plus)],
                  ]}
                  foot={["Total", formatInr(r.total)]}
                />
                {r.rows.length ? (
                  <Table head={["Invoice", "Client", "Due", "Days late", "Balance"]} rows={r.rows.map((x) => [x.number ?? "", x.student, x.dueDate ? dateFmt.format(x.dueDate) : "—", x.daysLate, formatInr(x.balance)])} />
                ) : null}
              </div>
            );
          })()
        : null}

      {tab === "gst" && access.finance && access.advanced
        ? await (async () => {
            const r = await getGstSummary(ctx, f, now);
            return (
              <div className="grid gap-4">
                <FormAlert tone="info">Invoices issued in the period (void invoices excluded), grouped by the rate applied. Use it to prepare your returns with your accountant.</FormAlert>
                <div className="flex justify-end">{exportButton("gst")}</div>
                <Table
                  head={["Rate", "Taxable value", "CGST", "SGST", "IGST"]}
                  rows={r.rows.map((x) => [x.rate, formatInr(x.taxable), formatInr(x.cgst), formatInr(x.sgst), formatInr(x.igst)])}
                  foot={["Total", formatInr(r.totals.taxable), formatInr(r.totals.cgst), formatInr(r.totals.sgst), formatInr(r.totals.igst)]}
                />
              </div>
            );
          })()
        : null}

      {tab === "expenses" && access.advanced
        ? await (async () => {
            const r = await getExpenseReport(ctx, f, now);
            return (
              <div className="grid gap-4">
                <div className="grid gap-4 sm:grid-cols-3">
                  <StatCard label="Expenses" value={formatInr(r.total)} icon={BarChart3} />
                  {r.net !== null ? <StatCard label="Net (collections − refunds − expenses)" value={formatInr(r.net)} icon={BarChart3} /> : null}
                </div>
                {r.rows.length ? (
                  <section className="rounded-xl border bg-card p-4 shadow-xs">
                    <h2 className="mb-2 text-sm font-semibold">Expenses by category</h2>
                    <SimpleBarChart title="Expenses" format="inr-paise" data={r.rows.map((x) => ({ label: EXPENSE_CATEGORY_LABELS[x.category], value: x.amount }))} />
                  </section>
                ) : null}
                <div className="flex justify-end">{exportButton("expenses")}</div>
                <Table head={["Category", "Amount"]} rows={r.rows.map((x) => [EXPENSE_CATEGORY_LABELS[x.category], formatInr(x.amount)])} foot={["Total", formatInr(r.total)]} />
              </div>
            );
          })()
        : null}
    </div>
  );
}
