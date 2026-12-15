import { createHmac } from "node:crypto";
import { beforeEach, describe, expect, inject, it, vi } from "vitest";
import { addMember, makeAgency, makeStudent, meta, resetDatabase, seedPlans, sys } from "./helpers";

vi.mock("@/server/services/email/email.service", () => ({ sendEmail: vi.fn(async () => true), sendEmailWithResult: vi.fn(async () => ({ ok: true, id: "mock" })) }));

const tasks = await import("@/server/services/task.service");
const notify = await import("@/server/notifications/notify");
const worker = await import("@/server/notifications/worker");
const reminders = await import("@/server/notifications/reminders");
const service = await import("@/server/notifications/service");
const waConfig = await import("@/server/notifications/whatsapp-config");
const webhook = await import("@/server/notifications/whatsapp-webhook");
const consents = await import("@/server/services/note-consent.service");
const apps = await import("@/server/services/application.service");
const followUps = await import("@/server/services/follow-up.service");
const { followUpSchema } = await import("@/lib/validations/leads");
const followUpSchemaParse = (v: Record<string, unknown>) => followUpSchema.parse({ assignedMembershipId: "", notes: "", ...v });
const { withTenant } = await import("@/server/db/scoped");
const { taskSchema } = await import("@/lib/validations/tasks");
const { applicationCreateSchema } = await import("@/lib/validations/applications");
const v = await import("@/lib/validations/notifications");

const ready = inject("dbAvailable");
const code = (p: Promise<unknown>) => p.then(() => "OK", (e: unknown) => (e as { code?: string }).code ?? String(e));

beforeEach(async () => {
  if (!ready) return;
  await resetDatabase();
  await seedPlans();
});

type Agency = Awaited<ReturnType<typeof makeAgency>>;
type Ctx = Agency["ownerCtx"];
const okEmail = vi.fn(async () => ({ ok: true as const, id: "email-1" }));
const deliveries = (agencyId: string) => sys((tx) => tx.notificationDelivery.findMany({ where: { agencyId }, orderBy: { createdAt: "asc" } }));
/** Run the worker until the queue is drained (fresh worker id each call). */
const drain = async (deps: Parameters<typeof worker.runDeliveryBatch>[0] extends infer O ? (O extends { deps?: infer D } ? D : never) : never = { sendEmail: okEmail }) => {
  let total = 0;
  for (let i = 0; i < 10; i++) {
    const r = await worker.runDeliveryBatch({ deps });
    total += r.claimed;
    if (!r.claimed) break;
  }
  return total;
};

async function clientSetup(A: Agency, opts: { whatsappConsent?: boolean; emailConsent?: boolean } = {}) {
  await service.saveAgencyNotificationSettings(A.ownerCtx, v.agencyNotificationSettingsSchema.parse({ inAppEnabled: true, emailEnabled: true, whatsappEnabled: true, clientEmailEnabled: true, clientWhatsappEnabled: true, taskDueLeadMinutes: 120, followUpLeadMinutes: 60, documentExpiryDays: "30, 7", applicationDeadlineDays: "14, 3", missingDocumentIntervalDays: 7 }), meta);
  await waConfig.saveWhatsAppConfiguration(A.ownerCtx, v.whatsappConfigSchema.parse({ phoneNumberId: "1234567890", businessAccountId: "9876543210", accessToken: "EAAGtestaccesstoken1234567890", appSecret: "app-secret-0123456789abcdef", defaultLanguage: "en", isEnabled: true }), meta);
  await waConfig.saveWhatsAppTemplate(A.ownerCtx, v.whatsappTemplateSchema.parse({ purpose: "APPLICATION_STATUS", templateName: "application_update", language: "en", category: "UTILITY", parameters: "client_name, reference, status" }), meta);
  const studentId = await makeStudent(A.ownerCtx);
  for (const [type, on] of [["WHATSAPP", opts.whatsappConsent ?? true], ["EMAIL", opts.emailConsent ?? true]] as const) {
    if (on) await consents.recordConsent(A.ownerCtx, { leadId: null, studentId, type, source: "WRITTEN_FORM", notes: null });
  }
  return studentId;
}

async function moveApp(ctx: Ctx, applicationId: string, status: string) {
  const { application } = await apps.getApplicationDetail(ctx, applicationId);
  await apps.changeApplicationStatus(ctx, { applicationId, status: status as never, expectedVersion: application.version, reason: null }, meta);
}

// =============================================================================
describe.skipIf(!ready)("in-app and email notifications", () => {
  it("a business event queues notifications (not for the actor) and the worker delivers them", async () => {
    const A = await makeAgency("n-basic", "PRO");
    const c1 = await addMember(A.agency.id, "n-basic", "COUNSELLOR", A.headOffice.id);
    await tasks.createTask(A.ownerCtx, taskSchema.parse({ title: "Collect bank statement", assignedMembershipId: c1.membership.id }));
    await tasks.createTask(c1.ctx, taskSchema.parse({ title: "My own task" })); // own task: no notification
    const queued = (await deliveries(A.agency.id)).filter((d) => d.type === "task.assigned");
    expect(queued.map((d) => [d.channel, d.membershipId, d.status]).sort()).toEqual([["EMAIL", c1.membership.id, "QUEUED"], ["IN_APP", c1.membership.id, "QUEUED"]]);

    const sendEmail = vi.fn(async () => ({ ok: true as const, id: "re_123" }));
    await drain({ sendEmail });
    expect(sendEmail).toHaveBeenCalledTimes(2); // owner welcome email + task email
    const sentTask = (await deliveries(A.agency.id)).find((d) => d.type === "task.assigned" && d.channel === "EMAIL")!;
    expect(sentTask).toMatchObject({ status: "SENT", attempts: 1, providerMessageId: "re_123" });
    expect(sentTask.sentTo).toMatch(/•/); // masked in the log
    const emailArgs = (sendEmail.mock.calls as unknown as [string, { subject: string; html: string }, { idempotencyKey: string }][]).find((c) => c[1].subject.includes("Collect bank statement"))!;
    expect(emailArgs[2].idempotencyKey).toBe(`notify-${sentTask.id}`);
    expect(emailArgs[1].html).toContain(`/n-basic/tasks`);

    expect(await service.getUnreadCount(c1.ctx)).toBe(1);
    const list = await service.listMyNotifications(c1.ctx, {});
    expect(list.rows[0]).toMatchObject({ category: "TASKS", link: "/tasks" });
    expect(list.rows[0]!.title).toContain("Collect bank statement");
    // Only the recipient sees it; another agency sees nothing.
    expect(await service.getUnreadCount(A.ownerCtx)).toBe(1); // the owner's own welcome
    const B = await makeAgency("n-basic-b", "PRO");
    expect((await service.listMyNotifications(B.ownerCtx, {})).rows.map((r) => r.type)).toEqual([]);
    expect((await service.markNotificationsRead(A.ownerCtx, { ids: [list.rows[0]!.id] })).updated).toBe(0);
    expect((await service.markNotificationsRead(c1.ctx, { all: true })).updated).toBe(1);
    expect(await service.getUnreadCount(c1.ctx)).toBe(0);
  });

  it("respects member preferences and agency channel switches; members only change their own preferences", async () => {
    const A = await makeAgency("n-prefs", "PRO");
    const c1 = await addMember(A.agency.id, "n-prefs", "COUNSELLOR", A.headOffice.id);
    const c2 = await addMember(A.agency.id, "n-prefs", "COUNSELLOR", A.headOffice.id);
    await service.saveMyPreferences(c1.ctx, v.preferencesSchema.parse({ categories: [{ category: "TASKS", inApp: true, email: false, whatsapp: false, reminderFrequency: "DAILY" }] }));
    expect((await service.getMyPreferences(c2.ctx)).categories.find((c) => c.category === "TASKS")).toMatchObject({ email: true, reminderFrequency: "ONCE" });
    await tasks.createTask(A.ownerCtx, taskSchema.parse({ title: "T1", assignedMembershipId: c1.membership.id }));
    await tasks.createTask(A.ownerCtx, taskSchema.parse({ title: "T2", assignedMembershipId: c2.membership.id }));
    const byMember = (await deliveries(A.agency.id)).filter((d) => d.type === "task.assigned").map((d) => `${d.membershipId === c1.membership.id ? "c1" : "c2"}:${d.channel}`).sort();
    expect(byMember).toEqual(["c1:IN_APP", "c2:EMAIL", "c2:IN_APP"]);

    // Agency switch off → nothing on that channel, even if queued before (checked again at send).
    await service.saveAgencyNotificationSettings(A.ownerCtx, v.agencyNotificationSettingsSchema.parse({ ...notify.DEFAULT_SETTINGS, emailEnabled: false, documentExpiryDays: [30], applicationDeadlineDays: [14] }), meta);
    await drain();
    const c2Email = (await deliveries(A.agency.id)).find((d) => d.membershipId === c2.membership.id && d.channel === "EMAIL")!;
    expect(c2Email).toMatchObject({ status: "SKIPPED", lastErrorCode: "preference_off" });
    // Counsellors can't change agency settings.
    expect(await code(service.saveAgencyNotificationSettings(c1.ctx, v.agencyNotificationSettingsSchema.parse({ ...notify.DEFAULT_SETTINGS }), meta))).toBe("FORBIDDEN");
  });

  it("duplicate events never produce duplicate deliveries", async () => {
    const A = await makeAgency("n-dedupe", "PRO");
    const c1 = await addMember(A.agency.id, "n-dedupe", "COUNSELLOR", A.headOffice.id);
    const send = () => withTenant(A.agency.id, (tx) => notify.notifyMembers(tx, { agencyId: A.agency.id, type: "task.due", membershipIds: [c1.membership.id, c1.membership.id], payload: { taskId: "x" }, dedupeKey: "same-event" }));
    expect(await send()).toBe(2); // in-app + email, member listed twice → once
    expect(await send()).toBe(0);
    expect(await Promise.all([send(), send(), send()])).toEqual([0, 0, 0]);
  });
});

// =============================================================================
describe.skipIf(!ready)("worker: retries, failures, concurrency", () => {
  async function queueEmails(A: Agency, n: number) {
    const c1 = await addMember(A.agency.id, A.agency.slug, "COUNSELLOR", A.headOffice.id);
    await withTenant(A.agency.id, async (tx) => {
      for (let i = 0; i < n; i++) await notify.notifyMembers(tx, { agencyId: A.agency.id, type: "lead.assigned", membershipIds: [c1.membership.id], payload: { leadId: "00000000-0000-4000-8000-000000000000", name: `Lead ${i}` }, dedupeKey: `bulk-${i}` });
    });
    await sys((tx) => tx.notificationDelivery.deleteMany({ where: { agencyId: A.agency.id, type: "member.welcome" } }));
    return c1;
  }

  it("retries transient failures with exponential backoff, fails permanent errors at once, and stops after max attempts", async () => {
    const A = await makeAgency("n-retry", "PRO");
    await queueEmails(A, 3);
    const emails = (await deliveries(A.agency.id)).filter((d) => d.channel === "EMAIL");
    const calls = new Map<string, number>();
    const flaky = vi.fn(async (to: string, msg: { subject: string }) => {
      void to;
      const n = (calls.get(msg.subject) ?? 0) + 1;
      calls.set(msg.subject, n);
      if (msg.subject.includes("Lead 0")) return n <= 1 ? { ok: false as const, retryable: true, code: "rate_limit_exceeded" } : { ok: true as const, id: "ok" };
      if (msg.subject.includes("Lead 1")) return { ok: false as const, retryable: false, code: "validation_error" };
      return { ok: false as const, retryable: true, code: "application_error" };
    });
    const t0 = new Date();
    await worker.runDeliveryBatch({ deps: { sendEmail: flaky, now: () => t0 } });
    let rows = await sys((tx) => tx.notificationDelivery.findMany({ where: { id: { in: emails.map((e) => e.id) } }, orderBy: { createdAt: "asc" } }));
    expect(rows.map((r) => [r.status, r.attempts])).toEqual([["QUEUED", 1], ["FAILED", 1], ["QUEUED", 1]]);
    const delay = rows[0]!.nextAttemptAt.getTime() - t0.getTime();
    expect(delay).toBeGreaterThanOrEqual(24_000);
    expect(delay).toBeLessThanOrEqual(36_000);
    // Not due yet → not picked up again.
    expect((await worker.runDeliveryBatch({ deps: { sendEmail: flaky, now: () => new Date(t0.getTime() + 1000) } })).claimed).toBe(0);
    // Later passes: Lead 0 succeeds; Lead 2 keeps failing until attempts run out.
    for (let i = 1; i <= 6; i++) await worker.runDeliveryBatch({ deps: { sendEmail: flaky, now: () => new Date(t0.getTime() + i * 7 * 3_600_000) } });
    rows = await sys((tx) => tx.notificationDelivery.findMany({ where: { id: { in: emails.map((e) => e.id) } }, orderBy: { createdAt: "asc" } }));
    expect(rows.map((r) => [r.status, r.attempts, r.lastErrorCode])).toEqual([["SENT", 2, null], ["FAILED", 1, "validation_error"], ["FAILED", 5, "application_error"]]);
    const log = await sys((tx) => tx.notificationAttempt.findMany({ where: { deliveryId: rows[2]!.id }, orderBy: { attempt: "asc" } }));
    expect(log.map((l) => l.outcome)).toEqual(["RETRY", "RETRY", "RETRY", "RETRY", "FAILED"]);
    // The attempt log is append-only.
    expect(String(await sys((tx) => tx.notificationAttempt.deleteMany({ where: { deliveryId: rows[2]!.id } })).catch((e: unknown) => e))).toMatch(/append-only/);
    // An admin can retry a failed delivery.
    await service.retryDelivery(A.ownerCtx, rows[1]!.id, meta);
    await worker.runDeliveryBatch({ deps: { sendEmail: okEmail } });
    expect((await sys((tx) => tx.notificationDelivery.findUniqueOrThrow({ where: { id: rows[1]!.id } }))).status).toBe("SENT");
  });

  it("concurrent workers process every delivery exactly once", async () => {
    const A = await makeAgency("n-concurrency", "PRO");
    const c1 = await queueEmails(A, 20); // 40 deliveries (in-app + email)
    const sendEmail = vi.fn(async () => ({ ok: true as const, id: "x" }));
    const results = await Promise.all(Array.from({ length: 5 }, (_, i) => worker.runDeliveryBatch({ workerId: `w${i}`, limit: 15, deps: { sendEmail } })));
    await drain({ sendEmail });
    expect(results.reduce((s, r) => s + r.claimed, 0)).toBeGreaterThan(0);
    const rows = await deliveries(A.agency.id);
    expect(rows.every((r) => r.status === "SENT" && r.attempts === 1)).toBe(true);
    expect(sendEmail).toHaveBeenCalledTimes(20);
    expect(await sys((tx) => tx.notification.count({ where: { membershipId: c1.membership.id } }))).toBe(20);
  });
});

// =============================================================================
describe.skipIf(!ready)("reminders (Asia/Kolkata)", () => {
  it("task reminders: once per due time, skipped when completed, renewed when rescheduled; overdue daily if chosen", async () => {
    const A = await makeAgency("n-task-rem", "PRO");
    const c1 = await addMember(A.agency.id, "n-task-rem", "COUNSELLOR", A.headOffice.id);
    const now = new Date();
    const due = new Date(now.getTime() + 60 * 60_000).toISOString();
    const t = await tasks.createTask(c1.ctx, taskSchema.parse({ title: "Book biometrics", dueAt: due }));
    await withTenant(A.agency.id, (tx) => reminders.scanAgency(tx, A.agency.id, now));
    await withTenant(A.agency.id, (tx) => reminders.scanAgency(tx, A.agency.id, now)); // idempotent
    let due1 = (await deliveries(A.agency.id)).filter((d) => d.type === "task.due");
    expect(due1).toHaveLength(2);
    // Completed before the worker runs → skipped, nothing sent.
    await tasks.changeTaskStatus(c1.ctx, { taskId: t.id, status: "DONE", completionNote: null });
    await drain();
    due1 = (await deliveries(A.agency.id)).filter((d) => d.type === "task.due");
    expect(due1.map((d) => [d.status, d.lastErrorCode])).toEqual([["SKIPPED", "not_applicable"], ["SKIPPED", "not_applicable"]]);

    // Reopen + reschedule → a new reminder for the new time.
    await tasks.changeTaskStatus(c1.ctx, { taskId: t.id, status: "OPEN", completionNote: null });
    const due2 = new Date(now.getTime() + 90 * 60_000).toISOString();
    await tasks.updateTask(c1.ctx, t.id, { title: "Book biometrics", description: null, priority: "HIGH", dueAt: due2, assignedMembershipId: null });
    await withTenant(A.agency.id, (tx) => reminders.scanAgency(tx, A.agency.id, now));
    await drain();
    const sent = (await deliveries(A.agency.id)).filter((d) => d.type === "task.due" && d.status === "SENT");
    expect(sent).toHaveLength(2);
    expect((sent[0]!.payload as { dueAt: string }).dueAt).toBe(due2);

    // Overdue, daily preference → one per IST day.
    await service.saveMyPreferences(c1.ctx, v.preferencesSchema.parse({ categories: [{ category: "TASKS", inApp: true, email: false, whatsapp: false, reminderFrequency: "DAILY" }] }));
    const later = new Date(now.getTime() + 3 * 3_600_000);
    await withTenant(A.agency.id, (tx) => reminders.scanAgency(tx, A.agency.id, later));
    await withTenant(A.agency.id, (tx) => reminders.scanAgency(tx, A.agency.id, new Date(later.getTime() + 60_000)));
    await withTenant(A.agency.id, (tx) => reminders.scanAgency(tx, A.agency.id, new Date(later.getTime() + 86_400_000)));
    expect((await deliveries(A.agency.id)).filter((d) => d.type === "task.overdue")).toHaveLength(2);
  });

  it("IST helpers and expiry thresholds: a document gets one reminder per threshold", async () => {
    expect(reminders.istDate(new Date("2026-12-15T18:29:59Z"))).toBe("2026-12-15");
    expect(reminders.istDate(new Date("2026-12-15T18:30:00Z"))).toBe("2026-12-16");
    expect(reminders.daysBetween("2026-12-15", "2027-01-14")).toBe(30);
    expect(reminders.thresholdFor(20, [30, 7])).toBe(30);
    expect(reminders.thresholdFor(7, [30, 7])).toBe(7);
    expect(reminders.thresholdFor(31, [30, 7])).toBeNull();
    expect(reminders.thresholdFor(-1, [30, 7])).toBeNull();

    const A = await makeAgency("n-doc-rem", "PRO");
    const c1 = await addMember(A.agency.id, "n-doc-rem", "COUNSELLOR", A.headOffice.id);
    const studentId = await makeStudent(A.ownerCtx, {}, c1.membership.id);
    const now = new Date("2026-12-15T04:00:00Z");
    const expiry = "2027-01-04"; // 20 days ahead (IST)
    await sys((tx) => tx.document.create({ data: { agencyId: A.agency.id, studentId, type: "PASSPORT", title: "Passport", currentVersion: 1, expiryDate: new Date(`${expiry}T00:00:00Z`), uploadedByUserId: A.owner.id } }));
    for (const at of [now, new Date(now.getTime() + 3_600_000)]) await withTenant(A.agency.id, (tx) => reminders.scanAgency(tx, A.agency.id, at));
    let exp = (await deliveries(A.agency.id)).filter((d) => d.type === "document.expiring");
    expect(exp.map((d) => d.dedupeKey.split(":").slice(0, 4).join(":"))).toEqual([`doc-expiry:${exp[0]!.dedupeKey.split(":")[1]}:${expiry}:30`, `doc-expiry:${exp[0]!.dedupeKey.split(":")[1]}:${expiry}:30`]);
    await withTenant(A.agency.id, (tx) => reminders.scanAgency(tx, A.agency.id, new Date("2026-12-29T04:00:00Z"))); // 6 days left → 7-day threshold
    exp = (await deliveries(A.agency.id)).filter((d) => d.type === "document.expiring");
    expect(exp.map((d) => d.dedupeKey.split(":")[3]).sort()).toEqual(["30", "30", "7", "7"]);
    await drain();
    const notes = await service.listMyNotifications(c1.ctx, { category: "DOCUMENTS" });
    expect(notes.rows.map((r) => r.title).sort()).toEqual(["Passport expires in 20 days", "Passport expires in 6 days"]);
  });

  it("application deadlines, missing documents and meeting follow-ups: no duplicates, suppressed once no longer relevant", async () => {
    const A = await makeAgency("n-app-rem", "PRO");
    const studentId = await clientSetup(A);
    const scan = (at: Date) => withTenant(A.agency.id, (tx) => reminders.scanAgency(tx, A.agency.id, at));
    const now = new Date();
    const today = reminders.istDate(now);
    const inDays = (n: number) => reminders.istDate(new Date(now.getTime() + n * 86_400_000));

    // Deadline set through the normal edit path → reminders at the 14-day threshold, once.
    const { applicationId } = await apps.createApplication(A.ownerCtx, applicationCreateSchema.parse({ studentId, visaType: "STUDY", country: "Canada" }), meta);
    const { applicationUpdateSchema } = await import("@/lib/validations/applications");
    await apps.updateApplication(A.ownerCtx, applicationUpdateSchema.parse({ applicationId, visaType: "STUDY", country: "Canada", deadline: inDays(10) }));
    expect((await apps.getApplicationDetail(A.ownerCtx, applicationId)).application.deadline?.toISOString().slice(0, 10)).toBe(inDays(10));
    await scan(now);
    await scan(new Date(now.getTime() + 60_000));
    let dl = (await deliveries(A.agency.id)).filter((d) => d.type.endsWith("deadline"));
    expect(dl.length).toBeGreaterThanOrEqual(2); // staff in-app/email + client email/WhatsApp
    expect(new Set(dl.map((d) => `${d.channel}:${d.dedupeKey}`)).size).toBe(dl.length);
    expect(dl.every((d) => d.dedupeKey.includes(`:${inDays(10)}:14`))).toBe(true);
    // Submitted before delivery → suppressed.
    for (const s of ["READY_TO_SUBMIT", "SUBMITTED"]) await moveApp(A.ownerCtx, applicationId, s);
    await drain();
    dl = (await deliveries(A.agency.id)).filter((d) => d.type.endsWith("deadline"));
    expect(dl.filter((d) => d.status !== "SKIPPED")).toEqual([]);
    expect(dl.every((d) => ["not_applicable", "template_missing", "sending_disabled"].includes(d.lastErrorCode ?? ""))).toBe(true);
    expect(dl.filter((d) => d.lastErrorCode === "not_applicable").length).toBeGreaterThan(0);

    // Missing documents: one client reminder per interval while something required is missing.
    const second = await apps.createApplication(A.ownerCtx, applicationCreateSchema.parse({ studentId, visaType: "STUDY", country: "Canada" }), meta);
    await sys((tx) => tx.applicationChecklistItem.create({ data: { agencyId: A.agency.id, applicationId: second.applicationId, studentId, label: "IELTS scorecard", documentType: "OTHER" } }));
    await scan(now);
    await scan(new Date(now.getTime() + 3_600_000));
    const missingFor = async () => (await deliveries(A.agency.id)).filter((d) => d.type === "client.documents_missing" && (d.payload as { applicationId: string }).applicationId === second.applicationId);
    const firstRound = await missingFor();
    expect(firstRound.map((d) => d.channel).sort()).toEqual(["EMAIL", "WHATSAPP"]);
    expect((firstRound[0]!.payload as { documents: string[] }).documents).toEqual(["IELTS scorecard"]);
    await scan(new Date(now.getTime() + 7 * 86_400_000)); // next 7-day bucket
    expect((await missingFor()).length).toBe(4);
    await drain();
    // Still relevant (a required document is missing), so the only reason not to send is the fixture having no email address.
    const emailRows = (await missingFor()).filter((d) => d.channel === "EMAIL");
    expect(emailRows.map((d) => [d.status, d.lastErrorCode])).toEqual([["SKIPPED", "no_email"], ["SKIPPED", "no_email"]]);
    expect(today).toMatch(/^\d{4}-\d{2}-\d{2}$/);

    // Meeting follow-up within the lead time → staff + client reminder; cancelled → suppressed.
    const fu = await followUps.scheduleFollowUp(A.ownerCtx, followUpSchemaParse({ studentId, type: "MEETING", scheduledAt: new Date(now.getTime() + 30 * 60_000).toISOString() }));
    await scan(now);
    await scan(now);
    let fus = (await deliveries(A.agency.id)).filter((d) => d.type === "follow_up.due" || d.type === "client.follow_up_reminder");
    expect(fus.some((d) => d.type === "client.follow_up_reminder")).toBe(true);
    expect(new Set(fus.map((d) => `${d.channel}:${d.dedupeKey}`)).size).toBe(fus.length);
    await followUps.cancelFollowUp(A.ownerCtx, fu.id);
    await drain();
    fus = (await deliveries(A.agency.id)).filter((d) => d.type === "follow_up.due" || d.type === "client.follow_up_reminder");
    expect(fus.filter((d) => d.status === "SENT")).toEqual([]);
  });
});

// =============================================================================
describe.skipIf(!ready)("clients: consent, email and WhatsApp", () => {
  it("client messages need the agency switches AND the client's consent; WhatsApp uses the mapped approved template", async () => {
    const A = await makeAgency("n-client", "PRO");
    const studentId = await clientSetup(A);
    const { applicationId } = await apps.createApplication(A.ownerCtx, applicationCreateSchema.parse({ studentId, visaType: "STUDY", country: "Canada" }), meta);
    for (const s of ["READY_TO_SUBMIT", "SUBMITTED"]) await moveApp(A.ownerCtx, applicationId, s);
    const client = (await deliveries(A.agency.id)).filter((d) => d.type === "client.application_status");
    expect(client.map((d) => d.channel).sort()).toEqual(["EMAIL", "WHATSAPP"]); // only SUBMITTED is client-visible

    const calls: { url: string; body: Record<string, unknown>; auth: string }[] = [];
    const fetchImpl = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), body: JSON.parse(String(init?.body)), auth: String((init?.headers as Record<string, string>).Authorization) });
      return new Response(JSON.stringify({ messages: [{ id: "wamid.TEST1" }] }), { status: 200 });
    }) as unknown as typeof fetch;
    await drain({ sendEmail: okEmail, fetchImpl, whatsappSendEnabled: true });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe("http://127.0.0.1:9/v21.0/1234567890/messages");
    expect(calls[0]!.auth).toBe("Bearer EAAGtestaccesstoken1234567890");
    const tpl = calls[0]!.body.template as { name: string; language: { code: string }; components: { parameters: { text: string }[] }[] };
    expect([tpl.name, tpl.language.code]).toEqual(["application_update", "en"]);
    expect(tpl.components[0]!.parameters.map((p) => p.text)).toEqual(["Test Lead", (await apps.getApplicationDetail(A.ownerCtx, applicationId)).application.referenceNo, "Submitted"]);
    const msg = await sys((tx) => tx.whatsAppMessage.findFirstOrThrow({ where: { agencyId: A.agency.id } }));
    expect(msg).toMatchObject({ direction: "OUTBOUND", status: "SENT", waMessageId: "wamid.TEST1", studentId, templateName: "application_update" });

    // No consent → not even queued.
    const other = await makeStudent(A.ownerCtx);
    await withTenant(A.agency.id, (tx) => notify.notifyClient(tx, { agencyId: A.agency.id, type: "client.application_status", target: { studentId: other }, payload: {}, dedupeKey: "x" }));
    expect((await deliveries(A.agency.id)).filter((d) => d.studentId === other)).toEqual([]);
  });

  it("WhatsApp failure handling: sending disabled, no template, consent withdrawn, rate limits retry, undeliverable fails", async () => {
    const A = await makeAgency("n-wa-fail", "PRO");
    const studentId = await clientSetup(A, { emailConsent: false });
    const queue = async (key: string) => {
      await withTenant(A.agency.id, (tx) => notify.notifyClient(tx, { agencyId: A.agency.id, type: "client.application_status", target: { studentId }, payload: { referenceNo: "APP-1", to: "APPROVED" }, dedupeKey: key }));
      return (await deliveries(A.agency.id)).find((d) => d.dedupeKey.startsWith(`${key}:`))!;
    };
    const status = async (id: string) => sys((tx) => tx.notificationDelivery.findUniqueOrThrow({ where: { id } }));
    const reply = (status: number, body: unknown) => vi.fn(async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;

    const disabled = await queue("k1");
    await drain({ fetchImpl: reply(200, { messages: [{ id: "x" }] }) }); // platform switch off (default)
    expect(await status(disabled.id)).toMatchObject({ status: "SKIPPED", lastErrorCode: "sending_disabled" });

    const limited = await queue("k2");
    await worker.runDeliveryBatch({ deps: { fetchImpl: reply(429, { error: { code: 130429, message: "Rate limit hit" } }), whatsappSendEnabled: true } });
    expect(await status(limited.id)).toMatchObject({ status: "QUEUED", attempts: 1, lastErrorCode: "rate_limited" });

    const bad = await queue("k3");
    await worker.runDeliveryBatch({ deps: { fetchImpl: reply(400, { error: { code: 131026, message: "Message undeliverable" } }), whatsappSendEnabled: true, now: () => new Date() } });
    expect(await status(bad.id)).toMatchObject({ status: "FAILED", lastErrorCode: "undeliverable" });

    // Template removed → skipped with a clear reason.
    const tpl = await sys((tx) => tx.whatsAppTemplate.findFirstOrThrow({ where: { agencyId: A.agency.id } }));
    await waConfig.deleteWhatsAppTemplate(A.ownerCtx, tpl.id, meta);
    const noTpl = await queue("k4");
    await drain({ whatsappSendEnabled: true, fetchImpl: reply(200, { messages: [{ id: "x" }] }) });
    expect(await status(noTpl.id)).toMatchObject({ status: "SKIPPED", lastErrorCode: "no_template" });

    // Consent withdrawn after queuing → skipped at send time.
    await waConfig.saveWhatsAppTemplate(A.ownerCtx, v.whatsappTemplateSchema.parse({ purpose: "APPLICATION_STATUS", templateName: "application_update", language: "en", category: "UTILITY", parameters: "client_name" }), meta);
    const late = await queue("k5");
    const consent = await sys((tx) => tx.consentRecord.findFirstOrThrow({ where: { studentId, type: "WHATSAPP" } }));
    await consents.withdrawConsent(A.ownerCtx, { consentId: consent.id, notes: null }, meta);
    await drain({ whatsappSendEnabled: true, fetchImpl: reply(200, { messages: [{ id: "x" }] }) });
    expect(await status(late.id)).toMatchObject({ status: "SKIPPED", lastErrorCode: "no_consent" });
  });

  it("secrets are stored encrypted, never returned, never audited", async () => {
    const A = await makeAgency("n-secrets", "PRO");
    const token = "EAAGsupersecrettoken0987654321";
    const { verifyToken } = await waConfig.saveWhatsAppConfiguration(A.ownerCtx, v.whatsappConfigSchema.parse({ phoneNumberId: "1234567890", businessAccountId: "9876543210", accessToken: token, appSecret: "the-app-secret-123456", defaultLanguage: "en", isEnabled: false }), meta);
    expect(verifyToken).toMatch(/^[A-Za-z0-9_-]{30,}$/);
    const row = await sys((tx) => tx.whatsAppConfiguration.findUniqueOrThrow({ where: { agencyId: A.agency.id } }));
    expect(row.accessTokenCiphertext).toMatch(/^v1:/);
    expect(JSON.stringify(row)).not.toContain(token);
    expect(JSON.stringify(row)).not.toContain(verifyToken!);
    const setup = await waConfig.getWhatsAppSetup(A.ownerCtx);
    expect(JSON.stringify(setup)).not.toContain(token);
    expect(setup.config?.accessTokenLast4).toBe("4321");
    const audits = await sys((tx) => tx.auditLog.findMany({ where: { agencyId: A.agency.id, action: { startsWith: "notifications." } } }));
    expect(JSON.stringify(audits)).not.toMatch(new RegExp(`${token}|the-app-secret|${verifyToken}`));
    // Update without secrets keeps them; no new verify token unless asked.
    expect((await waConfig.saveWhatsAppConfiguration(A.ownerCtx, v.whatsappConfigSchema.parse({ phoneNumberId: "1234567890", businessAccountId: "9876543210", defaultLanguage: "hi", isEnabled: true }), meta)).verifyToken).toBeNull();
    expect((await sys((tx) => tx.whatsAppConfiguration.findUniqueOrThrow({ where: { agencyId: A.agency.id } }))).accessTokenCiphertext).toBe(row.accessTokenCiphertext);
    // A counsellor can't see or change it.
    const c = await addMember(A.agency.id, "n-secrets", "COUNSELLOR", A.headOffice.id);
    expect(await code(waConfig.getWhatsAppSetup(c.ctx))).toBe("FORBIDDEN");
  });

  it("PII key rotation re-encrypts WhatsApp credentials without printing them", async () => {
    const A = await makeAgency("n-rotate", "PRO");
    await clientSetup(A);
    const v1 = process.env.PII_ENCRYPTION_KEY!;
    const v2 = "v2:" + Buffer.alloc(32, 7).toString("base64");
    const { spawnSync } = await import("node:child_process");
    const runScript = (args: string[]) => {
      const r = spawnSync("npx", ["tsx", "scripts/rotate-pii-key.ts", ...args], { env: { ...process.env, DATABASE_URL: process.env.TEST_DATABASE_URL!, PII_ENCRYPTION_KEY: v2, PII_ENCRYPTION_PREVIOUS_KEYS: v1 }, encoding: "utf8", shell: true });
      return { code: r.status, out: `${r.stdout}${r.stderr}` };
    };
    expect(runScript(["--dry-run"]).out).toMatch(/\[dry-run\] 1 WhatsApp configuration/);
    const before = await sys((tx) => tx.whatsAppConfiguration.findUniqueOrThrow({ where: { agencyId: A.agency.id } }));
    expect(before.accessTokenCiphertext.startsWith("v1:")).toBe(true);
    const real = runScript([]);
    expect(real.code).toBe(0);
    expect(real.out).toMatch(/Re-encrypted 1 WhatsApp configuration\(s\) to key v2\. Failed: 0\./);
    expect(real.out).not.toMatch(/EAAGtestaccesstoken|app-secret-0123456789abcdef/);
    const after = await sys((tx) => tx.whatsAppConfiguration.findUniqueOrThrow({ where: { agencyId: A.agency.id } }));
    expect(after.accessTokenCiphertext.startsWith("v2:") && after.appSecretCiphertext.startsWith("v2:")).toBe(true);
    expect(after.accessTokenLast4).toBe(before.accessTokenLast4);
    expect(runScript(["--dry-run"]).out).toMatch(/\[dry-run\] 0 WhatsApp configuration/);
  });
});

// =============================================================================
describe.skipIf(!ready)("WhatsApp webhook", () => {
  it("verifies the handshake and signatures; updates statuses without downgrading; STOP opts the client out", async () => {
    const A = await makeAgency("n-hook", "PRO");
    const studentId = await clientSetup(A);
    const { verifyToken } = await waConfig.saveWhatsAppConfiguration(A.ownerCtx, v.whatsappConfigSchema.parse({ phoneNumberId: "1234567890", businessAccountId: "9876543210", defaultLanguage: "en", isEnabled: true, regenerateVerifyToken: true }), meta);
    const key = (await sys((tx) => tx.whatsAppConfiguration.findUniqueOrThrow({ where: { agencyId: A.agency.id } }))).webhookKey;
    expect(await webhook.verifyWebhookSubscription(key, "subscribe", "wrong", "123")).toBeNull();
    expect(await webhook.verifyWebhookSubscription(key, "subscribe", verifyToken, "123")).toBe("123");
    expect(await webhook.verifyWebhookSubscription("x".repeat(32), "subscribe", verifyToken, "123")).toBeNull();

    const student = await sys((tx) => tx.student.findUniqueOrThrow({ where: { id: studentId } }));
    await withTenant(A.agency.id, (tx) => notify.notifyClient(tx, { agencyId: A.agency.id, type: "client.application_status", target: { studentId }, payload: { referenceNo: "APP-1", to: "APPROVED" }, dedupeKey: "hook" }));
    await drain({ sendEmail: okEmail, whatsappSendEnabled: true, fetchImpl: vi.fn(async () => new Response(JSON.stringify({ messages: [{ id: "wamid.HOOK" }] }), { status: 200 })) as unknown as typeof fetch });
    const sign = (body: string, secret = "app-secret-0123456789abcdef") => `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;
    const event = (value: Record<string, unknown>) => JSON.stringify({ object: "whatsapp_business_account", entry: [{ changes: [{ field: "messages", value: { metadata: { phone_number_id: "1234567890" }, ...value } }] }] });

    const read = event({ statuses: [{ id: "wamid.HOOK", status: "read" }] });
    expect(await webhook.handleWebhook(key, read, sign(read, "wrong-secret"))).toBe(401);
    expect(await webhook.handleWebhook(key, read, null)).toBe(401);
    expect(await webhook.handleWebhook(key, read, sign(read))).toBe(200);
    const delivered = event({ statuses: [{ id: "wamid.HOOK", status: "delivered" }] }); // arrives late
    expect(await webhook.handleWebhook(key, delivered, sign(delivered))).toBe(200);
    const d = (await deliveries(A.agency.id)).find((x) => x.channel === "WHATSAPP")!;
    expect(d.status).toBe("READ");
    expect((await sys((tx) => tx.whatsAppMessage.findFirstOrThrow({ where: { waMessageId: "wamid.HOOK" } }))).status).toBe("READ");

    // Queue another WhatsApp message, then the client replies STOP.
    await withTenant(A.agency.id, (tx) => notify.notifyClient(tx, { agencyId: A.agency.id, type: "client.application_status", target: { studentId }, payload: { referenceNo: "APP-1", to: "SUBMITTED" }, dedupeKey: "pending" }));
    const stop = event({ messages: [{ id: "wamid.IN1", from: student.phoneE164!.slice(1), type: "text", text: { body: "STOP" } }] });
    expect(await webhook.handleWebhook(key, stop, sign(stop))).toBe(200);
    expect(await webhook.handleWebhook(key, stop, sign(stop))).toBe(200); // redelivered: processed once
    const wa = await sys((tx) => tx.consentRecord.findFirstOrThrow({ where: { studentId, type: "WHATSAPP" } }));
    expect(wa.status).toBe("WITHDRAWN");
    expect((await sys((tx) => tx.consentRecord.findFirstOrThrow({ where: { studentId, type: "EMAIL" } }))).status).toBe("GRANTED");
    const pending = (await deliveries(A.agency.id)).find((x) => x.channel === "WHATSAPP" && x.dedupeKey.startsWith("pending:"))!;
    expect(pending).toMatchObject({ status: "CANCELLED", lastErrorCode: "opted_out" });
    expect(await sys((tx) => tx.whatsAppMessage.count({ where: { agencyId: A.agency.id, direction: "INBOUND" } }))).toBe(1);
    // Events for another phone number id are ignored.
    const foreign = JSON.stringify({ entry: [{ changes: [{ value: { metadata: { phone_number_id: "999999" }, messages: [{ id: "wamid.OTHER", from: "919999999999", text: { body: "hi" } }] } }] }] });
    expect(await webhook.handleWebhook(key, foreign, sign(foreign))).toBe(200);
    expect(await sys((tx) => tx.whatsAppMessage.count({ where: { waMessageId: "wamid.OTHER" } }))).toBe(0);
    expect(await webhook.handleWebhook("y".repeat(40), read, sign(read))).toBe(404);
  });
});

// =============================================================================
describe.skipIf(!ready)("isolation and admin tools", () => {
  it("delivery logs, retries and consents are per agency and admin-only", async () => {
    const A = await makeAgency("n-iso-a", "PRO");
    const B = await makeAgency("n-iso-b", "PRO");
    const c = await addMember(A.agency.id, "n-iso-a", "COUNSELLOR", A.headOffice.id);
    const aRows = await deliveries(A.agency.id);
    expect(aRows.length).toBeGreaterThan(0); // the owner's welcome
    expect((await service.listDeliveries(B.ownerCtx, {})).rows.map((r) => r.id)).not.toContain(aRows[0]!.id);
    expect(await code(service.listDeliveries(c.ctx, {}))).toBe("FORBIDDEN");
    await drain({ sendEmail: vi.fn(async () => ({ ok: false as const, retryable: false, code: "validation_error" })) });
    const failed = (await deliveries(A.agency.id)).find((d) => d.status === "FAILED")!;
    expect(await code(service.retryDelivery(B.ownerCtx, failed.id, meta))).toBe("NOT_FOUND");
    expect(await code(service.retryDelivery(A.ownerCtx, failed.id, meta))).toBe("OK");
    expect(await code(service.cancelDelivery(B.ownerCtx, failed.id, meta))).toBe("NOT_CANCELLABLE");
    expect(await code(service.cancelDelivery(A.ownerCtx, failed.id, meta))).toBe("OK");
    // B's tenant can't read A's rows directly either (RLS).
    expect(await withTenant(B.agency.id, (tx) => tx.notificationDelivery.count({ where: { agencyId: A.agency.id } }))).toBe(0);
    expect(await withTenant(B.agency.id, (tx) => tx.notification.count({ where: { agencyId: A.agency.id } }))).toBe(0);
  });

  it("the cron endpoint requires the secret and runs a cycle", async () => {
    const route = await import("@/app/api/cron/notifications/route");
    expect((await route.GET(new Request("http://x/api/cron/notifications"))).status).toBe(404);
    expect((await route.GET(new Request("http://x/api/cron/notifications", { headers: { authorization: "Bearer wrong-secret-xxxxxxxxxxx" } }))).status).toBe(404);
    const A = await makeAgency("n-cron", "PRO");
    void A;
    const res = await route.POST(new Request("http://x/api/cron/notifications", { method: "POST", headers: { authorization: "Bearer test-cron-secret-0123456789" } }));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { scan: { agencies: number }; delivery: { claimed: number } };
    expect(body.scan.agencies).toBeGreaterThanOrEqual(1);
    expect(body.delivery.claimed).toBeGreaterThanOrEqual(2); // the welcome in-app + email
  });
});
