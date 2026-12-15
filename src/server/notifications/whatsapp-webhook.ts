import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import { isOptOutMessage } from "@/lib/notifications/constants";
import { logger } from "@/lib/logger";
import { decryptPii } from "@/lib/security/pii-crypto";
import { withSystem, withTenant, type Tx } from "@/server/db/scoped";
import { recordActivity } from "@/server/services/activity.service";
import { recordAudit } from "@/server/services/audit.service";
import { sha256, whatsappSecretAad } from "./whatsapp-config";
import type { DeliveryStatus, WhatsAppMessageStatus } from "@/generated/prisma/enums";

/*
 * WhatsApp Cloud API webhook. CROSS-TENANT only to find the agency from the
 * opaque key in the URL (allow-listed); everything after that runs in the
 * agency's tenant transaction. Every POST must carry a valid
 * X-Hub-Signature-256 (HMAC-SHA256 of the raw body with the Meta app secret).
 */

async function findConfig(webhookKey: string) {
  if (!/^[A-Za-z0-9_-]{32,64}$/.test(webhookKey)) return null;
  return withSystem((tx) => tx.whatsAppConfiguration.findUnique({ where: { webhookKey }, select: { agencyId: true, verifyTokenHash: true, appSecretCiphertext: true, phoneNumberId: true } }));
}

function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** GET handshake: returns the challenge only for the right verify token. */
export async function verifyWebhookSubscription(webhookKey: string, mode: string | null, token: string | null, challenge: string | null): Promise<string | null> {
  if (mode !== "subscribe" || !token || !challenge) return null;
  const config = await findConfig(webhookKey);
  if (!config || !safeEqual(sha256(token), config.verifyTokenHash)) return null;
  await withTenant(config.agencyId, (tx) => tx.whatsAppConfiguration.update({ where: { agencyId: config.agencyId }, data: { webhookVerifiedAt: new Date() } }));
  return challenge;
}

export function signatureValid(rawBody: string, header: string | null, appSecret: string): boolean {
  if (!header?.startsWith("sha256=")) return false;
  const expected = createHmac("sha256", appSecret).update(rawBody, "utf8").digest("hex");
  return safeEqual(header.slice(7), expected);
}

type StatusEvent = { id?: string; status?: string; recipient_id?: string; errors?: { code?: number; title?: string }[] };
type MessageEvent = { id?: string; from?: string; type?: string; text?: { body?: string }; button?: { text?: string } };
type WebhookBody = { object?: string; entry?: { changes?: { field?: string; value?: { metadata?: { phone_number_id?: string }; statuses?: StatusEvent[]; messages?: MessageEvent[] } }[] }[] };

const STATUS_RANK: Record<WhatsAppMessageStatus, number> = { SENT: 1, DELIVERED: 2, READ: 3, FAILED: 4, RECEIVED: 0 };

async function applyStatus(tx: Tx, agencyId: string, ev: StatusEvent) {
  const map: Record<string, WhatsAppMessageStatus> = { sent: "SENT", delivered: "DELIVERED", read: "READ", failed: "FAILED" };
  const status = map[ev.status ?? ""];
  if (!ev.id || !status) return;
  const msg = await tx.whatsAppMessage.findFirst({ where: { agencyId, waMessageId: ev.id } });
  if (!msg || STATUS_RANK[status] <= STATUS_RANK[msg.status]) return; // out-of-order webhooks never downgrade
  const err = ev.errors?.[0];
  await tx.whatsAppMessage.update({ where: { id: msg.id }, data: { status, errorCode: err?.code ? String(err.code) : null, errorTitle: err?.title?.slice(0, 200) ?? null } });
  if (!msg.deliveryId) return;
  const now = new Date();
  const data: { status: DeliveryStatus; deliveredAt?: Date; readAt?: Date; lastErrorCode?: string; lastError?: string } =
    status === "DELIVERED" ? { status: "DELIVERED", deliveredAt: now } : status === "READ" ? { status: "READ", readAt: now } : status === "FAILED" ? { status: "FAILED", lastErrorCode: err?.code ? `meta_${err.code}` : "delivery_failed", lastError: (err?.title ?? "WhatsApp reported delivery failure").slice(0, 300) } : { status: "SENT" };
  await tx.notificationDelivery.updateMany({ where: { id: msg.deliveryId, agencyId }, data });
}

/** Inbound message: stored (once), linked to the client by phone; opt-out keywords withdraw WhatsApp consent. */
async function applyInbound(tx: Tx, agencyId: string, ev: MessageEvent) {
  if (!ev.id || !ev.from || !/^[1-9][0-9]{6,14}$/.test(ev.from)) return;
  const phone = `+${ev.from}`;
  const text = (ev.text?.body ?? ev.button?.text ?? `[${ev.type ?? "message"}]`).slice(0, 2000);
  const student = await tx.student.findFirst({ where: { agencyId, phoneE164: phone }, select: { id: true } });
  const lead = student ? null : await tx.lead.findFirst({ where: { agencyId, phoneE164: phone }, orderBy: { createdAt: "desc" }, select: { id: true } });
  const { count } = await tx.whatsAppMessage.createMany({
    data: [{ agencyId, direction: "INBOUND", phoneE164: phone, waMessageId: ev.id, studentId: student?.id ?? null, leadId: lead?.id ?? null, body: text, status: "RECEIVED" }],
    skipDuplicates: true,
  });
  if (!count || !isOptOutMessage(text)) return; // already processed, or not an opt-out

  const now = new Date();
  const consents = await tx.consentRecord.findMany({
    where: { agencyId, type: "WHATSAPP", status: "GRANTED", OR: [{ student: { phoneE164: phone } }, { lead: { phoneE164: phone } }] },
  });
  for (const c of consents) {
    await tx.consentRecord.update({ where: { id: c.id }, data: { status: "WITHDRAWN", withdrawnAt: now, notes: [c.notes, "Withdrawn: opted out by WhatsApp reply"].filter(Boolean).join("\n") } });
    await recordActivity(tx, { agencyId, leadId: c.leadId, studentId: c.studentId, type: "CONSENT_WITHDRAWN", actorUserId: null, data: { consentType: "WHATSAPP", via: "whatsapp_reply" } });
  }
  // Nothing more goes out on WhatsApp to this number.
  const cancelled = await tx.notificationDelivery.updateMany({
    where: { agencyId, channel: "WHATSAPP", status: "QUEUED", OR: [{ student: { phoneE164: phone } }, { lead: { phoneE164: phone } }] },
    data: { status: "CANCELLED", completedAt: now, lastErrorCode: "opted_out", lastError: "The client opted out of WhatsApp messages" },
  });
  await recordAudit({ action: "notifications.whatsapp_opt_out", entityType: "WhatsAppMessage", agencyId, actorUserId: null, metadata: { consentsWithdrawn: consents.length, deliveriesCancelled: cancelled.count } }, tx);
}

/** Handles a verified POST. Returns the HTTP status to send back. */
export async function handleWebhook(webhookKey: string, rawBody: string, signatureHeader: string | null): Promise<number> {
  const config = await findConfig(webhookKey);
  if (!config) return 404;
  let appSecret: string;
  try {
    appSecret = decryptPii(config.appSecretCiphertext, whatsappSecretAad(config.agencyId));
  } catch {
    logger.error("whatsapp.webhook_secret_unreadable", undefined, { agencyId: config.agencyId });
    return 500;
  }
  if (!signatureValid(rawBody, signatureHeader, appSecret)) return 401;
  let body: WebhookBody;
  try {
    body = JSON.parse(rawBody) as WebhookBody;
  } catch {
    return 400;
  }
  await withTenant(config.agencyId, async (tx) => {
    for (const entry of body.entry ?? []) {
      for (const change of entry.changes ?? []) {
        const value = change.value;
        // Ignore events for a different phone number than the one configured.
        if (!value || (value.metadata?.phone_number_id && value.metadata.phone_number_id !== config.phoneNumberId)) continue;
        for (const st of value.statuses ?? []) await applyStatus(tx, config.agencyId, st);
        for (const msg of value.messages ?? []) await applyInbound(tx, config.agencyId, msg);
      }
    }
    await tx.whatsAppConfiguration.update({ where: { agencyId: config.agencyId }, data: { lastWebhookAt: new Date() } });
  });
  return 200;
}
