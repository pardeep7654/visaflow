import "server-only";
import { enqueueAutomation } from "@/server/automation/enqueue";
import { actorName, CLIENT_VISIBLE_APPLICATION_STATUSES, notifyClient, notifyMembers } from "@/server/notifications/notify";
import {
  APPLICATION_STATUS_LABELS,
  APPLICATION_STATUSES,
  CHECKLIST_GATED_STATUSES,
  canMoveApplication,
  nextApplicationStatuses,
  REASON_REQUIRED_STATUSES,
} from "@/lib/applications/constants";
import { checklistItemState, checklistReadiness, type ReadinessItem } from "@/lib/applications/readiness";
import { AppError, ForbiddenError } from "@/lib/errors";
import { PAGE_SIZE } from "@/lib/leads/constants";
import type { RequestMeta } from "@/lib/security/request-meta";
import { applicationScopeWhere, can, canSeeDocumentType, requirePermission } from "@/lib/tenant-guards";
import type { ApplicationFilters } from "@/lib/validations/applications";
import { withTenant, type Tx } from "@/server/db/scoped";
import { listTimeline, recordActivity } from "@/server/services/activity.service";
import { recordAudit } from "@/server/services/audit.service";
import { loadScopedStudent } from "@/server/services/follow-up.service";
import { listBranchMembersWith } from "@/server/services/lead.service";
import type { TenantContext } from "@/server/services/tenant-resolver";
import type { ApplicationStatus, DocumentType, VisaType } from "@/generated/prisma/enums";
import type { Prisma } from "@/generated/prisma/client";

const notFound = () => new AppError("Application not found.", "NOT_FOUND");

/** Loads a (non-deleted) application the member may see. */
export async function loadScopedApplication(tx: Tx, ctx: TenantContext, applicationId: string) {
  const app = await tx.application.findFirst({
    where: { AND: [applicationScopeWhere(ctx) as Prisma.ApplicationWhereInput, { id: applicationId }] },
    include: { student: { select: { id: true, branchId: true, assignedMembershipId: true, fullName: true, referenceNo: true } } },
  });
  if (!app) throw notFound();
  return app;
}

/** Members who may be assigned applications for a student of `branchId`. */
function listApplicationAssignees(tx: Tx, agencyId: string, branchId: string) {
  return listBranchMembersWith(tx, agencyId, branchId, "applications:manage");
}

async function assertAssignee(tx: Tx, agencyId: string, branchId: string, membershipId: string) {
  const eligible = await listApplicationAssignees(tx, agencyId, branchId);
  if (!eligible.some((m) => m.id === membershipId)) {
    throw new AppError("That team member can't be assigned applications in this branch.", "INVALID_ASSIGNEE", {
      assignedMembershipId: "Choose someone in this student's branch",
    });
  }
}

/** University and course must exist in this agency, be active, and match the destination country. */
async function assertCatalogueChoice(tx: Tx, agencyId: string, input: { country: string; universityId: string | null; courseId: string | null }, current?: { universityId: string | null; courseId: string | null }) {
  if (input.universityId) {
    const uni = await tx.university.findFirst({ where: { id: input.universityId, agencyId } });
    // An inactive university may stay on an application that already has it.
    if (!uni || (!uni.isActive && uni.id !== current?.universityId)) {
      throw new AppError("Choose an active university from your catalogue.", "INVALID_UNIVERSITY", { universityId: "Not available" });
    }
    if (uni.country !== input.country) {
      throw new AppError(`That university is in ${uni.country}, not ${input.country}.`, "COUNTRY_MISMATCH", { universityId: "Different country" });
    }
  }
  if (input.courseId) {
    const course = await tx.course.findFirst({ where: { id: input.courseId, agencyId, universityId: input.universityId ?? undefined } });
    if (!course || (!course.isActive && course.id !== current?.courseId)) {
      throw new AppError("Choose an active course of the selected university.", "INVALID_COURSE", { courseId: "Not available" });
    }
  }
}

// -----------------------------------------------------------------------------
// Reads
// -----------------------------------------------------------------------------

function filterWhere(ctx: TenantContext, f: ApplicationFilters): Prisma.ApplicationWhereInput {
  const where: Prisma.ApplicationWhereInput = {};
  if (f.status) where.status = f.status;
  if (f.country) where.country = f.country;
  if (f.visaType) where.visaType = f.visaType;
  if (f.intake) where.intake = f.intake;
  if (f.branchId) where.student = { branchId: f.branchId };
  if (f.assignee === "me") where.assignedMembershipId = ctx.membershipId;
  else if (f.assignee === "unassigned") where.assignedMembershipId = null;
  else if (f.assignee) where.assignedMembershipId = f.assignee;
  if (f.q) {
    where.OR = [
      { referenceNo: { contains: f.q.toUpperCase() } },
      { externalRef: { contains: f.q, mode: "insensitive" } },
      { student: { fullName: { contains: f.q, mode: "insensitive" } } },
      { student: { referenceNo: { contains: f.q.toUpperCase() } } },
      { university: { name: { contains: f.q, mode: "insensitive" } } },
    ];
  }
  // Scope AND filters: a filter can only narrow, never widen, access.
  return { AND: [applicationScopeWhere(ctx) as Prisma.ApplicationWhereInput, where] };
}

const listSelect = {
  id: true,
  referenceNo: true,
  visaType: true,
  country: true,
  intake: true,
  status: true,
  version: true,
  statusChangedAt: true,
  createdAt: true,
  student: { select: { id: true, fullName: true, referenceNo: true, branch: { select: { name: true } } } },
  university: { select: { name: true } },
  course: { select: { name: true } },
  assignee: { select: { id: true, user: { select: { name: true } } } },
} satisfies Prisma.ApplicationSelect;

export async function listApplications(ctx: TenantContext, f: ApplicationFilters) {
  const page = f.page ?? 1;
  const where = filterWhere(ctx, f);
  return withTenant(ctx.agencyId, async (tx) => {
    const total = await tx.application.count({ where });
    const rows = await tx.application.findMany({ where, orderBy: { createdAt: "desc" }, skip: (page - 1) * PAGE_SIZE, take: PAGE_SIZE, select: listSelect });
    return { rows, total, page, pageCount: Math.max(1, Math.ceil(total / PAGE_SIZE)) };
  });
}

export type ApplicationListRow = Awaited<ReturnType<typeof listApplications>>["rows"][number];

const BOARD_COLUMN_LIMIT = 50;

/** Board view: applications grouped by status (newest activity first, capped per column). */
export async function getApplicationBoard(ctx: TenantContext, f: ApplicationFilters) {
  const where = filterWhere(ctx, { ...f, status: undefined });
  return withTenant(ctx.agencyId, async (tx) => {
    const columns: { status: ApplicationStatus; total: number; rows: ApplicationListRow[] }[] = [];
    for (const status of APPLICATION_STATUSES) {
      const statusWhere = { AND: [where, { status }] };
      const total = await tx.application.count({ where: statusWhere });
      const rows = total ? await tx.application.findMany({ where: statusWhere, orderBy: { statusChangedAt: "desc" }, take: BOARD_COLUMN_LIMIT, select: listSelect }) : [];
      columns.push({ status, total, rows });
    }
    return columns;
  });
}

/** Dashboard counts (scoped). */
export async function getApplicationStats(ctx: TenantContext) {
  const scope = applicationScopeWhere(ctx) as Prisma.ApplicationWhereInput;
  return withTenant(ctx.agencyId, async (tx) => {
    const grouped = await tx.application.groupBy({ by: ["status"], where: scope, _count: { _all: true } });
    const byStatus = Object.fromEntries(APPLICATION_STATUSES.map((s) => [s, 0])) as Record<ApplicationStatus, number>;
    for (const g of grouped) byStatus[g.status] = g._count._all;
    return byStatus;
  });
}

/** Options for the application form: active catalogue + eligible assignees for the student's branch. */
export async function getApplicationFormOptions(ctx: TenantContext, studentId: string) {
  requirePermission(ctx, "applications:manage");
  return withTenant(ctx.agencyId, async (tx) => {
    const student = await loadScopedStudent(tx, ctx, studentId);
    const universities = await tx.university.findMany({
      where: { agencyId: ctx.agencyId, isActive: true },
      orderBy: [{ country: "asc" }, { name: "asc" }],
      select: { id: true, name: true, country: true, courses: { where: { isActive: true }, orderBy: { name: "asc" }, select: { id: true, name: true, intakeMonths: true } } },
    });
    const assignees = await listApplicationAssignees(tx, ctx.agencyId, student.branchId);
    return {
      student: { id: student.id, fullName: student.fullName, referenceNo: student.referenceNo, visaType: student.visaType, preferredCountries: student.preferredCountries, intake: student.intake, assignedMembershipId: student.assignedMembershipId },
      universities,
      assignees,
    };
  });
}

/** Applications of one student (student page tab). */
export async function listStudentApplications(ctx: TenantContext, studentId: string) {
  if (!can(ctx, "applications:read")) return [];
  return withTenant(ctx.agencyId, async (tx) => {
    await loadScopedStudent(tx, ctx, studentId);
    return tx.application.findMany({
      where: { AND: [applicationScopeWhere(ctx) as Prisma.ApplicationWhereInput, { studentId }] },
      orderBy: { createdAt: "desc" },
      select: listSelect,
    });
  });
}

const documentSummary = {
  id: true,
  type: true,
  title: true,
  status: true,
  currentVersion: true,
  deletedAt: true,
  expiryDate: true,
} satisfies Prisma.DocumentSelect;

export async function getApplicationDetail(ctx: TenantContext, applicationId: string) {
  return withTenant(ctx.agencyId, async (tx) => {
    const scoped = await loadScopedApplication(tx, ctx, applicationId);
    const app = await tx.application.findUniqueOrThrow({
      where: { id: scoped.id },
      include: {
        student: { select: { id: true, fullName: true, referenceNo: true, branchId: true, branch: { select: { name: true } } } },
        university: { select: { id: true, name: true, country: true, city: true, website: true } },
        course: { select: { id: true, name: true, level: true, durationMonths: true, tuitionFee: true, currency: true } },
        assignee: { select: { id: true, user: { select: { name: true } } } },
        createdBy: { select: { name: true } },
        checklistItems: {
          orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
          include: { document: { select: documentSummary }, waivedBy: { select: { name: true } } },
        },
        stages: { orderBy: { createdAt: "desc" }, include: { changedBy: { select: { name: true } } } },
      },
    });

    const { checklistItems, ...rest } = app;
    const readiness = checklistReadiness(checklistItems);
    // Passport scans are listed only for members with students:pii.
    const checklist = checklistItems.map((item) => {
      const restricted = !!item.document && !canSeeDocumentType(ctx, item.document.type);
      return {
        id: item.id,
        label: item.label,
        documentType: item.documentType,
        required: item.required,
        state: checklistItemState(item),
        waivedAt: item.waivedAt,
        waiverReason: item.waiverReason,
        waivedBy: item.waivedBy?.name ?? null,
        document: item.document && !item.document.deletedAt && item.document.currentVersion > 0
          ? restricted
            ? { id: null, restricted: true as const, status: item.document.status, title: null, type: item.document.type, expiryDate: null }
            : { id: item.document.id, restricted: false as const, status: item.document.status, title: item.document.title, type: item.document.type, expiryDate: item.document.expiryDate }
          : null,
      };
    });

    const assignees = can(ctx, "applications:manage") ? await listApplicationAssignees(tx, ctx.agencyId, app.student.branchId) : [];
    return {
      application: rest,
      checklist,
      readiness,
      nextStatuses: nextApplicationStatuses(app.status, app.visaType),
      assignees,
    };
  });
}

export type ApplicationDetail = Awaited<ReturnType<typeof getApplicationDetail>>;

export async function getApplicationTimeline(ctx: TenantContext, applicationId: string) {
  return withTenant(ctx.agencyId, async (tx) => {
    const app = await loadScopedApplication(tx, ctx, applicationId);
    return listTimeline(tx, ctx.agencyId, { applicationId: app.id });
  });
}

// -----------------------------------------------------------------------------
// Create / update / delete
// -----------------------------------------------------------------------------

async function nextReferenceNo(tx: Tx, agencyId: string): Promise<string> {
  // Serialise numbering per agency for the rest of this transaction.
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`application-ref:${agencyId}`}))`;
  const count = await tx.application.count({ where: { agencyId } });
  return `APP-${String(count + 1).padStart(6, "0")}`;
}

/** Copies the agency's checklist template for (country, visa type), if one is active. */
async function copyChecklistTemplate(tx: Tx, agencyId: string, app: { id: string; studentId: string; country: string; visaType: VisaType }) {
  const template = await tx.documentChecklist.findFirst({
    where: { agencyId, country: app.country, visaType: app.visaType, isActive: true },
    include: { items: { orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }] } },
  });
  if (!template?.items.length) return 0;
  await tx.applicationChecklistItem.createMany({
    data: template.items.map((item, i) => ({
      agencyId,
      applicationId: app.id,
      studentId: app.studentId,
      label: item.label,
      documentType: item.documentType,
      required: item.required,
      sortOrder: i + 1,
    })),
  });
  return template.items.length;
}

export async function createApplication(
  ctx: TenantContext,
  input: { studentId: string; assignedMembershipId: string | null; visaType: VisaType; country: string; universityId: string | null; courseId: string | null; intake: string | null; externalRef: string | null; deadline?: string | null },
  meta: RequestMeta,
) {
  requirePermission(ctx, "applications:manage");
  return withTenant(ctx.agencyId, async (tx) => {
    const student = await loadScopedStudent(tx, ctx, input.studentId);
    await assertCatalogueChoice(tx, ctx.agencyId, input);

    // Responsible member: chosen (needs leads:assign unless it is yourself), else the student's counsellor, else you.
    let assignee: string | null = null;
    if (input.assignedMembershipId) {
      if (input.assignedMembershipId !== ctx.membershipId && !can(ctx, "leads:assign")) throw new ForbiddenError("You can't assign applications to other team members.");
      await assertAssignee(tx, ctx.agencyId, student.branchId, input.assignedMembershipId);
      assignee = input.assignedMembershipId;
    } else {
      const eligible = await listApplicationAssignees(tx, ctx.agencyId, student.branchId);
      assignee = [student.assignedMembershipId, ctx.membershipId].find((id) => !!id && eligible.some((m) => m.id === id)) ?? null;
    }

    const referenceNo = await nextReferenceNo(tx, ctx.agencyId);
    const app = await tx.application.create({
      data: {
        agencyId: ctx.agencyId,
        studentId: student.id,
        referenceNo,
        visaType: input.visaType,
        country: input.country,
        universityId: input.universityId,
        courseId: input.courseId,
        intake: input.intake,
        externalRef: input.externalRef,
        deadline: input.deadline ? new Date(`${input.deadline}T00:00:00Z`) : null,
        assignedMembershipId: assignee,
        createdByUserId: ctx.userId,
      },
      select: { id: true, referenceNo: true, studentId: true, country: true, visaType: true },
    });
    await tx.applicationStageHistory.create({ data: { agencyId: ctx.agencyId, applicationId: app.id, fromStatus: null, toStatus: "DRAFT", changedByUserId: ctx.userId } });
    const checklistItems = await copyChecklistTemplate(tx, ctx.agencyId, app);
    const data = { referenceNo, country: input.country, visaType: input.visaType, checklistItems };
    await recordActivity(tx, { agencyId: ctx.agencyId, studentId: student.id, applicationId: app.id, type: "APPLICATION_CREATED", actorUserId: ctx.userId, data });
    await recordAudit({ action: "application.created", entityType: "Application", entityId: app.id, agencyId: ctx.agencyId, actorUserId: ctx.userId, metadata: { ...data, studentId: student.id }, ...meta }, tx);
    return { applicationId: app.id, referenceNo };
  });
}

export async function updateApplication(
  ctx: TenantContext,
  input: { applicationId: string; visaType: VisaType; country: string; universityId: string | null; courseId: string | null; intake: string | null; externalRef: string | null; deadline?: string | null },
) {
  requirePermission(ctx, "applications:manage");
  await withTenant(ctx.agencyId, async (tx) => {
    const app = await loadScopedApplication(tx, ctx, input.applicationId);
    if (app.status === "CLOSED") throw new AppError("Closed applications can't be edited.", "READ_ONLY");
    if (input.visaType !== "STUDY" && app.status === "OFFER_RECEIVED") {
      throw new AppError("An application with an offer must stay a study application.", "INVALID_VISA_TYPE", { visaType: "Must be Study" });
    }
    await assertCatalogueChoice(tx, ctx.agencyId, input, app);
    const { applicationId, deadline, ...rest } = input;
    const changed: string[] = (Object.keys(rest) as (keyof typeof rest)[]).filter((k) => (app[k] ?? null) !== (rest[k] ?? null));
    const currentDeadline = app.deadline ? app.deadline.toISOString().slice(0, 10) : null;
    const nextDeadline = deadline === undefined ? currentDeadline : deadline;
    if (nextDeadline !== currentDeadline) changed.push("deadline");
    if (!changed.length) return;
    await tx.application.update({ where: { id: applicationId }, data: { ...rest, deadline: nextDeadline ? new Date(`${nextDeadline}T00:00:00Z`) : null } });
    await recordActivity(tx, { agencyId: ctx.agencyId, studentId: app.studentId, applicationId, type: "APPLICATION_UPDATED", actorUserId: ctx.userId, data: { fields: changed } });
  });
}

/** Only drafts can be deleted (soft delete); later stages are withdrawn or closed instead. */
export async function deleteApplication(ctx: TenantContext, applicationId: string, meta: RequestMeta) {
  requirePermission(ctx, "applications:manage");
  await withTenant(ctx.agencyId, async (tx) => {
    const app = await loadScopedApplication(tx, ctx, applicationId);
    if (app.status !== "DRAFT") throw new AppError("Only draft applications can be deleted. Withdraw or close it instead.", "NOT_DRAFT");
    const { count } = await tx.application.updateMany({ where: { id: app.id, status: "DRAFT", deletedAt: null }, data: { deletedAt: new Date(), deletedByUserId: ctx.userId } });
    if (count !== 1) throw new AppError("This application was just updated by someone else. Refresh and try again.", "CONFLICT");
    // Unlink the application's documents (they stay on the student's file).
    await tx.document.updateMany({ where: { agencyId: ctx.agencyId, applicationId: app.id }, data: { applicationId: null } });
    await recordActivity(tx, { agencyId: ctx.agencyId, studentId: app.studentId, type: "APPLICATION_DELETED", actorUserId: ctx.userId, data: { referenceNo: app.referenceNo } });
    await recordAudit({ action: "application.deleted", entityType: "Application", entityId: app.id, agencyId: ctx.agencyId, actorUserId: ctx.userId, metadata: { referenceNo: app.referenceNo }, ...meta }, tx);
  });
}

// -----------------------------------------------------------------------------
// Workflow
// -----------------------------------------------------------------------------

async function loadReadiness(tx: Tx, agencyId: string, applicationId: string) {
  const items: ReadinessItem[] = await tx.applicationChecklistItem.findMany({
    where: { agencyId, applicationId },
    select: { label: true, required: true, waivedAt: true, document: { select: { status: true, currentVersion: true, deletedAt: true } } },
  });
  return checklistReadiness(items);
}

export async function changeApplicationStatus(
  ctx: TenantContext,
  input: { applicationId: string; status: ApplicationStatus; expectedVersion: number; reason: string | null },
  meta: RequestMeta,
) {
  requirePermission(ctx, "applications:manage");
  await withTenant(ctx.agencyId, async (tx) => {
    const app = await loadScopedApplication(tx, ctx, input.applicationId);
    if (app.version !== input.expectedVersion) throw new AppError("This application was just updated by someone else. Refresh and try again.", "CONFLICT");
    if (!canMoveApplication(app.status, input.status, app.visaType)) {
      throw new AppError(`An application can't move from ${APPLICATION_STATUS_LABELS[app.status]} to ${APPLICATION_STATUS_LABELS[input.status]}.`, "INVALID_TRANSITION");
    }
    if (REASON_REQUIRED_STATUSES.includes(input.status) && !input.reason) {
      throw new AppError("Give a reason for this change.", "REASON_REQUIRED", { reason: "Required" });
    }
    if (CHECKLIST_GATED_STATUSES.includes(input.status)) {
      const readiness = await loadReadiness(tx, ctx.agencyId, app.id);
      if (!readiness.ready) {
        const list = readiness.blocking.slice(0, 5).join(", ") + (readiness.blocking.length > 5 ? ` and ${readiness.blocking.length - 5} more` : "");
        throw new AppError(`Every required document must be verified or waived first. Still needed: ${list}.`, "CHECKLIST_INCOMPLETE");
      }
    }

    const now = new Date();
    const data: Prisma.ApplicationUpdateManyMutationInput = { status: input.status, version: { increment: 1 }, statusChangedAt: now };
    if (input.status === "SUBMITTED" && !app.submittedAt) data.submittedAt = now;
    if (input.status === "APPROVED" || input.status === "REFUSED") data.decidedAt = now;
    if (input.status === "CLOSED") data.closedAt = now;
    const { count } = await tx.application.updateMany({ where: { id: app.id, version: input.expectedVersion, status: app.status, deletedAt: null }, data });
    if (count !== 1) throw new AppError("This application was just updated by someone else. Refresh and try again.", "CONFLICT");

    await tx.applicationStageHistory.create({
      data: { agencyId: ctx.agencyId, applicationId: app.id, fromStatus: app.status, toStatus: input.status, reason: input.reason, changedByUserId: ctx.userId },
    });
    const activity = { from: app.status, to: input.status, ...(input.reason ? { reason: input.reason } : {}) };
    await recordActivity(tx, { agencyId: ctx.agencyId, studentId: app.studentId, applicationId: app.id, type: "APPLICATION_STATUS_CHANGED", actorUserId: ctx.userId, data: activity });
    await recordAudit({ action: "application.status_changed", entityType: "Application", entityId: app.id, agencyId: ctx.agencyId, actorUserId: ctx.userId, metadata: { from: app.status, to: input.status }, ...meta }, tx);
    const event = { applicationId: app.id, referenceNo: app.referenceNo, studentName: app.student.fullName, from: app.status, to: input.status, country: app.country, changedBy: await actorName(tx, ctx.userId) };
    const key = `app-status:${app.id}:${input.expectedVersion + 1}`;
    await notifyMembers(tx, { agencyId: ctx.agencyId, type: "application.status_changed", membershipIds: [app.assignedMembershipId, app.student.assignedMembershipId], excludeMembershipId: ctx.membershipId, payload: event, dedupeKey: key });
    if ((CLIENT_VISIBLE_APPLICATION_STATUSES as readonly string[]).includes(input.status)) {
      await notifyClient(tx, { agencyId: ctx.agencyId, type: "client.application_status", target: { studentId: app.studentId }, payload: event, dedupeKey: key });
    }
    await enqueueAutomation(tx, {
      agencyId: ctx.agencyId,
      trigger: "APPLICATION_STATUS_CHANGED",
      eventKey: key,
      studentId: app.studentId,
      applicationId: app.id,
      facts: { statusTo: input.status, branchId: app.student.branchId, visaType: app.visaType, country: app.country },
    });
  });
}

export async function assignApplication(ctx: TenantContext, input: { applicationId: string; membershipId: string | null }, meta: RequestMeta) {
  requirePermission(ctx, "applications:manage");
  requirePermission(ctx, "leads:assign");
  await withTenant(ctx.agencyId, async (tx) => {
    const app = await loadScopedApplication(tx, ctx, input.applicationId);
    if (app.assignedMembershipId === input.membershipId) return;
    if (input.membershipId) await assertAssignee(tx, ctx.agencyId, app.student.branchId, input.membershipId);
    await tx.application.update({ where: { id: app.id }, data: { assignedMembershipId: input.membershipId } });
    const data = { fromMembershipId: app.assignedMembershipId, toMembershipId: input.membershipId };
    await recordActivity(tx, { agencyId: ctx.agencyId, studentId: app.studentId, applicationId: app.id, type: "APPLICATION_ASSIGNED", actorUserId: ctx.userId, data });
    await recordAudit({ action: "application.assigned", entityType: "Application", entityId: app.id, agencyId: ctx.agencyId, actorUserId: ctx.userId, metadata: data, ...meta }, tx);
  });
}

// -----------------------------------------------------------------------------
// Application checklist
// -----------------------------------------------------------------------------

async function loadChecklistItem(tx: Tx, ctx: TenantContext, itemId: string) {
  const item = await tx.applicationChecklistItem.findFirst({ where: { id: itemId, agencyId: ctx.agencyId } });
  if (!item) throw new AppError("Checklist item not found.", "NOT_FOUND");
  const app = await loadScopedApplication(tx, ctx, item.applicationId);
  return { item, app };
}

function assertOpen(status: ApplicationStatus) {
  if (status === "CLOSED") throw new AppError("Closed applications can't be changed.", "READ_ONLY");
}

export async function addApplicationChecklistItem(ctx: TenantContext, input: { applicationId: string; label: string; documentType: DocumentType; required: boolean }) {
  requirePermission(ctx, "applications:manage");
  try {
    await withTenant(ctx.agencyId, async (tx) => {
      const app = await loadScopedApplication(tx, ctx, input.applicationId);
      assertOpen(app.status);
      const max = await tx.applicationChecklistItem.aggregate({ where: { agencyId: ctx.agencyId, applicationId: app.id }, _max: { sortOrder: true } });
      await tx.applicationChecklistItem.create({
        data: { agencyId: ctx.agencyId, applicationId: app.id, studentId: app.studentId, label: input.label, documentType: input.documentType, required: input.required, sortOrder: (max._max.sortOrder ?? 0) + 1 },
      });
    });
  } catch (err) {
    if (err && typeof err === "object" && "code" in err && err.code === "P2002") {
      throw new AppError("This checklist already has an item with that name.", "DUPLICATE", { label: "Already in the checklist" });
    }
    throw err;
  }
}

/** Removing items changes what the submission gate checks, so it needs the same authority as a waiver. */
export async function removeApplicationChecklistItem(ctx: TenantContext, itemId: string) {
  requirePermission(ctx, "applications:manage");
  await withTenant(ctx.agencyId, async (tx) => {
    const { item, app } = await loadChecklistItem(tx, ctx, itemId);
    assertOpen(app.status);
    if (item.required && !can(ctx, "documents:verify")) throw new ForbiddenError("Only members who verify documents can remove required items. Ask them to waive it instead.");
    await tx.applicationChecklistItem.delete({ where: { id: item.id } });
  });
}

export async function waiveChecklistItem(ctx: TenantContext, input: { itemId: string; reason: string }, meta: RequestMeta) {
  requirePermission(ctx, "documents:verify");
  await withTenant(ctx.agencyId, async (tx) => {
    const { item, app } = await loadChecklistItem(tx, ctx, input.itemId);
    assertOpen(app.status);
    if (item.waivedAt) return;
    await tx.applicationChecklistItem.update({ where: { id: item.id }, data: { waivedAt: new Date(), waivedByUserId: ctx.userId, waiverReason: input.reason } });
    const data = { item: item.label, reason: input.reason };
    await recordActivity(tx, { agencyId: ctx.agencyId, studentId: app.studentId, applicationId: app.id, type: "CHECKLIST_ITEM_WAIVED", actorUserId: ctx.userId, data });
    await recordAudit({ action: "application.checklist_waived", entityType: "Application", entityId: app.id, agencyId: ctx.agencyId, actorUserId: ctx.userId, metadata: data, ...meta }, tx);
  });
}

export async function removeChecklistWaiver(ctx: TenantContext, itemId: string, meta: RequestMeta) {
  requirePermission(ctx, "documents:verify");
  await withTenant(ctx.agencyId, async (tx) => {
    const { item, app } = await loadChecklistItem(tx, ctx, itemId);
    assertOpen(app.status);
    if (!item.waivedAt) return;
    await tx.applicationChecklistItem.update({ where: { id: item.id }, data: { waivedAt: null, waivedByUserId: null, waiverReason: null } });
    await recordActivity(tx, { agencyId: ctx.agencyId, studentId: app.studentId, applicationId: app.id, type: "CHECKLIST_ITEM_RESTORED", actorUserId: ctx.userId, data: { item: item.label } });
    await recordAudit({ action: "application.checklist_waiver_removed", entityType: "Application", entityId: app.id, agencyId: ctx.agencyId, actorUserId: ctx.userId, metadata: { item: item.label }, ...meta }, tx);
  });
}

/** Links one of the student's existing documents to a checklist item (or unlinks with null). */
export async function linkChecklistDocument(ctx: TenantContext, input: { itemId: string; documentId: string | null }) {
  requirePermission(ctx, "documents:upload");
  await withTenant(ctx.agencyId, async (tx) => {
    const { item, app } = await loadChecklistItem(tx, ctx, input.itemId);
    assertOpen(app.status);
    if (input.documentId) {
      const doc = await tx.document.findFirst({ where: { id: input.documentId, agencyId: ctx.agencyId, studentId: app.studentId, deletedAt: null, currentVersion: { gt: 0 } } });
      if (!doc || !canSeeDocumentType(ctx, doc.type)) throw new AppError("Document not found.", "NOT_FOUND");
    }
    await tx.applicationChecklistItem.update({ where: { id: item.id }, data: { documentId: input.documentId } });
  });
}

// -----------------------------------------------------------------------------
// Application notes (stored on the student's Note table with applicationId)
// -----------------------------------------------------------------------------

export async function addApplicationNote(ctx: TenantContext, input: { applicationId: string; body: string }) {
  requirePermission(ctx, "applications:manage");
  return withTenant(ctx.agencyId, async (tx) => {
    const app = await loadScopedApplication(tx, ctx, input.applicationId);
    const note = await tx.note.create({
      data: { agencyId: ctx.agencyId, studentId: app.studentId, applicationId: app.id, body: input.body, authorUserId: ctx.userId },
      select: { id: true },
    });
    await recordActivity(tx, { agencyId: ctx.agencyId, studentId: app.studentId, applicationId: app.id, type: "NOTE_ADDED", actorUserId: ctx.userId, data: { noteId: note.id } });
    return note;
  });
}

export async function listApplicationNotes(ctx: TenantContext, applicationId: string) {
  return withTenant(ctx.agencyId, async (tx) => {
    const app = await loadScopedApplication(tx, ctx, applicationId);
    return tx.note.findMany({
      where: { agencyId: ctx.agencyId, applicationId: app.id },
      orderBy: [{ pinned: "desc" }, { createdAt: "desc" }],
      select: { id: true, body: true, pinned: true, createdAt: true, leadId: true, studentId: true, author: { select: { name: true } } },
    });
  });
}
