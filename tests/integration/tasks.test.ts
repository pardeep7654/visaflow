import { beforeEach, describe, expect, inject, it, vi } from "vitest";
import { addMember, makeAgency, makeLead, makeStudent, meta, resetDatabase, seedPlans, sys } from "./helpers";

vi.mock("@/server/services/email/email.service", () => ({ sendEmail: vi.fn(async () => true) }));

const tasks = await import("@/server/services/task.service");
const followUps = await import("@/server/services/follow-up.service");
const apps = await import("@/server/services/application.service");
const branches = await import("@/server/services/branch.service");
const { branchSchema } = await import("@/lib/validations/team");
const { taskSchema } = await import("@/lib/validations/tasks");
const { applicationCreateSchema } = await import("@/lib/validations/applications");
const { followUpSchema } = await import("@/lib/validations/leads");

const ready = inject("dbAvailable");
const code = (p: Promise<unknown>) => p.then(() => "OK", (e: unknown) => (e as { code?: string }).code ?? String(e));

beforeEach(async () => {
  if (!ready) return;
  await resetDatabase();
  await seedPlans();
});

type Ctx = Awaited<ReturnType<typeof makeAgency>>["ownerCtx"];
const task = (ctx: Ctx, input: Record<string, unknown>) => tasks.createTask(ctx, taskSchema.parse({ title: "Follow up on GIC", ...input }));
const ids = (rows: { id: string }[]) => rows.map((r) => r.id).sort();
const NOW = new Date();

describe.skipIf(!ready)("tasks", () => {
  it("visibility: assignee and creator always; tasks:read_all within branch scope; never across agencies", async () => {
    const A = await makeAgency("task-scope", "PRO");
    const moh = await branches.createBranch(A.ownerCtx, branchSchema.parse({ name: "Mohali", code: "MOH", city: "Mohali", state: "Punjab" }), meta);
    const c1 = await addMember(A.agency.id, "task-scope", "COUNSELLOR", A.headOffice.id);
    const c2 = await addMember(A.agency.id, "task-scope", "COUNSELLOR", A.headOffice.id);
    const hoManager = await addMember(A.agency.id, "task-scope", "BRANCH_MANAGER", A.headOffice.id);
    const mohManager = await addMember(A.agency.id, "task-scope", "BRANCH_MANAGER", moh.id);

    const own = await task(c1.ctx, { title: "Own task" });
    const delegated = await task(c1.ctx, { title: "For colleague", assignedMembershipId: c2.membership.id });
    // c1 can't assign to someone in another branch.
    expect(await code(task(c1.ctx, { assignedMembershipId: mohManager.membership.id }))).toBe("INVALID_ASSIGNEE");

    const mine = (ctx: Ctx, view: "mine" | "created" | "team") => tasks.listTasks(ctx, { view }, NOW).then((r) => ids(r.rows));
    expect(await mine(c1.ctx, "mine")).toEqual([own.id]);
    expect(await mine(c1.ctx, "created")).toEqual(ids([own, delegated]));
    expect(await mine(c2.ctx, "mine")).toEqual([delegated.id]);
    // c2 can't see or touch c1's own task.
    expect(await code(tasks.changeTaskStatus(c2.ctx, { taskId: own.id, status: "DONE", completionNote: null }))).toBe("NOT_FOUND");
    // Without tasks:read_all, "team" gives nothing extra (the scope is ANDed).
    expect(await mine(c2.ctx, "team")).toEqual([delegated.id]);
    // Head-office manager (tasks:read_all) sees the branch; the Mohali manager doesn't.
    expect(await mine(hoManager.ctx, "team")).toEqual(ids([own, delegated]));
    expect(await mine(mohManager.ctx, "team")).toEqual([]);
    expect(await tasks.listTasks(mohManager.ctx, { view: "team", assignee: c1.membership.id }, NOW).then((r) => r.rows)).toEqual([]);

    const B = await makeAgency("task-scope-b", "PRO");
    expect(await mine(B.ownerCtx, "team")).toEqual([]);
    expect(await code(tasks.updateTask(B.ownerCtx, own.id, { title: "x", description: null, priority: "LOW", dueAt: null, assignedMembershipId: null }))).toBe("NOT_FOUND");
  });

  it("links to one visible record; application tasks carry their student; timeline entries are written", async () => {
    const A = await makeAgency("task-link", "PRO");
    const c1 = await addMember(A.agency.id, "task-link", "COUNSELLOR", A.headOffice.id);
    const c2 = await addMember(A.agency.id, "task-link", "COUNSELLOR", A.headOffice.id);
    const studentId = await makeStudent(A.ownerCtx, {}, c1.membership.id);
    const { applicationId } = await apps.createApplication(A.ownerCtx, applicationCreateSchema.parse({ studentId, visaType: "STUDY", country: "Canada" }), meta);
    const leadId = await makeLead(A.ownerCtx, { assignedMembershipId: c1.membership.id });

    // c2 can't attach tasks to records outside their scope.
    expect(await code(task(c2.ctx, { studentId }))).toBe("NOT_FOUND");
    expect(await code(task(c2.ctx, { leadId }))).toBe("NOT_FOUND");
    const appTask = await task(c1.ctx, { applicationId, title: "Book biometrics" });
    const row = await sys((tx) => tx.task.findUniqueOrThrow({ where: { id: appTask.id } }));
    expect(row).toMatchObject({ studentId, applicationId, branchId: A.headOffice.id });
    await tasks.changeTaskStatus(c1.ctx, { taskId: appTask.id, status: "DONE", completionNote: "Booked for 12 Jan" });
    const timeline = await apps.getApplicationTimeline(c1.ctx, applicationId);
    expect(timeline.slice(0, 2).map((t) => t.type)).toEqual(["TASK_COMPLETED", "TASK_CREATED"]);
    expect((await tasks.listTasksFor(c1.ctx, { applicationId })).map((t) => t.status)).toEqual(["DONE"]);

    // The database refuses two parents, or an application of another student.
    const other = await makeStudent(A.ownerCtx);
    const bad = await sys((tx) => tx.task.create({ data: { agencyId: A.agency.id, branchId: A.headOffice.id, title: "x", createdByUserId: A.owner.id, studentId: other, applicationId } })).catch((e: unknown) => e);
    expect(String(bad)).toMatch(/foreign key|violates/i);
    const two = await sys((tx) => tx.task.create({ data: { agencyId: A.agency.id, branchId: A.headOffice.id, title: "x", createdByUserId: A.owner.id, studentId, leadId } })).catch((e: unknown) => e);
    expect(String(two)).toMatch(/Task_at_most_one_parent/);
  });

  it("status workflow: done records who and when; reopen clears it; races conflict", async () => {
    const A = await makeAgency("task-flow", "PRO");
    const t = await task(A.ownerCtx, {});
    await tasks.changeTaskStatus(A.ownerCtx, { taskId: t.id, status: "IN_PROGRESS", completionNote: null });
    await tasks.changeTaskStatus(A.ownerCtx, { taskId: t.id, status: "DONE", completionNote: "Done" });
    let row = await sys((tx) => tx.task.findUniqueOrThrow({ where: { id: t.id } }));
    expect(row.completedAt).not.toBeNull();
    expect(row.completionNote).toBe("Done");
    expect(await code(tasks.changeTaskStatus(A.ownerCtx, { taskId: t.id, status: "CANCELLED", completionNote: null }))).toBe("INVALID_TRANSITION");
    await tasks.changeTaskStatus(A.ownerCtx, { taskId: t.id, status: "OPEN", completionNote: null });
    row = await sys((tx) => tx.task.findUniqueOrThrow({ where: { id: t.id } }));
    expect(row).toMatchObject({ status: "OPEN", completedAt: null, completedByUserId: null, completionNote: null });

    const results = await Promise.all([
      code(tasks.changeTaskStatus(A.ownerCtx, { taskId: t.id, status: "DONE", completionNote: null })),
      code(tasks.changeTaskStatus(A.ownerCtx, { taskId: t.id, status: "CANCELLED", completionNote: null })),
    ]);
    // Exactly one change wins; the other is refused (CONFLICT if both read OPEN,
    // INVALID_TRANSITION if it read the winner's DONE first).
    expect(results.filter((r) => r === "OK")).toHaveLength(1);
    expect(results.filter((r) => r !== "OK")[0]).toMatch(/^(CONFLICT|INVALID_TRANSITION)$/);
  });

  it("the My work board groups tasks by due date next to follow-ups, and the counsellor filter only narrows", async () => {
    const A = await makeAgency("task-board", "PRO");
    const c1 = await addMember(A.agency.id, "task-board", "COUNSELLOR", A.headOffice.id);
    const c2 = await addMember(A.agency.id, "task-board", "COUNSELLOR", A.headOffice.id);
    const iso = (h: number) => new Date(NOW.getTime() + h * 3_600_000).toISOString();
    const overdue = await task(c1.ctx, { dueAt: iso(-2) });
    const later = await task(c1.ctx, { dueAt: iso(24 * 3) });
    const undated = await task(c1.ctx, {});
    const board = await tasks.getTaskBoard(c1.ctx, { mine: true }, NOW);
    expect(board.overdue.map((r) => r.id)).toEqual([overdue.id]);
    expect(ids(board.upcoming)).toEqual(ids([later, undated]));
    expect((await tasks.getTaskStats(c1.ctx, NOW))?.overdue).toBe(1);

    // A colleague naming c1 as the assignee still sees nothing of c1's work.
    const leadId = await makeLead(c1.ctx);
    await followUps.scheduleFollowUp(c1.ctx, followUpSchema.parse({ leadId, type: "CALL", scheduledAt: iso(1) }));
    expect((await followUps.getFollowUpBoard(c2.ctx, { mine: false, assignee: c1.membership.id })).today).toEqual([]);
    expect(await tasks.getTaskBoard(c2.ctx, { mine: false, assignee: c1.membership.id }, NOW)).toEqual({ overdue: [], today: [], upcoming: [] });
  });
});
