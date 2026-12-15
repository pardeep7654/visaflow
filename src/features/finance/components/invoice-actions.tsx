"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Ban, Download, FileCheck2, IndianRupee, Pencil, Trash2, Undo2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { useAction } from "@/hooks/use-action";
import { PAYMENT_METHOD_LABELS, PAYMENT_METHODS } from "@/lib/finance/constants";
import { deleteInvoiceDraftAction, issueInvoiceAction, recordPaymentAction, recordRefundAction, voidInvoiceAction } from "@/features/finance/actions";
import type { InvoiceStatus, PaymentMethod } from "@/generated/prisma/enums";

function Field({ id, label, children }: { id: string; label: string; children: React.ReactNode }) {
  return (
    <div className="grid gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children}
    </div>
  );
}

function MethodSelect({ id, value, onChange }: { id: string; value: PaymentMethod; onChange: (m: PaymentMethod) => void }) {
  return (
    <Select value={value} onValueChange={(v) => onChange(v as PaymentMethod)}>
      <SelectTrigger id={id} className="h-9! w-full">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {PAYMENT_METHODS.map((m) => (
          <SelectItem key={m} value={m}>
            {PAYMENT_METHOD_LABELS[m]}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export function InvoiceActions({
  agencySlug,
  invoice,
  today,
  perms,
}: {
  agencySlug: string;
  invoice: { id: string; status: InvoiceStatus; version: number; number: string | null; balance: string; hasMoney: boolean; defaultDueDate: string | null };
  /** Today in IST (YYYY-MM-DD), from the server. */
  today: string;
  perms: { manage: boolean; void: boolean };
}) {
  const router = useRouter();
  const { run, pending } = useAction();
  const [dialog, setDialog] = useState<"issue" | "pay" | "void" | "delete" | null>(null);
  const [issueDate, setIssueDate] = useState(today);
  const [dueDate, setDueDate] = useState(invoice.defaultDueDate ?? "");
  const [amount, setAmount] = useState(invoice.balance);
  const [method, setMethod] = useState<PaymentMethod>("UPI");
  const [reference, setReference] = useState("");
  const [receivedOn, setReceivedOn] = useState(today);
  const [notes, setNotes] = useState("");
  const [reason, setReason] = useState("");
  const close = () => setDialog(null);
  const payable = invoice.status === "ISSUED" || invoice.status === "PARTIALLY_PAID";

  return (
    <div className="flex flex-wrap items-center gap-2">
      {invoice.status === "DRAFT" && perms.manage ? (
        <>
          <Button onClick={() => setDialog("issue")}>
            <FileCheck2 /> Issue invoice
          </Button>
          <Button asChild variant="outline">
            <Link href={`/${agencySlug}/finance/invoices/${invoice.id}/edit`}>
              <Pencil /> Edit draft
            </Link>
          </Button>
          <Button variant="ghost" onClick={() => setDialog("delete")}>
            <Trash2 /> Delete draft
          </Button>
        </>
      ) : null}
      {payable && perms.manage ? (
        <Button onClick={() => { setAmount(invoice.balance); setDialog("pay"); }}>
          <IndianRupee /> Record payment
        </Button>
      ) : null}
      {invoice.number ? (
        <Button asChild variant="outline">
          <a href={`/api/agencies/${agencySlug}/invoices/${invoice.id}/pdf`} download>
            <Download /> Download PDF
          </a>
        </Button>
      ) : null}
      {invoice.status !== "DRAFT" && invoice.status !== "VOID" && perms.void ? (
        <Button variant="ghost" className="text-destructive" onClick={() => setDialog("void")}>
          <Ban /> Void
        </Button>
      ) : null}

      <Dialog open={dialog === "issue"} onOpenChange={(o) => !o && close()}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Issue this invoice?</DialogTitle>
            <DialogDescription>It gets the next invoice number and can no longer be edited. To correct it later you&apos;ll void it and issue a new one.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field id="issue-date" label="Issue date">
              <Input id="issue-date" type="date" className="h-9" value={issueDate} onChange={(e) => setIssueDate(e.target.value)} />
            </Field>
            <Field id="due-date" label="Due date">
              <Input id="due-date" type="date" className="h-9" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
            </Field>
          </div>
          <p className="text-xs text-muted-foreground">Leave the due date empty to use your payment terms or the last instalment date.</p>
          <DialogFooter>
            <Button variant="outline" onClick={close} disabled={pending}>
              Cancel
            </Button>
            <Button
              disabled={pending}
              onClick={async () => {
                if (await run(() => issueInvoiceAction(agencySlug, { invoiceId: invoice.id, expectedVersion: invoice.version, issueDate, dueDate }), "Invoice issued")) close();
              }}
            >
              Issue invoice
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={dialog === "pay"} onOpenChange={(o) => !o && close()}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Record a payment</DialogTitle>
            <DialogDescription>Outstanding: INR {invoice.balance}. A numbered receipt is created. Payments can&apos;t be edited later — mistakes are corrected with a refund.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field id="pay-amount" label="Amount (INR)">
              <Input id="pay-amount" className="h-9" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
            </Field>
            <Field id="pay-date" label="Received on">
              <Input id="pay-date" type="date" className="h-9" value={receivedOn} max={today} onChange={(e) => setReceivedOn(e.target.value)} />
            </Field>
            <Field id="pay-method" label="Method">
              <MethodSelect id="pay-method" value={method} onChange={setMethod} />
            </Field>
            <Field id="pay-ref" label="Reference (optional)">
              <Input id="pay-ref" className="h-9" value={reference} maxLength={100} placeholder="UTR / cheque no." onChange={(e) => setReference(e.target.value)} />
            </Field>
          </div>
          <Field id="pay-notes" label="Notes (optional)">
            <Textarea id="pay-notes" rows={2} value={notes} maxLength={500} onChange={(e) => setNotes(e.target.value)} />
          </Field>
          <DialogFooter>
            <Button variant="outline" onClick={close} disabled={pending}>
              Cancel
            </Button>
            <Button
              disabled={pending || !amount}
              onClick={async () => {
                if (await run(() => recordPaymentAction(agencySlug, { invoiceId: invoice.id, amount: amount as never, method, reference, receivedOn, notes }), "Payment recorded")) {
                  close();
                  setReference("");
                  setNotes("");
                }
              }}
            >
              Record payment
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={dialog === "void"} onOpenChange={(o) => !o && close()}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Void {invoice.number}?</DialogTitle>
            <DialogDescription>
              {invoice.hasMoney ? "This invoice still holds payments — refund them first." : "The invoice stays on record (marked VOID) and its number is never reused. Issue a new invoice for the corrected amount."}
            </DialogDescription>
          </DialogHeader>
          <Field id="void-reason" label="Reason">
            <Textarea id="void-reason" rows={3} value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} />
          </Field>
          <DialogFooter>
            <Button variant="outline" onClick={close} disabled={pending}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              disabled={pending || reason.trim().length < 3 || invoice.hasMoney}
              onClick={async () => {
                if (await run(() => voidInvoiceAction(agencySlug, { invoiceId: invoice.id, reason }), "Invoice voided")) close();
              }}
            >
              Void invoice
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={dialog === "delete"}
        onOpenChange={(o) => !o && close()}
        title="Delete this draft?"
        description="Drafts have no number yet, so nothing is lost from your invoice series."
        confirmLabel="Delete draft"
        destructive
        pending={pending}
        onConfirm={async () => {
          if (await run(() => deleteInvoiceDraftAction(agencySlug, invoice.id), "Draft deleted")) router.push(`/${agencySlug}/finance`);
        }}
      />
    </div>
  );
}

/** Refund button for one payment row. */
export function RefundButton({ agencySlug, payment, today }: { agencySlug: string; payment: { id: string; receiptNumber: string; refundable: string }; today: string }) {
  const { run, pending } = useAction();
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState(payment.refundable);
  const [method, setMethod] = useState<PaymentMethod>("BANK_TRANSFER");
  const [reference, setReference] = useState("");
  const [refundedOn, setRefundedOn] = useState(today);
  const [reason, setReason] = useState("");
  return (
    <>
      <Button size="xs" variant="ghost" onClick={() => setOpen(true)} aria-label={`Refund ${payment.receiptNumber}`}>
        <Undo2 /> Refund
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Refund from {payment.receiptNumber}</DialogTitle>
            <DialogDescription>Up to INR {payment.refundable} can be refunded from this payment. Refunds are permanent records.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field id="ref-amount" label="Amount (INR)">
              <Input id="ref-amount" className="h-9" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
            </Field>
            <Field id="ref-date" label="Refunded on">
              <Input id="ref-date" type="date" className="h-9" value={refundedOn} max={today} onChange={(e) => setRefundedOn(e.target.value)} />
            </Field>
            <Field id="ref-method" label="Method">
              <MethodSelect id="ref-method" value={method} onChange={setMethod} />
            </Field>
            <Field id="ref-reference" label="Reference (optional)">
              <Input id="ref-reference" className="h-9" value={reference} maxLength={100} onChange={(e) => setReference(e.target.value)} />
            </Field>
          </div>
          <Field id="ref-reason" label="Reason">
            <Textarea id="ref-reason" rows={2} value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} />
          </Field>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)} disabled={pending}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              disabled={pending || reason.trim().length < 3 || !amount}
              onClick={async () => {
                if (await run(() => recordRefundAction(agencySlug, { paymentId: payment.id, amount: amount as never, method, reference, refundedOn, reason }), "Refund recorded")) setOpen(false);
              }}
            >
              Record refund
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
