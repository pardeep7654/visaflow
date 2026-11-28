"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useAction } from "@/hooks/use-action";
import { FOLLOW_UP_OUTCOME_LABELS, FOLLOW_UP_OUTCOMES, FOLLOW_UP_TYPE_LABELS, FOLLOW_UP_TYPES } from "@/lib/leads/constants";
import { completeFollowUpAction, scheduleFollowUpAction } from "@/features/leads/actions";
import type { FollowUpOutcome, FollowUpType } from "@/generated/prisma/enums";

/** "YYYY-MM-DDTHH:mm" in the browser's local time, for <input type="datetime-local">. */
function toLocalInput(d: Date) {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function preset(kind: "hour" | "tomorrow" | "week") {
  const d = new Date();
  if (kind === "hour") d.setHours(d.getHours() + 1, 0, 0, 0);
  else {
    d.setDate(d.getDate() + (kind === "tomorrow" ? 1 : 7));
    d.setHours(10, 0, 0, 0);
  }
  return toLocalInput(d);
}

export function ScheduleFollowUpDialog({
  agencySlug,
  target,
  open,
  onOpenChange,
  counsellors,
  defaultAssignee,
}: {
  agencySlug: string;
  target: { leadId?: string; studentId?: string; name: string };
  open: boolean;
  onOpenChange: (o: boolean) => void;
  counsellors?: { id: string; name: string }[];
  defaultAssignee?: string | null;
}) {
  const { run, pending } = useAction();
  const [type, setType] = useState<FollowUpType>("CALL");
  const [when, setWhen] = useState(preset("tomorrow"));
  const [assignee, setAssignee] = useState(defaultAssignee ?? "");
  const [notes, setNotes] = useState("");
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    setError(null);
    const at = new Date(when);
    if (Number.isNaN(at.getTime())) return setError("Choose a date and time");
    const ok = await run(
      () =>
        scheduleFollowUpAction(agencySlug, {
          leadId: target.leadId ?? "",
          studentId: target.studentId ?? "",
          type,
          // The browser converts local time to an absolute instant.
          scheduledAt: at.toISOString(),
          assignedMembershipId: assignee,
          notes,
        }),
      "Follow-up scheduled",
    );
    if (ok) {
      setNotes("");
      onOpenChange(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Schedule follow-up</DialogTitle>
          <DialogDescription>For {target.name}</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4">
          <div className="grid grid-cols-4 gap-1.5" role="radiogroup" aria-label="Follow-up type">
            {FOLLOW_UP_TYPES.map((t) => (
              <Button key={t} type="button" size="sm" variant={type === t ? "default" : "outline"} role="radio" aria-checked={type === t} onClick={() => setType(t)}>
                {FOLLOW_UP_TYPE_LABELS[t]}
              </Button>
            ))}
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="fu-when">Date & time</Label>
            <Input id="fu-when" type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} />
            <div className="flex flex-wrap gap-1.5">
              <Button type="button" size="xs" variant="ghost" onClick={() => setWhen(preset("hour"))}>
                In 1 hour
              </Button>
              <Button type="button" size="xs" variant="ghost" onClick={() => setWhen(preset("tomorrow"))}>
                Tomorrow 10:00
              </Button>
              <Button type="button" size="xs" variant="ghost" onClick={() => setWhen(preset("week"))}>
                Next week
              </Button>
            </div>
          </div>
          {counsellors && counsellors.length ? (
            <div className="grid gap-1.5">
              <Label htmlFor="fu-assignee">Assigned to</Label>
              <Select value={assignee || "__default__"} onValueChange={(v) => setAssignee(v === "__default__" ? "" : v)}>
                <SelectTrigger id="fu-assignee" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="__default__">Record&apos;s counsellor (or me)</SelectItem>
                  {counsellors.map((c) => (
                    <SelectItem key={c.id} value={c.id}>
                      {c.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          ) : null}
          <div className="grid gap-1.5">
            <Label htmlFor="fu-notes">
              Notes <span className="font-normal text-muted-foreground">(optional)</span>
            </Label>
            <Textarea id="fu-notes" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={2000} placeholder="Discuss IELTS dates, share fee structure…" />
          </div>
          {error ? <p className="text-xs font-medium text-destructive">{error}</p> : null}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={pending}>
            Cancel
          </Button>
          <Button onClick={() => void submit()} disabled={pending}>
            {pending ? "Saving…" : "Schedule"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function CompleteFollowUpDialog({
  agencySlug,
  followUp,
  open,
  onOpenChange,
  onScheduleNext,
}: {
  agencySlug: string;
  followUp: { id: string; type: FollowUpType; name: string };
  open: boolean;
  onOpenChange: (o: boolean) => void;
  onScheduleNext?: () => void;
}) {
  const { run, pending } = useAction();
  const [outcome, setOutcome] = useState<FollowUpOutcome | "">("");
  const [notes, setNotes] = useState("");
  const [next, setNext] = useState(true);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Complete {FOLLOW_UP_TYPE_LABELS[followUp.type].toLowerCase()}</DialogTitle>
          <DialogDescription>With {followUp.name}</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4">
          <div className="grid gap-1.5">
            <Label>Outcome</Label>
            <div className="grid grid-cols-2 gap-1.5" role="radiogroup" aria-label="Outcome">
              {FOLLOW_UP_OUTCOMES.map((o) => (
                <Button key={o} type="button" size="sm" variant={outcome === o ? "default" : "outline"} role="radio" aria-checked={outcome === o} onClick={() => setOutcome(o)}>
                  {FOLLOW_UP_OUTCOME_LABELS[o]}
                </Button>
              ))}
            </div>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="fu-done-notes">Call notes</Label>
            <Textarea id="fu-done-notes" rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={2000} />
          </div>
          {onScheduleNext ? (
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={next} onChange={(e) => setNext(e.target.checked)} className="size-4 accent-primary" />
              Schedule the next follow-up
            </label>
          ) : null}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={pending}>
            Cancel
          </Button>
          <Button
            disabled={!outcome || pending}
            onClick={async () => {
              if (!outcome) return;
              const ok = await run(() => completeFollowUpAction(agencySlug, { followUpId: followUp.id, outcome, notes }), "Follow-up completed");
              if (ok) {
                onOpenChange(false);
                setOutcome("");
                setNotes("");
                if (next && onScheduleNext) onScheduleNext();
              }
            }}
          >
            {pending ? "Saving…" : "Mark complete"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
