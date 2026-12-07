import "server-only";
import { redactSensitive } from "@/lib/security/sanitize";
import type { Tx } from "@/server/db/scoped";
import type { ActivityType } from "@/generated/prisma/enums";
import type { Prisma } from "@/generated/prisma/client";

/**
 * User-facing timeline entries (ActivityLog). Append-only at the database
 * level (trigger). Always written inside the same transaction as the change it
 * describes. Never include passport numbers or other sensitive PII in `data`
 * — record field NAMES that changed, not their values.
 */
export async function recordActivity(
  tx: Tx,
  entry: {
    agencyId: string;
    leadId?: string | null;
    studentId?: string | null;
    /** Application entries must also pass the application's studentId. */
    applicationId?: string | null;
    type: ActivityType;
    actorUserId: string | null;
    data?: Record<string, unknown>;
  },
): Promise<void> {
  await tx.activityLog.create({
    data: {
      agencyId: entry.agencyId,
      leadId: entry.leadId ?? null,
      studentId: entry.studentId ?? null,
      applicationId: entry.applicationId ?? null,
      type: entry.type,
      actorUserId: entry.actorUserId,
      data: (redactSensitive(entry.data ?? {}) ?? {}) as Prisma.InputJsonValue,
    },
  });
}

/** Timeline for a lead, or for a student including its original lead's history. */
export async function listTimeline(tx: Tx, agencyId: string, target: { leadId?: string; studentId?: string; originLeadId?: string | null; applicationId?: string }) {
  const or: Prisma.ActivityLogWhereInput[] = [];
  if (target.applicationId) or.push({ applicationId: target.applicationId });
  if (target.leadId) or.push({ leadId: target.leadId });
  if (target.studentId) or.push({ studentId: target.studentId });
  if (target.originLeadId) or.push({ leadId: target.originLeadId });
  return tx.activityLog.findMany({
    where: { agencyId, OR: or },
    orderBy: { createdAt: "desc" },
    take: 200,
    select: { id: true, type: true, data: true, createdAt: true, leadId: true, studentId: true, applicationId: true, actor: { select: { name: true } } },
  });
}

export type TimelineEntry = Awaited<ReturnType<typeof listTimeline>>[number];
