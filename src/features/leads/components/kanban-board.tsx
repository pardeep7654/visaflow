"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CalendarClock, GripVertical, MoreHorizontal } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { PriorityLabel } from "@/components/shared/badges";
import { LEAD_STATUS_LABELS, LEAD_TRANSITIONS } from "@/lib/leads/constants";
import { cn } from "@/lib/utils";
import { changeLeadStatusAction } from "@/features/leads/actions";
import type { LeadStatus } from "@/generated/prisma/enums";
import { LostReasonDialog } from "./lost-reason-dialog";

export type BoardCard = {
  id: string;
  fullName: string;
  phone: string;
  priority: "LOW" | "MEDIUM" | "HIGH" | "URGENT";
  countryOfInterest: string | null;
  assignee: string | null;
  nextFollowUpAt: string | null;
};
export type BoardColumn = { status: LeadStatus; total: number; leads: BoardCard[] };

const COLUMN_ACCENT: Record<LeadStatus, string> = {
  NEW: "bg-primary",
  CONTACTED: "bg-sky-500",
  QUALIFIED: "bg-indigo-500",
  FOLLOW_UP: "bg-amber-500",
  INTERESTED: "bg-violet-500",
  CONVERTED: "bg-success",
  LOST: "bg-muted-foreground",
};

const dtFmt = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });

/**
 * Pipeline board. Drag & drop uses native HTML5 DnD; every card also has a
 * "Move to…" menu so the same actions work with keyboard, touch and screen
 * readers. Invalid targets are refused (and re-validated on the server).
 */
export function KanbanBoard({
  agencySlug,
  columns: initial,
  canUpdate,
  canConvert,
  now,
}: {
  agencySlug: string;
  now: number;
  columns: BoardColumn[];
  canUpdate: boolean;
  canConvert: boolean;
}) {
  const router = useRouter();
  const [columns, setColumns] = useState(initial);
  const [dragging, setDragging] = useState<{ id: string; from: LeadStatus } | null>(null);
  const [over, setOver] = useState<LeadStatus | null>(null);
  const [lostFor, setLostFor] = useState<{ id: string; from: LeadStatus } | null>(null);
  const [pending, start] = useTransition();

  const allowed = (from: LeadStatus, to: LeadStatus) => (to === "CONVERTED" ? canConvert && from === "INTERESTED" : LEAD_TRANSITIONS[from].includes(to));

  function moveLocally(id: string, from: LeadStatus, to: LeadStatus) {
    setColumns((cols) => {
      const card = cols.find((c) => c.status === from)?.leads.find((l) => l.id === id);
      if (!card) return cols;
      return cols.map((c) =>
        c.status === from
          ? { ...c, total: c.total - 1, leads: c.leads.filter((l) => l.id !== id) }
          : c.status === to
            ? { ...c, total: c.total + 1, leads: [card, ...c.leads] }
            : c,
      );
    });
  }

  function requestMove(id: string, from: LeadStatus, to: LeadStatus) {
    if (from === to || !allowed(from, to)) {
      if (from !== to) toast.error(`A lead can't move from ${LEAD_STATUS_LABELS[from]} to ${LEAD_STATUS_LABELS[to]}.`);
      return;
    }
    if (to === "CONVERTED") {
      router.push(`/${agencySlug}/leads/${id}?convert=1`);
      return;
    }
    if (to === "LOST") {
      setLostFor({ id, from });
      return;
    }
    commit(id, from, to, null);
  }

  function commit(id: string, from: LeadStatus, to: LeadStatus, reason: string | null) {
    moveLocally(id, from, to);
    start(async () => {
      try {
        const result = await changeLeadStatusAction(agencySlug, { leadId: id, toStatus: to, reason });
        if (result.ok) {
          toast.success(`Moved to ${LEAD_STATUS_LABELS[to]}`);
          router.refresh();
        } else {
          moveLocally(id, to, from);
          toast.error(result.error);
        }
      } catch {
        moveLocally(id, to, from);
        toast.error("Network error. The lead was not moved.");
      }
    });
  }

  return (
    <>
      <div className="-mx-4 overflow-x-auto px-4 pb-2 sm:-mx-6 sm:px-6" aria-busy={pending}>
        <div className="grid min-w-max auto-cols-[17rem] grid-flow-col gap-3">
          {columns.map((col) => {
            const droppable = dragging ? allowed(dragging.from, col.status) || dragging.from === col.status : true;
            return (
              <section
                key={col.status}
                aria-label={`${LEAD_STATUS_LABELS[col.status]} (${col.total})`}
                onDragOver={(e) => {
                  if (dragging && allowed(dragging.from, col.status)) {
                    e.preventDefault();
                    setOver(col.status);
                  }
                }}
                onDragLeave={() => setOver((s) => (s === col.status ? null : s))}
                onDrop={(e) => {
                  e.preventDefault();
                  setOver(null);
                  if (dragging) requestMove(dragging.id, dragging.from, col.status);
                  setDragging(null);
                }}
                className={cn(
                  "flex max-h-[calc(100dvh-16rem)] min-h-64 flex-col rounded-xl border bg-muted/30 transition-colors",
                  over === col.status && "border-primary bg-primary/5",
                  dragging && !droppable && "opacity-40",
                )}
              >
                <header className="flex items-center gap-2 px-3 py-2.5">
                  <span className={cn("size-2 rounded-full", COLUMN_ACCENT[col.status])} aria-hidden="true" />
                  <h3 className="text-sm font-semibold">{LEAD_STATUS_LABELS[col.status]}</h3>
                  <span className="ml-auto rounded-full bg-background px-2 text-xs text-muted-foreground tabular-nums">{col.total}</span>
                </header>
                <ul className="grid flex-1 content-start gap-2 overflow-y-auto px-2 pb-2">
                  {col.leads.map((lead) => {
                    const targets = (Object.keys(LEAD_STATUS_LABELS) as LeadStatus[]).filter((t) => t !== col.status && allowed(col.status, t));
                    const overdue = lead.nextFollowUpAt && new Date(lead.nextFollowUpAt).getTime() < now;
                    return (
                      <li
                        key={lead.id}
                        draggable={canUpdate && targets.length > 0}
                        onDragStart={(e) => {
                          e.dataTransfer.effectAllowed = "move";
                          e.dataTransfer.setData("text/plain", lead.id);
                          setDragging({ id: lead.id, from: col.status });
                        }}
                        onDragEnd={() => {
                          setDragging(null);
                          setOver(null);
                        }}
                        className={cn(
                          "group rounded-lg border bg-card p-3 shadow-xs",
                          canUpdate && targets.length > 0 && "cursor-grab active:cursor-grabbing",
                          dragging?.id === lead.id && "opacity-50",
                        )}
                      >
                        <div className="flex items-start gap-1.5">
                          {canUpdate && targets.length > 0 ? <GripVertical className="mt-0.5 size-4 shrink-0 text-muted-foreground/50" aria-hidden="true" /> : null}
                          <div className="min-w-0 flex-1">
                            <Link href={`/${agencySlug}/leads/${lead.id}`} className="block truncate text-sm font-medium hover:text-primary hover:underline">
                              {lead.fullName}
                            </Link>
                            <p className="truncate text-xs text-muted-foreground">{lead.phone}</p>
                          </div>
                          {canUpdate && targets.length > 0 ? (
                            <DropdownMenu>
                              <DropdownMenuTrigger asChild>
                                <Button variant="ghost" size="icon-xs" aria-label={`Move ${lead.fullName}`} disabled={pending}>
                                  <MoreHorizontal />
                                </Button>
                              </DropdownMenuTrigger>
                              <DropdownMenuContent align="end">
                                <DropdownMenuLabel className="text-xs text-muted-foreground">Move to…</DropdownMenuLabel>
                                {targets.map((t) => (
                                  <DropdownMenuItem key={t} onSelect={() => requestMove(lead.id, col.status, t)}>
                                    {t === "CONVERTED" ? "Convert to student…" : LEAD_STATUS_LABELS[t]}
                                  </DropdownMenuItem>
                                ))}
                              </DropdownMenuContent>
                            </DropdownMenu>
                          ) : null}
                        </div>
                        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1">
                          <PriorityLabel priority={lead.priority} />
                          {lead.countryOfInterest ? <span className="text-xs text-muted-foreground">{lead.countryOfInterest}</span> : null}
                        </div>
                        <div className="mt-2 flex items-center justify-between gap-2 text-xs text-muted-foreground">
                          <span className="truncate">{lead.assignee ?? "Unassigned"}</span>
                          {lead.nextFollowUpAt ? (
                            <span className={cn("flex shrink-0 items-center gap-1", overdue && "font-medium text-destructive")}>
                              <CalendarClock className="size-3.5" aria-hidden="true" />
                              {dtFmt.format(new Date(lead.nextFollowUpAt))}
                            </span>
                          ) : null}
                        </div>
                      </li>
                    );
                  })}
                  {col.total > col.leads.length ? (
                    <li className="px-1 py-1 text-center text-xs text-muted-foreground">
                      +{col.total - col.leads.length} more — use the list view to see all
                    </li>
                  ) : null}
                  {col.total === 0 ? <li className="px-1 py-6 text-center text-xs text-muted-foreground">No leads</li> : null}
                </ul>
              </section>
            );
          })}
        </div>
      </div>
      <LostReasonDialog
        open={lostFor !== null}
        onOpenChange={(o) => !o && setLostFor(null)}
        pending={pending}
        onConfirm={(reason) => {
          if (lostFor) commit(lostFor.id, lostFor.from, "LOST", reason);
          setLostFor(null);
        }}
      />
    </>
  );
}
