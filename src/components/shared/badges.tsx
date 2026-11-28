import { Badge } from "@/components/ui/badge";
import { LEAD_PRIORITY_LABELS, LEAD_STATUS_LABELS, STUDENT_STATUS_LABELS } from "@/lib/leads/constants";
import { cn } from "@/lib/utils";
import type { LeadPriority, LeadStatus, StudentStatus } from "@/generated/prisma/enums";

const STATUS_STYLES: Record<LeadStatus, string> = {
  NEW: "bg-primary/10 text-primary",
  CONTACTED: "bg-sky-500/12 text-sky-700 dark:text-sky-300",
  QUALIFIED: "bg-indigo-500/12 text-indigo-700 dark:text-indigo-300",
  FOLLOW_UP: "bg-amber-500/15 text-amber-800 dark:text-amber-300",
  INTERESTED: "bg-violet-500/12 text-violet-700 dark:text-violet-300",
  CONVERTED: "bg-success/15 text-success",
  LOST: "bg-muted text-muted-foreground",
};

export function LeadStatusBadge({ status, className }: { status: LeadStatus; className?: string }) {
  return <Badge className={cn("border-transparent font-medium", STATUS_STYLES[status], className)}>{LEAD_STATUS_LABELS[status]}</Badge>;
}

const PRIORITY_STYLES: Record<LeadPriority, string> = {
  LOW: "text-muted-foreground",
  MEDIUM: "text-foreground",
  HIGH: "text-amber-700 dark:text-amber-300",
  URGENT: "text-destructive",
};

export function PriorityLabel({ priority }: { priority: LeadPriority }) {
  return (
    <span className={cn("inline-flex items-center gap-1 text-xs font-medium", PRIORITY_STYLES[priority])}>
      <span className="size-1.5 rounded-full bg-current" aria-hidden="true" />
      {LEAD_PRIORITY_LABELS[priority]}
    </span>
  );
}

const STUDENT_STYLES: Record<StudentStatus, string> = {
  ACTIVE: "bg-success/15 text-success",
  ON_HOLD: "bg-amber-500/15 text-amber-800 dark:text-amber-300",
  COMPLETED: "bg-primary/10 text-primary",
  WITHDRAWN: "bg-muted text-muted-foreground",
};

export function StudentStatusBadge({ status }: { status: StudentStatus }) {
  return <Badge className={cn("border-transparent font-medium", STUDENT_STYLES[status])}>{STUDENT_STATUS_LABELS[status]}</Badge>;
}
