import type { AutomationExecutionStatus, AutomationTrigger } from "@/generated/prisma/enums";

export const AUTOMATION_TRIGGERS = ["LEAD_CREATED", "LEAD_STATUS_CHANGED", "STUDENT_CREATED", "APPLICATION_STATUS_CHANGED", "DOCUMENT_REJECTED"] as const satisfies readonly AutomationTrigger[];

export const AUTOMATION_TRIGGER_LABELS: Record<AutomationTrigger, string> = {
  LEAD_CREATED: "A lead is created",
  LEAD_STATUS_CHANGED: "A lead's status changes",
  STUDENT_CREATED: "A lead is converted to a student",
  APPLICATION_STATUS_CHANGED: "An application's status changes",
  DOCUMENT_REJECTED: "A document is rejected",
};

export const LEAD_TRIGGERS: readonly AutomationTrigger[] = ["LEAD_CREATED", "LEAD_STATUS_CHANGED"];
export const STATUS_TRIGGERS: readonly AutomationTrigger[] = ["LEAD_STATUS_CHANGED", "APPLICATION_STATUS_CHANGED"];

export const AUTOMATION_ACTION_TYPES = ["ASSIGN_LEAD", "CREATE_TASK", "NOTIFY", "SET_LEAD_PRIORITY"] as const;
export type AutomationActionType = (typeof AUTOMATION_ACTION_TYPES)[number];

export const AUTOMATION_ACTION_LABELS: Record<AutomationActionType, string> = {
  ASSIGN_LEAD: "Assign the lead",
  CREATE_TASK: "Create a task",
  NOTIFY: "Notify team members",
  SET_LEAD_PRIORITY: "Set lead priority",
};

/** Actions that only make sense on a lead (not on students or applications). */
export const LEAD_ONLY_ACTIONS: readonly AutomationActionType[] = ["ASSIGN_LEAD", "SET_LEAD_PRIORITY"];

export const AUTOMATION_EXECUTION_STATUS_LABELS: Record<AutomationExecutionStatus, string> = {
  QUEUED: "Queued",
  PROCESSING: "Running",
  SUCCEEDED: "Done",
  SKIPPED: "Skipped",
  FAILED: "Failed",
};

export const MAX_RULES_PER_AGENCY = 50;
export const MAX_ACTIONS_PER_RULE = 5;
export const AUTOMATION_LEASE_MS = 2 * 60 * 1000;

/** Retry delay after a failed attempt: 1, 2, 4, 8 … minutes (capped at 1 h), ±20% jitter. */
export function automationBackoffMs(attempt: number, random = Math.random()): number {
  const base = Math.min(60 * 60_000, 60_000 * 2 ** Math.max(0, attempt - 1));
  return Math.round(base * (0.8 + 0.4 * random));
}

/** Rule filters. Empty / missing list = any. */
export type AutomationConditions = {
  statusTo?: string[];
  branchIds?: string[];
  sourceIds?: string[];
  visaTypes?: string[];
  countries?: string[];
};

/** Facts captured when the event happened. */
export type AutomationFacts = {
  statusTo?: string | null;
  branchId?: string | null;
  sourceId?: string | null;
  visaType?: string | null;
  country?: string | null;
};

/** True when every non-empty condition list contains the matching fact. */
export function matchesConditions(conditions: AutomationConditions, facts: AutomationFacts): boolean {
  const check = (list: string[] | undefined, value: string | null | undefined, normalise = (v: string) => v) =>
    !list || list.length === 0 || (value != null && list.map(normalise).includes(normalise(value)));
  const lower = (v: string) => v.trim().toLowerCase();
  return (
    check(conditions.statusTo, facts.statusTo) &&
    check(conditions.branchIds, facts.branchId) &&
    check(conditions.sourceIds, facts.sourceId) &&
    check(conditions.visaTypes, facts.visaType) &&
    check(conditions.countries, facts.country, lower)
  );
}
