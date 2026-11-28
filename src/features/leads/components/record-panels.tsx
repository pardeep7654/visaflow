"use client";

import { useState } from "react";
import { Pin, PinOff, ShieldCheck, ShieldOff } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { useAction } from "@/hooks/use-action";
import { CONSENT_SOURCE_LABELS, CONSENT_SOURCES, CONSENT_TYPE_LABELS, CONSENT_TYPES } from "@/lib/leads/constants";
import { cn } from "@/lib/utils";
import { addNoteAction, recordConsentAction, setNotePinnedAction, withdrawConsentAction } from "@/features/leads/actions";
import type { ConsentSource, ConsentStatus, ConsentType } from "@/generated/prisma/enums";

const fmt = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });

type Target = { leadId?: string; studentId?: string };

// -----------------------------------------------------------------------------
// Notes
// -----------------------------------------------------------------------------

export type NoteItem = { id: string; body: string; pinned: boolean; createdAt: string; author: string; fromLead: boolean };

export function NotesPanel({ agencySlug, target, notes, canWrite }: { agencySlug: string; target: Target; notes: NoteItem[]; canWrite: boolean }) {
  const { run, pending } = useAction();
  const [body, setBody] = useState("");

  return (
    <div className="grid gap-4">
      {canWrite ? (
        <form
          className="grid gap-2 rounded-xl border bg-card p-4 shadow-xs"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!body.trim()) return;
            if (await run(() => addNoteAction(agencySlug, { leadId: target.leadId ?? "", studentId: target.studentId ?? "", body }), "Note added")) setBody("");
          }}
        >
          <Label htmlFor="note-body">Add an internal note</Label>
          <Textarea id="note-body" rows={3} value={body} onChange={(e) => setBody(e.target.value)} maxLength={5000} placeholder="Visible to colleagues with access to this record — never shared with the client." />
          <div className="flex justify-end">
            <Button type="submit" size="sm" disabled={pending || !body.trim()}>
              {pending ? "Saving…" : "Add note"}
            </Button>
          </div>
        </form>
      ) : null}
      {notes.length === 0 ? (
        <p className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">No notes yet.</p>
      ) : (
        <ul className="grid gap-2">
          {notes.map((n) => (
            <li key={n.id} className={cn("rounded-xl border bg-card p-4 shadow-xs", n.pinned && "border-brand-gold/50 bg-brand-gold/5")}>
              <div className="mb-1.5 flex items-center gap-2 text-xs text-muted-foreground">
                <span className="font-medium text-foreground">{n.author}</span>· {fmt.format(new Date(n.createdAt))}
                {n.fromLead ? <Badge variant="outline">From lead</Badge> : null}
                {n.pinned ? <Badge className="border-transparent bg-brand-gold/20 text-foreground">Pinned</Badge> : null}
                {canWrite ? (
                  <Button
                    size="icon-xs"
                    variant="ghost"
                    className="ml-auto"
                    aria-label={n.pinned ? "Unpin note" : "Pin note"}
                    disabled={pending}
                    onClick={() => void run(() => setNotePinnedAction(agencySlug, n.id, !n.pinned), n.pinned ? "Note unpinned" : "Note pinned")}
                  >
                    {n.pinned ? <PinOff /> : <Pin />}
                  </Button>
                ) : null}
              </div>
              <p className="text-sm whitespace-pre-line">{n.body}</p>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// -----------------------------------------------------------------------------
// Consent
// -----------------------------------------------------------------------------

export type ConsentItem = {
  id: string;
  type: ConsentType;
  status: ConsentStatus;
  source: ConsentSource;
  grantedAt: string;
  withdrawnAt: string | null;
  notes: string | null;
  recordedBy: string;
  withdrawnBy: string | null;
  copied: boolean;
};

export function ConsentPanel({ agencySlug, target, consents, canWrite }: { agencySlug: string; target: Target; consents: ConsentItem[]; canWrite: boolean }) {
  const { run, pending } = useAction();
  const granted = new Set(consents.filter((c) => c.status === "GRANTED").map((c) => c.type));
  const available = CONSENT_TYPES.filter((t) => !granted.has(t));
  const [type, setType] = useState<ConsentType | "">("");
  const [source, setSource] = useState<ConsentSource | "">("");
  const [notes, setNotes] = useState("");
  const [withdrawing, setWithdrawing] = useState<ConsentItem | null>(null);

  return (
    <div className="grid gap-4">
      <p className="text-sm text-muted-foreground">
        Record what the client has agreed to, how, and when. Withdrawn consent is kept for the record and must be respected (e.g. no WhatsApp messages).
      </p>
      {canWrite && available.length ? (
        <div className="grid gap-3 rounded-xl border bg-card p-4 shadow-xs sm:grid-cols-[1fr_1fr_auto] sm:items-end">
          <div className="grid gap-1.5">
            <Label htmlFor="consent-type">Consent</Label>
            <Select value={type} onValueChange={(v) => setType(v as ConsentType)}>
              <SelectTrigger id="consent-type" className="w-full">
                <SelectValue placeholder="Select consent" />
              </SelectTrigger>
              <SelectContent>
                {available.map((t) => (
                  <SelectItem key={t} value={t}>
                    {CONSENT_TYPE_LABELS[t]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="consent-source">How it was given</Label>
            <Select value={source} onValueChange={(v) => setSource(v as ConsentSource)}>
              <SelectTrigger id="consent-source" className="w-full">
                <SelectValue placeholder="Select source" />
              </SelectTrigger>
              <SelectContent>
                {CONSENT_SOURCES.map((s) => (
                  <SelectItem key={s} value={s}>
                    {CONSENT_SOURCE_LABELS[s]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <Button
            disabled={!type || !source || pending}
            onClick={async () => {
              if (!type || !source) return;
              const ok = await run(
                () => recordConsentAction(agencySlug, { leadId: target.leadId ?? "", studentId: target.studentId ?? "", type, source, notes }),
                "Consent recorded",
              );
              if (ok) {
                setType("");
                setSource("");
                setNotes("");
              }
            }}
          >
            Record consent
          </Button>
          <div className="grid gap-1.5 sm:col-span-3">
            <Label htmlFor="consent-notes">
              Notes <span className="font-normal text-muted-foreground">(optional — e.g. form reference)</span>
            </Label>
            <Textarea id="consent-notes" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={500} />
          </div>
        </div>
      ) : null}
      {consents.length === 0 ? (
        <p className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">No consent recorded yet.</p>
      ) : (
        <ul className="divide-y rounded-xl border bg-card shadow-xs">
          {consents.map((c) => (
            <li key={c.id} className="flex flex-wrap items-start gap-3 px-4 py-3">
              {c.status === "GRANTED" ? <ShieldCheck className="mt-0.5 size-5 text-success" aria-hidden="true" /> : <ShieldOff className="mt-0.5 size-5 text-muted-foreground" aria-hidden="true" />}
              <div className="min-w-0 flex-1 text-sm">
                <p className="font-medium">
                  {CONSENT_TYPE_LABELS[c.type]} {c.copied ? <Badge variant="outline" className="ml-1">Copied from lead</Badge> : null}
                </p>
                <p className="text-xs text-muted-foreground">
                  Granted {fmt.format(new Date(c.grantedAt))} · {CONSENT_SOURCE_LABELS[c.source]} · recorded by {c.recordedBy}
                </p>
                {c.withdrawnAt ? (
                  <p className="text-xs text-muted-foreground">
                    Withdrawn {fmt.format(new Date(c.withdrawnAt))}
                    {c.withdrawnBy ? ` by ${c.withdrawnBy}` : ""}
                  </p>
                ) : null}
                {c.notes ? <p className="mt-1 text-xs whitespace-pre-line text-muted-foreground">{c.notes}</p> : null}
              </div>
              {c.status === "GRANTED" ? (
                <>
                  <Badge className="border-transparent bg-success/15 text-success">Granted</Badge>
                  {canWrite ? (
                    <Button size="sm" variant="ghost" onClick={() => setWithdrawing(c)} disabled={pending}>
                      Withdraw
                    </Button>
                  ) : null}
                </>
              ) : (
                <Badge variant="outline">Withdrawn</Badge>
              )}
            </li>
          ))}
        </ul>
      )}
      <ConfirmDialog
        open={withdrawing !== null}
        onOpenChange={(o) => !o && setWithdrawing(null)}
        title="Record consent withdrawal?"
        description={withdrawing ? `${CONSENT_TYPE_LABELS[withdrawing.type]} will be marked as withdrawn now. The original grant stays on record.` : ""}
        confirmLabel="Withdraw consent"
        destructive
        pending={pending}
        onConfirm={async () => {
          if (withdrawing && (await run(() => withdrawConsentAction(agencySlug, { consentId: withdrawing.id }), "Consent withdrawn"))) setWithdrawing(null);
        }}
      />
    </div>
  );
}
