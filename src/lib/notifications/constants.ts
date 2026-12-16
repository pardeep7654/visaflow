import type { DeliveryStatus, NotificationCategory, NotificationChannel, WhatsAppPurpose } from "@/generated/prisma/enums";

export const NOTIFICATION_CATEGORIES = ["TASKS", "FOLLOW_UPS", "LEADS", "APPLICATIONS", "DOCUMENTS", "FINANCE", "SYSTEM"] as const satisfies readonly NotificationCategory[];

export const NOTIFICATION_CATEGORY_LABELS: Record<NotificationCategory, string> = {
  TASKS: "Tasks",
  FOLLOW_UPS: "Follow-ups",
  LEADS: "Leads",
  APPLICATIONS: "Applications",
  DOCUMENTS: "Documents",
  FINANCE: "Finance",
  SYSTEM: "Account & system",
};

export const CHANNEL_LABELS: Record<NotificationChannel, string> = { IN_APP: "In-app", EMAIL: "Email", WHATSAPP: "WhatsApp" };

export const DELIVERY_STATUS_LABELS: Record<DeliveryStatus, string> = {
  QUEUED: "Queued",
  PROCESSING: "Sending",
  SENT: "Sent",
  DELIVERED: "Delivered",
  READ: "Read",
  FAILED: "Failed",
  SKIPPED: "Skipped",
  CANCELLED: "Cancelled",
};

export const WHATSAPP_PURPOSES = [
  "FOLLOW_UP_REMINDER",
  "APPLICATION_STATUS",
  "APPLICATION_DEADLINE",
  "DOCUMENT_MISSING",
  "DOCUMENT_EXPIRY",
  "INVOICE_ISSUED",
  "PAYMENT_RECEIVED",
  "STAFF_ALERT",
] as const satisfies readonly WhatsAppPurpose[];

export const WHATSAPP_PURPOSE_LABELS: Record<WhatsAppPurpose, string> = {
  FOLLOW_UP_REMINDER: "Appointment reminder (client)",
  APPLICATION_STATUS: "Application status update (client)",
  APPLICATION_DEADLINE: "Application deadline reminder (client)",
  DOCUMENT_MISSING: "Missing documents reminder (client)",
  DOCUMENT_EXPIRY: "Document expiry reminder (client)",
  INVOICE_ISSUED: "Invoice issued (client)",
  PAYMENT_RECEIVED: "Payment received (client)",
  STAFF_ALERT: "Staff alert (team members)",
};

/** Variables a template mapping may use, in any order, per purpose. */
export const WHATSAPP_VARIABLES: Record<WhatsAppPurpose, readonly string[]> = {
  FOLLOW_UP_REMINDER: ["client_name", "agency_name", "date", "time"],
  APPLICATION_STATUS: ["client_name", "agency_name", "reference", "status", "country"],
  APPLICATION_DEADLINE: ["client_name", "agency_name", "reference", "date", "days_left"],
  DOCUMENT_MISSING: ["client_name", "agency_name", "reference", "count", "documents"],
  DOCUMENT_EXPIRY: ["client_name", "agency_name", "document", "date", "days_left"],
  INVOICE_ISSUED: ["client_name", "agency_name", "invoice_number", "amount", "due_date"],
  PAYMENT_RECEIVED: ["client_name", "agency_name", "receipt_number", "amount"],
  STAFF_ALERT: ["member_name", "agency_name", "title", "details"],
};

/**
 * Every notification type: its category, who it is for, and (for clients)
 * which WhatsApp template purpose it uses. Staff notifications can go to
 * in-app, email and — if the member opted in — WhatsApp (STAFF_ALERT).
 */
export const NOTIFICATION_TYPES = {
  // Team members
  "member.welcome": { category: "SYSTEM", audience: "MEMBER" },
  "task.assigned": { category: "TASKS", audience: "MEMBER" },
  "task.due": { category: "TASKS", audience: "MEMBER" },
  "task.overdue": { category: "TASKS", audience: "MEMBER" },
  "follow_up.due": { category: "FOLLOW_UPS", audience: "MEMBER" },
  "lead.assigned": { category: "LEADS", audience: "MEMBER" },
  "application.status_changed": { category: "APPLICATIONS", audience: "MEMBER" },
  "application.deadline": { category: "APPLICATIONS", audience: "MEMBER" },
  "document.rejected": { category: "DOCUMENTS", audience: "MEMBER" },
  "document.expiring": { category: "DOCUMENTS", audience: "MEMBER" },
  "automation.alert": { category: "SYSTEM", audience: "MEMBER" },
  // Clients (leads / students) — need agency client switches AND the client's consent
  "client.welcome": { category: "SYSTEM", audience: "CLIENT", purpose: null },
  "client.follow_up_reminder": { category: "FOLLOW_UPS", audience: "CLIENT", purpose: "FOLLOW_UP_REMINDER" },
  "client.application_status": { category: "APPLICATIONS", audience: "CLIENT", purpose: "APPLICATION_STATUS" },
  "client.application_deadline": { category: "APPLICATIONS", audience: "CLIENT", purpose: "APPLICATION_DEADLINE" },
  "client.documents_missing": { category: "DOCUMENTS", audience: "CLIENT", purpose: "DOCUMENT_MISSING" },
  "client.document_expiry": { category: "DOCUMENTS", audience: "CLIENT", purpose: "DOCUMENT_EXPIRY" },
  "client.invoice_issued": { category: "FINANCE", audience: "CLIENT", purpose: "INVOICE_ISSUED" },
  "client.payment_received": { category: "FINANCE", audience: "CLIENT", purpose: "PAYMENT_RECEIVED" },
} as const satisfies Record<string, { category: NotificationCategory; audience: "MEMBER" | "CLIENT"; purpose?: WhatsAppPurpose | null }>;

export type NotificationType = keyof typeof NOTIFICATION_TYPES;
export type MemberNotificationType = { [K in NotificationType]: (typeof NOTIFICATION_TYPES)[K]["audience"] extends "MEMBER" ? K : never }[NotificationType];
export type ClientNotificationType = Exclude<NotificationType, MemberNotificationType>;

export function isNotificationType(v: string): v is NotificationType {
  return Object.hasOwn(NOTIFICATION_TYPES, v);
}

/** Retry policy: exponential backoff from 30 s, capped at 6 h, ±20 % jitter. */
export const RETRY_BASE_MS = 30_000;
export const RETRY_CAP_MS = 6 * 60 * 60 * 1000;
export const DEFAULT_MAX_ATTEMPTS = 5;
export const LEASE_MS = 5 * 60 * 1000;

export function backoffMs(attempt: number, random = Math.random()): number {
  const base = Math.min(RETRY_CAP_MS, RETRY_BASE_MS * 2 ** Math.max(0, attempt - 1));
  return Math.round(base * (0.8 + 0.4 * random));
}

/** Masks an email or phone for logs: a••••@agency.in / +91•••••••345. */
export function maskAddress(value: string): string {
  if (value.includes("@")) {
    const [user = "", domain = ""] = value.split("@");
    return `${user.slice(0, 1)}••••@${domain}`;
  }
  return `${value.slice(0, 3)}${"•".repeat(Math.max(0, value.length - 6))}${value.slice(-3)}`;
}

/** Inbound WhatsApp texts that mean "stop messaging me" (case-insensitive, whole message). */
export const OPT_OUT_KEYWORDS = ["stop", "stop all", "unsubscribe", "opt out", "optout", "cancel", "end", "quit", "band karo", "band"];

export function isOptOutMessage(text: string): boolean {
  return OPT_OUT_KEYWORDS.includes(text.trim().toLowerCase().replace(/[.!]+$/, ""));
}
