import "server-only";
import { randomUUID } from "node:crypto";
import { env } from "@/lib/env";
import { logger } from "@/lib/logger";
import { backoffMs, isNotificationType, LEASE_MS, maskAddress, NOTIFICATION_TYPES, type ClientNotificationType, type MemberNotificationType } from "@/lib/notifications/constants";
import { normalizePhone } from "@/lib/phone";
import { decryptPii } from "@/lib/security/pii-crypto";
import { withSystem, withTenant, type Tx } from "@/server/db/scoped";
import { notificationEmail } from "@/server/services/email/templates";
import { sendEmailWithResult, type EmailSendResult } from "@/server/services/email/email.service";
import { renderClientMessage, renderMemberMessage } from "./messages";
import { hasClientConsent, loadNotificationSettings, memberChannels } from "./notify";
import { buildTemplateParameters, sendTemplateMessage, type ProviderResult } from "./whatsapp-api";
import { whatsappTokenAad } from "./whatsapp-config";
import type { NotificationDelivery, WhatsAppPurpose } from "@/generated/prisma/client";

/*
 * Background delivery worker (CROSS-TENANT: claims rows in RLS system mode,
 * then does all per-delivery work in the delivery's own tenant transaction).
 * Allow-listed in tests/integration/security-review.test.ts. Never import
 * from Server Actions or pages: run via scripts/notification-worker.ts or
 * /api/cron/notifications.
 */

export type WorkerDeps = {
  fetchImpl?: typeof fetch;
  sendEmail?: typeof sendEmailWithResult;
  now?: () => Date;
  /** Tests only: override the WHATSAPP_SEND_ENABLED platform switch. */
  whatsappSendEnabled?: boolean;
};

type Claimed = Pick<NotificationDelivery, "id" | "agencyId" | "channel" | "attempts" | "maxAttempts">;

/** Claims due deliveries for this worker (FOR UPDATE SKIP LOCKED: concurrent workers never share a row). */
export async function claimDueDeliveries(workerId: string, limit: number, now: Date): Promise<Claimed[]> {
  return withSystem(async (tx) => {
    // A lease that expired with no attempts left can't be retried: fail it.
    await tx.$executeRaw`
      UPDATE "NotificationDelivery" SET "status" = 'FAILED', "completedAt" = ${now}, "lockedUntil" = NULL, "lockedBy" = NULL,
        "lastErrorCode" = 'lease_expired', "lastError" = 'Worker stopped while sending; no attempts left'
      WHERE "status" = 'PROCESSING' AND "lockedUntil" < ${now} AND "attempts" >= "maxAttempts"`;
    return tx.$queryRaw<Claimed[]>`
      UPDATE "NotificationDelivery" d
         SET "status" = 'PROCESSING', "lockedUntil" = ${new Date(now.getTime() + LEASE_MS)}, "lockedBy" = ${workerId},
             "attempts" = d."attempts" + 1, "updatedAt" = ${now}
       WHERE d."id" IN (
         SELECT "id" FROM "NotificationDelivery"
          WHERE (("status" = 'QUEUED' AND "nextAttemptAt" <= ${now}) OR ("status" = 'PROCESSING' AND "lockedUntil" < ${now}))
            AND "attempts" < "maxAttempts"
          ORDER BY "nextAttemptAt"
          LIMIT ${limit}
          FOR UPDATE SKIP LOCKED)
      RETURNING d."id", d."agencyId", d."channel", d."attempts", d."maxAttempts"`;
  });
}

type Prepared =
  | { kind: "skip"; code: string; reason: string }
  | { kind: "in_app"; title: string; body: string; link: string | null; membershipId: string }
  | { kind: "email"; to: string; message: ReturnType<typeof notificationEmail>; fromName: string | null; replyTo: string | null }
  | {
      kind: "whatsapp";
      to: string;
      phoneNumberId: string;
      accessToken: string;
      templateName: string;
      language: string;
      params: string[];
      preview: string;
      leadId: string | null;
      studentId: string | null;
    };

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);
const day = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);

/** Reminders re-validate their record at send time: rescheduled, completed or deleted → skipped. */
async function stillRelevant(tx: Tx, d: NotificationDelivery): Promise<boolean> {
  const p = d.payload as Record<string, unknown>;
  switch (d.type) {
    case "task.assigned":
    case "task.due":
    case "task.overdue": {
      const t = await tx.task.findFirst({ where: { id: String(p.taskId), agencyId: d.agencyId } });
      if (!t || (t.status !== "OPEN" && t.status !== "IN_PROGRESS")) return false;
      if (d.membershipId && t.assignedMembershipId !== d.membershipId) return false;
      return d.type === "task.assigned" || iso(t.dueAt) === p.dueAt;
    }
    case "follow_up.due":
    case "client.follow_up_reminder": {
      const f = await tx.followUp.findFirst({ where: { id: String(p.followUpId), agencyId: d.agencyId } });
      return !!f && f.status === "PENDING" && iso(f.scheduledAt) === p.scheduledAt;
    }
    case "document.expiring":
    case "client.document_expiry": {
      const doc = await tx.document.findFirst({ where: { id: String(p.documentId), agencyId: d.agencyId, deletedAt: null } });
      return !!doc && day(doc.expiryDate) === p.expiryDate;
    }
    case "application.deadline":
    case "client.application_deadline": {
      const app = await tx.application.findFirst({ where: { id: String(p.applicationId), agencyId: d.agencyId, deletedAt: null } });
      return !!app && ["DRAFT", "DOCUMENTS_PENDING", "READY_TO_SUBMIT"].includes(app.status) && day(app.deadline) === p.deadline;
    }
    case "client.documents_missing": {
      const app = await tx.application.findFirst({ where: { id: String(p.applicationId), agencyId: d.agencyId, deletedAt: null } });
      if (!app || !["DRAFT", "DOCUMENTS_PENDING"].includes(app.status)) return false;
      const missing = await tx.applicationChecklistItem.count({
        where: { agencyId: d.agencyId, applicationId: app.id, required: true, waivedAt: null, OR: [{ documentId: null }, { document: { OR: [{ deletedAt: { not: null } }, { currentVersion: 0 }, { status: "REJECTED" }] } }] },
      });
      return missing > 0;
    }
    default:
      return true;
  }
}

async function prepare(tx: Tx, d: NotificationDelivery): Promise<Prepared> {
  if (!isNotificationType(d.type)) return { kind: "skip", code: "unknown_type", reason: `Unknown notification type ${d.type}` };
  const settings = await loadNotificationSettings(tx, d.agencyId);
  const agency = await tx.agency.findUniqueOrThrow({ where: { id: d.agencyId }, select: { name: true, slug: true } });
  if (!(await stillRelevant(tx, d))) return { kind: "skip", code: "not_applicable", reason: "The record changed or was completed; reminder no longer applies" };
  const payload = d.payload as Record<string, unknown>;

  if (d.recipientKind === "MEMBER") {
    const member = await tx.membership.findFirst({ where: { id: d.membershipId!, agencyId: d.agencyId, status: "ACTIVE" }, include: { user: { select: { name: true, email: true, phone: true, status: true } } } });
    if (!member || member.user.status !== "ACTIVE") return { kind: "skip", code: "member_inactive", reason: "The team member is no longer active" };
    const channels = await memberChannels(tx, d.agencyId, member.id, d.category, settings);
    if (!channels.includes(d.channel)) return { kind: "skip", code: "preference_off", reason: "Turned off in the member's or the agency's notification settings" };
    const msg = renderMemberMessage(d.type as MemberNotificationType, payload, agency.name);
    if (d.channel === "IN_APP") return { kind: "in_app", title: msg.title, body: msg.body, link: msg.link, membershipId: member.id };
    if (d.channel === "EMAIL") {
      const url = msg.link ? `${env().APP_URL}/${agency.slug}${msg.link}` : `${env().APP_URL}/${agency.slug}/dashboard`;
      return {
        kind: "email",
        to: member.user.email,
        message: notificationEmail({ template: `notify.${d.type}`, subject: msg.subject, heading: msg.title, paragraphs: [`Hi ${member.user.name},`, msg.body], action: { label: msg.actionLabel, url }, brand: agency.name, footer: `${agency.name} on VisaFlow · Manage notification preferences in VisaFlow.` }),
        fromName: settings.emailFromName ?? agency.name,
        replyTo: settings.emailReplyTo,
      };
    }
    const phone = member.user.phone ? normalizePhone(member.user.phone, "IN")?.e164 : null;
    if (!phone) return { kind: "skip", code: "no_phone", reason: "The member has no valid phone number" };
    return whatsappPrepared(tx, d, "STAFF_ALERT", phone, { member_name: member.user.name, agency_name: agency.name, title: msg.title, details: msg.body }, msg.title, { leadId: null, studentId: null });
  }

  // CLIENT
  const target = d.studentId ? { studentId: d.studentId } : { leadId: d.leadId! };
  const client = d.studentId
    ? await tx.student.findFirst({ where: { id: d.studentId, agencyId: d.agencyId }, select: { fullName: true, email: true, phoneE164: true } })
    : await tx.lead.findFirst({ where: { id: d.leadId!, agencyId: d.agencyId, archivedAt: null }, select: { fullName: true, email: true, phoneE164: true } });
  if (!client) return { kind: "skip", code: "client_missing", reason: "The client record no longer exists" };
  const consentType = d.channel === "EMAIL" ? "EMAIL" : "WHATSAPP";
  const switchOn = d.channel === "EMAIL" ? settings.clientEmailEnabled : settings.whatsappEnabled && settings.clientWhatsappEnabled;
  if (!switchOn) return { kind: "skip", code: "channel_disabled", reason: "Client messages on this channel are turned off for the agency" };
  if (!(await hasClientConsent(tx, d.agencyId, target, consentType))) return { kind: "skip", code: "no_consent", reason: `The client has no active ${consentType} consent` };
  const msg = renderClientMessage(d.type as ClientNotificationType, payload, { agencyName: agency.name, clientName: client.fullName });
  if (d.channel === "EMAIL") {
    if (!client.email) return { kind: "skip", code: "no_email", reason: "The client has no email address" };
    return {
      kind: "email",
      to: client.email,
      message: notificationEmail({ template: `notify.${d.type}`, subject: msg.subject, heading: msg.heading, paragraphs: msg.paragraphs, brand: agency.name, footer: `Sent by ${agency.name}. To stop these emails, reply and let your counsellor know.` }),
      fromName: settings.emailFromName ?? agency.name,
      replyTo: settings.emailReplyTo,
    };
  }
  if (!client.phoneE164) return { kind: "skip", code: "no_phone", reason: "The client has no valid phone number" };
  const purpose = NOTIFICATION_TYPES[d.type as ClientNotificationType].purpose;
  if (!purpose) return { kind: "skip", code: "no_whatsapp_purpose", reason: "This notification has no WhatsApp template purpose" };
  return whatsappPrepared(tx, d, purpose, client.phoneE164, msg.variables, `${msg.subject}`, { leadId: d.leadId, studentId: d.studentId });
}

async function whatsappPrepared(tx: Tx, d: NotificationDelivery, purpose: WhatsAppPurpose, phone: string, variables: Record<string, string>, preview: string, refs: { leadId: string | null; studentId: string | null }): Promise<Prepared> {
  const config = await tx.whatsAppConfiguration.findUnique({ where: { agencyId: d.agencyId } });
  if (!config?.isEnabled) return { kind: "skip", code: "whatsapp_not_configured", reason: "WhatsApp isn't connected for this agency" };
  const template =
    (await tx.whatsAppTemplate.findFirst({ where: { agencyId: d.agencyId, purpose, isActive: true, language: config.defaultLanguage } })) ??
    (await tx.whatsAppTemplate.findFirst({ where: { agencyId: d.agencyId, purpose, isActive: true }, orderBy: { language: "asc" } }));
  if (!template) return { kind: "skip", code: "no_template", reason: `No approved template is mapped for ${purpose}` };
  const built = buildTemplateParameters(template.parameters, variables);
  if (!built.ok) return { kind: "skip", code: "template_variables", reason: `Template variables unavailable: ${built.missing.join(", ")}` };
  return {
    kind: "whatsapp",
    to: phone,
    phoneNumberId: config.phoneNumberId,
    accessToken: decryptPii(config.accessTokenCiphertext, whatsappTokenAad(d.agencyId)),
    templateName: template.templateName,
    language: template.language,
    params: built.params,
    preview: preview.slice(0, 300),
    ...refs,
  };
}

type Outcome =
  | { kind: "success"; providerMessageId: string | null; sentTo: string | null }
  | { kind: "skip"; code: string; reason: string }
  | { kind: "error"; retryable: boolean; code: string; reason: string };

async function send(p: Prepared, d: Claimed, deps: WorkerDeps): Promise<Outcome> {
  if (p.kind === "skip") return p;
  if (p.kind === "in_app") return { kind: "success", providerMessageId: null, sentTo: null };
  if (p.kind === "email") {
    const res: EmailSendResult = await (deps.sendEmail ?? sendEmailWithResult)(p.to, p.message, { fromName: p.fromName, replyTo: p.replyTo, idempotencyKey: `notify-${d.id}` });
    return res.ok ? { kind: "success", providerMessageId: res.id, sentTo: maskAddress(p.to) } : { kind: "error", retryable: res.retryable, code: res.code, reason: `Email provider error: ${res.code}` };
  }
  // WhatsApp: real sends only when the platform switch is on.
  if (!(deps.whatsappSendEnabled ?? env().WHATSAPP_SEND_ENABLED === "true")) return { kind: "skip", code: "sending_disabled", reason: "WhatsApp sending is disabled on this server (WHATSAPP_SEND_ENABLED)" };
  const res: ProviderResult = await sendTemplateMessage({
    baseUrl: env().WHATSAPP_API_BASE_URL,
    version: env().WHATSAPP_API_VERSION,
    phoneNumberId: p.phoneNumberId,
    accessToken: p.accessToken,
    toE164: p.to,
    templateName: p.templateName,
    language: p.language,
    params: p.params,
    fetchImpl: deps.fetchImpl,
  });
  return res.ok ? { kind: "success", providerMessageId: res.providerMessageId, sentTo: maskAddress(p.to) } : { kind: "error", retryable: res.retryable, code: res.code, reason: res.message };
}

/** Records the outcome — only if this worker still holds the lease. */
async function finalize(d: Claimed, workerId: string, p: Prepared, o: Outcome, durationMs: number, now: Date) {
  await withTenant(d.agencyId, async (tx) => {
    const current = await tx.notificationDelivery.findFirst({ where: { id: d.id, agencyId: d.agencyId, status: "PROCESSING", lockedBy: workerId } });
    if (!current) return; // the lease expired and another worker took over
    const done = { lockedUntil: null, lockedBy: null };
    if (o.kind === "success") {
      if (p.kind === "in_app") {
        await tx.notification.createMany({
          data: [{ agencyId: d.agencyId, membershipId: p.membershipId, category: current.category, type: current.type, title: p.title.slice(0, 200), body: p.body.slice(0, 1000), link: p.link, deliveryId: d.id }],
          skipDuplicates: true,
        });
      }
      if (p.kind === "whatsapp") {
        await tx.whatsAppMessage.create({
          data: { agencyId: d.agencyId, direction: "OUTBOUND", phoneE164: p.to, waMessageId: o.providerMessageId, deliveryId: d.id, leadId: p.leadId, studentId: p.studentId, templateName: p.templateName, body: p.preview, status: "SENT" },
        });
      }
      await tx.notificationDelivery.update({ where: { id: d.id }, data: { ...done, status: "SENT", sentAt: now, completedAt: now, providerMessageId: o.providerMessageId, sentTo: o.sentTo, lastError: null, lastErrorCode: null } });
    } else if (o.kind === "skip") {
      await tx.notificationDelivery.update({ where: { id: d.id }, data: { ...done, status: "SKIPPED", completedAt: now, lastErrorCode: o.code, lastError: o.reason } });
    } else if (o.retryable && current.attempts < current.maxAttempts) {
      await tx.notificationDelivery.update({ where: { id: d.id }, data: { ...done, status: "QUEUED", nextAttemptAt: new Date(now.getTime() + backoffMs(current.attempts)), lastErrorCode: o.code, lastError: o.reason } });
    } else {
      await tx.notificationDelivery.update({ where: { id: d.id }, data: { ...done, status: "FAILED", completedAt: now, lastErrorCode: o.code, lastError: o.reason } });
    }
    await tx.notificationAttempt.create({
      data: {
        agencyId: d.agencyId,
        deliveryId: d.id,
        attempt: current.attempts,
        outcome: o.kind === "success" ? "SUCCESS" : o.kind === "skip" ? "SKIPPED" : o.retryable && current.attempts < current.maxAttempts ? "RETRY" : "FAILED",
        errorCode: o.kind === "success" ? null : o.code,
        error: o.kind === "success" ? null : o.reason.slice(0, 500),
        durationMs,
      },
    });
  });
}

export async function processDelivery(d: Claimed, workerId: string, deps: WorkerDeps = {}): Promise<Outcome["kind"] | "retry"> {
  const started = Date.now();
  let prepared: Prepared;
  try {
    prepared = await withTenant(d.agencyId, async (tx) => {
      const row = await tx.notificationDelivery.findUniqueOrThrow({ where: { id: d.id } });
      return prepare(tx, row);
    });
  } catch (err) {
    logger.error("notification.prepare_failed", err, { deliveryId: d.id, channel: d.channel });
    prepared = { kind: "skip", code: "prepare_error", reason: "Could not prepare this notification" };
    const outcome: Outcome = { kind: "error", retryable: true, code: "prepare_error", reason: "Could not prepare this notification" };
    await finalize(d, workerId, prepared, outcome, Date.now() - started, (deps.now ?? (() => new Date()))());
    return "retry";
  }
  const outcome = await send(prepared, d, deps).catch((err: unknown): Outcome => {
    logger.error("notification.send_failed", err, { deliveryId: d.id, channel: d.channel });
    return { kind: "error", retryable: true, code: "unexpected_error", reason: "Unexpected error while sending" };
  });
  await finalize(d, workerId, prepared, outcome, Date.now() - started, (deps.now ?? (() => new Date()))());
  logger.info("notification.processed", { deliveryId: d.id, channel: d.channel, outcome: outcome.kind, code: outcome.kind === "success" ? undefined : outcome.code });
  return outcome.kind === "error" && outcome.retryable && d.attempts < d.maxAttempts ? "retry" : outcome.kind;
}

/** One worker pass: claim up to `limit` due deliveries and process them. */
export async function runDeliveryBatch(opts: { limit?: number; workerId?: string; deps?: WorkerDeps } = {}) {
  const workerId = opts.workerId ?? `worker-${randomUUID().slice(0, 8)}`;
  const now = (opts.deps?.now ?? (() => new Date()))();
  const claimed = await claimDueDeliveries(workerId, opts.limit ?? 50, now);
  const tally = { claimed: claimed.length, success: 0, skip: 0, error: 0, retry: 0 };
  for (const d of claimed) tally[await processDelivery(d, workerId, opts.deps)] += 1;
  return tally;
}

