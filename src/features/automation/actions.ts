"use server";

import { z } from "zod";
import { automationRuleSchema, type AutomationRuleInput } from "@/lib/validations/automation";
import { parseInput, runTenantAction } from "@/server/actions/tenant-action";
import { deleteAutomationRule, retryAutomationExecution, saveAutomationRule, setAutomationRuleActive } from "@/server/automation/service";

const id = z.uuid();

export async function saveAutomationRuleAction(agencySlug: string, input: AutomationRuleInput) {
  return runTenantAction(agencySlug, "automation.save_failed", (ctx, meta) => saveAutomationRule(ctx, parseInput(automationRuleSchema, input), meta));
}

export async function setAutomationRuleActiveAction(agencySlug: string, ruleId: string, isActive: boolean) {
  return runTenantAction(agencySlug, "automation.toggle_failed", (ctx, meta) => setAutomationRuleActive(ctx, parseInput(id, ruleId), parseInput(z.boolean(), isActive), meta));
}

export async function deleteAutomationRuleAction(agencySlug: string, ruleId: string) {
  return runTenantAction(agencySlug, "automation.delete_failed", (ctx, meta) => deleteAutomationRule(ctx, parseInput(id, ruleId), meta));
}

export async function retryAutomationExecutionAction(agencySlug: string, executionId: string) {
  return runTenantAction(agencySlug, "automation.retry_failed", (ctx, meta) => retryAutomationExecution(ctx, parseInput(id, executionId), meta));
}
