"use client";

import { useState } from "react";
import Link from "next/link";
import { CheckCircle2, CircleDot, MoreHorizontal, Pencil, Play, RotateCcw, XCircle } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useAction } from "@/hooks/use-action";
import { TASK_PRIORITY_LABELS, TASK_STATUS_LABELS } from "@/lib/finance/constants";
import { cn } from "@/lib/utils";
import { changeTaskStatusAction } from "@/features/tasks/actions";
import { TaskDialog } from "./task-dialog";
import type { TaskPriority, TaskStatus } from "@/generated/prisma/enums";

export type TaskItem = {
  id: string;
  title: string;
  description: string | null;
  priority: TaskPriority;
  status: TaskStatus;
  dueAt: string | null;
  completedAt: string | null;
  completionNote: string | null;
  assignedMembershipId: string | null;
  assignee: string | null;
  createdBy: string;
  completedBy: string | null;
  link: { href: string; label: string } | null;
};

const fmt = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });

const PRIORITY_TONE: Record<TaskPriority, string> = {
  LOW: "text-muted-foreground",
  MEDIUM: "text-foreground",
  HIGH: "text-amber-700 dark:text-amber-300",
  URGENT: "text-destructive",
};

function CompleteDialog({ task, onClose, agencySlug }: { task: TaskItem | null; onClose: () => void; agencySlug: string }) {
  const { run, pending } = useAction();
  const [note, setNote] = useState("");
  return (
    <Dialog open={!!task} onOpenChange={(o) => { if (!o) { onClose(); setNote(""); } }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Complete “{task?.title}”</DialogTitle>
          <DialogDescription>Optionally note what was done.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-1.5">
          <Label htmlFor="task-note">
            Completion note <span className="font-normal text-muted-foreground">(optional)</span>
          </Label>
          <Textarea id="task-note" rows={3} value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={pending}>
            Cancel
          </Button>
          <Button
            disabled={pending}
            onClick={async () => {
              if (task && (await run(() => changeTaskStatusAction(agencySlug, { taskId: task.id, status: "DONE", completionNote: note }), "Task completed"))) {
                onClose();
                setNote("");
              }
            }}
          >
            Mark done
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function TaskList({
  agencySlug,
  tasks,
  now,
  assignees,
  emptyText = "No tasks.",
}: {
  agencySlug: string;
  tasks: TaskItem[];
  /** Request time (ms) from the server — never read the clock while rendering. */
  now: number;
  /** For reassignment in the edit dialog. */
  assignees: { id: string; name: string }[];
  emptyText?: string;
}) {
  const { run, pending } = useAction();
  const [completing, setCompleting] = useState<TaskItem | null>(null);
  const [editing, setEditing] = useState<TaskItem | null>(null);
  if (!tasks.length) return <p className="rounded-xl border border-dashed p-4 text-center text-sm text-muted-foreground">{emptyText}</p>;
  const status = (t: TaskItem, s: TaskStatus, msg: string) => run(() => changeTaskStatusAction(agencySlug, { taskId: t.id, status: s, completionNote: null }), msg);

  return (
    <>
      <ul className="divide-y rounded-xl border bg-card shadow-xs" aria-label="Tasks">
        {tasks.map((t) => {
          const open = t.status === "OPEN" || t.status === "IN_PROGRESS";
          const overdue = open && !!t.dueAt && Date.parse(t.dueAt) < now;
          return (
            <li key={t.id} className="flex flex-wrap items-start gap-3 px-4 py-3" data-testid="task-row">
              <CircleDot className={cn("mt-0.5 size-4 shrink-0", open ? "text-primary" : "text-muted-foreground")} aria-hidden="true" />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className={cn("font-medium", !open && "text-muted-foreground line-through")}>{t.title}</span>
                  <span className={cn("text-xs font-medium", PRIORITY_TONE[t.priority])}>{TASK_PRIORITY_LABELS[t.priority]}</span>
                  {t.status !== "OPEN" ? <Badge variant="outline">{TASK_STATUS_LABELS[t.status]}</Badge> : null}
                  {overdue ? <Badge className="border-transparent bg-destructive/12 text-destructive">Overdue</Badge> : null}
                </div>
                {t.description ? <p className="text-sm whitespace-pre-wrap text-muted-foreground">{t.description}</p> : null}
                <p className="text-xs text-muted-foreground">
                  {t.dueAt ? `Due ${fmt.format(new Date(t.dueAt))} · ` : ""}
                  {t.assignee ? `Assigned to ${t.assignee}` : "Unassigned"} · by {t.createdBy}
                  {t.link ? (
                    <>
                      {" · "}
                      <Link href={t.link.href} className="text-primary hover:underline">
                        {t.link.label}
                      </Link>
                    </>
                  ) : null}
                </p>
                {t.status === "DONE" ? (
                  <p className="text-xs text-success">
                    Done{t.completedBy ? ` by ${t.completedBy}` : ""}
                    {t.completedAt ? `, ${fmt.format(new Date(t.completedAt))}` : ""}
                    {t.completionNote ? ` — ${t.completionNote}` : ""}
                  </p>
                ) : null}
              </div>
              <div className="flex items-center gap-1">
                {open ? (
                  <Button size="sm" variant="outline" disabled={pending} onClick={() => setCompleting(t)} aria-label={`Complete ${t.title}`}>
                    <CheckCircle2 /> Done
                  </Button>
                ) : null}
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button size="icon-sm" variant="ghost" aria-label={`More actions for ${t.title}`}>
                      <MoreHorizontal />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    {t.status === "OPEN" ? (
                      <DropdownMenuItem onSelect={() => status(t, "IN_PROGRESS", "Task started")}>
                        <Play /> Start
                      </DropdownMenuItem>
                    ) : null}
                    {open ? (
                      <>
                        <DropdownMenuItem onSelect={() => setEditing(t)}>
                          <Pencil /> Edit…
                        </DropdownMenuItem>
                        <DropdownMenuItem variant="destructive" onSelect={() => status(t, "CANCELLED", "Task cancelled")}>
                          <XCircle /> Cancel task
                        </DropdownMenuItem>
                      </>
                    ) : (
                      <DropdownMenuItem onSelect={() => status(t, "OPEN", "Task reopened")}>
                        <RotateCcw /> Reopen
                      </DropdownMenuItem>
                    )}
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
            </li>
          );
        })}
      </ul>
      <CompleteDialog task={completing} agencySlug={agencySlug} onClose={() => setCompleting(null)} />
      {editing ? (
        <TaskDialog
          key={editing.id}
          agencySlug={agencySlug}
          assignees={assignees}
          trigger={null}
          open
          onOpenChange={(o) => !o && setEditing(null)}
          task={{ id: editing.id, title: editing.title, description: editing.description, priority: editing.priority, dueAt: editing.dueAt, assignedMembershipId: editing.assignedMembershipId }}
        />
      ) : null}
    </>
  );
}
