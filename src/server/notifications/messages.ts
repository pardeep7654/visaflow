import "server-only";
import { APPLICATION_STATUS_LABELS } from "@/lib/applications/constants";
import { formatInr, toPaise } from "@/lib/finance/money";
import type { ClientNotificationType, MemberNotificationType } from "@/lib/notifications/constants";
import type { ApplicationStatus } from "@/generated/prisma/enums";

/*
 * Message content for every notification type. Payload values are plain data
 * captured when the event happened; everything rendered into HTML goes
 * through escapeHtml in the email layout, and WhatsApp parameters are
 * sanitised by the provider.
 */

type P = Record<string, unknown>;
const s = (v: unknown, fallback = "") => (typeof v === "string" && v ? v : typeof v === "number" ? String(v) : fallback);

const dateFmt = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });
const dateTimeFmt = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });
const timeFmt = new Intl.DateTimeFormat("en-IN", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });
/** Dates in payloads are ISO strings; DATE columns are "YYYY-MM-DD" (shown as calendar dates). */
export const fmtDate = (v: unknown) => (s(v) ? dateFmt.format(new Date(s(v).length === 10 ? `${s(v)}T12:00:00+05:30` : s(v))) : "");
export const fmtDateTime = (v: unknown) => (s(v) ? dateTimeFmt.format(new Date(s(v))) : "");
const statusLabel = (v: unknown) => APPLICATION_STATUS_LABELS[s(v) as ApplicationStatus] ?? s(v);
const days = (v: unknown) => (Number(v) === 0 ? "today" : Number(v) === 1 ? "tomorrow" : `in ${Number(v)} days`);

export type MemberMessage = { title: string; body: string; link: string | null; subject: string; actionLabel: string };

export function renderMemberMessage(type: MemberNotificationType, p: P, agencyName: string): MemberMessage {
  switch (type) {
    case "member.welcome":
      return { title: `Welcome to ${agencyName} on VisaFlow`, body: "Your workspace is ready. Start by adding your first lead or inviting your team.", link: "/dashboard", subject: `Welcome to VisaFlow — ${agencyName} is ready`, actionLabel: "Open your dashboard" };
    case "task.assigned":
      return {
        title: `New task: ${s(p.title)}`,
        body: `${s(p.assignedBy, "A colleague")} assigned you a task${p.dueAt ? `, due ${fmtDateTime(p.dueAt)}` : ""}.`,
        link: "/tasks",
        subject: `New task: ${s(p.title)}`,
        actionLabel: "View your tasks",
      };
    case "task.due":
      return { title: `Task due ${fmtDateTime(p.dueAt)}: ${s(p.title)}`, body: "This task is due soon.", link: "/follow-ups", subject: `Due soon: ${s(p.title)}`, actionLabel: "Open my work" };
    case "task.overdue":
      return { title: `Overdue task: ${s(p.title)}`, body: `It was due ${fmtDateTime(p.dueAt)}.`, link: "/follow-ups", subject: `Overdue: ${s(p.title)}`, actionLabel: "Open my work" };
    case "follow_up.due":
      return {
        title: `Follow-up at ${fmtDateTime(p.scheduledAt)}: ${s(p.name)}`,
        body: `${s(p.kind, "Follow-up")} with ${s(p.name)} is coming up.`,
        link: s(p.link) || "/follow-ups",
        subject: `Upcoming follow-up with ${s(p.name)}`,
        actionLabel: "Open the record",
      };
    case "automation.alert":
      return { title: s(p.title, "Automation"), body: s(p.message), link: p.link ? s(p.link) : null, subject: s(p.title, "Automation alert"), actionLabel: "Open the record" };
    case "lead.assigned":
      return { title: `New lead assigned: ${s(p.name)}`, body: `${s(p.assignedBy, "A colleague")} assigned this lead to you.`, link: `/leads/${s(p.leadId)}`, subject: `New lead: ${s(p.name)}`, actionLabel: "Open the lead" };
    case "application.status_changed":
      return {
        title: `${s(p.referenceNo)} moved to ${statusLabel(p.to)}`,
        body: `${s(p.studentName)}'s application moved from ${statusLabel(p.from)} to ${statusLabel(p.to)}${p.changedBy ? ` (by ${s(p.changedBy)})` : ""}.`,
        link: `/applications/${s(p.applicationId)}`,
        subject: `${s(p.studentName)}: application ${statusLabel(p.to)}`,
        actionLabel: "Open the application",
      };
    case "application.deadline":
      return {
        title: `Deadline ${days(p.daysLeft)}: ${s(p.referenceNo)}`,
        body: `${s(p.studentName)}'s application deadline is ${fmtDate(p.deadline)}.`,
        link: `/applications/${s(p.applicationId)}`,
        subject: `Application deadline ${days(p.daysLeft)} — ${s(p.studentName)}`,
        actionLabel: "Open the application",
      };
    case "document.rejected":
      return {
        title: `Document rejected: ${s(p.title)}`,
        body: `${s(p.studentName)} — ${s(p.reason)}`,
        link: `/students/${s(p.studentId)}?tab=documents`,
        subject: `Document rejected for ${s(p.studentName)}`,
        actionLabel: "Open documents",
      };
    case "document.expiring":
      return {
        title: `${s(p.title)} expires ${days(p.daysLeft)}`,
        body: `${s(p.studentName)}'s ${s(p.title)} expires on ${fmtDate(p.expiryDate)}.`,
        link: `/students/${s(p.studentId)}?tab=documents`,
        subject: `Expiring ${days(p.daysLeft)}: ${s(p.studentName)}'s ${s(p.title)}`,
        actionLabel: "Open documents",
      };
  }
}

export type ClientMessage = { subject: string; heading: string; paragraphs: string[]; variables: Record<string, string> };

/** Client-facing content: the email version and the WhatsApp template variables. */
export function renderClientMessage(type: ClientNotificationType, p: P, names: { agencyName: string; clientName: string }): ClientMessage {
  const base = { client_name: names.clientName, agency_name: names.agencyName };
  const sign = `— ${names.agencyName}`;
  switch (type) {
    case "client.welcome":
      return {
        subject: `Welcome to ${names.agencyName}`,
        heading: `Welcome, ${names.clientName}`,
        paragraphs: [`Thank you for choosing ${names.agencyName}. Your counsellor will guide you through every step of your application.`, sign],
        variables: base,
      };
    case "client.follow_up_reminder":
      return {
        subject: `Reminder: your appointment on ${fmtDate(p.scheduledAt)}`,
        heading: "Appointment reminder",
        paragraphs: [`Dear ${names.clientName}, this is a reminder of your appointment with ${names.agencyName} on ${fmtDate(p.scheduledAt)} at ${timeFmt.format(new Date(s(p.scheduledAt)))}.`, sign],
        variables: { ...base, date: fmtDate(p.scheduledAt), time: timeFmt.format(new Date(s(p.scheduledAt))) },
      };
    case "client.application_status":
      return {
        subject: `Update on your application ${s(p.referenceNo)}`,
        heading: "Application update",
        paragraphs: [`Dear ${names.clientName}, your application ${s(p.referenceNo)}${p.country ? ` (${s(p.country)})` : ""} is now: ${statusLabel(p.to)}.`, "Your counsellor will contact you about the next steps.", sign],
        variables: { ...base, reference: s(p.referenceNo), status: statusLabel(p.to), country: s(p.country) },
      };
    case "client.application_deadline":
      return {
        subject: `Deadline ${days(p.daysLeft)} for ${s(p.referenceNo)}`,
        heading: "Upcoming deadline",
        paragraphs: [`Dear ${names.clientName}, the deadline for your application ${s(p.referenceNo)} is ${fmtDate(p.deadline)}. Please make sure everything we asked for has been shared.`, sign],
        variables: { ...base, reference: s(p.referenceNo), date: fmtDate(p.deadline), days_left: String(Number(p.daysLeft)) },
      };
    case "client.documents_missing": {
      const docs = Array.isArray(p.documents) ? (p.documents as unknown[]).map((d) => s(d)).filter(Boolean) : [];
      return {
        subject: `Documents needed for ${s(p.referenceNo)}`,
        heading: "Documents still needed",
        paragraphs: [`Dear ${names.clientName}, we still need the following for your application ${s(p.referenceNo)}: ${docs.join(", ")}.`, "Please share them with your counsellor at the earliest.", sign],
        variables: { ...base, reference: s(p.referenceNo), count: String(docs.length), documents: docs.join(", ") },
      };
    }
    case "client.document_expiry":
      return {
        subject: `Your ${s(p.title)} expires ${days(p.daysLeft)}`,
        heading: "Document expiring",
        paragraphs: [`Dear ${names.clientName}, our records show your ${s(p.title)} expires on ${fmtDate(p.expiryDate)}. Please arrange a renewal if needed and share the new copy with us.`, sign],
        variables: { ...base, document: s(p.title), date: fmtDate(p.expiryDate), days_left: String(Number(p.daysLeft)) },
      };
    case "client.invoice_issued":
      return {
        subject: `Invoice ${s(p.number)} from ${names.agencyName}`,
        heading: "Invoice issued",
        paragraphs: [`Dear ${names.clientName}, invoice ${s(p.number)} for ${formatInr(toPaise(s(p.total, "0")))} has been issued${p.dueDate ? `, due on ${fmtDate(p.dueDate)}` : ""}.`, "Please contact us for a copy or payment details.", sign],
        variables: { ...base, invoice_number: s(p.number), amount: formatInr(toPaise(s(p.total, "0"))), due_date: fmtDate(p.dueDate) },
      };
    case "client.payment_received":
      return {
        subject: `Payment received — receipt ${s(p.receiptNumber)}`,
        heading: "Thank you for your payment",
        paragraphs: [`Dear ${names.clientName}, we have received ${formatInr(toPaise(s(p.amount, "0")))} (receipt ${s(p.receiptNumber)}).`, sign],
        variables: { ...base, receipt_number: s(p.receiptNumber), amount: formatInr(toPaise(s(p.amount, "0"))) },
      };
  }
}
