import type { TaskRow } from "@/server/services/task.service";
import type { TaskItem } from "./components/task-list";

/** Server → client task shape, with a link to the record it belongs to. */
export function toTaskItem(t: TaskRow, agencySlug: string): TaskItem {
  const link = t.application
    ? { href: `/${agencySlug}/applications/${t.application.id}`, label: `${t.student?.fullName ?? ""} · ${t.application.referenceNo}`.replace(/^ · /, "") }
    : t.student
      ? { href: `/${agencySlug}/students/${t.student.id}`, label: t.student.fullName }
      : t.lead
        ? { href: `/${agencySlug}/leads/${t.lead.id}`, label: t.lead.fullName }
        : null;
  return {
    id: t.id,
    title: t.title,
    description: t.description,
    priority: t.priority,
    status: t.status,
    dueAt: t.dueAt?.toISOString() ?? null,
    completedAt: t.completedAt?.toISOString() ?? null,
    completionNote: t.completionNote,
    assignedMembershipId: t.assignedMembershipId,
    assignee: t.assignee?.user.name ?? null,
    createdBy: t.createdBy.name,
    completedBy: t.completedBy?.name ?? null,
    link,
  };
}
