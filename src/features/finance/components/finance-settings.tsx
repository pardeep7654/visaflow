"use client";

import { useState } from "react";
import { Pencil, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { useAction } from "@/hooks/use-action";
import { TAX_MODE_LABELS, TAX_MODES } from "@/lib/finance/constants";
import { cn } from "@/lib/utils";
import { saveBillableServiceAction, saveFinanceSettingsAction, setBillableServiceActiveAction } from "@/features/finance/actions";
import type { TaxMode } from "@/generated/prisma/enums";

type Settings = {
  taxMode: TaxMode;
  documentTitle: string;
  invoicePrefix: string;
  receiptPrefix: string;
  refundPrefix: string;
  paymentTermsDays: number;
  bankDetails: string;
  upiId: string;
  footerNote: string;
  confirmedAt: string | null;
  confirmedBy: string | null;
};

function Field({ id, label, hint, children }: { id: string; label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="grid gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children}
      {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
    </div>
  );
}

const dt = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" });

export function FinanceSettingsForm({ agencySlug, settings, gstin }: { agencySlug: string; settings: Settings | null; gstin: string | null }) {
  const { run, pending } = useAction();
  const [v, setV] = useState<Omit<Settings, "confirmedAt" | "confirmedBy" | "taxMode"> & { taxMode: TaxMode | "" }>({
    taxMode: settings?.taxMode ?? "",
    documentTitle: settings?.documentTitle ?? "",
    invoicePrefix: settings?.invoicePrefix ?? "INV",
    receiptPrefix: settings?.receiptPrefix ?? "RCPT",
    refundPrefix: settings?.refundPrefix ?? "RFND",
    paymentTermsDays: settings?.paymentTermsDays ?? 7,
    bankDetails: settings?.bankDetails ?? "",
    upiId: settings?.upiId ?? "",
    footerNote: settings?.footerNote ?? "",
  });
  const [confirmed, setConfirmed] = useState(false);

  return (
    <form
      className="grid gap-5 rounded-xl border bg-card p-5 shadow-xs"
      onSubmit={async (e) => {
        e.preventDefault();
        if (await run(() => saveFinanceSettingsAction(agencySlug, { ...v, taxMode: v.taxMode as TaxMode, confirmReviewed: confirmed as true }), "Finance settings saved")) setConfirmed(false);
      }}
    >
      <fieldset className="grid gap-2">
        <legend className="mb-1 text-sm font-semibold">GST registration</legend>
        <p className="text-xs text-muted-foreground">
          Choose explicitly — VisaFlow never assumes your GST position. {gstin ? `GSTIN on your profile: ${gstin}.` : "Your agency profile has no GSTIN."}
        </p>
        {TAX_MODES.map((m) => (
          <label key={m} className={cn("flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-sm", v.taxMode === m && "border-primary bg-primary/5")}>
            <input type="radio" name="taxMode" value={m} checked={v.taxMode === m} onChange={() => setV({ ...v, taxMode: m })} className="accent-primary" />
            {TAX_MODE_LABELS[m]}
          </label>
        ))}
      </fieldset>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field id="fs-title" label="Document heading" hint="Printed at the top, e.g. “Tax Invoice”, “Invoice” or “Bill of Supply” — as advised by your accountant.">
          <Input id="fs-title" className="h-9" value={v.documentTitle} maxLength={60} onChange={(e) => setV({ ...v, documentTitle: e.target.value })} />
        </Field>
        <Field id="fs-terms" label="Payment terms (days)" hint="Default due date when there's no instalment schedule.">
          <Input id="fs-terms" type="number" min={0} max={365} className="h-9" value={v.paymentTermsDays} onChange={(e) => setV({ ...v, paymentTermsDays: Number(e.target.value) })} />
        </Field>
        <Field id="fs-inv" label="Invoice number prefix" hint="1–4 letters/digits → e.g. INV/26-27/0001 (never reused).">
          <Input id="fs-inv" className="h-9 uppercase" value={v.invoicePrefix} maxLength={4} onChange={(e) => setV({ ...v, invoicePrefix: e.target.value })} />
        </Field>
        <div className="grid grid-cols-2 gap-4">
          <Field id="fs-rcpt" label="Receipt prefix">
            <Input id="fs-rcpt" className="h-9 uppercase" value={v.receiptPrefix} maxLength={4} onChange={(e) => setV({ ...v, receiptPrefix: e.target.value })} />
          </Field>
          <Field id="fs-rfnd" label="Refund prefix">
            <Input id="fs-rfnd" className="h-9 uppercase" value={v.refundPrefix} maxLength={4} onChange={(e) => setV({ ...v, refundPrefix: e.target.value })} />
          </Field>
        </div>
        <Field id="fs-bank" label="Bank details (optional)" hint="Printed on invoices.">
          <Textarea id="fs-bank" rows={3} value={v.bankDetails} maxLength={500} onChange={(e) => setV({ ...v, bankDetails: e.target.value })} />
        </Field>
        <div className="grid gap-4">
          <Field id="fs-upi" label="UPI ID (optional)">
            <Input id="fs-upi" className="h-9" value={v.upiId} maxLength={100} onChange={(e) => setV({ ...v, upiId: e.target.value })} />
          </Field>
          <Field id="fs-footer" label="Footer / declaration (optional)">
            <Textarea id="fs-footer" rows={2} value={v.footerNote} maxLength={1000} onChange={(e) => setV({ ...v, footerNote: e.target.value })} />
          </Field>
        </div>
      </div>
      <label className="flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-500/5 p-3 text-sm">
        <Checkbox checked={confirmed} onCheckedChange={(c) => setConfirmed(c === true)} className="mt-0.5" aria-label="Accountant has reviewed this setup" />
        <span>
          Our accountant has reviewed this GST setup, the document heading and the SAC codes and rates of our services. VisaFlow calculates invoices from these settings; it does not give tax advice.
        </span>
      </label>
      {settings?.confirmedAt ? (
        <p className="text-xs text-muted-foreground">
          Last confirmed {dt.format(new Date(settings.confirmedAt))}
          {settings.confirmedBy ? ` by ${settings.confirmedBy}` : ""}. Changes affect new invoices only — issued invoices keep their own details.
        </p>
      ) : null}
      <div className="flex justify-end">
        <Button type="submit" disabled={pending || !v.taxMode || !confirmed || v.documentTitle.trim().length < 2}>
          Save finance settings
        </Button>
      </div>
    </form>
  );
}

type Service = { id: string; name: string; sacCode: string | null; gstRate: string; defaultPrice: string | null; isActive: boolean };

function ServiceDialog({ agencySlug, service, open, onOpenChange }: { agencySlug: string; service: Service | null; open: boolean; onOpenChange: (o: boolean) => void }) {
  const { run, pending } = useAction();
  const [v, setV] = useState({ name: service?.name ?? "", sacCode: service?.sacCode ?? "", gstRate: service ? String(Number(service.gstRate)) : "", defaultPrice: service?.defaultPrice ?? "" });
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{service ? "Edit service" : "Add a service"}</DialogTitle>
          <DialogDescription>Enter the SAC code and GST rate your accountant confirmed. There is no default rate.</DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-4"
          onSubmit={async (e) => {
            e.preventDefault();
            if (await run(() => saveBillableServiceAction(agencySlug, { serviceId: service?.id ?? null, ...v, defaultPrice: v.defaultPrice as never }), "Service saved")) onOpenChange(false);
          }}
        >
          <Field id="svc-name" label="Name">
            <Input id="svc-name" className="h-9" value={v.name} maxLength={120} onChange={(e) => setV({ ...v, name: e.target.value })} />
          </Field>
          <div className="grid gap-4 sm:grid-cols-3">
            <Field id="svc-sac" label="SAC code">
              <Input id="svc-sac" className="h-9" inputMode="numeric" value={v.sacCode} maxLength={8} onChange={(e) => setV({ ...v, sacCode: e.target.value })} />
            </Field>
            <Field id="svc-rate" label="GST rate %">
              <Input id="svc-rate" className="h-9" inputMode="decimal" value={v.gstRate} onChange={(e) => setV({ ...v, gstRate: e.target.value })} />
            </Field>
            <Field id="svc-price" label="Default price">
              <Input id="svc-price" className="h-9" inputMode="decimal" value={v.defaultPrice} onChange={(e) => setV({ ...v, defaultPrice: e.target.value })} />
            </Field>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={pending}>
              Cancel
            </Button>
            <Button type="submit" disabled={pending || v.name.trim().length < 2 || v.gstRate === ""}>
              Save service
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function ServicesManager({ agencySlug, services }: { agencySlug: string; services: Service[] }) {
  const { run, pending } = useAction();
  const [dialog, setDialog] = useState<{ service: Service | null } | null>(null);
  return (
    <div className="grid gap-3">
      <div className="flex items-center justify-between">
        <h3 className="font-semibold">Services you bill for</h3>
        <Button size="sm" onClick={() => setDialog({ service: null })}>
          <Plus /> Add service
        </Button>
      </div>
      {services.length === 0 ? (
        <p className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">No services yet. Add each fee you charge with its SAC code and GST rate.</p>
      ) : (
        <ul className="divide-y rounded-xl border bg-card shadow-xs">
          {services.map((s) => (
            <li key={s.id} className={cn("flex flex-wrap items-center gap-3 px-4 py-3", !s.isActive && "opacity-60")}>
              <div className="min-w-0 flex-1">
                <p className="font-medium">{s.name}</p>
                <p className="text-xs text-muted-foreground">
                  SAC {s.sacCode ?? "—"} · GST {Number(s.gstRate)}%{s.defaultPrice ? ` · default INR ${s.defaultPrice}` : ""}
                </p>
              </div>
              <Switch checked={s.isActive} disabled={pending} aria-label={`${s.name} active`} onCheckedChange={(isActive) => run(() => setBillableServiceActiveAction(agencySlug, { id: s.id, isActive }), isActive ? "Service activated" : "Service deactivated")} />
              <Button size="icon-sm" variant="ghost" aria-label={`Edit ${s.name}`} onClick={() => setDialog({ service: s })}>
                <Pencil />
              </Button>
            </li>
          ))}
        </ul>
      )}
      {dialog ? <ServiceDialog key={dialog.service?.id ?? "new"} agencySlug={agencySlug} service={dialog.service} open onOpenChange={(o) => !o && setDialog(null)} /> : null}
    </div>
  );
}
