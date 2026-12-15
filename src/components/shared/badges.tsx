import { Badge } from "@/components/ui/badge";
import { LEAD_PRIORITY_LABELS, LEAD_STATUS_LABELS, STUDENT_STATUS_LABELS } from "@/lib/leads/constants";
import { cn } from "@/lib/utils";
import { APPLICATION_STATUS_LABELS, DOCUMENT_STATUS_LABELS } from "@/lib/applications/constants";
import { INVOICE_STATUS_LABELS } from "@/lib/finance/constants";
import type { ApplicationStatus, DocumentStatus, InvoiceStatus, LeadPriority, LeadStatus, StudentStatus } from "@/generated/prisma/enums";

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

const APPLICATION_STYLES: Record<ApplicationStatus, string> = {
  DRAFT: "bg-muted text-muted-foreground",
  DOCUMENTS_PENDING: "bg-amber-500/15 text-amber-800 dark:text-amber-300",
  READY_TO_SUBMIT: "bg-sky-500/12 text-sky-700 dark:text-sky-300",
  SUBMITTED: "bg-primary/10 text-primary",
  OFFER_RECEIVED: "bg-violet-500/12 text-violet-700 dark:text-violet-300",
  VISA_FILED: "bg-indigo-500/12 text-indigo-700 dark:text-indigo-300",
  APPROVED: "bg-success/15 text-success",
  REFUSED: "bg-destructive/12 text-destructive",
  WITHDRAWN: "bg-muted text-muted-foreground",
  CLOSED: "bg-muted text-muted-foreground",
};

export function ApplicationStatusBadge({ status, className }: { status: ApplicationStatus; className?: string }) {
  return <Badge className={cn("border-transparent font-medium", APPLICATION_STYLES[status], className)}>{APPLICATION_STATUS_LABELS[status]}</Badge>;
}

const DOCUMENT_STYLES: Record<DocumentStatus | "MISSING" | "WAIVED", string> = {
  UPLOADED: "bg-amber-500/15 text-amber-800 dark:text-amber-300",
  VERIFIED: "bg-success/15 text-success",
  REJECTED: "bg-destructive/12 text-destructive",
  MISSING: "bg-muted text-muted-foreground",
  WAIVED: "bg-sky-500/12 text-sky-700 dark:text-sky-300",
};

const DOCUMENT_STATE_LABELS: Record<DocumentStatus | "MISSING" | "WAIVED", string> = { ...DOCUMENT_STATUS_LABELS, MISSING: "Missing", WAIVED: "Waived" };

export function DocumentStatusBadge({ status }: { status: DocumentStatus | "MISSING" | "WAIVED" }) {
  return <Badge className={cn("border-transparent font-medium", DOCUMENT_STYLES[status])}>{DOCUMENT_STATE_LABELS[status]}</Badge>;
}

const INVOICE_STYLES: Record<InvoiceStatus, string> = {
  DRAFT: "bg-muted text-muted-foreground",
  ISSUED: "bg-primary/10 text-primary",
  PARTIALLY_PAID: "bg-amber-500/15 text-amber-800 dark:text-amber-300",
  PAID: "bg-success/15 text-success",
  VOID: "bg-destructive/12 text-destructive line-through",
};

export function InvoiceStatusBadge({ status, overdue }: { status: InvoiceStatus; overdue?: boolean }) {
  return (
    <Badge className={cn("border-transparent font-medium", overdue ? "bg-destructive/12 text-destructive" : INVOICE_STYLES[status])}>
      {overdue ? `Overdue · ${INVOICE_STATUS_LABELS[status]}` : INVOICE_STATUS_LABELS[status]}
    </Badge>
  );
}
