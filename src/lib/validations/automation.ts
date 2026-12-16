import { z } from "zod";
import { APPLICATION_STATUSES } from "@/lib/applications/constants";
import { AUTOMATION_TRIGGERS, LEAD_ONLY_ACTIONS, LEAD_TRIGGERS, MAX_ACTIONS_PER_RULE, STATUS_TRIGGERS } from "@/lib/automation/constants";
import { TASK_PRIORITIES } from "@/lib/finance/constants";
import { DESTINATION_COUNTRIES, LEAD_PRIORITIES, LEAD_STATUSES, VISA_TYPES } from "@/lib/leads/constants";
import { uuid } from "@/lib/validations/leads";

/* Idempotent schemas — see ARCHITECTURE.md ADR-010. */

const name = z.string().trim().min(1, "Give the rule a name").max(80, "Use at most 80 characters");
const list = <T extends z.ZodType<string>>(item: T, max = 20) => z.array(item).max(max).default([]);
const message = z.string().trim().min(1, "Write the message").max(300, "Use at most 300 characters");

export const automationActionSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("ASSIGN_LEAD"),
    /** LEAST_LOADED = eligible counsellor in the lead's branch with the fewest open leads. */
    strategy: z.enum(["LEAST_LOADED", "MEMBER"]),
    membershipId: uuid.nullish().transform((v) => v ?? null),
  }),
  z.object({
    type: z.literal("CREATE_TASK"),
    title: z.string().trim().min(1, "Give the task a title").max(120, "Use at most 120 characters"),
    dueInDays: z.coerce.number().int("Whole days only").min(0, "0 or more").max(90, "At most 90 days"),
    priority: z.enum(TASK_PRIORITIES),
    assignTo: z.enum(["RECORD_ASSIGNEE", "MEMBER"]),
    membershipId: uuid.nullish().transform((v) => v ?? null),
  }),
  z.object({
    type: z.literal("NOTIFY"),
    target: z.enum(["RECORD_ASSIGNEE", "MEMBER"]),
    membershipId: uuid.nullish().transform((v) => v ?? null),
    message,
  }),
  z.object({
    type: z.literal("SET_LEAD_PRIORITY"),
    priority: z.enum(LEAD_PRIORITIES),
  }),
]);
export type AutomationAction = z.output<typeof automationActionSchema>;

export const automationConditionsSchema = z.object({
  statusTo: list(z.string().max(40)),
  branchIds: list(uuid),
  sourceIds: list(uuid),
  visaTypes: list(z.enum(VISA_TYPES)),
  countries: list(z.enum(DESTINATION_COUNTRIES)),
});

export const automationRuleSchema = z
  .object({
    ruleId: uuid.nullish().transform((v) => v ?? null),
    name,
    trigger: z.enum(AUTOMATION_TRIGGERS),
    isActive: z.boolean().default(true),
    conditions: automationConditionsSchema,
    actions: z.array(automationActionSchema).min(1, "Add at least one action").max(MAX_ACTIONS_PER_RULE, `At most ${MAX_ACTIONS_PER_RULE} actions`),
  })
  .superRefine((rule, ctx) => {
    const leadTrigger = LEAD_TRIGGERS.includes(rule.trigger);
    if (rule.conditions.statusTo.length) {
      const allowed: readonly string[] = rule.trigger === "LEAD_STATUS_CHANGED" ? LEAD_STATUSES.filter((s) => s !== "NEW" && s !== "CONVERTED") : rule.trigger === "APPLICATION_STATUS_CHANGED" ? APPLICATION_STATUSES : [];
      if (!STATUS_TRIGGERS.includes(rule.trigger) || rule.conditions.statusTo.some((s) => !allowed.includes(s))) {
        ctx.addIssue({ code: "custom", path: ["conditions", "statusTo"], message: "Pick statuses that match the trigger" });
      }
    }
    if (rule.conditions.sourceIds.length && !leadTrigger) ctx.addIssue({ code: "custom", path: ["conditions", "sourceIds"], message: "Lead sources only apply to lead triggers" });
    rule.actions.forEach((a, i) => {
      if (LEAD_ONLY_ACTIONS.includes(a.type) && !leadTrigger) ctx.addIssue({ code: "custom", path: ["actions", i, "type"], message: "This action only works with lead triggers" });
      const needsMember = (a.type === "ASSIGN_LEAD" && a.strategy === "MEMBER") || (a.type === "CREATE_TASK" && a.assignTo === "MEMBER") || (a.type === "NOTIFY" && a.target === "MEMBER");
      if (needsMember && !("membershipId" in a && a.membershipId)) ctx.addIssue({ code: "custom", path: ["actions", i, "membershipId"], message: "Choose a team member" });
    });
    if (rule.actions.filter((a) => a.type === "ASSIGN_LEAD").length > 1) ctx.addIssue({ code: "custom", path: ["actions"], message: "Use one assignment action per rule" });
    if (rule.actions.filter((a) => a.type === "SET_LEAD_PRIORITY").length > 1) ctx.addIssue({ code: "custom", path: ["actions"], message: "Use one priority action per rule" });
  });
export type AutomationRuleInput = z.input<typeof automationRuleSchema>;
export type AutomationRuleData = z.output<typeof automationRuleSchema>;

export const ruleIdSchema = z.object({ ruleId: uuid });
export const executionIdSchema = z.object({ executionId: uuid });
