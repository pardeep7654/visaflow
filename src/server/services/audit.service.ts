import "server-only";
import { prisma } from "@/lib/prisma";
import { logger } from "@/lib/logger";
import { redactSensitive } from "@/lib/security/sanitize";
import type { DbClient } from "@/server/repositories/types";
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
  | "agency.created";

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
 * atomic with the change it describes. Metadata is redacted defensively.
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
    await db.auditLog.create({ data });
  } catch (err) {
    // Standalone audit writes must never break the user flow.
    logger.error("audit.write_failed", err, { action: entry.action });
  }
}
