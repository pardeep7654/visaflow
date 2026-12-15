import "server-only";
import { actorName, notifyMembers } from "@/server/notifications/notify";
import { OPEN_TASK_STATUSES, TASK_STATUS_LABELS, TASK_TRANSITIONS } from "@/lib/finance/constants";
import { AppError } from "@/lib/errors";
import { PAGE_SIZE } from "@/lib/leads/constants";
import { branchScopeWhere, can, inBranchScope, requirePermission } from "@/lib/tenant-guards";
import type { TaskFilters } from "@/lib/validations/tasks";
import { withTenant, type Tx } from "@/server/db/scoped";
import { recordActivity } from "@/server/services/activity.service";
import { loadScopedApplication } from "@/server/services/application.service";
import { endOfIstDay, loadScopedStudent } from "@/server/services/follow-up.service";
import { listBranchMembersWith, loadScopedLead } from "@/server/services/lead.service";
import type { TenantContext } from "@/server/services/tenant-resolver";
import type { TaskPriority, TaskStatus } from "@/generated/prisma/enums";
import type { Prisma } from "@/generated/prisma/client";

/*
 * Tasks complement Phase 3 follow-ups (which stay the system for calls and
 * meetings with a lead or student). Visibility:
 *   - the assignee and the creator always see a task;
 *   - members with `tasks:read_all` also see every task in their branch scope.
 */

const notFound = () => new AppError("Task not found.", "NOT_FOUND");
const IST_OFFSET_MS = 5.5 * 3_600_000;

export function taskScopeWhere(ctx: TenantContext): Prisma.TaskWhereInput {
  requirePermission(ctx, "tasks:manage");
  const own: Prisma.TaskWhereInput[] = [{ assignedMembershipId: ctx.membershipId }, { createdByUserId: ctx.userId }];
  if (can(ctx, "tasks:read_all")) own.push(branchScopeWhere(ctx) as Prisma.TaskWhereInput);
  return { agencyId: ctx.agencyId, OR: own };
}

async function loadScopedTask(tx: Tx, ctx: TenantContext, taskId: string) {
  const task = await tx.task.findFirst({ where: { AND: [taskScopeWhere(ctx), { id: taskId }] } });
  if (!task) throw notFound();
  return task;
}

/** Members a task in `branchId` can be assigned to. */
export function listTaskAssignees(tx: Tx, agencyId: string, branchId: string) {
  return listBranchMembersWith(tx, agencyId, branchId, "tasks:manage");
}

/** Resolves the linked record (which must be visible) and the task's branch. */
async function resolveTarget(tx: Tx, ctx: TenantContext, input: { leadId: string | null; studentId: string | null; applicationId: string | null; branchId: string | null }) {
  if (input.leadId) {
    const lead = await loadScopedLead(tx, ctx, input.leadId);
    return { branchId: lead.branchId, leadId: lead.id, studentId: null, applicationId: null };
  }
  if (input.applicationId) {
    const app = await loadScopedApplication(tx, ctx, input.applicationId);
    return { branchId: app.student.branchId, leadId: null, studentId: app.studentId, applicationId: app.id };
  }
  if (input.studentId) {
    const student = await loadScopedStudent(tx, ctx, input.studentId);
    return { branchId: student.branchId, leadId: null, studentId: student.id, applicationId: null };
  }
  const branchId = input.branchId ?? ctx.branchId;
  if (!branchId) throw new AppError("Choose the branch this task belongs to.", "BRANCH_REQUIRED", { branchId: "Required" });
  const branch = await tx.branch.findFirst({ where: { id: branchId, agencyId: ctx.agencyId, deletedAt: null } });
  if (!branch || !inBranchScope(ctx, branch.id)) throw new AppError("Branch not found.", "NOT_FOUND");
  return { branchId: branch.id, leadId: null, studentId: null, applicationId: null };
}

// -----------------------------------------------------------------------------
// Writes
// -----------------------------------------------------------------------------

type TaskWrite = {
  title: string;
  description: string | null;
  priority: TaskPriority;
  dueAt: string | null;
  assignedMembershipId: string | null;
  leadId: string | null;
  studentId: string | null;
  applicationId: string | null;
  branchId: string | null;
};

export async function createTask(ctx: TenantContext, input: TaskWrite) {
  requirePermission(ctx, "tasks:manage");
  return withTenant(ctx.agencyId, async (tx) => {
    const target = await resolveTarget(tx, ctx, input);
    const assignee = input.assignedMembershipId ?? ctx.membershipId;
    if (assignee !== ctx.membershipId) {
      const eligible = await listTaskAssignees(tx, ctx.agencyId, target.branchId);
      if (!eligible.some((m) => m.id === assignee)) {
        throw new AppError("That team member can't be assigned tasks in this branch.", "INVALID_ASSIGNEE", { assignedMembershipId: "Choose someone in this branch" });
      }
    }
    const task = await tx.task.create({
      data: {
        agencyId: ctx.agencyId,
        ...target,
        title: input.title,
        description: input.description,
        priority: input.priority,
        dueAt: input.dueAt ? new Date(input.dueAt) : null,
        assignedMembershipId: assignee,
        createdByUserId: ctx.userId,
      },
      select: { id: true },
    });
    if (target.leadId || target.studentId) {
      await recordActivity(tx, { agencyId: ctx.agencyId, leadId: target.leadId, studentId: target.studentId, applicationId: target.applicationId, type: "TASK_CREATED", actorUserId: ctx.userId, data: { taskId: task.id, title: input.title, assigneeMembershipId: assignee } });
    }
    await notifyMembers(tx, {
      agencyId: ctx.agencyId,
      type: "task.assigned",
      membershipIds: [assignee],
      excludeMembershipId: ctx.membershipId,
      payload: { taskId: task.id, title: input.title, dueAt: input.dueAt ? new Date(input.dueAt).toISOString() : null, assignedBy: await actorName(tx, ctx.userId) },
      dedupeKey: `task-assigned:${task.id}:${assignee}`,
    });
    return task;
  });
}

/** Edits details and reassignment (the linked record and branch don't change). */
export async function updateTask(ctx: TenantContext, taskId: string, input: Pick<TaskWrite, "title" | "description" | "priority" | "dueAt" | "assignedMembershipId">) {
  requirePermission(ctx, "tasks:manage");
  await withTenant(ctx.agencyId, async (tx) => {
    const task = await loadScopedTask(tx, ctx, taskId);
    const assignee = input.assignedMembershipId ?? task.assignedMembershipId;
    if (assignee && assignee !== task.assignedMembershipId) {
      const eligible = await listTaskAssignees(tx, ctx.agencyId, task.branchId);
      if (!eligible.some((m) => m.id === assignee)) {
        throw new AppError("That team member can't be assigned tasks in this branch.", "INVALID_ASSIGNEE", { assignedMembershipId: "Choose someone in this branch" });
      }
    }
    await tx.task.update({
      where: { id: task.id },
      data: { title: input.title, description: input.description, priority: input.priority, dueAt: input.dueAt ? new Date(input.dueAt) : null, assignedMembershipId: assignee },
    });
    if (assignee && assignee !== task.assignedMembershipId) {
      await notifyMembers(tx, {
        agencyId: ctx.agencyId,
        type: "task.assigned",
        membershipIds: [assignee],
        excludeMembershipId: ctx.membershipId,
        payload: { taskId: task.id, title: input.title, dueAt: input.dueAt ? new Date(input.dueAt).toISOString() : null, assignedBy: await actorName(tx, ctx.userId) },
        dedupeKey: `task-assigned:${task.id}:${assignee}:${Date.now()}`,
      });
    }
  });
}

export async function changeTaskStatus(ctx: TenantContext, input: { taskId: string; status: TaskStatus; completionNote: string | null }) {
  requirePermission(ctx, "tasks:manage");
  await withTenant(ctx.agencyId, async (tx) => {
    const task = await loadScopedTask(tx, ctx, input.taskId);
    if (task.status === input.status) return;
    if (!TASK_TRANSITIONS[task.status].includes(input.status)) {
      throw new AppError(`A task can't move from ${TASK_STATUS_LABELS[task.status]} to ${TASK_STATUS_LABELS[input.status]}.`, "INVALID_TRANSITION");
    }
    const done = input.status === "DONE";
    const { count } = await tx.task.updateMany({
      where: { id: task.id, status: task.status },
      data: {
        status: input.status,
        completedAt: done ? new Date() : null,
        completedByUserId: done ? ctx.userId : null,
        completionNote: done ? input.completionNote : null,
      },
    });
    if (count !== 1) throw new AppError("This task was just updated by someone else. Refresh and try again.", "CONFLICT");
    if (done && (task.leadId || task.studentId)) {
      await recordActivity(tx, { agencyId: ctx.agencyId, leadId: task.leadId, studentId: task.studentId, applicationId: task.applicationId, type: "TASK_COMPLETED", actorUserId: ctx.userId, data: { taskId: task.id, title: task.title } });
    }
  });
}

// -----------------------------------------------------------------------------
// Reads
// -----------------------------------------------------------------------------

const taskSelect = {
  id: true,
  title: true,
  description: true,
  priority: true,
  status: true,
  dueAt: true,
  completedAt: true,
  completionNote: true,
  createdAt: true,
  branchId: true,
  assignedMembershipId: true,
  createdByUserId: true,
  assignee: { select: { id: true, user: { select: { name: true } } } },
  createdBy: { select: { name: true } },
  completedBy: { select: { name: true } },
  lead: { select: { id: true, fullName: true } },
  student: { select: { id: true, fullName: true } },
  application: { select: { id: true, referenceNo: true } },
} satisfies Prisma.TaskSelect;

export type TaskRow = Prisma.TaskGetPayload<{ select: typeof taskSelect }>;

export async function listTasks(ctx: TenantContext, f: TaskFilters, now: Date) {
  const page = f.page ?? 1;
  const view = f.view ?? "mine";
  const where: Prisma.TaskWhereInput = {};
  if (view === "mine") where.assignedMembershipId = ctx.membershipId;
  else if (view === "created") where.createdByUserId = ctx.userId;
  else if (f.assignee) where.assignedMembershipId = f.assignee;
  // Default: open work only; "all" isn't a status, so null = open.
  where.status = f.status ? f.status : { in: [...OPEN_TASK_STATUSES] };
  if (f.priority) where.priority = f.priority;
  if (f.due === "overdue") where.dueAt = { lt: now };
  else if (f.due === "today") where.dueAt = { lte: endOfIstDay(now) };
  else if (f.due === "week") where.dueAt = { lte: endOfIstDay(new Date(now.getTime() + 6 * 86_400_000)) };
  if (f.q) where.title = { contains: f.q, mode: "insensitive" };
  // "Team" needs tasks:read_all; scope AND filters — filters only narrow.
  const finalWhere: Prisma.TaskWhereInput = { AND: [taskScopeWhere(ctx), where] };
  return withTenant(ctx.agencyId, async (tx) => {
    const total = await tx.task.count({ where: finalWhere });
    const rows = await tx.task.findMany({
      where: finalWhere,
      orderBy: [{ dueAt: { sort: "asc", nulls: "last" } }, { createdAt: "desc" }],
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
      select: taskSelect,
    });
    return { rows, total, page, pageCount: Math.max(1, Math.ceil(total / PAGE_SIZE)) };
  });
}

/** Open tasks for the "My work" board (follow-ups page): overdue / today / upcoming. */
export async function getTaskBoard(ctx: TenantContext, opts: { mine: boolean; assignee?: string }, now: Date) {
  const where: Prisma.TaskWhereInput = {
    AND: [
      taskScopeWhere(ctx),
      { status: { in: [...OPEN_TASK_STATUSES] } },
      opts.assignee ? { assignedMembershipId: opts.assignee } : opts.mine ? { assignedMembershipId: ctx.membershipId } : {},
    ],
  };
  const rows = await withTenant(ctx.agencyId, (tx) => tx.task.findMany({ where, select: taskSelect, orderBy: [{ dueAt: { sort: "asc", nulls: "last" } }], take: 300 }));
  const endOfToday = endOfIstDay(now);
  return {
    overdue: rows.filter((r) => r.dueAt && r.dueAt < now),
    today: rows.filter((r) => r.dueAt && r.dueAt >= now && r.dueAt <= endOfToday),
    upcoming: rows.filter((r) => !r.dueAt || r.dueAt > endOfToday),
  };
}

/** Tasks with a due date in an IST calendar month (for the shared calendar). */
export async function getTaskCalendar(ctx: TenantContext, opts: { month: string; mine: boolean; assignee?: string }) {
  const [y, m] = opts.month.split("-").map(Number) as [number, number];
  const start = new Date(Date.UTC(y, m - 1, 1) - IST_OFFSET_MS);
  const end = new Date(Date.UTC(y, m, 1) - IST_OFFSET_MS);
  return withTenant(ctx.agencyId, (tx) =>
    tx.task.findMany({
      where: {
        AND: [
          taskScopeWhere(ctx),
          { dueAt: { gte: start, lt: end }, status: { not: "CANCELLED" } },
          opts.assignee ? { assignedMembershipId: opts.assignee } : opts.mine ? { assignedMembershipId: ctx.membershipId } : {},
        ],
      },
      select: taskSelect,
      orderBy: { dueAt: "asc" },
      take: 1000,
    }),
  );
}

/** Tasks linked to one record (lead / student / application pages). */
export async function listTasksFor(ctx: TenantContext, target: { leadId?: string; studentId?: string; applicationId?: string }) {
  if (!can(ctx, "tasks:manage")) return [];
  return withTenant(ctx.agencyId, async (tx) => {
    const where: Prisma.TaskWhereInput = target.leadId ? { leadId: target.leadId } : target.applicationId ? { applicationId: target.applicationId } : { studentId: target.studentId };
    return tx.task.findMany({ where: { AND: [taskScopeWhere(ctx), where] }, select: taskSelect, orderBy: [{ status: "asc" }, { dueAt: { sort: "asc", nulls: "last" } }], take: 100 });
  });
}

/** Form options: assignees for a branch (defaults to the member's own branch). */
export async function getTaskFormOptions(ctx: TenantContext, branchId?: string | null) {
  requirePermission(ctx, "tasks:manage");
  return withTenant(ctx.agencyId, async (tx) => {
    const branches = await tx.branch.findMany({ where: { agencyId: ctx.agencyId, deletedAt: null, isActive: true, ...(branchScopeWhere(ctx, "id") as Prisma.BranchWhereInput) }, select: { id: true, name: true }, orderBy: { name: "asc" } });
    const target = branchId ?? ctx.branchId ?? branches[0]?.id ?? null;
    const assignees = target ? await listTaskAssignees(tx, ctx.agencyId, target) : [];
    return { branches, branchId: target, assignees };
  });
}

/** Dashboard: my open tasks due today or overdue. */
export async function getTaskStats(ctx: TenantContext, now: Date) {
  if (!can(ctx, "tasks:manage")) return null;
  return withTenant(ctx.agencyId, async (tx) => {
    const mine = { assignedMembershipId: ctx.membershipId, status: { in: [...OPEN_TASK_STATUSES] } } satisfies Prisma.TaskWhereInput;
    const overdue = await tx.task.count({ where: { AND: [taskScopeWhere(ctx), mine, { dueAt: { lt: now } }] } });
    const dueToday = await tx.task.count({ where: { AND: [taskScopeWhere(ctx), mine, { dueAt: { gte: now, lte: endOfIstDay(now) } }] } });
    const open = await tx.task.count({ where: { AND: [taskScopeWhere(ctx), mine] } });
    return { overdue, dueToday, open };
  });
}
