import { Button } from "@/components/ui/button";
import { can } from "@/lib/tenant-guards";
import { requestNow } from "@/lib/time";
import type { TenantContext } from "@/server/services/tenant-resolver";
import { getTaskFormOptions, listTasksFor } from "@/server/services/task.service";
import { toTaskItem } from "@/features/tasks/serialize";
import { TaskDialog, type TaskTarget } from "./task-dialog";
import { TaskList } from "./task-list";

/**
 * Tasks linked to one lead, student or application (server component). The
 * record itself has already been loaded with scope checks by the page.
 */
export async function RecordTasks({ ctx, target, branchId }: { ctx: TenantContext; target: TaskTarget; branchId: string }) {
  if (!can(ctx, "tasks:manage")) return null;
  const [tasks, options] = [
    await listTasksFor(ctx, { leadId: target.leadId, studentId: target.applicationId ? undefined : target.studentId, applicationId: target.applicationId }),
    await getTaskFormOptions(ctx, branchId),
  ];
  return (
    <section className="grid gap-2" aria-labelledby="record-tasks">
      <div className="flex items-center justify-between gap-2">
        <h2 id="record-tasks" className="text-sm font-semibold">
          Tasks <span className="font-normal text-muted-foreground">({tasks.filter((t) => t.status === "OPEN" || t.status === "IN_PROGRESS").length} open)</span>
        </h2>
        <TaskDialog
          agencySlug={ctx.agencySlug}
          target={target}
          assignees={options.assignees}
          trigger={
            <Button size="sm" variant="outline">
              Add task
            </Button>
          }
        />
      </div>
      <TaskList agencySlug={ctx.agencySlug} now={requestNow()} assignees={options.assignees} tasks={tasks.map((t) => toTaskItem(t, ctx.agencySlug))} emptyText="No tasks for this record." />
    </section>
  );
}
