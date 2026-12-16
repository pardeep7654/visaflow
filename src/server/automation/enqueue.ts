import "server-only";
import { matchesConditions, type AutomationConditions, type AutomationFacts } from "@/lib/automation/constants";
import type { Tx } from "@/server/db/scoped";
import type { AutomationTrigger, Prisma } from "@/generated/prisma/client";

export type AutomationEvent = {
  agencyId: string;
  trigger: AutomationTrigger;
  /** Unique per real-world event; with the rule id it makes enqueueing idempotent. */
  eventKey: string;
  leadId?: string | null;
  studentId?: string | null;
  applicationId?: string | null;
  facts: AutomationFacts;
};

/**
 * Queues one execution per matching active rule. Call INSIDE the business
 * transaction (tenant mode) so the event and its executions commit together.
 * Actions run later in the worker, never inline, so a slow or failing rule
 * can't break the user's action.
 */
export async function enqueueAutomation(tx: Tx, event: AutomationEvent): Promise<number> {
  const rules = await tx.automationRule.findMany({
    where: { agencyId: event.agencyId, trigger: event.trigger, isActive: true, deletedAt: null },
    select: { id: true, version: true, conditions: true },
  });
  const matching = rules.filter((r) => matchesConditions(r.conditions as AutomationConditions, event.facts));
  if (!matching.length) return 0;
  const { count } = await tx.automationExecution.createMany({
    data: matching.map((r) => ({
      agencyId: event.agencyId,
      ruleId: r.id,
      ruleVersion: r.version,
      trigger: event.trigger,
      eventKey: event.eventKey.slice(0, 200),
      leadId: event.leadId ?? null,
      studentId: event.studentId ?? null,
      applicationId: event.applicationId ?? null,
      payload: event.facts as Prisma.InputJsonValue,
    })),
    skipDuplicates: true,
  });
  return count;
}
