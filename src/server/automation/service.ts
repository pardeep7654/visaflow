import "server-only";
import { MAX_RULES_PER_AGENCY } from "@/lib/automation/constants";
import { AppError } from "@/lib/errors";
import type { RequestMeta } from "@/lib/security/request-meta";
import { requirePermission } from "@/lib/tenant-guards";
import type { AutomationRuleData } from "@/lib/validations/automation";
import { withTenant, type Tx } from "@/server/db/scoped";
import { recordAudit } from "@/server/services/audit.service";
import type { TenantContext } from "@/server/services/tenant-resolver";
import type { AutomationExecutionStatus, Prisma } from "@/generated/prisma/client";

/** Every id a rule refers to must belong to this agency (and members must be active). */
async function assertRuleReferences(tx: Tx, agencyId: string, rule: AutomationRuleData) {
  const { branchIds, sourceIds } = rule.conditions;
  if (branchIds.length && (await tx.branch.count({ where: { agencyId, id: { in: branchIds }, deletedAt: null } })) !== new Set(branchIds).size) {
    throw new AppError("One of the selected branches no longer exists.", "VALIDATION", { "conditions.branchIds": "Pick active branches" });
  }
  if (sourceIds.length && (await tx.leadSource.count({ where: { agencyId, id: { in: sourceIds } } })) !== new Set(sourceIds).size) {
    throw new AppError("One of the selected lead sources no longer exists.", "VALIDATION", { "conditions.sourceIds": "Pick valid sources" });
  }
  const members = [...new Set(rule.actions.flatMap((a) => ("membershipId" in a && a.membershipId ? [a.membershipId] : [])))];
  if (members.length && (await tx.membership.count({ where: { agencyId, id: { in: members }, status: "ACTIVE" } })) !== members.length) {
    throw new AppError("One of the chosen team members isn't active in this agency.", "VALIDATION", { actions: "Choose active team members" });
  }
}

/** Only the fields that matter per action are stored. */
function cleanActions(rule: AutomationRuleData) {
  return rule.actions.map((a) => {
    switch (a.type) {
      case "ASSIGN_LEAD":
        return { type: a.type, strategy: a.strategy, membershipId: a.strategy === "MEMBER" ? a.membershipId : null };
      case "CREATE_TASK":
        return { type: a.type, title: a.title, dueInDays: a.dueInDays, priority: a.priority, assignTo: a.assignTo, membershipId: a.assignTo === "MEMBER" ? a.membershipId : null };
      case "NOTIFY":
        return { type: a.type, target: a.target, membershipId: a.target === "MEMBER" ? a.membershipId : null, message: a.message };
      case "SET_LEAD_PRIORITY":
        return { type: a.type, priority: a.priority };
    }
  });
}

export async function listAutomationRules(ctx: TenantContext) {
  requirePermission(ctx, "automation:manage");
  return withTenant(ctx.agencyId, async (tx) => {
    const rules = await tx.automationRule.findMany({
      where: { agencyId: ctx.agencyId, deletedAt: null },
      orderBy: { createdAt: "asc" },
      select: { id: true, name: true, trigger: true, conditions: true, actions: true, isActive: true, version: true, updatedAt: true, updatedBy: { select: { name: true } } },
    });
    const stats = await tx.automationExecution.groupBy({ by: ["ruleId", "status"], where: { agencyId: ctx.agencyId, ruleId: { in: rules.map((r) => r.id) } }, _count: { _all: true } });
    return rules.map((r) => ({
      ...r,
      runs: Object.fromEntries(stats.filter((s) => s.ruleId === r.id).map((s) => [s.status, s._count._all])) as Partial<Record<AutomationExecutionStatus, number>>,
    }));
  });
}

export async function getAutomationRule(ctx: TenantContext, ruleId: string) {
  requirePermission(ctx, "automation:manage");
  return withTenant(ctx.agencyId, async (tx) => {
    const rule = await tx.automationRule.findFirst({ where: { id: ruleId, agencyId: ctx.agencyId, deletedAt: null } });
    if (!rule) throw new AppError("Rule not found.", "NOT_FOUND");
    return rule;
  });
}

export async function saveAutomationRule(ctx: TenantContext, rule: AutomationRuleData, meta: RequestMeta): Promise<{ ruleId: string }> {
  requirePermission(ctx, "automation:manage");
  return withTenant(ctx.agencyId, async (tx) => {
    await assertRuleReferences(tx, ctx.agencyId, rule);
    const data = {
      name: rule.name,
      trigger: rule.trigger,
      isActive: rule.isActive,
      conditions: rule.conditions as Prisma.InputJsonValue,
      actions: cleanActions(rule) as Prisma.InputJsonValue,
      updatedByUserId: ctx.userId,
    };
    if (rule.ruleId) {
      const existing = await tx.automationRule.findFirst({ where: { id: rule.ruleId, agencyId: ctx.agencyId, deletedAt: null } });
      if (!existing) throw new AppError("Rule not found.", "NOT_FOUND");
      await tx.automationRule.update({ where: { id: existing.id }, data: { ...data, version: { increment: 1 } } });
      await recordAudit({ action: "automation.rule_updated", entityType: "AutomationRule", entityId: existing.id, agencyId: ctx.agencyId, actorUserId: ctx.userId, metadata: { name: rule.name, trigger: rule.trigger, isActive: rule.isActive, actions: rule.actions.map((a) => a.type) }, ...meta }, tx);
      return { ruleId: existing.id };
    }
    // Serialise creates per agency so the rule cap holds under concurrency.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`automation-rules:${ctx.agencyId}`}, 0))`;
    if ((await tx.automationRule.count({ where: { agencyId: ctx.agencyId, deletedAt: null } })) >= MAX_RULES_PER_AGENCY) {
      throw new AppError(`An agency can have up to ${MAX_RULES_PER_AGENCY} automation rules.`, "LIMIT");
    }
    const created = await tx.automationRule.create({ data: { agencyId: ctx.agencyId, createdByUserId: ctx.userId, ...data }, select: { id: true } });
    await recordAudit({ action: "automation.rule_created", entityType: "AutomationRule", entityId: created.id, agencyId: ctx.agencyId, actorUserId: ctx.userId, metadata: { name: rule.name, trigger: rule.trigger, actions: rule.actions.map((a) => a.type) }, ...meta }, tx);
    return { ruleId: created.id };
  });
}

export async function setAutomationRuleActive(ctx: TenantContext, ruleId: string, isActive: boolean, meta: RequestMeta) {
  requirePermission(ctx, "automation:manage");
  await withTenant(ctx.agencyId, async (tx) => {
    const rule = await tx.automationRule.findFirst({ where: { id: ruleId, agencyId: ctx.agencyId, deletedAt: null } });
    if (!rule) throw new AppError("Rule not found.", "NOT_FOUND");
    if (rule.isActive === isActive) return;
    await tx.automationRule.update({ where: { id: rule.id }, data: { isActive, updatedByUserId: ctx.userId, version: { increment: 1 } } });
    await recordAudit({ action: "automation.rule_updated", entityType: "AutomationRule", entityId: rule.id, agencyId: ctx.agencyId, actorUserId: ctx.userId, metadata: { isActive }, ...meta }, tx);
  });
}

/** Soft delete: past executions keep pointing at the rule; queued ones are skipped. */
export async function deleteAutomationRule(ctx: TenantContext, ruleId: string, meta: RequestMeta) {
  requirePermission(ctx, "automation:manage");
  await withTenant(ctx.agencyId, async (tx) => {
    const rule = await tx.automationRule.findFirst({ where: { id: ruleId, agencyId: ctx.agencyId, deletedAt: null } });
    if (!rule) throw new AppError("Rule not found.", "NOT_FOUND");
    await tx.automationRule.update({ where: { id: rule.id }, data: { deletedAt: new Date(), isActive: false, updatedByUserId: ctx.userId } });
    await recordAudit({ action: "automation.rule_deleted", entityType: "AutomationRule", entityId: rule.id, agencyId: ctx.agencyId, actorUserId: ctx.userId, metadata: { name: rule.name }, ...meta }, tx);
  });
}

export async function listAutomationExecutions(ctx: TenantContext, opts: { page?: number; status?: AutomationExecutionStatus | null } = {}) {
  requirePermission(ctx, "automation:manage");
  const take = 25;
  const page = Math.max(1, opts.page ?? 1);
  return withTenant(ctx.agencyId, async (tx) => {
    const where: Prisma.AutomationExecutionWhereInput = { agencyId: ctx.agencyId, ...(opts.status ? { status: opts.status } : {}) };
    const [rows, total] = await Promise.all([
      tx.automationExecution.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip: (page - 1) * take,
        take,
        select: {
          id: true,
          trigger: true,
          status: true,
          attempts: true,
          maxAttempts: true,
          result: true,
          lastErrorCode: true,
          lastError: true,
          createdAt: true,
          completedAt: true,
          nextAttemptAt: true,
          leadId: true,
          studentId: true,
          applicationId: true,
          rule: { select: { name: true, deletedAt: true } },
          lead: { select: { fullName: true } },
          student: { select: { fullName: true } },
        },
      }),
      tx.automationExecution.count({ where }),
    ]);
    return { rows, total, page, pageCount: Math.max(1, Math.ceil(total / take)) };
  });
}

/** Re-queues a FAILED execution (fresh attempts). Succeeded/skipped runs are final. */
export async function retryAutomationExecution(ctx: TenantContext, executionId: string, meta: RequestMeta) {
  requirePermission(ctx, "automation:manage");
  await withTenant(ctx.agencyId, async (tx) => {
    const { count } = await tx.automationExecution.updateMany({
      where: { id: executionId, agencyId: ctx.agencyId, status: "FAILED" },
      data: { status: "QUEUED", attempts: 0, nextAttemptAt: new Date(), completedAt: null, lockedUntil: null, lockedBy: null },
    });
    if (count !== 1) throw new AppError("Only failed runs can be retried.", "NOT_RETRYABLE");
    await recordAudit({ action: "automation.execution_retried", entityType: "AutomationExecution", entityId: executionId, agencyId: ctx.agencyId, actorUserId: ctx.userId, ...meta }, tx);
  });
}

/** Options for the rule form (branches, sources, members). */
export async function getAutomationFormOptions(ctx: TenantContext) {
  requirePermission(ctx, "automation:manage");
  return withTenant(ctx.agencyId, async (tx) => {
    const [branches, sources, members] = await Promise.all([
      tx.branch.findMany({ where: { agencyId: ctx.agencyId, deletedAt: null }, orderBy: { name: "asc" }, select: { id: true, name: true } }),
      tx.leadSource.findMany({ where: { agencyId: ctx.agencyId }, orderBy: { name: "asc" }, select: { id: true, name: true, isActive: true } }),
      tx.membership.findMany({ where: { agencyId: ctx.agencyId, status: "ACTIVE" }, orderBy: { createdAt: "asc" }, select: { id: true, role: true, user: { select: { name: true } } } }),
    ]);
    return { branches, sources, members: members.map((m) => ({ id: m.id, name: m.user.name, role: m.role })) };
  });
}
