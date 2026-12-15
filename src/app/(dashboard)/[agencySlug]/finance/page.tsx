import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Download, Wallet } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { InvoiceStatusBadge } from "@/components/shared/badges";
import { FormAlert } from "@/components/shared/form-alert";
import { LinkTabs } from "@/components/shared/link-tabs";
import { EmptyState, PageHeader } from "@/components/shared/page-header";
import { Pagination } from "@/components/shared/pagination";
import { ExpenseManager } from "@/features/finance/components/expense-manager";
import { INVOICE_STATUS_LABELS, INVOICE_STATUSES, OPEN_INVOICE_STATUSES, PAYMENT_METHOD_LABELS } from "@/lib/finance/constants";
import { formatInr, toPaise } from "@/lib/finance/money";
import { PAGE_SIZE } from "@/lib/leads/constants";
import { can, requireTenant } from "@/lib/tenant";
import { requestNow } from "@/lib/time";
import { expenseFiltersSchema, invoiceFiltersSchema } from "@/lib/validations/finance";
import { listExpenses } from "@/server/services/expense.service";
import { getFinanceSetup } from "@/server/services/finance-settings.service";
import { istToday, listInvoices } from "@/server/services/invoice.service";
import { listPayments, listRefunds } from "@/server/services/payment.service";
import { getTaskFormOptions } from "@/server/services/task.service";

export const metadata: Metadata = { title: "Finance" };

const dateFmt = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const inr = (v: { toString(): string }) => formatInr(toPaise(v));

export default async function FinancePage({ params, searchParams }: PageProps<"/[agencySlug]/finance">) {
  const { agencySlug } = await params;
  const ctx = await requireTenant(agencySlug);
  const canInvoices = can(ctx, "payments:read");
  const canExpenses = can(ctx, "expenses:manage");
  if (!canInvoices && !canExpenses) notFound();
  const raw = Object.fromEntries(Object.entries(await searchParams).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v])) as Record<string, string | undefined>;
  const f = invoiceFiltersSchema.parse(raw);
  const tab = f.tab ?? (canInvoices ? "invoices" : "expenses");
  const now = new Date(requestNow());
  const today = istToday(now);
  const setup = await getFinanceSetup(ctx).catch(() => null);
  const enabled = setup?.plan.features.invoicesAndInstalments ?? false;
  const base = `/${ctx.agencySlug}/finance`;

  return (
    <div className="grid gap-6">
      <PageHeader title="Finance" description="Invoices, payments, refunds and expenses. Amounts in INR." />
      {!enabled ? (
        <FormAlert tone="info">
          Invoices, payments and instalments are part of the Growth and Pro plans{setup?.plan.planName ? ` (you're on ${setup.plan.planName})` : ""}. Existing records stay visible; new ones need an upgrade.
        </FormAlert>
      ) : !setup?.settings ? (
        <FormAlert tone="info">
          Before the first invoice, choose your GST registration status, invoice heading and services in{" "}
          {can(ctx, "agency:settings") ? (
            <Link href={`/${ctx.agencySlug}/settings/finance`} className="font-medium underline">
              Settings → Finance
            </Link>
          ) : (
            "Settings → Finance (ask an admin)"
          )}
          , and have your accountant review them.
        </FormAlert>
      ) : null}

      <LinkTabs
        active={tab}
        tabs={[
          ...(canInvoices
            ? [
                { key: "invoices", label: "Invoices", href: base },
                { key: "payments", label: "Payments", href: `${base}?tab=payments` },
                { key: "refunds", label: "Refunds", href: `${base}?tab=refunds` },
              ]
            : []),
          ...(canExpenses ? [{ key: "expenses", label: "Expenses", href: `${base}?tab=expenses` }] : []),
        ]}
      />

      {tab === "invoices" && canInvoices
        ? await (async () => {
            const { rows, total, page, pageCount } = await listInvoices(ctx, f, now);
            const chip = (label: string, q: Record<string, string>, active: boolean) => (
              <Button key={label} asChild size="xs" variant={active ? "default" : "outline"}>
                <Link href={`${base}?${new URLSearchParams(q)}`}>{label}</Link>
              </Button>
            );
            return (
              <div className="grid gap-3">
                <div className="flex flex-wrap items-center gap-1.5 text-sm">
                  {chip("All", {}, !f.status && !f.overdue)}
                  {chip("Overdue", { overdue: "1" }, !!f.overdue)}
                  {INVOICE_STATUSES.map((s) => chip(INVOICE_STATUS_LABELS[s], { status: s }, f.status === s && !f.overdue))}
                  <span className="ml-auto text-xs text-muted-foreground">New invoices start from a student&apos;s “Fees” tab.</span>
                </div>
                {rows.length === 0 ? (
                  <EmptyState icon={Wallet} title={Object.keys(raw).length ? "No invoices match" : "No invoices yet"} description="Open a student and choose Fees → New invoice." />
                ) : (
                  <>
                    <div className="overflow-hidden rounded-xl border bg-card shadow-xs">
                      <Table>
                        <TableHeader>
                          <TableRow className="bg-muted/40 hover:bg-muted/40">
                            <TableHead className="pl-4">Invoice</TableHead>
                            <TableHead>Status</TableHead>
                            <TableHead className="text-right">Total</TableHead>
                            <TableHead className="hidden text-right md:table-cell">Balance</TableHead>
                            <TableHead className="hidden pr-4 lg:table-cell">Due</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {rows.map((r) => {
                            const balance = toPaise(r.total) - (toPaise(r.amountPaid) - toPaise(r.amountRefunded));
                            const overdue = OPEN_INVOICE_STATUSES.includes(r.status) && !!r.dueDate && r.dueDate.toISOString().slice(0, 10) < today;
                            return (
                              <TableRow key={r.id}>
                                <TableCell className="pl-4">
                                  <Link href={`${base}/invoices/${r.id}`} className="font-medium hover:text-primary hover:underline">
                                    {r.number ?? "Draft"}
                                  </Link>
                                  <p className="text-xs text-muted-foreground">
                                    {r.student.fullName} · {r.branch.name}
                                  </p>
                                </TableCell>
                                <TableCell>
                                  <InvoiceStatusBadge status={r.status} overdue={overdue} />
                                </TableCell>
                                <TableCell className="text-right tabular-nums">{inr(r.total)}</TableCell>
                                <TableCell className="hidden text-right tabular-nums md:table-cell">{r.status === "VOID" ? "—" : formatInr(balance)}</TableCell>
                                <TableCell className="hidden pr-4 text-sm lg:table-cell">{r.dueDate ? dateFmt.format(r.dueDate) : "—"}</TableCell>
                              </TableRow>
                            );
                          })}
                        </TableBody>
                      </Table>
                    </div>
                    <Pagination basePath={base} query={raw} page={page} pageCount={pageCount} total={total} pageSize={PAGE_SIZE} />
                  </>
                )}
              </div>
            );
          })()
        : null}

      {tab === "payments" && canInvoices
        ? await (async () => {
            const { rows, total, page, pageCount } = await listPayments(ctx, f);
            if (!rows.length) return <EmptyState icon={Wallet} title="No payments recorded" />;
            return (
              <div className="grid gap-3">
                <ul className="divide-y rounded-xl border bg-card shadow-xs">
                  {rows.map((p) => {
                    const refunded = p.refunds.reduce((s, r) => s + toPaise(r.amount), 0);
                    return (
                      <li key={p.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                        <div className="min-w-0 flex-1">
                          <p className="font-medium">
                            {p.receiptNumber} · {inr(p.amount)}
                          </p>
                          <p className="text-xs text-muted-foreground">
                            {dateFmt.format(p.receivedOn)} · {PAYMENT_METHOD_LABELS[p.method]}
                            {p.reference ? ` · ${p.reference}` : ""} ·{" "}
                            <Link href={`${base}/invoices/${p.invoice.id}`} className="text-primary hover:underline">
                              {p.invoice.number}
                            </Link>{" "}
                            · {p.invoice.student.fullName} · by {p.recordedBy.name}
                            {refunded ? ` · ${formatInr(refunded)} refunded` : ""}
                          </p>
                        </div>
                        <Button asChild size="sm" variant="outline">
                          <a href={`/api/agencies/${ctx.agencySlug}/receipts/${p.id}/pdf`} download>
                            <Download /> Receipt
                          </a>
                        </Button>
                      </li>
                    );
                  })}
                </ul>
                <Pagination basePath={base} query={raw} page={page} pageCount={pageCount} total={total} pageSize={PAGE_SIZE} />
              </div>
            );
          })()
        : null}

      {tab === "refunds" && canInvoices
        ? await (async () => {
            const { rows, total, page, pageCount } = await listRefunds(ctx, f);
            if (!rows.length) return <EmptyState icon={Wallet} title="No refunds recorded" />;
            return (
              <div className="grid gap-3">
                <ul className="divide-y rounded-xl border bg-card shadow-xs">
                  {rows.map((r) => (
                    <li key={r.id} className="px-4 py-3">
                      <p className="font-medium">
                        {r.refundNumber} · {inr(r.amount)}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {dateFmt.format(r.refundedOn)} · {PAYMENT_METHOD_LABELS[r.method]} · from {r.payment.receiptNumber} ·{" "}
                        <Link href={`${base}/invoices/${r.invoice.id}`} className="text-primary hover:underline">
                          {r.invoice.number}
                        </Link>{" "}
                        · {r.invoice.student.fullName} · by {r.recordedBy.name}
                      </p>
                      <p className="text-xs">“{r.reason}”</p>
                    </li>
                  ))}
                </ul>
                <Pagination basePath={base} query={raw} page={page} pageCount={pageCount} total={total} pageSize={PAGE_SIZE} />
              </div>
            );
          })()
        : null}

      {tab === "expenses" && canExpenses
        ? await (async () => {
            const ef = expenseFiltersSchema.parse(raw);
            const [{ rows, totalAmount, total, page, pageCount }, options] = [await listExpenses(ctx, ef), await getTaskFormOptions(ctx).catch(() => ({ branches: [] as { id: string; name: string }[] }))];
            return (
              <div className="grid gap-3">
                <ExpenseManager
                  agencySlug={ctx.agencySlug}
                  today={today}
                  totalAmount={totalAmount}
                  branches={options.branches}
                  expenses={rows.map((x) => ({
                    id: x.id,
                    category: x.category,
                    description: x.description,
                    amount: x.amount.toString(),
                    spentOn: x.spentOn.toISOString(),
                    vendor: x.vendor,
                    reference: x.reference,
                    notes: x.notes,
                    branchId: x.branchId,
                    branchName: x.branch.name,
                    recordedBy: x.recordedBy.name,
                  }))}
                />
                <Pagination basePath={base} query={raw} page={page} pageCount={pageCount} total={total} pageSize={PAGE_SIZE} />
              </div>
            );
          })()
        : null}
    </div>
  );
}
