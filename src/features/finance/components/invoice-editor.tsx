"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { FormAlert } from "@/components/shared/form-alert";
import { INDIAN_STATES } from "@/lib/constants/regions";
import { computeInvoice, gstTypeFor } from "@/lib/finance/gst";
import { formatInr, toPaise } from "@/lib/finance/money";
import { saveInvoiceDraftAction } from "@/features/finance/actions";
import type { TaxMode } from "@/generated/prisma/enums";

export type ServiceOption = { id: string; name: string; sacCode: string | null; gstRate: string; defaultPrice: string | null };
type Line = { key: number; serviceId: string; description: string; sacCode: string; quantity: string; unitPrice: string; gstRate: string };
type Instalment = { key: number; dueDate: string; amount: string };

const CUSTOM = "__custom__";
let seq = 0;
const nextKey = () => ++seq;

/** Parses user input for the live preview only; the server recalculates authoritatively. */
function safePaise(v: string): number | null {
  try {
    return v.trim() ? toPaise(v.trim()) : null;
  } catch {
    return null;
  }
}

export function InvoiceEditor({
  agencySlug,
  student,
  applicationId,
  applications,
  taxMode,
  agencyState,
  services,
  invoiceId,
  version,
  defaults,
}: {
  agencySlug: string;
  student: { id: string; name: string; state: string | null };
  applicationId: string | null;
  applications: { id: string; referenceNo: string }[];
  taxMode: TaxMode;
  agencyState: string;
  services: ServiceOption[];
  invoiceId?: string;
  version?: number;
  defaults?: { placeOfSupply: string; notes: string; applicationId: string | null; lines: Omit<Line, "key">[]; instalments: Omit<Instalment, "key">[] };
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [placeOfSupply, setPlaceOfSupply] = useState(defaults?.placeOfSupply ?? (student.state && (INDIAN_STATES as readonly string[]).includes(student.state) ? student.state : agencyState));
  const [appId, setAppId] = useState(defaults?.applicationId ?? applicationId ?? "");
  const [notes, setNotes] = useState(defaults?.notes ?? "");
  const [lines, setLines] = useState<Line[]>(() =>
    defaults?.lines.length ? defaults.lines.map((l) => ({ ...l, key: nextKey() })) : [{ key: nextKey(), serviceId: "", description: "", sacCode: "", quantity: "1", unitPrice: "", gstRate: "" }],
  );
  const [instalments, setInstalments] = useState<Instalment[]>(() => defaults?.instalments.map((i) => ({ ...i, key: nextKey() })) ?? []);

  const gstType = gstTypeFor({ taxMode, agencyState, placeOfSupply });
  const preview = (() => {
    const parsed = lines.map((l) => ({ quantity: l.quantity || "0", unitPrice: safePaise(l.unitPrice) === null ? "0" : l.unitPrice, gstRate: l.gstRate || "0" }));
    try {
      return computeInvoice(parsed.filter((l) => Number(l.quantity) > 0), gstType).totals;
    } catch {
      return null;
    }
  })();
  const instalmentSum = instalments.reduce((s, i) => s + (safePaise(i.amount) ?? 0), 0);

  const setLine = (key: number, patch: Partial<Line>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const pickService = (key: number, id: string) => {
    if (id === CUSTOM) return setLine(key, { serviceId: "" });
    const s = services.find((x) => x.id === id);
    if (s) setLine(key, { serviceId: s.id, description: s.name, sacCode: s.sacCode ?? "", gstRate: s.gstRate, unitPrice: s.defaultPrice ?? "" });
  };

  const save = () => {
    setError(null);
    start(async () => {
      try {
        const res = await saveInvoiceDraftAction(agencySlug, {
          invoiceId: invoiceId ?? null,
          studentId: student.id,
          applicationId: appId || null,
          placeOfSupply: placeOfSupply as never,
          notes,
          lines: lines.map((l) => ({ serviceId: l.serviceId || null, description: l.description, sacCode: l.sacCode, quantity: l.quantity, unitPrice: l.unitPrice as never, gstRate: l.gstRate })),
          instalments: instalments.map((i) => ({ dueDate: i.dueDate, amount: i.amount as never })),
          expectedVersion: version ?? null,
        });
        if (!res.ok) return setError(res.error);
        toast.success("Draft saved");
        router.push(`/${agencySlug}/finance/invoices/${res.data.invoiceId}`);
        router.refresh();
      } catch {
        setError("Network error. Check your connection and try again.");
      }
    });
  };

  const taxLabel = gstType === "INTRA_STATE" ? "CGST + SGST" : gstType === "INTER_STATE" ? "IGST" : "No GST";

  return (
    <div className="grid gap-6">
      {error ? <FormAlert>{error}</FormAlert> : null}
      <div className="grid gap-4 sm:grid-cols-3">
        <div className="grid gap-1.5">
          <Label htmlFor="inv-pos">Place of supply</Label>
          <Select value={placeOfSupply} onValueChange={setPlaceOfSupply}>
            <SelectTrigger id="inv-pos" className="h-9! w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {INDIAN_STATES.map((s) => (
                <SelectItem key={s} value={s}>
                  {s}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <p className="text-xs text-muted-foreground">
            {taxMode === "NOT_REGISTERED" ? "Your settings: not GST-registered — no GST charged." : `Tax applied: ${taxLabel} (your state: ${agencyState}).`}
          </p>
        </div>
        {applications.length ? (
          <div className="grid gap-1.5">
            <Label htmlFor="inv-app">
              Application <span className="font-normal text-muted-foreground">(optional)</span>
            </Label>
            <Select value={appId || "__none__"} onValueChange={(v) => setAppId(v === "__none__" ? "" : v)}>
              <SelectTrigger id="inv-app" className="h-9! w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="__none__">Not linked</SelectItem>
                {applications.map((a) => (
                  <SelectItem key={a.id} value={a.id}>
                    {a.referenceNo}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        ) : null}
      </div>

      <fieldset className="grid gap-3">
        <legend className="mb-1 text-sm font-semibold">Items</legend>
        {lines.map((l, i) => (
          <div key={l.key} className="grid gap-2 rounded-lg border p-3 sm:grid-cols-12" data-testid="invoice-line">
            <div className="grid gap-1 sm:col-span-4">
              <Label htmlFor={`svc-${l.key}`} className="text-xs">
                Service
              </Label>
              <Select value={l.serviceId || CUSTOM} onValueChange={(v) => pickService(l.key, v)}>
                <SelectTrigger id={`svc-${l.key}`} className="h-9! w-full" aria-label={`Service for item ${i + 1}`}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={CUSTOM}>Custom item</SelectItem>
                  {services.map((s) => (
                    <SelectItem key={s.id} value={s.id}>
                      {s.name} · {Number(s.gstRate)}%
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-1 sm:col-span-8">
              <Label htmlFor={`desc-${l.key}`} className="text-xs">
                Description
              </Label>
              <Input id={`desc-${l.key}`} className="h-9" value={l.description} maxLength={200} onChange={(e) => setLine(l.key, { description: e.target.value })} />
            </div>
            <div className="grid gap-1 sm:col-span-2">
              <Label htmlFor={`sac-${l.key}`} className="text-xs">
                SAC
              </Label>
              <Input id={`sac-${l.key}`} className="h-9" inputMode="numeric" value={l.sacCode} maxLength={8} disabled={!!l.serviceId} onChange={(e) => setLine(l.key, { sacCode: e.target.value })} />
            </div>
            <div className="grid gap-1 sm:col-span-2">
              <Label htmlFor={`qty-${l.key}`} className="text-xs">
                Qty
              </Label>
              <Input id={`qty-${l.key}`} className="h-9" inputMode="decimal" value={l.quantity} onChange={(e) => setLine(l.key, { quantity: e.target.value })} />
            </div>
            <div className="grid gap-1 sm:col-span-3">
              <Label htmlFor={`price-${l.key}`} className="text-xs">
                Unit price (INR)
              </Label>
              <Input id={`price-${l.key}`} className="h-9" inputMode="decimal" value={l.unitPrice} onChange={(e) => setLine(l.key, { unitPrice: e.target.value })} />
            </div>
            <div className="grid gap-1 sm:col-span-2">
              <Label htmlFor={`rate-${l.key}`} className="text-xs">
                GST rate %
              </Label>
              <Input id={`rate-${l.key}`} className="h-9" inputMode="decimal" value={l.gstRate} disabled={!!l.serviceId} placeholder="e.g. 18" onChange={(e) => setLine(l.key, { gstRate: e.target.value })} />
            </div>
            <div className="flex items-end justify-end sm:col-span-3">
              <Button type="button" size="sm" variant="ghost" disabled={lines.length === 1} onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))} aria-label={`Remove item ${i + 1}`}>
                <Trash2 /> Remove
              </Button>
            </div>
          </div>
        ))}
        <Button type="button" size="sm" variant="outline" className="w-fit" onClick={() => setLines((ls) => [...ls, { key: nextKey(), serviceId: "", description: "", sacCode: "", quantity: "1", unitPrice: "", gstRate: "" }])}>
          <Plus /> Add item
        </Button>
        {!services.length ? <p className="text-xs text-muted-foreground">Tip: add your services with their SAC codes and GST rates in Settings → Finance to fill items in one click.</p> : null}
      </fieldset>

      <div className="grid gap-1 rounded-lg bg-muted/40 p-4 text-sm sm:ml-auto sm:w-80" aria-label="Totals preview" data-testid="invoice-totals">
        {preview ? (
          <>
            <div className="flex justify-between"><span>Subtotal</span><span>{formatInr(preview.subtotal)}</span></div>
            {gstType === "INTRA_STATE" ? (
              <>
                <div className="flex justify-between"><span>CGST</span><span>{formatInr(preview.cgst)}</span></div>
                <div className="flex justify-between"><span>SGST</span><span>{formatInr(preview.sgst)}</span></div>
              </>
            ) : null}
            {gstType === "INTER_STATE" ? <div className="flex justify-between"><span>IGST</span><span>{formatInr(preview.igst)}</span></div> : null}
            <div className="flex justify-between border-t pt-1 font-semibold"><span>Total</span><span>{formatInr(preview.total)}</span></div>
          </>
        ) : (
          <p className="text-muted-foreground">Enter valid amounts to see totals.</p>
        )}
      </div>

      <fieldset className="grid gap-3">
        <legend className="mb-1 text-sm font-semibold">
          Instalments <span className="font-normal text-muted-foreground">(optional — must add up to the total)</span>
        </legend>
        {instalments.map((ins, i) => (
          <div key={ins.key} className="flex flex-wrap items-end gap-2" data-testid="instalment-row">
            <div className="grid gap-1">
              <Label htmlFor={`ins-date-${ins.key}`} className="text-xs">
                Due date {i + 1}
              </Label>
              <Input id={`ins-date-${ins.key}`} type="date" className="h-9" value={ins.dueDate} onChange={(e) => setInstalments((xs) => xs.map((x) => (x.key === ins.key ? { ...x, dueDate: e.target.value } : x)))} />
            </div>
            <div className="grid gap-1">
              <Label htmlFor={`ins-amt-${ins.key}`} className="text-xs">
                Amount {i + 1} (INR)
              </Label>
              <Input id={`ins-amt-${ins.key}`} className="h-9 w-40" inputMode="decimal" value={ins.amount} onChange={(e) => setInstalments((xs) => xs.map((x) => (x.key === ins.key ? { ...x, amount: e.target.value } : x)))} />
            </div>
            <Button type="button" size="icon-sm" variant="ghost" aria-label={`Remove instalment ${i + 1}`} onClick={() => setInstalments((xs) => xs.filter((x) => x.key !== ins.key))}>
              <Trash2 />
            </Button>
          </div>
        ))}
        <div className="flex flex-wrap items-center gap-3">
          <Button type="button" size="sm" variant="outline" onClick={() => setInstalments((xs) => [...xs, { key: nextKey(), dueDate: "", amount: "" }])}>
            <Plus /> Add instalment
          </Button>
          {instalments.length && preview ? (
            <span className={instalmentSum === preview.total ? "text-xs text-success" : "text-xs font-medium text-destructive"}>
              Scheduled {formatInr(instalmentSum)} of {formatInr(preview.total)}
            </span>
          ) : null}
        </div>
      </fieldset>

      <div className="grid gap-1.5">
        <Label htmlFor="inv-notes">
          Notes on the invoice <span className="font-normal text-muted-foreground">(optional)</span>
        </Label>
        <Textarea id="inv-notes" rows={2} value={notes} maxLength={1000} onChange={(e) => setNotes(e.target.value)} />
      </div>

      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" onClick={() => router.back()} disabled={pending}>
          Cancel
        </Button>
        <Button type="button" onClick={save} disabled={pending}>
          {pending ? <Loader2 className="animate-spin" /> : null} Save draft
        </Button>
      </div>
    </div>
  );
}
