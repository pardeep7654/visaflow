import "server-only";
import { randomUUID } from "node:crypto";
import { AUTOMATION_LEASE_MS, automationBackoffMs, matchesConditions, type AutomationConditions, type AutomationFacts } from "@/lib/automation/constants";
import { logger } from "@/lib/logger";
import { automationActionSchema, type AutomationAction } from "@/lib/validations/automation";
import { withSystem, withTenant, type Tx } from "@/server/db/scoped";
import { notifyMembers } from "@/server/notifications/notify";
import { recordActivity } from "@/server/services/activity.service";
import { listAssignableMembers, rolePolicies } from "@/server/services/lead.service";
import { listTaskAssignees } from "@/server/services/task.service";
import type { AutomationExecution, AutomationRule, Prisma } from "@/generated/prisma/client";

/*
 * Automation runner (CROSS-TENANT: claims rows in RLS system mode, then runs
 * each execution in its own tenant transaction). Allow-listed in
 * tests/integration/security-review.test.ts. Run via the notification cycle
 * (npm run worker / /api/cron/notifications); never from Server Actions.
 *
 * Exactly-once: an execution's actions and its SUCCEEDED/SKIPPED status are
 * written in ONE transaction. If anything throws, the whole thing rolls back
 * and the execution is retried later with backoff (FAILED after maxAttempts).
 */

type Claimed = Pick<AutomationExecution, "id" | "agencyId" | "attempts" | "maxAttempts">;

export async function claimDueExecutions(workerId: string, limit: number, now: Date): Promise<Claimed[]> {
  return withSystem(async (tx) => {
    await tx.$executeRaw`
      UPDATE "AutomationExecution" SET "status" = 'FAILED', "completedAt" = ${now}, "lockedUntil" = NULL, "lockedBy" = NULL,
        "lastErrorCode" = 'lease_expired', "lastError" = 'Worker stopped while running; no attempts left'
      WHERE "status" = 'PROCESSING' AND "lockedUntil" < ${now} AND "attempts" >= "maxAttempts"`;
    return tx.$queryRaw<Claimed[]>`
      UPDATE "AutomationExecution" e
         SET "status" = 'PROCESSING', "lockedUntil" = ${new Date(now.getTime() + AUTOMATION_LEASE_MS)}, "lockedBy" = ${workerId},
             "attempts" = e."attempts" + 1
       WHERE e."id" IN (
         SELECT "id" FROM "AutomationExecution"
          WHERE (("status" = 'QUEUED' AND "nextAttemptAt" <= ${now}) OR ("status" = 'PROCESSING' AND "lockedUntil" < ${now}))
            AND "attempts" < "maxAttempts"
          ORDER BY "nextAttemptAt"
          LIMIT ${limit}
          FOR UPDATE SKIP LOCKED)
      RETURNING e."id", e."agencyId", e."attempts", e."maxAttempts"`;
  });
}

type ActionResult = { type: AutomationAction["type"]; outcome: "done" | "skipped"; detail?: string };
type Outcome = { status: "SUCCEEDED" | "SKIPPED"; code: string | null; actions: ActionResult[] };

const skip = (code: string): Outcome => ({ status: "SKIPPED", code, actions: [] });

const OPEN_LEAD = { notIn: ["CONVERTED", "LOST"] as ("CONVERTED" | "LOST")[] };

/** Eligible counsellor with the fewest open leads (counsellors preferred over managers/owners). */
async function leastLoaded(tx: Tx, agencyId: string, branchId: string): Promise<string | null> {
  const eligible = await listAssignableMembers(tx, agencyId, branchId);
  const counsellors = eligible.filter((m) => m.role === "COUNSELLOR");
  const pool = counsellors.length ? counsellors : eligible;
  if (!pool.length) return null;
  const counts = await tx.lead.groupBy({
    by: ["assignedMembershipId"],
    where: { agencyId, archivedAt: null, status: OPEN_LEAD, assignedMembershipId: { in: pool.map((m) => m.id) } },
    _count: { _all: true },
  });
  const load = new Map(counts.map((c) => [c.assignedMembershipId, c._count._all]));
  let best = pool[0]!;
  for (const m of pool) if ((load.get(m.id) ?? 0) < (load.get(best.id) ?? 0)) best = m;
  return best.id;
}

async function runExecution(tx: Tx, ex: AutomationExecution & { rule: AutomationRule }, now: Date): Promise<Outcome> {
  const { rule, agencyId } = ex;
  if (rule.deletedAt || !rule.isActive) return skip("rule_inactive");
  if (rule.version !== ex.ruleVersion && !matchesConditions(rule.conditions as AutomationConditions, ex.payload as AutomationFacts)) return skip("conditions_changed");

  // Actions run on behalf of whoever last saved the rule; they must still be
  // an active member allowed to manage automation.
  const actor = await tx.membership.findFirst({ where: { agencyId, userId: rule.updatedByUserId, status: "ACTIVE" }, select: { id: true, role: true } });
  if (!actor || !(await rolePolicies(tx, agencyId))(actor.role).has("automation:manage")) return skip("rule_owner_inactive");

  const lead = ex.leadId ? await tx.lead.findFirst({ where: { id: ex.leadId, agencyId } }) : null;
  const student = ex.studentId ? await tx.student.findFirst({ where: { id: ex.studentId, agencyId } }) : null;
  const application = ex.applicationId ? await tx.application.findFirst({ where: { id: ex.applicationId, agencyId, deletedAt: null } }) : null;
  if (ex.leadId && (!lead || lead.archivedAt)) return skip("record_unavailable");
  if (ex.studentId && !student) return skip("record_unavailable");
  if (ex.applicationId && !application) return skip("record_unavailable");

  const branchId = (student?.branchId ?? lead?.branchId)!;
  const ruleLabel = `Automation: ${rule.name}`;
  const link = application ? `/applications/${application.id}` : student ? `/students/${student.id}` : `/leads/${lead!.id}`;
  const recordName = student?.fullName ?? lead?.fullName ?? "";
  let leadAssignee = lead?.assignedMembershipId ?? null;
  const recordAssignee = () => application?.assignedMembershipId ?? student?.assignedMembershipId ?? leadAssignee;

  const results: ActionResult[] = [];
  const actions = (rule.actions as unknown[]).map((a) => automationActionSchema.parse(a));
  for (const [i, action] of actions.entries()) {
    const key = `automation:${ex.id}:${i}`;
    switch (action.type) {
      case "ASSIGN_LEAD": {
        if (!lead) { results.push({ type: action.type, outcome: "skipped", detail: "not_a_lead" }); break; }
        if (leadAssignee || lead.status === "CONVERTED") { results.push({ type: action.type, outcome: "skipped", detail: "already_assigned" }); break; }
        let target: string | null = null;
        if (action.strategy === "MEMBER") {
          const eligible = await listAssignableMembers(tx, agencyId, lead.branchId);
          target = eligible.some((m) => m.id === action.membershipId) ? action.membershipId : null;
          if (!target) { results.push({ type: action.type, outcome: "skipped", detail: "member_not_eligible" }); break; }
        } else {
          target = await leastLoaded(tx, agencyId, lead.branchId);
          if (!target) { results.push({ type: action.type, outcome: "skipped", detail: "no_eligible_member" }); break; }
        }
        const { count } = await tx.lead.updateMany({ where: { id: lead.id, agencyId, assignedMembershipId: null }, data: { assignedMembershipId: target } });
        if (count !== 1) { results.push({ type: action.type, outcome: "skipped", detail: "already_assigned" }); break; }
        await tx.followUp.updateMany({ where: { leadId: lead.id, status: "PENDING", assignedMembershipId: null }, data: { assignedMembershipId: target } });
        await tx.leadAssignment.create({ data: { agencyId, leadId: lead.id, fromMembershipId: null, toMembershipId: target, fromBranchId: lead.branchId, toBranchId: lead.branchId, reason: ruleLabel, assignedByUserId: rule.updatedByUserId } });
        await recordActivity(tx, { agencyId, leadId: lead.id, type: "LEAD_ASSIGNED", actorUserId: rule.updatedByUserId, data: { fromMembershipId: null, toMembershipId: target, via: "automation", ruleId: rule.id } });
        await notifyMembers(tx, { agencyId, type: "lead.assigned", membershipIds: [target], payload: { leadId: lead.id, name: lead.fullName, assignedBy: ruleLabel }, dedupeKey: key });
        leadAssignee = target;
        results.push({ type: action.type, outcome: "done", detail: target });
        break;
      }
      case "SET_LEAD_PRIORITY": {
        if (!lead || lead.status === "CONVERTED") { results.push({ type: action.type, outcome: "skipped", detail: "not_an_open_lead" }); break; }
        if (lead.priority === action.priority) { results.push({ type: action.type, outcome: "skipped", detail: "unchanged" }); break; }
        await tx.lead.update({ where: { id: lead.id }, data: { priority: action.priority } });
        await recordActivity(tx, { agencyId, leadId: lead.id, type: "LEAD_UPDATED", actorUserId: rule.updatedByUserId, data: { fields: ["priority"], priority: { from: lead.priority, to: action.priority }, via: "automation", ruleId: rule.id } });
        results.push({ type: action.type, outcome: "done", detail: action.priority });
        break;
      }
      case "CREATE_TASK": {
        const eligible = await listTaskAssignees(tx, agencyId, branchId);
        const wanted = action.assignTo === "MEMBER" ? action.membershipId : recordAssignee();
        const assignee = wanted && eligible.some((m) => m.id === wanted) ? wanted : null;
        const dueAt = new Date(now.getTime() + action.dueInDays * 86_400_000);
        const task = await tx.task.create({
          data: {
            agencyId,
            branchId,
            title: action.title,
            description: `Created by the automation rule “${rule.name}”.`,
            priority: action.priority,
            dueAt,
            assignedMembershipId: assignee,
            leadId: student ? null : (lead?.id ?? null),
            studentId: student?.id ?? null,
            applicationId: application?.id ?? null,
            createdByUserId: rule.updatedByUserId,
          },
          select: { id: true },
        });
        await recordActivity(tx, { agencyId, leadId: student ? null : (lead?.id ?? null), studentId: student?.id ?? null, applicationId: application?.id ?? null, type: "TASK_CREATED", actorUserId: rule.updatedByUserId, data: { taskId: task.id, title: action.title, via: "automation", ruleId: rule.id } });
        if (assignee) {
          await notifyMembers(tx, { agencyId, type: "task.assigned", membershipIds: [assignee], payload: { taskId: task.id, title: action.title, dueAt: dueAt.toISOString(), assignedBy: ruleLabel }, dedupeKey: key });
        }
        results.push({ type: action.type, outcome: "done", detail: assignee ? task.id : `${task.id} (unassigned)` });
        break;
      }
      case "NOTIFY": {
        const recipient = action.target === "MEMBER" ? action.membershipId : recordAssignee();
        if (!recipient) { results.push({ type: action.type, outcome: "skipped", detail: "no_recipient" }); break; }
        const queued = await notifyMembers(tx, { agencyId, type: "automation.alert", membershipIds: [recipient], payload: { title: `${rule.name}: ${recordName}`.slice(0, 140), message: action.message, link }, dedupeKey: key });
        results.push({ type: action.type, outcome: queued ? "done" : "skipped", detail: queued ? undefined : "recipient_unavailable" });
        break;
      }
    }
  }
  return { status: "SUCCEEDED", code: null, actions: results };
}

function errorInfo(err: unknown): { code: string; message: string } {
  const e = err as { code?: unknown; message?: unknown; name?: unknown };
  const code = typeof e?.code === "string" ? e.code : typeof e?.name === "string" ? e.name : "error";
  const message = typeof e?.message === "string" ? e.message : "Unknown error";
  // Keep the stored message short and free of record data.
  return { code: code.slice(0, 60), message: (message.split("\n")[0] ?? "").slice(0, 300) };
}

export async function processExecution(claimed: Claimed, workerId: string, now: Date): Promise<"success" | "skip" | "retry" | "error" | "lost"> {
  try {
    return await withTenant(claimed.agencyId, async (tx) => {
      const ex = await tx.automationExecution.findFirst({ where: { id: claimed.id, status: "PROCESSING", lockedBy: workerId }, include: { rule: true } });
      if (!ex) return "lost" as const;
      const outcome = await runExecution(tx, ex, now);
      await tx.automationExecution.update({
        where: { id: ex.id },
        data: {
          status: outcome.status,
          result: { actions: outcome.actions, ...(outcome.code ? { reason: outcome.code } : {}) } as Prisma.InputJsonValue,
          lastErrorCode: outcome.code,
          completedAt: new Date(),
          lockedUntil: null,
          lockedBy: null,
        },
      });
      return outcome.status === "SUCCEEDED" ? ("success" as const) : ("skip" as const);
    });
  } catch (err) {
    const { code, message } = errorInfo(err);
    const final = claimed.attempts >= claimed.maxAttempts;
    logger.warn("automation.execution_failed", { executionId: claimed.id, agencyId: claimed.agencyId, attempt: claimed.attempts, final, code });
    await withTenant(claimed.agencyId, (tx) =>
      tx.automationExecution.updateMany({
        where: { id: claimed.id, status: "PROCESSING", lockedBy: workerId },
        data: final
          ? { status: "FAILED", completedAt: new Date(), lockedUntil: null, lockedBy: null, lastErrorCode: code, lastError: message }
          : { status: "QUEUED", nextAttemptAt: new Date(now.getTime() + automationBackoffMs(claimed.attempts)), lockedUntil: null, lockedBy: null, lastErrorCode: code, lastError: message },
      }),
    );
    return final ? "error" : "retry";
  }
}

export async function runAutomationBatch(opts: { limit?: number; workerId?: string; now?: () => Date } = {}) {
  const workerId = opts.workerId ?? `auto-${randomUUID()}`;
  const now = (opts.now ?? (() => new Date()))();
  const claimed = await claimDueExecutions(workerId, opts.limit ?? 25, now);
  const totals = { claimed: claimed.length, success: 0, skip: 0, retry: 0, error: 0, lost: 0 };
  for (const c of claimed) totals[await processExecution(c, workerId, now)] += 1;
  return totals;
}
