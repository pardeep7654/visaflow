import "server-only";
import { NOTIFICATION_TYPES, type ClientNotificationType, type MemberNotificationType } from "@/lib/notifications/constants";
import type { Tx } from "@/server/db/scoped";
import type { ConsentType, NotificationCategory, NotificationChannel } from "@/generated/prisma/enums";
import type { Prisma } from "@/generated/prisma/client";

/*
 * Enqueue API (the "outbox"). Called INSIDE business transactions: it only
 * inserts NotificationDelivery rows (unique per agency + channel + dedupe
 * key, so repeating an event never duplicates a message). Delivery happens
 * later in the worker, so a slow or failing provider never blocks — or rolls
 * back — the business change. Preferences, consent and channel switches are
 * checked here (to avoid queuing pointless work) and again at send time.
 */

export const DEFAULT_SETTINGS = {
  inAppEnabled: true,
  emailEnabled: true,
  whatsappEnabled: false,
  clientEmailEnabled: false,
  clientWhatsappEnabled: false,
  emailFromName: null as string | null,
  emailReplyTo: null as string | null,
  taskDueLeadMinutes: 120,
  followUpLeadMinutes: 60,
  documentExpiryDays: [30, 7],
  applicationDeadlineDays: [14, 3],
  missingDocumentIntervalDays: 7,
};

export type NotificationSettings = typeof DEFAULT_SETTINGS;

export async function loadNotificationSettings(tx: Tx, agencyId: string): Promise<NotificationSettings> {
  const row = await tx.agencyNotificationSettings.findUnique({ where: { agencyId } });
  return row ? { ...DEFAULT_SETTINGS, ...row } : DEFAULT_SETTINGS;
}

export const DEFAULT_PREFERENCE = { inApp: true, email: true, whatsapp: false, reminderFrequency: "ONCE" as const };

export async function memberPreference(tx: Tx, agencyId: string, membershipId: string, category: NotificationCategory) {
  const row = await tx.notificationPreference.findUnique({ where: { agencyId_membershipId_category: { agencyId, membershipId, category } } });
  return row ?? DEFAULT_PREFERENCE;
}

/** Channels a member should get for a category, given agency switches and their preferences. */
export async function memberChannels(tx: Tx, agencyId: string, membershipId: string, category: NotificationCategory, settings: NotificationSettings): Promise<NotificationChannel[]> {
  const pref = await memberPreference(tx, agencyId, membershipId, category);
  const channels: NotificationChannel[] = [];
  if (settings.inAppEnabled && pref.inApp) channels.push("IN_APP");
  if (settings.emailEnabled && pref.email) channels.push("EMAIL");
  if (settings.whatsappEnabled && pref.whatsapp) channels.push("WHATSAPP");
  return channels;
}

type ClientTarget = { studentId: string; leadId?: undefined } | { leadId: string; studentId?: undefined };

/** True when the client has a GRANTED consent of this type on record. */
export async function hasClientConsent(tx: Tx, agencyId: string, target: ClientTarget, type: ConsentType): Promise<boolean> {
  const where: Prisma.ConsentRecordWhereInput = { agencyId, type, status: "GRANTED", ...(target.studentId ? { studentId: target.studentId } : { leadId: target.leadId }) };
  return (await tx.consentRecord.count({ where })) > 0;
}

export async function clientChannels(tx: Tx, agencyId: string, type: ClientNotificationType, target: ClientTarget, settings: NotificationSettings): Promise<NotificationChannel[]> {
  const channels: NotificationChannel[] = [];
  if (settings.clientEmailEnabled && (await hasClientConsent(tx, agencyId, target, "EMAIL"))) channels.push("EMAIL");
  if (NOTIFICATION_TYPES[type].purpose && settings.whatsappEnabled && settings.clientWhatsappEnabled && (await hasClientConsent(tx, agencyId, target, "WHATSAPP"))) channels.push("WHATSAPP");
  return channels;
}

function json(payload: Record<string, unknown>): Prisma.InputJsonValue {
  // Payloads are plain data only (strings, numbers, booleans, arrays).
  return JSON.parse(JSON.stringify(payload)) as Prisma.InputJsonValue;
}

/** Notify team members. The actor (excludeMembershipId) isn't notified of their own action. */
export async function notifyMembers(
  tx: Tx,
  input: { agencyId: string; type: MemberNotificationType; membershipIds: (string | null | undefined)[]; payload: Record<string, unknown>; dedupeKey: string; excludeMembershipId?: string | null },
): Promise<number> {
  const { category } = NOTIFICATION_TYPES[input.type];
  const settings = await loadNotificationSettings(tx, input.agencyId);
  const recipients = [...new Set(input.membershipIds.filter((m): m is string => !!m && m !== input.excludeMembershipId))];
  const rows: Prisma.NotificationDeliveryCreateManyInput[] = [];
  for (const membershipId of recipients) {
    const member = await tx.membership.findFirst({ where: { id: membershipId, agencyId: input.agencyId, status: "ACTIVE" }, select: { id: true } });
    if (!member) continue;
    for (const channel of await memberChannels(tx, input.agencyId, membershipId, category, settings)) {
      rows.push({ agencyId: input.agencyId, channel, category, type: input.type, dedupeKey: `${input.dedupeKey}:m:${membershipId}`, recipientKind: "MEMBER", membershipId, payload: json(input.payload) });
    }
  }
  if (!rows.length) return 0;
  const { count } = await tx.notificationDelivery.createMany({ data: rows, skipDuplicates: true });
  return count;
}

/** Notify a client (lead or student): only on channels the agency enabled AND the client consented to. */
export async function notifyClient(
  tx: Tx,
  input: { agencyId: string; type: ClientNotificationType; target: ClientTarget; payload: Record<string, unknown>; dedupeKey: string },
): Promise<number> {
  const { category } = NOTIFICATION_TYPES[input.type];
  const settings = await loadNotificationSettings(tx, input.agencyId);
  const channels = await clientChannels(tx, input.agencyId, input.type, input.target, settings);
  if (!channels.length) return 0;
  const who = input.target.studentId ?? input.target.leadId;
  const { count } = await tx.notificationDelivery.createMany({
    data: channels.map((channel) => ({
      agencyId: input.agencyId,
      channel,
      category,
      type: input.type,
      dedupeKey: `${input.dedupeKey}:c:${who}`,
      recipientKind: "CLIENT" as const,
      studentId: input.target.studentId ?? null,
      leadId: input.target.leadId ?? null,
      payload: json(input.payload),
    })),
    skipDuplicates: true,
  });
  return count;
}

/** Display name of the acting user (for "X assigned you…"). */
export async function actorName(tx: Tx, userId: string): Promise<string> {
  return (await tx.user.findUnique({ where: { id: userId }, select: { name: true } }))?.name ?? "A colleague";
}

/** Application statuses clients are told about. */
export const CLIENT_VISIBLE_APPLICATION_STATUSES = ["SUBMITTED", "OFFER_RECEIVED", "VISA_FILED", "APPROVED", "REFUSED", "WITHDRAWN"] as const;
