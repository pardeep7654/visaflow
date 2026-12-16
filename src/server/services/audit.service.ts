import "server-only";
import { prisma } from "@/lib/prisma";
import { logger } from "@/lib/logger";
import { redactSensitive } from "@/lib/security/sanitize";
import type { DbClient } from "@/server/repositories/types";
import { withSystem } from "@/server/db/scoped";
import type { Prisma } from "@/generated/prisma/client";

export type AuditAction =
  | "auth.registered"
  | "auth.email_verified"
  | "auth.login_succeeded"
  | "auth.login_failed"
  | "auth.account_locked"
  | "auth.logout"
  | "auth.password_reset_requested"
  | "auth.password_reset_completed"
  | "agency.created"
  | "agency.updated"
  | "agency.logo_updated"
  | "agency.logo_removed"
  | "branch.created"
  | "branch.updated"
  | "branch.activated"
  | "branch.deactivated"
  | "branch.head_office_changed"
  | "branch.manager_assigned"
  | "invitation.created"
  | "invitation.resent"
  | "invitation.revoked"
  | "invitation.accepted"
  | "member.access_changed"
  | "member.deactivated"
  | "member.reactivated"
  | "member.removed"
  | "roles.permissions_updated"
  | "roles.permissions_reset"
  | "lead_source.created"
  | "lead_source.updated"
  | "lead.assigned"
  | "lead.archived"
  | "lead.restored"
  | "lead.converted"
  | "student.assigned"
  | "student.status_changed"
  | "student.passport_updated"
  | "student.passport_revealed"
  | "university.created"
  | "university.updated"
  | "course.created"
  | "course.updated"
  | "checklist.created"
  | "checklist.updated"
  | "application.created"
  | "application.status_changed"
  | "application.assigned"
  | "application.deleted"
  | "application.checklist_waived"
  | "application.checklist_waiver_removed"
  | "document.uploaded"
  | "document.verified"
  | "document.rejected"
  | "document.updated"
  | "document.deleted"
  | "document.accessed"
  | "finance.settings_updated"
  | "finance.service_saved"
  | "invoice.issued"
  | "invoice.voided"
  | "invoice.draft_deleted"
  | "payment.recorded"
  | "refund.recorded"
  | "expense.recorded"
  | "expense.updated"
  | "expense.deleted"
  | "notifications.settings_updated"
  | "notifications.whatsapp_config_saved"
  | "notifications.whatsapp_template_saved"
  | "notifications.whatsapp_template_deleted"
  | "notifications.delivery_retried"
  | "notifications.delivery_cancelled"
  | "notifications.whatsapp_opt_out"
  | "ai.settings_updated"
  | "ai.suggestion_applied"
  | "ai.suggestion_dismissed"
  | "automation.rule_created"
  | "automation.rule_updated"
  | "automation.rule_deleted"
  | "automation.execution_retried"
  | "consent.withdrawn";

export type AuditEntry = {
  action: AuditAction;
  entityType: string;
  entityId?: string | null;
  agencyId?: string | null;
  actorUserId?: string | null;
  metadata?: Record<string, unknown>;
  ipAddress?: string | null;
  userAgent?: string | null;
};

/**
 * Writes an audit record. Pass a transaction client to make the audit entry
 * atomic with the change it describes (the transaction's RLS mode must allow
 * the row: tenant mode for the same agency, or system mode). Without a
 * transaction the write runs in system mode. Metadata is redacted defensively.
 */
export async function recordAudit(entry: AuditEntry, db: DbClient = prisma): Promise<void> {
  const data = {
    action: entry.action,
    entityType: entry.entityType,
    entityId: entry.entityId ?? null,
    agencyId: entry.agencyId ?? null,
    actorUserId: entry.actorUserId ?? null,
    metadata: (redactSensitive(entry.metadata ?? {}) ?? {}) as Prisma.InputJsonValue,
    ipAddress: entry.ipAddress ?? null,
    userAgent: entry.userAgent ?? null,
  };

  if (db !== prisma) {
    // Inside a transaction: failure must roll back the business change.
    await db.auditLog.create({ data });
    return;
  }
  try {
    await withSystem((tx) => tx.auditLog.create({ data }));
  } catch (err) {
    // Standalone audit writes must never break the user flow.
    logger.error("audit.write_failed", err, { action: entry.action });
  }
}
