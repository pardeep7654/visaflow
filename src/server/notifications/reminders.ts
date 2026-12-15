import "server-only";
import { logger } from "@/lib/logger";
import { withSystem, withTenant, type Tx } from "@/server/db/scoped";
import { loadNotificationSettings, memberPreference, notifyClient, notifyMembers } from "./notify";

/*
 * Reminder scanner (Asia/Kolkata). Idempotent: every reminder has a dedupe
 * key built from the record id + its due date/time (+ the threshold or day),
 * so running the scan every few minutes never duplicates a reminder, and a
 * rescheduled record gets a fresh reminder. The worker re-checks every
 * reminder at send time (completed / cancelled / deleted → skipped).
 *
 * CROSS-TENANT only for listing active agencies (allow-listed); each agency is
 * scanned inside its own tenant transaction.
 */

const IST_OFFSET_MS = 5.5 * 3_600_000;
const DAY_MS = 86_400_000;

/** Calendar date in India for an instant: "2026-12-15". */
export function istDate(at: Date): string {
  return new Date(at.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
}

/** Whole days from IST date `from` to `to` (both YYYY-MM-DD). */
export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);
}

/** The reminder threshold a record falls in: the smallest configured day count ≥ days left. */
export function thresholdFor(daysLeft: number, thresholds: readonly number[]): number | null {
  const fitting = thresholds.filter((t) => t >= daysLeft).sort((a, b) => a - b);
  return daysLeft >= 0 && fitting.length ? fitting[0]! : null;
}

const dateOnly = (d: string) => new Date(`${d}T00:00:00Z`);

export type ScanTally = { tasksDue: number; tasksOverdue: number; followUps: number; documentExpiry: number; deadlines: number; missingDocuments: number };

export async function scanAgency(tx: Tx, agencyId: string, now: Date): Promise<ScanTally> {
  const settings = await loadNotificationSettings(tx, agencyId);
  const today = istDate(now);
  const tally: ScanTally = { tasksDue: 0, tasksOverdue: 0, followUps: 0, documentExpiry: 0, deadlines: 0, missingDocuments: 0 };

  // Tasks due within the lead time.
  const dueSoon = await tx.task.findMany({
    where: { agencyId, status: { in: ["OPEN", "IN_PROGRESS"] }, assignedMembershipId: { not: null }, dueAt: { gte: now, lte: new Date(now.getTime() + settings.taskDueLeadMinutes * 60_000) } },
    select: { id: true, title: true, dueAt: true, assignedMembershipId: true },
  });
  for (const t of dueSoon) {
    tally.tasksDue += await notifyMembers(tx, { agencyId, type: "task.due", membershipIds: [t.assignedMembershipId], payload: { taskId: t.id, title: t.title, dueAt: t.dueAt!.toISOString() }, dedupeKey: `task-due:${t.id}:${t.dueAt!.toISOString()}` });
  }

  // Overdue tasks (last 30 days): once, or once per IST day if the assignee chose daily.
  const overdue = await tx.task.findMany({
    where: { agencyId, status: { in: ["OPEN", "IN_PROGRESS"] }, assignedMembershipId: { not: null }, dueAt: { lt: now, gte: new Date(now.getTime() - 30 * DAY_MS) } },
    select: { id: true, title: true, dueAt: true, assignedMembershipId: true },
  });
  for (const t of overdue) {
    const pref = await memberPreference(tx, agencyId, t.assignedMembershipId!, "TASKS");
    const key = `task-overdue:${t.id}:${t.dueAt!.toISOString()}${pref.reminderFrequency === "DAILY" ? `:${today}` : ""}`;
    tally.tasksOverdue += await notifyMembers(tx, { agencyId, type: "task.overdue", membershipIds: [t.assignedMembershipId], payload: { taskId: t.id, title: t.title, dueAt: t.dueAt!.toISOString() }, dedupeKey: key });
  }

  // Follow-ups within the lead time: the assignee, and the client for meetings.
  const followUps = await tx.followUp.findMany({
    where: { agencyId, status: "PENDING", scheduledAt: { gte: now, lte: new Date(now.getTime() + settings.followUpLeadMinutes * 60_000) } },
    select: { id: true, type: true, scheduledAt: true, assignedMembershipId: true, leadId: true, studentId: true, lead: { select: { fullName: true } }, student: { select: { fullName: true } } },
  });
  for (const f of followUps) {
    const name = f.lead?.fullName ?? f.student?.fullName ?? "";
    const payload = { followUpId: f.id, scheduledAt: f.scheduledAt.toISOString(), name, kind: f.type.charAt(0) + f.type.slice(1).toLowerCase(), link: f.leadId ? `/leads/${f.leadId}?tab=follow-ups` : `/students/${f.studentId}?tab=follow-ups` };
    const key = `followup-due:${f.id}:${f.scheduledAt.toISOString()}`;
    tally.followUps += await notifyMembers(tx, { agencyId, type: "follow_up.due", membershipIds: [f.assignedMembershipId], payload, dedupeKey: key });
    if (f.type === "MEETING") {
      tally.followUps += await notifyClient(tx, { agencyId, type: "client.follow_up_reminder", target: f.studentId ? { studentId: f.studentId } : { leadId: f.leadId! }, payload, dedupeKey: key });
    }
  }

  // Document expiry: once per configured threshold (e.g. 30 and 7 days before).
  const maxExpiry = Math.max(0, ...settings.documentExpiryDays);
  if (maxExpiry) {
    const docs = await tx.document.findMany({
      where: { agencyId, deletedAt: null, currentVersion: { gt: 0 }, expiryDate: { gte: dateOnly(today), lte: dateOnly(istDate(new Date(now.getTime() + maxExpiry * DAY_MS))) } },
      select: { id: true, title: true, expiryDate: true, studentId: true, student: { select: { fullName: true, assignedMembershipId: true } } },
    });
    for (const d of docs) {
      const expiry = d.expiryDate!.toISOString().slice(0, 10);
      const daysLeft = daysBetween(today, expiry);
      const t = thresholdFor(daysLeft, settings.documentExpiryDays);
      if (t === null) continue;
      const payload = { documentId: d.id, title: d.title, studentId: d.studentId, studentName: d.student.fullName, expiryDate: expiry, daysLeft };
      const key = `doc-expiry:${d.id}:${expiry}:${t}`;
      tally.documentExpiry += await notifyMembers(tx, { agencyId, type: "document.expiring", membershipIds: [d.student.assignedMembershipId], payload, dedupeKey: key });
      tally.documentExpiry += await notifyClient(tx, { agencyId, type: "client.document_expiry", target: { studentId: d.studentId }, payload, dedupeKey: key });
    }
  }

  // Application deadlines (until submitted).
  const maxDeadline = Math.max(0, ...settings.applicationDeadlineDays);
  if (maxDeadline) {
    const apps = await tx.application.findMany({
      where: { agencyId, deletedAt: null, status: { in: ["DRAFT", "DOCUMENTS_PENDING", "READY_TO_SUBMIT"] }, deadline: { gte: dateOnly(today), lte: dateOnly(istDate(new Date(now.getTime() + maxDeadline * DAY_MS))) } },
      select: { id: true, referenceNo: true, deadline: true, studentId: true, assignedMembershipId: true, country: true, student: { select: { fullName: true, assignedMembershipId: true } } },
    });
    for (const a of apps) {
      const deadline = a.deadline!.toISOString().slice(0, 10);
      const daysLeft = daysBetween(today, deadline);
      const t = thresholdFor(daysLeft, settings.applicationDeadlineDays);
      if (t === null) continue;
      const payload = { applicationId: a.id, referenceNo: a.referenceNo, studentName: a.student.fullName, deadline, daysLeft };
      const key = `app-deadline:${a.id}:${deadline}:${t}`;
      tally.deadlines += await notifyMembers(tx, { agencyId, type: "application.deadline", membershipIds: [a.assignedMembershipId, a.student.assignedMembershipId], payload, dedupeKey: key });
      tally.deadlines += await notifyClient(tx, { agencyId, type: "client.application_deadline", target: { studentId: a.studentId }, payload, dedupeKey: key });
    }
  }

  // Missing required documents on open applications: the client, every N days.
  const bucket = Math.floor(Date.parse(`${today}T00:00:00Z`) / DAY_MS / settings.missingDocumentIntervalDays);
  const pending = await tx.application.findMany({
    where: { agencyId, deletedAt: null, status: { in: ["DRAFT", "DOCUMENTS_PENDING"] } },
    select: {
      id: true,
      referenceNo: true,
      studentId: true,
      checklistItems: {
        where: { required: true, waivedAt: null, OR: [{ documentId: null }, { document: { OR: [{ deletedAt: { not: null } }, { currentVersion: 0 }, { status: "REJECTED" }] } }] },
        orderBy: { sortOrder: "asc" },
        select: { label: true },
      },
    },
  });
  for (const a of pending) {
    if (!a.checklistItems.length) continue;
    tally.missingDocuments += await notifyClient(tx, {
      agencyId,
      type: "client.documents_missing",
      target: { studentId: a.studentId },
      payload: { applicationId: a.id, referenceNo: a.referenceNo, documents: a.checklistItems.slice(0, 10).map((i) => i.label) },
      dedupeKey: `docs-missing:${a.id}:${bucket}`,
    });
  }
  return tally;
}

/** Scans every active agency (each in its own tenant transaction). */
export async function runReminderScan(now = new Date()) {
  const agencies = await withSystem((tx) => tx.agency.findMany({ where: { status: "ACTIVE", deletedAt: null }, select: { id: true } }));
  const totals: ScanTally = { tasksDue: 0, tasksOverdue: 0, followUps: 0, documentExpiry: 0, deadlines: 0, missingDocuments: 0 };
  for (const a of agencies) {
    try {
      const t = await withTenant(a.id, (tx) => scanAgency(tx, a.id, now), { timeout: 60_000, maxWait: 10_000 });
      for (const k of Object.keys(totals) as (keyof ScanTally)[]) totals[k] += t[k];
    } catch (err) {
      // One agency's problem never stops the others.
      logger.error("notification.scan_failed", err, { agencyId: a.id });
    }
  }
  return { agencies: agencies.length, ...totals };
}
