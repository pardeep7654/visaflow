"use client";

import { useState } from "react";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useAction } from "@/hooks/use-action";
import { TASK_PRIORITIES, TASK_PRIORITY_LABELS } from "@/lib/finance/constants";
import { saveTaskAction } from "@/features/tasks/actions";
import type { TaskPriority } from "@/generated/prisma/enums";

export type TaskTarget = { leadId?: string; studentId?: string; applicationId?: string; name: string };

const ME = "__me__";

/** "2027-01-10T10:00:00.000Z" → "2027-01-10T15:30" (IST, for datetime-local). */
function toLocalInput(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(Date.parse(iso) + 5.5 * 3_600_000);
  return d.toISOString().slice(0, 16);
}

/** IST datetime-local → ISO. */
function fromLocalInput(v: string): string | null {
  return v ? new Date(`${v}:00+05:30`).toISOString() : null;
}

export function TaskDialog({
  agencySlug,
  target,
  assignees,
  branches,
  task,
  trigger,
  open: controlledOpen,
  onOpenChange,
}: {
  agencySlug: string;
  /** Record the new task is linked to (absent for standalone tasks). */
  target?: TaskTarget;
  /** Eligible assignees (server-computed for the task's branch). */
  assignees: { id: string; name: string }[];
  /** Standalone tasks of members working in several branches. */
  branches?: { id: string; name: string }[];
  /** Present when editing. */
  task?: { id: string; title: string; description: string | null; priority: TaskPriority; dueAt: string | null; assignedMembershipId: string | null };
  trigger?: React.ReactNode;
  open?: boolean;
  onOpenChange?: (o: boolean) => void;
}) {
  const { run, pending } = useAction();
  const [innerOpen, setInnerOpen] = useState(false);
  const open = controlledOpen ?? innerOpen;
  const setOpen = onOpenChange ?? setInnerOpen;
  const [title, setTitle] = useState(task?.title ?? "");
  const [description, setDescription] = useState(task?.description ?? "");
  const [priority, setPriority] = useState<TaskPriority>(task?.priority ?? "MEDIUM");
  const [due, setDue] = useState(toLocalInput(task?.dueAt ?? null));
  const [assignee, setAssignee] = useState(task?.assignedMembershipId ?? ME);
  const [branchId, setBranchId] = useState(branches?.[0]?.id ?? "");

  const submit = async () => {
    const ok = await run(
      () =>
        saveTaskAction(agencySlug, {
          taskId: task?.id ?? null,
          title,
          description,
          priority,
          dueAt: fromLocalInput(due),
          assignedMembershipId: assignee === ME ? null : assignee,
          leadId: target?.leadId ?? null,
          studentId: target?.studentId ?? null,
          applicationId: target?.applicationId ?? null,
          branchId: target ? null : branchId || null,
        }),
      task ? "Task updated" : "Task created",
    );
    if (ok) {
      setOpen(false);
      if (!task) {
        setTitle("");
        setDescription("");
        setDue("");
        setPriority("MEDIUM");
      }
    }
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      {trigger !== null ? (
        <DialogTrigger asChild>
          {trigger ?? (
            <Button size="sm">
              <Plus /> New task
            </Button>
          )}
        </DialogTrigger>
      ) : null}
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{task ? "Edit task" : "New task"}</DialogTitle>
          <DialogDescription>{target ? `For ${target.name}.` : "A to-do for you or a colleague."} Calls and meetings with clients belong in follow-ups.</DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <div className="grid gap-1.5">
            <Label htmlFor="task-title">Title</Label>
            <Input id="task-title" className="h-9" value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Book biometrics appointment" />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="task-description">
              Details <span className="font-normal text-muted-foreground">(optional)</span>
            </Label>
            <Textarea id="task-description" rows={2} value={description} maxLength={2000} onChange={(e) => setDescription(e.target.value)} />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="grid gap-1.5">
              <Label htmlFor="task-priority">Priority</Label>
              <Select value={priority} onValueChange={(v) => setPriority(v as TaskPriority)}>
                <SelectTrigger id="task-priority" className="h-9! w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {TASK_PRIORITIES.map((p) => (
                    <SelectItem key={p} value={p}>
                      {TASK_PRIORITY_LABELS[p]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="task-due">
                Due <span className="font-normal text-muted-foreground">(optional, IST)</span>
              </Label>
              <Input id="task-due" type="datetime-local" className="h-9" value={due} onChange={(e) => setDue(e.target.value)} />
            </div>
          </div>
          {!target && !task && branches && branches.length > 1 ? (
            <div className="grid gap-1.5">
              <Label htmlFor="task-branch">Branch</Label>
              <Select value={branchId} onValueChange={setBranchId}>
                <SelectTrigger id="task-branch" className="h-9! w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {branches.map((b) => (
                    <SelectItem key={b.id} value={b.id}>
                      {b.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          ) : null}
          <div className="grid gap-1.5">
            <Label htmlFor="task-assignee">Assigned to</Label>
            <Select value={assignee} onValueChange={setAssignee}>
              <SelectTrigger id="task-assignee" className="h-9! w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {task ? null : <SelectItem value={ME}>Me</SelectItem>}
                {assignees.map((a) => (
                  <SelectItem key={a.id} value={a.id}>
                    {a.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setOpen(false)} disabled={pending}>
              Cancel
            </Button>
            <Button type="submit" disabled={pending || title.trim().length < 2}>
              {task ? "Save" : "Create task"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
