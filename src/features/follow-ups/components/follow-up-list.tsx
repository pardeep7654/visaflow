"use client";

import { useState } from "react";
import Link from "next/link";
import { CalendarClock, CalendarPlus, Check, Mail, MessageCircle, Phone, Users, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { useAction } from "@/hooks/use-action";
import { FOLLOW_UP_OUTCOME_LABELS, FOLLOW_UP_TYPE_LABELS } from "@/lib/leads/constants";
import { cn } from "@/lib/utils";
import { cancelFollowUpAction } from "@/features/leads/actions";
import type { FollowUpOutcome, FollowUpStatus, FollowUpType } from "@/generated/prisma/enums";
import { CompleteFollowUpDialog, ScheduleFollowUpDialog } from "./follow-up-dialogs";

export type FollowUpItem = {
  id: string;
  type: FollowUpType;
  status: FollowUpStatus;
  outcome: FollowUpOutcome | null;
  scheduledAt: string;
  completedAt: string | null;
  notes: string | null;
  assignee: string | null;
  completedBy: string | null;
  /** Parent record (shown on the follow-ups page). */
  parent?: { kind: "lead" | "student"; id: string; name: string; phone: string };
};

const ICONS: Record<FollowUpType, typeof Phone> = { CALL: Phone, MEETING: Users, EMAIL: Mail, WHATSAPP: MessageCircle };
const fmt = new Intl.DateTimeFormat("en-IN", { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });

export function FollowUpList({
  agencySlug,
  items,
  canManage,
  target,
  emptyText = "No follow-ups yet.",
  now,
}: {
  agencySlug: string;
  /** Server request time (keeps "overdue" identical between SSR and hydration). */
  now: number;
  items: FollowUpItem[];
  canManage: boolean;
  /** When set, completing offers "schedule next" for this record. */
  target?: { leadId?: string; studentId?: string; name: string };
  emptyText?: string;
}) {
  const { run, pending } = useAction();
  const [completing, setCompleting] = useState<FollowUpItem | null>(null);
  const [cancelling, setCancelling] = useState<FollowUpItem | null>(null);
  const [scheduleFor, setScheduleFor] = useState<{ leadId?: string; studentId?: string; name: string } | null>(null);

  if (items.length === 0) return <p className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">{emptyText}</p>;

  return (
    <>
      <ul className="divide-y rounded-xl border bg-card shadow-xs">
        {items.map((f) => {
          const Icon = ICONS[f.type];
          const overdue = f.status === "PENDING" && new Date(f.scheduledAt).getTime() < now;
          return (
            <li key={f.id} className="flex flex-wrap items-start gap-3 px-4 py-3">
              <span className={cn("mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-full", overdue ? "bg-destructive/10 text-destructive" : "bg-primary/10 text-primary")}>
                <Icon className="size-4" aria-hidden="true" />
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium">
                  {FOLLOW_UP_TYPE_LABELS[f.type]}
                  {f.parent ? (
                    <>
                      {" with "}
                      <Link href={`/${agencySlug}/${f.parent.kind === "lead" ? "leads" : "students"}/${f.parent.id}`} className="text-primary hover:underline">
                        {f.parent.name}
                      </Link>
                      <span className="font-normal text-muted-foreground"> · {f.parent.phone}</span>
                    </>
                  ) : null}
                </p>
                <p className={cn("flex items-center gap-1 text-xs", overdue ? "font-medium text-destructive" : "text-muted-foreground")}>
                  <CalendarClock className="size-3.5" aria-hidden="true" />
                  {overdue ? "Overdue · " : ""}
                  {fmt.format(new Date(f.scheduledAt))}
                  {f.assignee ? ` · ${f.assignee}` : ""}
                </p>
                {f.notes ? <p className="mt-1 text-sm whitespace-pre-line text-muted-foreground">{f.notes}</p> : null}
                {f.status === "COMPLETED" ? (
                  <p className="mt-1 text-xs text-muted-foreground">
                    Completed{f.completedBy ? ` by ${f.completedBy}` : ""}
                    {f.completedAt ? ` · ${fmt.format(new Date(f.completedAt))}` : ""}
                  </p>
                ) : null}
              </div>
              <div className="flex items-center gap-1">
                {f.status === "PENDING" ? (
                  overdue ? <Badge variant="destructive">Overdue</Badge> : <Badge variant="secondary">Pending</Badge>
                ) : f.status === "COMPLETED" ? (
                  <Badge className="border-transparent bg-success/15 text-success">{f.outcome ? FOLLOW_UP_OUTCOME_LABELS[f.outcome] : "Done"}</Badge>
                ) : (
                  <Badge variant="outline">Cancelled</Badge>
                )}
                {canManage && f.status === "PENDING" ? (
                  <>
                    <Button size="sm" variant="outline" onClick={() => setCompleting(f)} disabled={pending}>
                      <Check /> Complete
                    </Button>
                    <Button size="icon-sm" variant="ghost" onClick={() => setCancelling(f)} disabled={pending} aria-label="Cancel follow-up">
                      <X />
                    </Button>
                  </>
                ) : null}
              </div>
            </li>
          );
        })}
      </ul>

      {completing ? (
        <CompleteFollowUpDialog
          agencySlug={agencySlug}
          followUp={{ id: completing.id, type: completing.type, name: completing.parent?.name ?? target?.name ?? "" }}
          open
          onOpenChange={(o) => !o && setCompleting(null)}
          onScheduleNext={() => {
            const next = target ?? (completing.parent ? { [completing.parent.kind === "lead" ? "leadId" : "studentId"]: completing.parent.id, name: completing.parent.name } : null);
            if (next) setScheduleFor(next);
          }}
        />
      ) : null}
      {scheduleFor ? <ScheduleFollowUpDialog agencySlug={agencySlug} target={scheduleFor} open onOpenChange={(o) => !o && setScheduleFor(null)} /> : null}
      <ConfirmDialog
        open={cancelling !== null}
        onOpenChange={(o) => !o && setCancelling(null)}
        title="Cancel this follow-up?"
        description="It stays in the history as cancelled."
        confirmLabel="Cancel follow-up"
        destructive
        pending={pending}
        onConfirm={async () => {
          if (cancelling && (await run(() => cancelFollowUpAction(agencySlug, cancelling.id), "Follow-up cancelled"))) setCancelling(null);
        }}
      />
    </>
  );
}

export function ScheduleButton({ agencySlug, target, counsellors }: { agencySlug: string; target: { leadId?: string; studentId?: string; name: string }; counsellors?: { id: string; name: string }[] }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
        <CalendarPlus /> Schedule follow-up
      </Button>
      {open ? <ScheduleFollowUpDialog agencySlug={agencySlug} target={target} open onOpenChange={setOpen} counsellors={counsellors} /> : null}
    </>
  );
}
