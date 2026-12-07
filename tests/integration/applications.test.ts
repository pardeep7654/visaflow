import { beforeEach, describe, expect, inject, it, vi } from "vitest";
import { addMember, makeAgency, makeStudent, meta, resetDatabase, seedPlans, sys, uploadDocument } from "./helpers";

vi.mock("@/server/services/email/email.service", () => ({ sendEmail: vi.fn(async () => true) }));

const apps = await import("@/server/services/application.service");
const catalogue = await import("@/server/services/catalogue.service");
const docs = await import("@/server/services/document.service");
const students = await import("@/server/services/student.service");
const branches = await import("@/server/services/branch.service");
const { branchSchema } = await import("@/lib/validations/team");
const v = await import("@/lib/validations/applications");

const ready = inject("dbAvailable");
const code = (p: Promise<unknown>) => p.then(() => "OK", (e: unknown) => (e as { code?: string }).code ?? String(e));
const tally = (codes: string[]) => codes.reduce<Record<string, number>>((a, c) => ({ ...a, [c]: (a[c] ?? 0) + 1 }), {});

beforeEach(async () => {
  if (!ready) return;
  await resetDatabase();
  await seedPlans();
});

type Ctx = Awaited<ReturnType<typeof makeAgency>>["ownerCtx"];

async function university(ctx: Ctx, name = "University of Toronto", country = "Canada") {
  const { id } = await catalogue.saveUniversity(ctx, v.universitySchema.parse({ name, country }), meta);
  return id;
}
async function course(ctx: Ctx, universityId: string, name = "MSc Computer Science") {
  const { id } = await catalogue.saveCourse(ctx, v.courseSchema.parse({ universityId, name, intakeMonths: [9, 1] }), meta);
  return id;
}
async function template(ctx: Ctx, items: { label: string; documentType: string; required?: boolean }[], country = "Canada", visaType = "STUDY") {
  const { id } = await catalogue.saveChecklist(ctx, v.checklistSchema.parse({ name: `${country} ${visaType}`, country, visaType }), meta);
  for (const item of items) await catalogue.saveChecklistItem(ctx, v.checklistItemSchema.parse({ checklistId: id, ...item }));
  return id;
}
async function application(ctx: Ctx, studentId: string, overrides: Record<string, unknown> = {}) {
  return apps.createApplication(ctx, v.applicationCreateSchema.parse({ studentId, visaType: "STUDY", country: "Canada", ...overrides }), meta);
}
async function move(ctx: Ctx, applicationId: string, status: string, reason: string | null = null) {
  const { application: app } = await apps.getApplicationDetail(ctx, applicationId);
  await apps.changeApplicationStatus(ctx, v.applicationStatusSchema.parse({ applicationId, status, expectedVersion: app.version, reason }), meta);
}

// =============================================================================
describe.skipIf(!ready)("catalogue", () => {
  it("owner manages universities and courses; duplicates, other roles and other agencies are refused", async () => {
    const A = await makeAgency("cat-a", "PRO");
    const uni = await university(A.ownerCtx);
    const crs = await course(A.ownerCtx, uni);
    expect(await code(university(A.ownerCtx))).toBe("DUPLICATE");
    expect(await code(course(A.ownerCtx, uni))).toBe("DUPLICATE");
    // Same name in another country is a different university.
    await university(A.ownerCtx, "University of Toronto", "Australia");

    const counsellor = await addMember(A.agency.id, "cat-a", "COUNSELLOR", A.headOffice.id);
    expect(await code(university(counsellor.ctx, "Other"))).toBe("FORBIDDEN");
    // Counsellors can READ the catalogue (application form).
    expect((await catalogue.listUniversities(counsellor.ctx)).map((u) => u.id)).toContain(uni);

    const B = await makeAgency("cat-b", "PRO");
    expect(await catalogue.listUniversities(B.ownerCtx)).toEqual([]);
    expect(await code(catalogue.setUniversityActive(B.ownerCtx, { id: uni, isActive: false }, meta))).toBe("NOT_FOUND");
    expect(await code(catalogue.saveCourse(B.ownerCtx, v.courseSchema.parse({ courseId: crs, universityId: uni, name: "Hijack" }), meta))).toBe("NOT_FOUND");
  });

  it("the database rejects a course attached to another agency's university", async () => {
    const A = await makeAgency("cat-fk-a", "PRO");
    const B = await makeAgency("cat-fk-b", "PRO");
    const uniB = await university(B.ownerCtx);
    const err = await sys((tx) => tx.course.create({ data: { agencyId: A.agency.id, universityId: uniB, name: "X", intakeMonths: [] } })).catch((e: unknown) => e);
    expect(String(err)).toMatch(/foreign key|violates/i);
  });
});

// =============================================================================
describe.skipIf(!ready)("applications", () => {
  it("creates APP numbers, history and a checklist copied from the matching template", async () => {
    const A = await makeAgency("app-create", "PRO");
    await template(A.ownerCtx, [
      { label: "Passport", documentType: "PASSPORT" },
      { label: "Transcripts", documentType: "ACADEMIC" },
      { label: "Photos", documentType: "OTHER", required: false },
    ]);
    const studentId = await makeStudent(A.ownerCtx);
    const uni = await university(A.ownerCtx);
    const crs = await course(A.ownerCtx, uni);
    const first = await application(A.ownerCtx, studentId, { universityId: uni, courseId: crs, intake: "2027-09" });
    const second = await application(A.ownerCtx, studentId, { visaType: "VISITOR", country: "Canada" });
    expect(first.referenceNo).toBe("APP-000001");
    expect(second.referenceNo).toBe("APP-000002");

    const detail = await apps.getApplicationDetail(A.ownerCtx, first.applicationId);
    expect(detail.application.status).toBe("DRAFT");
    expect(detail.checklist.map((c) => [c.label, c.required, c.state])).toEqual([
      ["Passport", true, "MISSING"],
      ["Transcripts", true, "MISSING"],
      ["Photos", false, "MISSING"],
    ]);
    expect(detail.readiness).toMatchObject({ required: 2, satisfied: 0, ready: false });
    expect(detail.application.stages.map((s) => s.toStatus)).toEqual(["DRAFT"]);
    // Visitor visa: no template → empty checklist; a study-only status is not offered.
    const visitor = await apps.getApplicationDetail(A.ownerCtx, second.applicationId);
    expect(visitor.checklist).toEqual([]);
    expect(await apps.listStudentApplications(A.ownerCtx, studentId)).toHaveLength(2);
  });

  it("validates catalogue choices: country, course-university pairing, inactive entries", async () => {
    const A = await makeAgency("app-catalogue", "PRO");
    const studentId = await makeStudent(A.ownerCtx);
    const toronto = await university(A.ownerCtx);
    const melbourne = await university(A.ownerCtx, "University of Melbourne", "Australia");
    const mCourse = await course(A.ownerCtx, melbourne, "MBA");
    expect(await code(application(A.ownerCtx, studentId, { universityId: melbourne }))).toBe("COUNTRY_MISMATCH");
    expect(await code(application(A.ownerCtx, studentId, { universityId: toronto, courseId: mCourse }))).toBe("INVALID_COURSE");
    await catalogue.setUniversityActive(A.ownerCtx, { id: toronto, isActive: false }, meta);
    expect(await code(application(A.ownerCtx, studentId, { universityId: toronto }))).toBe("INVALID_UNIVERSITY");

    // The database itself refuses a course that doesn't belong to the chosen university.
    const { applicationId } = await application(A.ownerCtx, studentId);
    const err = await sys((tx) => tx.application.update({ where: { id: applicationId }, data: { universityId: toronto, courseId: mCourse } })).catch((e: unknown) => e);
    expect(String(err)).toMatch(/foreign key|violates/i);
    const err2 = await sys((tx) => tx.application.update({ where: { id: applicationId }, data: { universityId: null, courseId: mCourse } })).catch((e: unknown) => e);
    expect(String(err2)).toMatch(/Application_course_needs_university|violates/i);
  });

  it("enforces allowed moves, reasons, study-only offers, closing and optimistic concurrency", async () => {
    const A = await makeAgency("app-flow", "PRO");
    const studentId = await makeStudent(A.ownerCtx);
    const { applicationId } = await application(A.ownerCtx, studentId);
    expect(await code(move(A.ownerCtx, applicationId, "APPROVED"))).toBe("INVALID_TRANSITION");
    await move(A.ownerCtx, applicationId, "DOCUMENTS_PENDING");
    await move(A.ownerCtx, applicationId, "READY_TO_SUBMIT"); // empty checklist: nothing blocks
    await move(A.ownerCtx, applicationId, "SUBMITTED");
    await move(A.ownerCtx, applicationId, "OFFER_RECEIVED");
    await move(A.ownerCtx, applicationId, "VISA_FILED");
    expect(await code(move(A.ownerCtx, applicationId, "REFUSED"))).toBe("REASON_REQUIRED");
    await move(A.ownerCtx, applicationId, "APPROVED");
    await move(A.ownerCtx, applicationId, "CLOSED");
    const done = await apps.getApplicationDetail(A.ownerCtx, applicationId);
    expect(done.application).toMatchObject({ status: "CLOSED", version: 7 });
    expect(done.application.submittedAt).not.toBeNull();
    expect(done.application.decidedAt).not.toBeNull();
    expect(done.application.closedAt).not.toBeNull();
    expect(done.nextStatuses).toEqual([]);
    expect(done.application.stages).toHaveLength(8);
    expect(await code(apps.updateApplication(A.ownerCtx, v.applicationUpdateSchema.parse({ applicationId, visaType: "STUDY", country: "Canada", externalRef: "X" })))).toBe("READ_ONLY");

    // Offers only exist for study visas.
    const work = await application(A.ownerCtx, studentId, { visaType: "WORK" });
    await move(A.ownerCtx, work.applicationId, "READY_TO_SUBMIT");
    await move(A.ownerCtx, work.applicationId, "SUBMITTED");
    expect(await code(move(A.ownerCtx, work.applicationId, "OFFER_RECEIVED"))).toBe("INVALID_TRANSITION");

    // Stale version → CONFLICT; two simultaneous moves → exactly one wins.
    const race = await application(A.ownerCtx, studentId);
    const stale = { applicationId: race.applicationId, expectedVersion: 0, reason: null };
    await apps.changeApplicationStatus(A.ownerCtx, { ...stale, status: "DOCUMENTS_PENDING" }, meta);
    expect(await code(apps.changeApplicationStatus(A.ownerCtx, { ...stale, status: "WITHDRAWN", reason: "x" }, meta))).toBe("CONFLICT");
    const results = await Promise.all([
      code(apps.changeApplicationStatus(A.ownerCtx, { applicationId: race.applicationId, expectedVersion: 1, status: "READY_TO_SUBMIT", reason: null }, meta)),
      code(apps.changeApplicationStatus(A.ownerCtx, { applicationId: race.applicationId, expectedVersion: 1, status: "WITHDRAWN", reason: "client" }, meta)),
    ]);
    expect(tally(results)).toEqual({ OK: 1, CONFLICT: 1 });
  });

  it("the submission gate needs every required item verified or waived (waiver needs documents:verify)", async () => {
    const A = await makeAgency("app-gate", "PRO");
    await template(A.ownerCtx, [
      { label: "Transcripts", documentType: "ACADEMIC" },
      { label: "Bank statement", documentType: "BANK_STATEMENT" },
      { label: "Photos", documentType: "OTHER", required: false },
    ]);
    const counsellor = await addMember(A.agency.id, "app-gate", "COUNSELLOR", A.headOffice.id);
    const studentId = await makeStudent(A.ownerCtx, {}, counsellor.membership.id);
    const { applicationId } = await application(counsellor.ctx, studentId);
    const items = (await apps.getApplicationDetail(counsellor.ctx, applicationId)).checklist;
    const [transcripts, bank] = items;

    expect(await code(move(counsellor.ctx, applicationId, "READY_TO_SUBMIT"))).toBe("CHECKLIST_INCOMPLETE");
    // Uploaded but not yet verified still blocks.
    const up = await uploadDocument(counsellor.ctx, { studentId, applicationId, checklistItemId: transcripts!.id });
    expect(await code(move(counsellor.ctx, applicationId, "READY_TO_SUBMIT"))).toBe("CHECKLIST_INCOMPLETE");
    expect(await code(docs.reviewDocument(counsellor.ctx, { documentId: up.documentId, expectedVersion: 1, decision: "VERIFIED" }, meta))).toBe("FORBIDDEN");
    await docs.reviewDocument(A.ownerCtx, { documentId: up.documentId, expectedVersion: 1, decision: "VERIFIED" }, meta);
    // Counsellors can't waive; the owner (documents:verify) can, with a reason.
    expect(await code(apps.waiveChecklistItem(counsellor.ctx, { itemId: bank!.id, reason: "Sponsor letter instead" }, meta))).toBe("FORBIDDEN");
    expect(await code(apps.removeApplicationChecklistItem(counsellor.ctx, bank!.id))).toBe("FORBIDDEN");
    await apps.waiveChecklistItem(A.ownerCtx, { itemId: bank!.id, reason: "Sponsor letter instead" }, meta);
    await move(counsellor.ctx, applicationId, "READY_TO_SUBMIT"); // optional "Photos" never blocks

    const after = await apps.getApplicationDetail(counsellor.ctx, applicationId);
    expect(after.checklist.map((c) => c.state)).toEqual(["VERIFIED", "WAIVED", "MISSING"]);
    // A rejected re-upload blocks submission again.
    const v2 = await uploadDocument(counsellor.ctx, { studentId, documentId: up.documentId });
    expect(v2.versionNumber).toBe(2);
    expect(await code(move(counsellor.ctx, applicationId, "SUBMITTED"))).toBe("CHECKLIST_INCOMPLETE");
  });

  it("visibility follows the student, plus applications assigned directly; filters can't widen; other agencies get NOT_FOUND", async () => {
    const A = await makeAgency("app-scope", "PRO");
    const moh = await branches.createBranch(A.ownerCtx, branchSchema.parse({ name: "Mohali", code: "MOH", city: "Mohali", state: "Punjab" }), meta);
    const c1 = await addMember(A.agency.id, "app-scope", "COUNSELLOR", A.headOffice.id);
    const c2 = await addMember(A.agency.id, "app-scope", "COUNSELLOR", A.headOffice.id);
    const mohManager = await addMember(A.agency.id, "app-scope", "BRANCH_MANAGER", moh.id);
    const s1 = await makeStudent(A.ownerCtx, {}, c1.membership.id);
    const own = await application(A.ownerCtx, s1);
    const forC2 = await application(A.ownerCtx, s1, { assignedMembershipId: c2.membership.id });

    expect((await apps.listApplications(c1.ctx, {})).rows.map((r) => r.id).sort()).toEqual([own.applicationId, forC2.applicationId].sort());
    // c2 sees only the application assigned to them, not the student's other one.
    expect((await apps.listApplications(c2.ctx, {})).rows.map((r) => r.id)).toEqual([forC2.applicationId]);
    expect(await code(apps.getApplicationDetail(c2.ctx, own.applicationId))).toBe("NOT_FOUND");
    expect(await code(apps.changeApplicationStatus(c2.ctx, { applicationId: own.applicationId, status: "DOCUMENTS_PENDING", expectedVersion: 0, reason: null }, meta))).toBe("NOT_FOUND");
    // Another branch's manager: filters can't widen access.
    expect((await apps.listApplications(mohManager.ctx, {})).rows).toEqual([]);
    expect((await apps.listApplications(mohManager.ctx, { branchId: A.headOffice.id })).rows).toEqual([]);
    expect(await code(apps.getApplicationDetail(mohManager.ctx, own.applicationId))).toBe("NOT_FOUND");
    // Assigning to someone outside the student's branch is refused.
    expect(await code(apps.assignApplication(A.ownerCtx, { applicationId: own.applicationId, membershipId: mohManager.membership.id }, meta))).toBe("INVALID_ASSIGNEE");

    const B = await makeAgency("app-scope-b", "PRO");
    expect((await apps.listApplications(B.ownerCtx, {})).rows).toEqual([]);
    expect(await code(apps.getApplicationDetail(B.ownerCtx, own.applicationId))).toBe("NOT_FOUND");
    expect(await code(application(B.ownerCtx, s1))).toBe("NOT_FOUND");
    expect(await code(apps.addApplicationNote(B.ownerCtx, { applicationId: own.applicationId, body: "x" }))).toBe("NOT_FOUND");
  });

  it("status history is append-only, notes and timeline are tied to the application, and only drafts can be deleted", async () => {
    const A = await makeAgency("app-history", "PRO");
    const studentId = await makeStudent(A.ownerCtx);
    const { applicationId } = await application(A.ownerCtx, studentId);
    await apps.addApplicationNote(A.ownerCtx, { applicationId, body: "Called the university" });
    expect((await apps.listApplicationNotes(A.ownerCtx, applicationId)).map((n) => n.body)).toEqual(["Called the university"]);
    const timeline = await apps.getApplicationTimeline(A.ownerCtx, applicationId);
    expect(timeline.map((t) => t.type)).toEqual(["NOTE_ADDED", "APPLICATION_CREATED"]);

    const upd = await sys((tx) => tx.applicationStageHistory.updateMany({ where: { applicationId }, data: { reason: "tampered" } })).catch((e: unknown) => e);
    expect(String(upd)).toMatch(/append-only/);
    const del = await sys((tx) => tx.applicationStageHistory.deleteMany({ where: { applicationId } })).catch((e: unknown) => e);
    expect(String(del)).toMatch(/append-only/);
    // A note can't point at another student's application (composite FK + CHECK).
    const other = await makeStudent(A.ownerCtx);
    const badNote = await sys((tx) => tx.note.create({ data: { agencyId: A.agency.id, studentId: other, applicationId, body: "x", authorUserId: A.owner.id } })).catch((e: unknown) => e);
    expect(String(badNote)).toMatch(/foreign key|violates/i);

    await move(A.ownerCtx, applicationId, "DOCUMENTS_PENDING");
    expect(await code(apps.deleteApplication(A.ownerCtx, applicationId, meta))).toBe("NOT_DRAFT");
    const draft = await application(A.ownerCtx, studentId);
    await apps.deleteApplication(A.ownerCtx, draft.applicationId, meta);
    expect(await code(apps.getApplicationDetail(A.ownerCtx, draft.applicationId))).toBe("NOT_FOUND");
    expect((await apps.listApplications(A.ownerCtx, {})).rows.map((r) => r.id)).toEqual([applicationId]);
    // Numbering never reuses a deleted application's number.
    expect((await application(A.ownerCtx, studentId)).referenceNo).toBe("APP-000003");
    const audit = await sys((tx) => tx.auditLog.findMany({ where: { agencyId: A.agency.id, action: { startsWith: "application." } }, select: { action: true } }));
    expect(audit.map((a) => a.action)).toEqual(expect.arrayContaining(["application.created", "application.status_changed", "application.deleted"]));
  });

  it("student status and the active-client limit are unaffected by applications", async () => {
    const A = await makeAgency("app-students", "STARTER");
    const studentId = await makeStudent(A.ownerCtx);
    await application(A.ownerCtx, studentId);
    expect((await students.getActiveClientUsage(A.ownerCtx)).active).toBe(1);
  });
});
