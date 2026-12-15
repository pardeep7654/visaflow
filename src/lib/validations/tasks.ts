import { z } from "zod";
import { TASK_PRIORITIES, TASK_STATUSES } from "@/lib/finance/constants";
import { isoDateTime, optionalId, text, uuid } from "@/lib/validations/leads";

/* Idempotent schemas — see ARCHITECTURE.md ADR-010. */

const optionalDateTime = z
  .string()
  .nullish()
  .transform((v) => (v ? v : null))
  .pipe(isoDateTime.nullable());

export const taskSchema = z
  .object({
    taskId: optionalId,
    title: z.string().trim().min(2, "Enter a title").max(200),
    description: text(2000),
    priority: z.enum(TASK_PRIORITIES).default("MEDIUM"),
    dueAt: optionalDateTime,
    assignedMembershipId: optionalId,
    /** Optional link to ONE record (an application implies its student). */
    leadId: optionalId,
    studentId: optionalId,
    applicationId: optionalId,
    /** Unlinked tasks: the branch they belong to (defaults to the creator's). */
    branchId: optionalId,
  })
  .refine((d) => !(d.leadId && (d.studentId || d.applicationId)), { message: "Link a task to one record only", path: ["leadId"] });
export type TaskInput = z.input<typeof taskSchema>;

export const taskStatusSchema = z.object({
  taskId: uuid,
  status: z.enum(TASK_STATUSES),
  completionNote: text(1000),
});
export type TaskStatusInput = z.input<typeof taskStatusSchema>;

export const taskFiltersSchema = z.object({
  view: z.enum(["mine", "created", "team"]).optional().catch(undefined),
  status: z.enum(TASK_STATUSES).optional().catch(undefined),
  priority: z.enum(TASK_PRIORITIES).optional().catch(undefined),
  due: z.enum(["overdue", "today", "week"]).optional().catch(undefined),
  assignee: uuid.optional().catch(undefined),
  q: z.string().trim().max(100).optional().catch(undefined),
  page: z.coerce.number().int().min(1).max(10_000).optional().catch(undefined),
});
export type TaskFilters = z.output<typeof taskFiltersSchema>;
