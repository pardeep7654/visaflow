import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import { InvoiceStatusBadge } from "@/components/shared/badges";
import { InvoiceActions, RefundButton } from "@/features/finance/components/invoice-actions";
import { INSTALMENT_STATUS_LABELS, OPEN_INVOICE_STATUSES, PAYMENT_METHOD_LABELS } from "@/lib/finance/constants";
import { formatInr, fromPaise, toPaise } from "@/lib/finance/money";
import { AppError } from "@/lib/errors";
import { can, requirePagePermission, requireTenant } from "@/lib/tenant";
import { requestNow } from "@/lib/time";
import { getInvoiceDetail, istToday } from "@/server/services/invoice.service";
import { cn } from "@/lib/utils";
import { z } from "zod";

export const metadata: Metadata = { title: "Invoice" };

const dateFmt = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const dt = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });
const inr = (v: { toString(): string }) => formatInr(toPaise(v));
const pct = (v: { toString(): string }) => `${Number(v.toString())}%`;

export default async function InvoicePage({ params }: PageProps<"/[agencySlug]/finance/invoices/[invoiceId]">) {
  const { agencySlug, invoiceId } = await params;
  const ctx = await requireTenant(agencySlug);
  requirePagePermission(ctx, "payments:read");
  if (!z.uuid().safeParse(invoiceId).success) notFound();
  const inv = await getInvoiceDetail(ctx, invoiceId).catch((e: unknown) => {
    if (e instanceof AppError && e.code === "NOT_FOUND") notFound();
    throw e;
  });
  const today = istToday(new Date(requestNow()));
  const net = toPaise(inv.amountPaid) - toPaise(inv.amountRefunded);
  const balance = toPaise(inv.total) - net;
  const overdue = OPEN_INVOICE_STATUSES.includes(inv.status) && !!inv.dueDate && inv.dueDate.toISOString().slice(0, 10) < today;
  const gst = inv.gstType;
  const seller = (inv.sellerSnapshot ?? {}) as { gstin?: string | null };

  return (
    <div className="grid gap-6">
      <Link href={`/${ctx.agencySlug}/finance`} className="flex w-fit items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" /> Finance
      </Link>
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-bold tracking-tight">{inv.number ?? "Draft invoice"}</h1>
            <InvoiceStatusBadge status={inv.status} overdue={overdue} />
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            <Link href={`/${ctx.agencySlug}/students/${inv.student.id}?tab=fees`} className="text-primary hover:underline">
              {inv.student.fullName}
            </Link>{" "}
            ({inv.student.referenceNo}) · {inv.branch.name}
            {inv.application ? (
              <>
                {" · "}
                <Link href={`/${ctx.agencySlug}/applications/${inv.application.id}`} className="text-primary hover:underline">
                  {inv.application.referenceNo}
                </Link>
              </>
            ) : null}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            {inv.issueDate ? `${inv.documentTitle} · issued ${dateFmt.format(inv.issueDate)} by ${inv.issuedBy?.name ?? ""} · due ${inv.dueDate ? dateFmt.format(inv.dueDate) : "—"}` : `Draft by ${inv.createdBy.name} — not numbered until issued`}
            {seller.gstin ? ` · GSTIN ${seller.gstin}` : ""}
            {inv.placeOfSupply ? ` · Place of supply: ${inv.placeOfSupply}` : ""}
          </p>
        </div>
        <InvoiceActions
          agencySlug={ctx.agencySlug}
          today={today}
          perms={{ manage: can(ctx, "payments:manage"), void: can(ctx, "invoices:void") }}
          invoice={{
            id: inv.id,
            status: inv.status,
            version: inv.version,
            number: inv.number,
            balance: fromPaise(balance),
            hasMoney: net !== 0,
            defaultDueDate: inv.instalments.at(-1)?.dueDate.toISOString().slice(0, 10) ?? null,
          }}
        />
      </header>

      {inv.status === "VOID" ? (
        <p className="rounded-lg border border-destructive/30 bg-destructive/8 px-3 py-2 text-sm text-destructive">
          Voided {inv.voidedAt ? dt.format(inv.voidedAt) : ""} by {inv.voidedBy?.name ?? ""}: {inv.voidReason}
        </p>
      ) : null}

      <section className="overflow-x-auto rounded-xl border bg-card shadow-xs" aria-label="Items">
        <table className="w-full min-w-[40rem] text-sm">
          <thead className="bg-muted/40 text-left text-xs text-muted-foreground">
            <tr>
              <th className="px-4 py-2 font-medium">Item</th>
              <th className="px-2 py-2 font-medium">SAC</th>
              <th className="px-2 py-2 text-right font-medium">Qty</th>
              <th className="px-2 py-2 text-right font-medium">Rate</th>
              <th className="px-2 py-2 text-right font-medium">Taxable</th>
              {gst === "INTRA_STATE" ? (
                <>
                  <th className="px-2 py-2 text-right font-medium">CGST</th>
                  <th className="px-2 py-2 text-right font-medium">SGST</th>
                </>
              ) : null}
              {gst === "INTER_STATE" ? <th className="px-2 py-2 text-right font-medium">IGST</th> : null}
              <th className="px-4 py-2 text-right font-medium">Total</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {inv.items.map((i) => (
              <tr key={i.id}>
                <td className="px-4 py-2">{i.description}</td>
                <td className="px-2 py-2 text-muted-foreground">{i.sacCode ?? "—"}</td>
                <td className="px-2 py-2 text-right tabular-nums">{Number(i.quantity.toString())}</td>
                <td className="px-2 py-2 text-right tabular-nums">{inr(i.unitPrice)}</td>
                <td className="px-2 py-2 text-right tabular-nums">{inr(i.taxableValue)}</td>
                {gst === "INTRA_STATE" ? (
                  <>
                    <td className="px-2 py-2 text-right tabular-nums">
                      {inr(i.cgstAmount)} <span className="text-xs text-muted-foreground">({pct(i.cgstRate)})</span>
                    </td>
                    <td className="px-2 py-2 text-right tabular-nums">
                      {inr(i.sgstAmount)} <span className="text-xs text-muted-foreground">({pct(i.sgstRate)})</span>
                    </td>
                  </>
                ) : null}
                {gst === "INTER_STATE" ? (
                  <td className="px-2 py-2 text-right tabular-nums">
                    {inr(i.igstAmount)} <span className="text-xs text-muted-foreground">({pct(i.igstRate)})</span>
                  </td>
                ) : null}
                <td className="px-4 py-2 text-right font-medium tabular-nums">{inr(i.lineTotal)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <dl className="ml-auto grid w-full max-w-xs gap-1 border-t p-4 text-sm" data-testid="invoice-summary">
          <div className="flex justify-between"><dt>Subtotal</dt><dd className="tabular-nums">{inr(inv.subtotal)}</dd></div>
          {gst === "INTRA_STATE" ? (
            <>
              <div className="flex justify-between"><dt>CGST</dt><dd className="tabular-nums">{inr(inv.cgstTotal)}</dd></div>
              <div className="flex justify-between"><dt>SGST</dt><dd className="tabular-nums">{inr(inv.sgstTotal)}</dd></div>
            </>
          ) : null}
          {gst === "INTER_STATE" ? <div className="flex justify-between"><dt>IGST</dt><dd className="tabular-nums">{inr(inv.igstTotal)}</dd></div> : null}
          {gst === "NONE" && inv.status !== "DRAFT" ? <div className="flex justify-between text-muted-foreground"><dt>GST</dt><dd>Not charged</dd></div> : null}
          <div className="flex justify-between border-t pt-1 font-semibold"><dt>Total</dt><dd className="tabular-nums">{inr(inv.total)}</dd></div>
          {toPaise(inv.amountPaid) ? <div className="flex justify-between"><dt>Paid</dt><dd className="tabular-nums">{inr(inv.amountPaid)}</dd></div> : null}
          {toPaise(inv.amountRefunded) ? <div className="flex justify-between"><dt>Refunded</dt><dd className="tabular-nums">−{inr(inv.amountRefunded)}</dd></div> : null}
          {inv.status !== "VOID" && inv.status !== "DRAFT" ? (
            <div className={cn("flex justify-between font-semibold", balance > 0 && overdue && "text-destructive")}>
              <dt>Balance due</dt>
              <dd className="tabular-nums">{formatInr(balance)}</dd>
            </div>
          ) : null}
        </dl>
      </section>

      {inv.notes ? <p className="text-sm text-muted-foreground">Notes: {inv.notes}</p> : null}

      {inv.instalments.length ? (
        <section className="grid gap-2" aria-label="Instalments">
          <h2 className="text-sm font-semibold">Instalments</h2>
          <ul className="divide-y rounded-xl border bg-card shadow-xs">
            {inv.instalments.map((x) => {
              const late = x.status !== "PAID" && inv.status !== "VOID" && inv.status !== "DRAFT" && x.dueDate.toISOString().slice(0, 10) < today;
              return (
                <li key={x.id} className="flex flex-wrap items-center gap-3 px-4 py-2.5 text-sm" data-testid="instalment">
                  <span className="w-6 text-muted-foreground">{x.seq}.</span>
                  <span className="flex-1">Due {dateFmt.format(x.dueDate)}</span>
                  <span className="tabular-nums">{inr(x.amount)}</span>
                  <span className="w-36 text-right text-xs tabular-nums text-muted-foreground">
                    paid {inr(x.paidAmount)} · due {formatInr(toPaise(x.amount) - toPaise(x.paidAmount))}
                  </span>
                  <span className={cn("w-28 text-right text-xs font-medium", x.status === "PAID" ? "text-success" : late ? "text-destructive" : "text-muted-foreground")}>
                    {late ? "Overdue" : INSTALMENT_STATUS_LABELS[x.status]}
                  </span>
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}

      {inv.payments.length ? (
        <section className="grid gap-2" aria-label="Payments">
          <h2 className="text-sm font-semibold">Payments</h2>
          <ul className="divide-y rounded-xl border bg-card shadow-xs">
            {inv.payments.map((p) => {
              const refundable = toPaise(p.amount) - p.refunds.reduce((s, r) => s + toPaise(r.amount), 0);
              return (
                <li key={p.id} className="flex flex-wrap items-center gap-3 px-4 py-2.5 text-sm" data-testid="payment-row">
                  <div className="min-w-0 flex-1">
                    <p className="font-medium">
                      {p.receiptNumber} · {inr(p.amount)}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {dateFmt.format(p.receivedOn)} · {PAYMENT_METHOD_LABELS[p.method]}
                      {p.reference ? ` · ${p.reference}` : ""} · recorded by {p.recordedBy.name}
                      {refundable < toPaise(p.amount) ? ` · ${formatInr(toPaise(p.amount) - refundable)} refunded` : ""}
                    </p>
                  </div>
                  <Button asChild size="xs" variant="outline">
                    <a href={`/api/agencies/${ctx.agencySlug}/receipts/${p.id}/pdf`} download>
                      <Download /> Receipt
                    </a>
                  </Button>
                  {can(ctx, "payments:refund") && refundable > 0 ? <RefundButton agencySlug={ctx.agencySlug} today={today} payment={{ id: p.id, receiptNumber: p.receiptNumber, refundable: fromPaise(refundable) }} /> : null}
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}

      {inv.refunds.length ? (
        <section className="grid gap-2" aria-label="Refunds">
          <h2 className="text-sm font-semibold">Refunds</h2>
          <ul className="divide-y rounded-xl border bg-card shadow-xs">
            {inv.refunds.map((r) => (
              <li key={r.id} className="px-4 py-2.5 text-sm">
                <p className="font-medium">
                  {r.refundNumber} · {inr(r.amount)} <span className="text-xs font-normal text-muted-foreground">from {r.payment.receiptNumber}</span>
                </p>
                <p className="text-xs text-muted-foreground">
                  {dateFmt.format(r.refundedOn)} · {PAYMENT_METHOD_LABELS[r.method]} · by {r.recordedBy.name} · “{r.reason}”
                </p>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
