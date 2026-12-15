import "server-only";
import { AppError } from "@/lib/errors";
import { can, leadScopeWhere, requirePermission, studentScopeWhere } from "@/lib/tenant-guards";
import { withTenant, type Tx } from "@/server/db/scoped";
import { recordActivity } from "@/server/services/activity.service";
import { loadScopedLead, listAssignableMembers, syncNextFollowUp } from "@/server/services/lead.service";
import type { TenantContext } from "@/server/services/tenant-resolver";
import type { FollowUpOutcome, FollowUpType } from "@/generated/prisma/enums";
import type { Prisma } from "@/generated/prisma/client";

const notFound = () => new AppError("Follow-up not found.", "NOT_FOUND");

/** India has no DST, so IST is always UTC+05:30. */
const IST_OFFSET_MS = 5.5 * 3_600_000;

/** Last instant of the IST calendar day containing `at`. */
export function endOfIstDay(at: Date): Date {
  const ist = new Date(at.getTime() + IST_OFFSET_MS);
  return new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate(), 23, 59, 59, 999) - IST_OFFSET_MS);
}

/** Loads a student the member may see. */
export async function loadScopedStudent(tx: Tx, ctx: TenantContext, studentId: string) {
  const student = await tx.student.findFirst({ where: { id: studentId, ...studentScopeWhere(ctx) } });
  if (!student) throw new AppError("Student not found.", "NOT_FOUND");
  return student;
}

/** Follow-ups whose parent lead or student is visible to the member. */
function visibleFollowUpsWhere(ctx: TenantContext): Prisma.FollowUpWhereInput {
  const or: Prisma.FollowUpWhereInput[] = [];
  if (can(ctx, "leads:read")) or.push({ lead: { ...(leadScopeWhere(ctx) as Prisma.LeadWhereInput), archivedAt: null } });
  if (can(ctx, "students:read")) or.push({ student: studentScopeWhere(ctx) as Prisma.StudentWhereInput });
  return { agencyId: ctx.agencyId, OR: or.length ? or : [{ id: "00000000-0000-0000-0000-000000000000" }] };
}

async function loadScopedFollowUp(tx: Tx, ctx: TenantContext, followUpId: string) {
  const f = await tx.followUp.findFirst({ where: { AND: [visibleFollowUpsWhere(ctx), { id: followUpId }] } });
  if (!f) throw notFound();
  return f;
}

export async function scheduleFollowUp(
  ctx: TenantContext,
  input: { leadId: string | null; studentId: string | null; type: FollowUpType; scheduledAt: string; assignedMembershipId: string | null; notes: string | null },
) {
  requirePermission(ctx, "tasks:manage");
  return withTenant(ctx.agencyId, async (tx) => {
    const parent = input.leadId ? await loadScopedLead(tx, ctx, input.leadId) : await loadScopedStudent(tx, ctx, input.studentId!);
    if (input.leadId && "status" in parent && (parent.status === "CONVERTED" || parent.status === "LOST")) {
      throw new AppError("Follow-ups can't be scheduled on converted or lost leads.", "READ_ONLY");
    }
    let assignee = input.assignedMembershipId ?? parent.assignedMembershipId ?? ctx.membershipId;
    if (input.assignedMembershipId && input.assignedMembershipId !== ctx.membershipId) {
      const eligible = await listAssignableMembers(tx, ctx.agencyId, parent.branchId);
      if (!eligible.some((m) => m.id === input.assignedMembershipId)) {
        throw new AppError("That team member can't be assigned follow-ups in this branch.", "INVALID_ASSIGNEE", { assignedMembershipId: "Choose someone in this branch" });
      }
      assignee = input.assignedMembershipId;
    }
    const followUp = await tx.followUp.create({
      data: {
        agencyId: ctx.agencyId,
        leadId: input.leadId,
        studentId: input.leadId ? null : input.studentId,
        branchId: parent.branchId,
        assignedMembershipId: assignee,
        type: input.type,
        scheduledAt: new Date(input.scheduledAt),
        notes: input.notes,
        createdByUserId: ctx.userId,
      },
      select: { id: true },
    });
    if (input.leadId) await syncNextFollowUp(tx, input.leadId);
    await recordActivity(tx, {
      agencyId: ctx.agencyId,
      leadId: input.leadId,
      studentId: input.leadId ? null : input.studentId,
      type: "FOLLOW_UP_SCHEDULED",
      actorUserId: ctx.userId,
      data: { followUpId: followUp.id, type: input.type, scheduledAt: input.scheduledAt },
    });
    return followUp;
  });
}

export async function completeFollowUp(ctx: TenantContext, input: { followUpId: string; outcome: FollowUpOutcome; notes: string | null }) {
  requirePermission(ctx, "tasks:manage");
  await withTenant(ctx.agencyId, async (tx) => {
    const f = await loadScopedFollowUp(tx, ctx, input.followUpId);
    if (f.status !== "PENDING") throw new AppError("This follow-up is already closed.", "ALREADY_CLOSED");
    const { count } = await tx.followUp.updateMany({
      where: { id: f.id, status: "PENDING" },
      data: { status: "COMPLETED", outcome: input.outcome, notes: input.notes ?? f.notes, completedAt: new Date(), completedByUserId: ctx.userId },
    });
    if (count !== 1) throw new AppError("This follow-up is already closed.", "ALREADY_CLOSED");
    if (f.leadId) await syncNextFollowUp(tx, f.leadId);
    await recordActivity(tx, {
      agencyId: ctx.agencyId,
      leadId: f.leadId,
      studentId: f.studentId,
      type: "FOLLOW_UP_COMPLETED",
      actorUserId: ctx.userId,
      data: { followUpId: f.id, type: f.type, outcome: input.outcome },
    });
  });
}

export async function cancelFollowUp(ctx: TenantContext, followUpId: string) {
  requirePermission(ctx, "tasks:manage");
  await withTenant(ctx.agencyId, async (tx) => {
    const f = await loadScopedFollowUp(tx, ctx, followUpId);
    const { count } = await tx.followUp.updateMany({ where: { id: f.id, status: "PENDING" }, data: { status: "CANCELLED" } });
    if (count !== 1) throw new AppError("This follow-up is already closed.", "ALREADY_CLOSED");
    if (f.leadId) await syncNextFollowUp(tx, f.leadId);
    await recordActivity(tx, { agencyId: ctx.agencyId, leadId: f.leadId, studentId: f.studentId, type: "FOLLOW_UP_CANCELLED", actorUserId: ctx.userId, data: { followUpId: f.id } });
  });
}

const followUpSelect = {
  id: true,
  type: true,
  status: true,
  outcome: true,
  scheduledAt: true,
  completedAt: true,
  notes: true,
  leadId: true,
  studentId: true,
  lead: { select: { id: true, fullName: true, phone: true } },
  student: { select: { id: true, fullName: true, phone: true } },
  assignee: { select: { id: true, user: { select: { name: true } } } },
  completedBy: { select: { name: true } },
} satisfies Prisma.FollowUpSelect;

/** Follow-ups for one lead or student (history + pending). */
export async function listFollowUpsFor(ctx: TenantContext, target: { leadId?: string; studentId?: string }) {
  return withTenant(ctx.agencyId, async (tx) => {
    if (target.leadId) await loadScopedLead(tx, ctx, target.leadId, { includeArchived: true });
    if (target.studentId) await loadScopedStudent(tx, ctx, target.studentId);
    return tx.followUp.findMany({
      where: { agencyId: ctx.agencyId, ...(target.leadId ? { leadId: target.leadId } : { studentId: target.studentId }) },
      select: followUpSelect,
      orderBy: [{ status: "asc" }, { scheduledAt: "desc" }],
    });
  });
}

export type FollowUpRow = Awaited<ReturnType<typeof listFollowUpsFor>>[number];

/** "Mine", or one counsellor's view (narrows the visible set; never widens it). */
function assigneeFilter(ctx: TenantContext, opts: { mine: boolean; assignee?: string }): Prisma.FollowUpWhereInput[] {
  if (opts.assignee) return [{ assignedMembershipId: opts.assignee }];
  return opts.mine ? [{ assignedMembershipId: ctx.membershipId }] : [];
}

/** Follow-ups page: overdue, today, upcoming (pending) — optionally only "mine". */
export async function getFollowUpBoard(ctx: TenantContext, opts: { mine: boolean; assignee?: string }) {
  return withTenant(ctx.agencyId, async (tx) => {
    const where: Prisma.FollowUpWhereInput = {
      AND: [visibleFollowUpsWhere(ctx), { status: "PENDING" }, ...assigneeFilter(ctx, opts)],
    };
    const rows = await tx.followUp.findMany({ where, select: followUpSelect, orderBy: { scheduledAt: "asc" }, take: 300 });
    const now = new Date();
    const endOfTodayUtc = endOfIstDay(now);
    return {
      overdue: rows.filter((r) => r.scheduledAt < now),
      today: rows.filter((r) => r.scheduledAt >= now && r.scheduledAt <= endOfTodayUtc),
      upcoming: rows.filter((r) => r.scheduledAt > endOfTodayUtc),
    };
  });
}

/** Calendar month (IST) of follow-ups, any status. */
export async function getFollowUpCalendar(ctx: TenantContext, opts: { month: string; mine: boolean; assignee?: string }) {
  const [y, m] = opts.month.split("-").map(Number) as [number, number];
  const start = new Date(Date.UTC(y, m - 1, 1) - IST_OFFSET_MS);
  const end = new Date(Date.UTC(y, m, 1) - IST_OFFSET_MS);
  return withTenant(ctx.agencyId, (tx) =>
    tx.followUp.findMany({
      where: {
        AND: [visibleFollowUpsWhere(ctx), { scheduledAt: { gte: start, lt: end }, status: { not: "CANCELLED" } }, ...assigneeFilter(ctx, opts)],
      },
      select: followUpSelect,
      orderBy: { scheduledAt: "asc" },
      take: 1000,
    }),
  );
}
