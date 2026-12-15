import "server-only";
import { AppError } from "@/lib/errors";
import { PAGE_SIZE } from "@/lib/leads/constants";
import { NOTIFICATION_CATEGORIES } from "@/lib/notifications/constants";
import type { RequestMeta } from "@/lib/security/request-meta";
import { can, requirePermission } from "@/lib/tenant-guards";
import { withTenant } from "@/server/db/scoped";
import { recordAudit } from "@/server/services/audit.service";
import { loadScopedStudent } from "@/server/services/follow-up.service";
import { loadScopedLead } from "@/server/services/lead.service";
import type { TenantContext } from "@/server/services/tenant-resolver";
import { DEFAULT_PREFERENCE, loadNotificationSettings } from "./notify";
import type { DeliveryStatus, NotificationCategory, NotificationChannel, ReminderFrequency } from "@/generated/prisma/enums";
import type { Prisma } from "@/generated/prisma/client";

/*
 * User-facing notification features. Every query is bound to the caller's
 * agency (RLS tenant mode) AND, for personal data, to the caller's own
 * membership — nobody can read or change another member's notifications or
 * preferences.
 */

// -----------------------------------------------------------------------------
// Notification centre (own notifications only)
// -----------------------------------------------------------------------------

export async function getUnreadCount(ctx: TenantContext): Promise<number> {
  return withTenant(ctx.agencyId, (tx) => tx.notification.count({ where: { agencyId: ctx.agencyId, membershipId: ctx.membershipId, readAt: null } }));
}

export async function listMyNotifications(ctx: TenantContext, f: { category?: NotificationCategory; unread?: boolean; page?: number; take?: number }) {
  const take = f.take ?? PAGE_SIZE;
  const page = f.page ?? 1;
  const where: Prisma.NotificationWhereInput = { agencyId: ctx.agencyId, membershipId: ctx.membershipId, ...(f.category ? { category: f.category } : {}), ...(f.unread ? { readAt: null } : {}) };
  return withTenant(ctx.agencyId, async (tx) => {
    const total = await tx.notification.count({ where });
    const rows = await tx.notification.findMany({ where, orderBy: { createdAt: "desc" }, skip: (page - 1) * take, take, select: { id: true, category: true, type: true, title: true, body: true, link: true, readAt: true, createdAt: true } });
    return { rows, total, page, pageCount: Math.max(1, Math.ceil(total / take)) };
  });
}

export async function markNotificationsRead(ctx: TenantContext, input: { ids: string[] } | { all: true }) {
  return withTenant(ctx.agencyId, async (tx) => {
    const { count } = await tx.notification.updateMany({
      where: { agencyId: ctx.agencyId, membershipId: ctx.membershipId, readAt: null, ...("ids" in input ? { id: { in: input.ids } } : {}) },
      data: { readAt: new Date() },
    });
    return { updated: count };
  });
}

// -----------------------------------------------------------------------------
// Preferences (own only)
// -----------------------------------------------------------------------------

export async function getMyPreferences(ctx: TenantContext) {
  return withTenant(ctx.agencyId, async (tx) => {
    const rows = await tx.notificationPreference.findMany({ where: { agencyId: ctx.agencyId, membershipId: ctx.membershipId } });
    const settings = await loadNotificationSettings(tx, ctx.agencyId);
    const user = await tx.user.findUniqueOrThrow({ where: { id: ctx.userId }, select: { phone: true } });
    return {
      categories: NOTIFICATION_CATEGORIES.map((category) => ({ category, ...DEFAULT_PREFERENCE, ...(rows.find((r) => r.category === category) ?? {}) })),
      agency: { inApp: settings.inAppEnabled, email: settings.emailEnabled, whatsapp: settings.whatsappEnabled },
      hasPhone: !!user.phone,
    };
  });
}

export async function saveMyPreferences(ctx: TenantContext, input: { categories: { category: NotificationCategory; inApp: boolean; email: boolean; whatsapp: boolean; reminderFrequency: ReminderFrequency }[] }) {
  await withTenant(ctx.agencyId, async (tx) => {
    for (const c of input.categories) {
      const data = { inApp: c.inApp, email: c.email, whatsapp: c.whatsapp, reminderFrequency: c.reminderFrequency };
      // The membership comes from the session context — never from the client.
      await tx.notificationPreference.upsert({
        where: { agencyId_membershipId_category: { agencyId: ctx.agencyId, membershipId: ctx.membershipId, category: c.category } },
        update: data,
        create: { agencyId: ctx.agencyId, membershipId: ctx.membershipId, category: c.category, ...data },
      });
    }
  });
}

// -----------------------------------------------------------------------------
// Agency settings (admins)
// -----------------------------------------------------------------------------

export async function getAgencyNotificationSettings(ctx: TenantContext) {
  requirePermission(ctx, "agency:settings");
  return withTenant(ctx.agencyId, (tx) => loadNotificationSettings(tx, ctx.agencyId));
}

export async function saveAgencyNotificationSettings(
  ctx: TenantContext,
  input: {
    inAppEnabled: boolean;
    emailEnabled: boolean;
    whatsappEnabled: boolean;
    clientEmailEnabled: boolean;
    clientWhatsappEnabled: boolean;
    emailFromName: string | null;
    emailReplyTo: string | null;
    taskDueLeadMinutes: number;
    followUpLeadMinutes: number;
    documentExpiryDays: number[];
    applicationDeadlineDays: number[];
    missingDocumentIntervalDays: number;
  },
  meta: RequestMeta,
) {
  requirePermission(ctx, "agency:settings");
  await withTenant(ctx.agencyId, async (tx) => {
    const before = await loadNotificationSettings(tx, ctx.agencyId);
    const data = { ...input, updatedByUserId: ctx.userId };
    await tx.agencyNotificationSettings.upsert({ where: { agencyId: ctx.agencyId }, update: data, create: { agencyId: ctx.agencyId, ...data } });
    const changed = (Object.keys(input) as (keyof typeof input)[]).filter((k) => JSON.stringify(before[k]) !== JSON.stringify(input[k]));
    await recordAudit({ action: "notifications.settings_updated", entityType: "Agency", entityId: ctx.agencyId, agencyId: ctx.agencyId, actorUserId: ctx.userId, metadata: { changed, whatsappEnabled: input.whatsappEnabled, clientWhatsappEnabled: input.clientWhatsappEnabled, clientEmailEnabled: input.clientEmailEnabled }, ...meta }, tx);
  });
}

// -----------------------------------------------------------------------------
// Delivery log, retry, cancel (admins)
// -----------------------------------------------------------------------------

export async function listDeliveries(ctx: TenantContext, f: { status?: DeliveryStatus | "PROBLEMS"; channel?: NotificationChannel; page?: number }) {
  requirePermission(ctx, "agency:settings");
  const page = f.page ?? 1;
  const where: Prisma.NotificationDeliveryWhereInput = {
    agencyId: ctx.agencyId,
    ...(f.status === "PROBLEMS" ? { status: { in: ["FAILED", "QUEUED"] }, attempts: { gt: 0 } } : f.status ? { status: f.status } : {}),
    ...(f.channel ? { channel: f.channel } : {}),
  };
  return withTenant(ctx.agencyId, async (tx) => {
    const total = await tx.notificationDelivery.count({ where });
    const rows = await tx.notificationDelivery.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
      select: {
        id: true,
        channel: true,
        category: true,
        type: true,
        recipientKind: true,
        status: true,
        attempts: true,
        maxAttempts: true,
        nextAttemptAt: true,
        sentTo: true,
        lastErrorCode: true,
        lastError: true,
        sentAt: true,
        deliveredAt: true,
        readAt: true,
        createdAt: true,
        membership: { select: { user: { select: { name: true } } } },
        student: { select: { id: true, fullName: true } },
        lead: { select: { id: true, fullName: true } },
        attemptLog: { orderBy: { createdAt: "desc" }, take: 5, select: { attempt: true, outcome: true, errorCode: true, createdAt: true, durationMs: true } },
      },
    });
    const counts = await tx.notificationDelivery.groupBy({ by: ["status"], where: { agencyId: ctx.agencyId }, _count: { _all: true } });
    return { rows, total, page, pageCount: Math.max(1, Math.ceil(total / PAGE_SIZE)), counts: Object.fromEntries(counts.map((c) => [c.status, c._count._all])) as Partial<Record<DeliveryStatus, number>> };
  });
}

/** Re-queues a failed (or skipped) delivery now, with a few more attempts. */
export async function retryDelivery(ctx: TenantContext, deliveryId: string, meta: RequestMeta) {
  requirePermission(ctx, "agency:settings");
  await withTenant(ctx.agencyId, async (tx) => {
    const d = await tx.notificationDelivery.findFirst({ where: { id: deliveryId, agencyId: ctx.agencyId } });
    if (!d) throw new AppError("Delivery not found.", "NOT_FOUND");
    if (d.status !== "FAILED" && d.status !== "SKIPPED") throw new AppError("Only failed or skipped deliveries can be retried.", "NOT_RETRYABLE");
    await tx.notificationDelivery.update({
      where: { id: d.id },
      data: { status: "QUEUED", nextAttemptAt: new Date(), completedAt: null, maxAttempts: Math.min(10, d.attempts + 3), lockedBy: null, lockedUntil: null },
    });
    await recordAudit({ action: "notifications.delivery_retried", entityType: "NotificationDelivery", entityId: d.id, agencyId: ctx.agencyId, actorUserId: ctx.userId, metadata: { channel: d.channel, type: d.type, previousStatus: d.status }, ...meta }, tx);
  });
}

export async function cancelDelivery(ctx: TenantContext, deliveryId: string, meta: RequestMeta) {
  requirePermission(ctx, "agency:settings");
  await withTenant(ctx.agencyId, async (tx) => {
    const { count } = await tx.notificationDelivery.updateMany({
      where: { id: deliveryId, agencyId: ctx.agencyId, status: "QUEUED" },
      data: { status: "CANCELLED", completedAt: new Date(), lastErrorCode: "cancelled", lastError: "Cancelled by an administrator" },
    });
    if (!count) throw new AppError("Only queued deliveries can be cancelled.", "NOT_CANCELLABLE");
    await recordAudit({ action: "notifications.delivery_cancelled", entityType: "NotificationDelivery", entityId: deliveryId, agencyId: ctx.agencyId, actorUserId: ctx.userId, ...meta }, tx);
  });
}

/** Consent and opt-out records for messaging channels (admins). */
export async function listMessagingConsents(ctx: TenantContext, page = 1) {
  requirePermission(ctx, "agency:settings");
  const where: Prisma.ConsentRecordWhereInput = { agencyId: ctx.agencyId, type: { in: ["WHATSAPP", "EMAIL"] } };
  return withTenant(ctx.agencyId, async (tx) => {
    const total = await tx.consentRecord.count({ where });
    const rows = await tx.consentRecord.findMany({
      where,
      orderBy: [{ updatedAt: "desc" }],
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
      select: { id: true, type: true, status: true, source: true, grantedAt: true, withdrawnAt: true, notes: true, student: { select: { id: true, fullName: true } }, lead: { select: { id: true, fullName: true } } },
    });
    return { rows, total, page, pageCount: Math.max(1, Math.ceil(total / PAGE_SIZE)) };
  });
}

// -----------------------------------------------------------------------------
// WhatsApp history of one client (whatsapp:use + the record must be visible)
// -----------------------------------------------------------------------------

export async function listClientWhatsAppMessages(ctx: TenantContext, target: { studentId?: string; leadId?: string }) {
  if (!can(ctx, "whatsapp:use")) return null;
  return withTenant(ctx.agencyId, async (tx) => {
    const record = target.studentId ? await loadScopedStudent(tx, ctx, target.studentId) : await loadScopedLead(tx, ctx, target.leadId!, { includeArchived: true });
    const or: Prisma.WhatsAppMessageWhereInput[] = [target.studentId ? { studentId: target.studentId } : { leadId: target.leadId }];
    if (record.phoneE164) or.push({ phoneE164: record.phoneE164 });
    return tx.whatsAppMessage.findMany({
      where: { agencyId: ctx.agencyId, OR: or },
      orderBy: { createdAt: "desc" },
      take: 100,
      select: { id: true, direction: true, body: true, templateName: true, status: true, errorTitle: true, createdAt: true },
    });
  });
}
