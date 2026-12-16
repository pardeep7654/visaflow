import "server-only";
import { AppError, ForbiddenError } from "@/lib/errors";
import { PAGE_SIZE, STUDENT_STATUS_LABELS } from "@/lib/leads/constants";
import { normalizeEmail, normalizePhone } from "@/lib/phone";
import type { RequestMeta } from "@/lib/security/request-meta";
import { decryptPii, encryptPii, maskFromLast4, passportAad } from "@/lib/security/pii-crypto";
import { can, requirePermission, studentScopeWhere } from "@/lib/tenant-guards";
import type { StudentFilters } from "@/lib/validations/leads";
import { withTenant, type Tx } from "@/server/db/scoped";
import { recordActivity } from "@/server/services/activity.service";
import { recordAudit } from "@/server/services/audit.service";
import { loadScopedStudent } from "@/server/services/follow-up.service";
import { listAssignableMembers } from "@/server/services/lead.service";
import { assertActiveClientCapacity } from "@/server/services/plan-limits.service";
import type { TenantContext } from "@/server/services/tenant-resolver";
import type { EducationLevel, StudentStatus, TestScoreStatus, TestType, VisaType } from "@/generated/prisma/enums";
import type { Prisma } from "@/generated/prisma/client";

// -----------------------------------------------------------------------------
// Reads
// -----------------------------------------------------------------------------

export async function listStudents(ctx: TenantContext, f: StudentFilters) {
  const page = f.page ?? 1;
  const scope = studentScopeWhere(ctx) as Prisma.StudentWhereInput;
  const where: Prisma.StudentWhereInput = {};
  if (f.status) where.status = f.status;
  if (f.branchId) where.branchId = f.branchId;
  if (f.assignee === "me") where.assignedMembershipId = ctx.membershipId;
  else if (f.assignee === "unassigned") where.assignedMembershipId = null;
  else if (f.assignee) where.assignedMembershipId = f.assignee;
  if (f.q) {
    const digits = f.q.replace(/\D/g, "");
    where.OR = [
      { fullName: { contains: f.q, mode: "insensitive" } },
      { email: { contains: f.q.toLowerCase() } },
      { referenceNo: { contains: f.q.toUpperCase() } },
      ...(digits.length >= 4 ? [{ phoneE164: { contains: digits } }] : []),
    ];
  }
  // Scope AND filters: a filter can only narrow, never widen, access.
  const finalWhere: Prisma.StudentWhereInput = { AND: [scope, where] };
  return withTenant(ctx.agencyId, async (tx) => {
    const total = await tx.student.count({ where: finalWhere });
    const rows = await tx.student.findMany({
      where: finalWhere,
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
      select: {
        id: true,
        referenceNo: true,
        fullName: true,
        phone: true,
        email: true,
        status: true,
        intake: true,
        preferredCountries: true,
        visaType: true,
        createdAt: true,
        branch: { select: { name: true } },
        assignee: { select: { id: true, user: { select: { name: true } } } },
      },
    });
    return { rows, total, page, pageCount: Math.max(1, Math.ceil(total / PAGE_SIZE)) };
  });
}

export type StudentListRow = Awaited<ReturnType<typeof listStudents>>["rows"][number];

/** Student profile. Never includes the passport number — only a masked summary. */
export async function getStudentDetail(ctx: TenantContext, studentId: string) {
  return withTenant(ctx.agencyId, async (tx) => {
    await loadScopedStudent(tx, ctx, studentId);
    const student = await tx.student.findUniqueOrThrow({
      where: { id: studentId },
      include: {
        branch: { select: { id: true, name: true } },
        assignee: { select: { id: true, user: { select: { name: true } } } },
        convertedBy: { select: { name: true } },
        convertedFor: { select: { user: { select: { name: true } } } },
        lead: { select: { id: true, createdAt: true, source: { select: { name: true } } } },
        passport: { select: { numberLast4: true, issuingCountry: true, issueDate: true, expiryDate: true, placeOfIssue: true, updatedAt: true } },
        education: { orderBy: [{ endYear: "desc" }, { createdAt: "desc" }] },
        testScores: { orderBy: [{ testDate: "desc" }, { createdAt: "desc" }] },
      },
    });
    const { passport, ...rest } = student;
    const assignable = await listAssignableMembers(tx, ctx.agencyId, student.branchId);
    return {
      student: rest,
      passport: passport ? { ...passport, masked: maskFromLast4(passport.numberLast4) } : null,
      assignable,
    };
  });
}

// -----------------------------------------------------------------------------
// Profile, status, assignment
// -----------------------------------------------------------------------------

export async function updateStudentProfile(
  ctx: TenantContext,
  input: {
    studentId: string;
    fullName: string;
    dateOfBirth: string | null;
    gender: string | null;
    maritalStatus: string | null;
    nationality: string | null;
    email: string | null;
    phone: string;
    phoneCountry: string;
    altPhone: string | null;
    addressLine1: string | null;
    addressLine2: string | null;
    city: string | null;
    state: string | null;
    postalCode: string | null;
    preferredCountries: string[];
    preferredCourses: string | null;
    intake: string | null;
    visaType: VisaType | null;
  },
) {
  requirePermission(ctx, "students:update");
  await withTenant(ctx.agencyId, async (tx) => {
    const student = await loadScopedStudent(tx, ctx, input.studentId);
    const { studentId, dateOfBirth, ...rest } = input;
    const next = {
      ...rest,
      email: normalizeEmail(rest.email),
      phoneE164: normalizePhone(rest.phone, rest.phoneCountry)?.e164 ?? null,
      dateOfBirth: dateOfBirth ? new Date(`${dateOfBirth}T00:00:00Z`) : null,
    };
    const changed = (Object.keys(next) as (keyof typeof next)[]).filter((k) => {
      const before = student[k as keyof typeof student];
      const after = next[k];
      if (before instanceof Date || after instanceof Date) return (before as Date | null)?.toISOString() !== (after as Date | null)?.toISOString();
      return JSON.stringify(before ?? null) !== JSON.stringify(after ?? null);
    });
    if (!changed.length) return;
    await tx.student.update({ where: { id: studentId }, data: next });
    await recordActivity(tx, { agencyId: ctx.agencyId, studentId, type: "STUDENT_UPDATED", actorUserId: ctx.userId, data: { fields: changed } });
  });
}

/** Status changes; becoming ACTIVE again is checked against the plan's active-client limit. */
export async function changeStudentStatus(ctx: TenantContext, input: { studentId: string; status: StudentStatus }, meta: RequestMeta) {
  requirePermission(ctx, "students:update");
  await withTenant(ctx.agencyId, async (tx) => {
    const student = await loadScopedStudent(tx, ctx, input.studentId);
    if (student.status === input.status) return;
    if (input.status === "ACTIVE") await assertActiveClientCapacity(tx, ctx.agencyId);
    const { count } = await tx.student.updateMany({ where: { id: student.id, status: student.status }, data: { status: input.status } });
    if (count !== 1) throw new AppError("This student was just updated by someone else. Refresh and try again.", "CONFLICT");
    const data = { from: student.status, to: input.status };
    await recordActivity(tx, { agencyId: ctx.agencyId, studentId: student.id, type: "STUDENT_STATUS_CHANGED", actorUserId: ctx.userId, data });
    await recordAudit({ action: "student.status_changed", entityType: "Student", entityId: student.id, agencyId: ctx.agencyId, actorUserId: ctx.userId, metadata: data, ...meta }, tx);
  });
}

export async function assignStudent(ctx: TenantContext, input: { studentId: string; membershipId: string | null }, meta: RequestMeta) {
  requirePermission(ctx, "leads:assign");
  await withTenant(ctx.agencyId, async (tx) => {
    const student = await loadScopedStudent(tx, ctx, input.studentId);
    if (student.assignedMembershipId === input.membershipId) return;
    if (input.membershipId) {
      const eligible = await listAssignableMembers(tx, ctx.agencyId, student.branchId);
      if (!eligible.some((m) => m.id === input.membershipId)) {
        throw new AppError("That team member can't be assigned students in this branch.", "INVALID_ASSIGNEE", { membershipId: "Choose someone in this branch" });
      }
    }
    await tx.student.update({ where: { id: student.id }, data: { assignedMembershipId: input.membershipId } });
    const data = { fromMembershipId: student.assignedMembershipId, toMembershipId: input.membershipId };
    await recordActivity(tx, { agencyId: ctx.agencyId, studentId: student.id, type: "STUDENT_ASSIGNED", actorUserId: ctx.userId, data });
    await recordAudit({ action: "student.assigned", entityType: "Student", entityId: student.id, agencyId: ctx.agencyId, actorUserId: ctx.userId, metadata: data, ...meta }, tx);
  });
}

// -----------------------------------------------------------------------------
// Passport (sensitive): encrypted at rest; full number only with students:pii.
// -----------------------------------------------------------------------------

export type PassportWrite = { number: string | null; issuingCountry: string | null; issueDate: string | null; expiryDate: string | null; placeOfIssue: string | null };

/**
 * Writes passport details inside the caller's transaction (caller has checked
 * students:pii and scope). `number: null` keeps the stored number and only
 * updates the other fields (the passport must already exist).
 */
export async function writePassport(tx: Tx, ctx: TenantContext, studentId: string, input: PassportWrite, meta: RequestMeta) {
  const fields = {
    issuingCountry: input.issuingCountry,
    issueDate: input.issueDate ? new Date(`${input.issueDate}T00:00:00Z`) : null,
    expiryDate: input.expiryDate ? new Date(`${input.expiryDate}T00:00:00Z`) : null,
    placeOfIssue: input.placeOfIssue,
    updatedByUserId: ctx.userId,
  };
  if (input.number) {
    const { ciphertext, keyVersion } = encryptPii(input.number, passportAad(ctx.agencyId, studentId));
    const data = { numberCiphertext: ciphertext, numberLast4: input.number.slice(-4), keyVersion, ...fields };
    await tx.studentPassport.upsert({ where: { studentId }, update: data, create: { studentId, agencyId: ctx.agencyId, ...data } });
  } else {
    const { count } = await tx.studentPassport.updateMany({ where: { studentId, agencyId: ctx.agencyId }, data: fields });
    if (count !== 1) throw new AppError("Enter the passport number.", "VALIDATION", { number: "Required" });
  }
  // No passport data in activity/audit payloads — only that it changed.
  await recordActivity(tx, { agencyId: ctx.agencyId, studentId, type: "PASSPORT_UPDATED", actorUserId: ctx.userId });
  await recordAudit({ action: "student.passport_updated", entityType: "Student", entityId: studentId, agencyId: ctx.agencyId, actorUserId: ctx.userId, ...meta }, tx);
}

export async function savePassport(
  ctx: TenantContext,
  input: { studentId: string; number: string; issuingCountry: string | null; issueDate: string | null; expiryDate: string | null; placeOfIssue: string | null },
  meta: RequestMeta,
) {
  requirePermission(ctx, "students:pii");
  await withTenant(ctx.agencyId, async (tx) => {
    const student = await loadScopedStudent(tx, ctx, input.studentId);
    const { studentId, ...rest } = input;
    void studentId;
    await writePassport(tx, ctx, student.id, rest, meta);
  });
}

/** Returns the full passport number to an authorised member; every reveal is audited. */
export async function revealPassportNumber(ctx: TenantContext, studentId: string, meta: RequestMeta): Promise<string> {
  if (!can(ctx, "students:pii")) throw new ForbiddenError("You don't have permission to view passport numbers.");
  return withTenant(ctx.agencyId, async (tx) => {
    const student = await loadScopedStudent(tx, ctx, studentId);
    const passport = await tx.studentPassport.findUnique({ where: { studentId: student.id } });
    if (!passport) throw new AppError("No passport details recorded.", "NOT_FOUND");
    const number = decryptPii(passport.numberCiphertext, passportAad(ctx.agencyId, student.id));
    await recordAudit({ action: "student.passport_revealed", entityType: "Student", entityId: student.id, agencyId: ctx.agencyId, actorUserId: ctx.userId, ...meta }, tx);
    return number;
  });
}

// -----------------------------------------------------------------------------
// Education & test scores
// -----------------------------------------------------------------------------

type EducationInput = {
  studentId: string;
  educationId: string | null;
  level: EducationLevel;
  institution: string;
  boardOrUniversity: string | null;
  fieldOfStudy: string | null;
  country: string | null;
  startYear: number | null;
  endYear: number | null;
  result: string | null;
  backlogs: number | null;
};

export async function saveEducation(ctx: TenantContext, input: EducationInput) {
  requirePermission(ctx, "students:update");
  await withTenant(ctx.agencyId, async (tx) => {
    const student = await loadScopedStudent(tx, ctx, input.studentId);
    const { studentId, educationId, ...data } = input;
    if (educationId) {
      const row = await tx.education.findFirst({ where: { id: educationId, agencyId: ctx.agencyId, studentId: student.id } });
      if (!row) throw new AppError("Education record not found.", "NOT_FOUND");
      await tx.education.update({ where: { id: row.id }, data });
    } else {
      await tx.education.create({ data: { agencyId: ctx.agencyId, studentId, ...data } });
    }
    await recordActivity(tx, { agencyId: ctx.agencyId, studentId, type: "EDUCATION_UPDATED", actorUserId: ctx.userId, data: { action: educationId ? "updated" : "added", level: input.level } });
  });
}

export async function deleteEducation(ctx: TenantContext, studentId: string, educationId: string) {
  requirePermission(ctx, "students:update");
  await withTenant(ctx.agencyId, async (tx) => {
    const student = await loadScopedStudent(tx, ctx, studentId);
    const { count } = await tx.education.deleteMany({ where: { id: educationId, agencyId: ctx.agencyId, studentId: student.id } });
    if (!count) throw new AppError("Education record not found.", "NOT_FOUND");
    await recordActivity(tx, { agencyId: ctx.agencyId, studentId, type: "EDUCATION_UPDATED", actorUserId: ctx.userId, data: { action: "removed" } });
  });
}

export type TestScoreInput = {
  studentId: string;
  testScoreId: string | null;
  testType: TestType;
  status: TestScoreStatus;
  testDate: string | null;
  overall: number | null;
  listening: number | null;
  reading: number | null;
  writing: number | null;
  speaking: number | null;
  expiryDate: string | null;
};

/** Writes a test score inside the caller's transaction (caller has checked students:update and scope). */
export async function writeTestScore(tx: Tx, ctx: TenantContext, input: TestScoreInput) {
  const { studentId, testScoreId, testDate, expiryDate, ...scores } = input;
  const testDay = testDate ? new Date(`${testDate}T00:00:00Z`) : null;
  // IELTS/PTE/TOEFL/Duolingo results are generally valid for 2 years.
  const expiry = expiryDate
    ? new Date(`${expiryDate}T00:00:00Z`)
    : testDay && input.status === "TAKEN"
      ? new Date(Date.UTC(testDay.getUTCFullYear() + 2, testDay.getUTCMonth(), testDay.getUTCDate()))
      : null;
  const data = { ...scores, testDate: testDay, expiryDate: expiry };
  if (testScoreId) {
    const row = await tx.testScore.findFirst({ where: { id: testScoreId, agencyId: ctx.agencyId, studentId } });
    if (!row) throw new AppError("Test score not found.", "NOT_FOUND");
    await tx.testScore.update({ where: { id: row.id }, data });
  } else {
    await tx.testScore.create({ data: { agencyId: ctx.agencyId, studentId, ...data } });
  }
  await recordActivity(tx, { agencyId: ctx.agencyId, studentId, type: "TEST_SCORE_UPDATED", actorUserId: ctx.userId, data: { action: testScoreId ? "updated" : "added", testType: input.testType } });
}

export async function saveTestScore(ctx: TenantContext, input: TestScoreInput) {
  requirePermission(ctx, "students:update");
  await withTenant(ctx.agencyId, async (tx) => {
    const student = await loadScopedStudent(tx, ctx, input.studentId);
    await writeTestScore(tx, ctx, { ...input, studentId: student.id });
  });
}

export async function deleteTestScore(ctx: TenantContext, studentId: string, testScoreId: string) {
  requirePermission(ctx, "students:update");
  await withTenant(ctx.agencyId, async (tx) => {
    const student = await loadScopedStudent(tx, ctx, studentId);
    const { count } = await tx.testScore.deleteMany({ where: { id: testScoreId, agencyId: ctx.agencyId, studentId: student.id } });
    if (!count) throw new AppError("Test score not found.", "NOT_FOUND");
    await recordActivity(tx, { agencyId: ctx.agencyId, studentId, type: "TEST_SCORE_UPDATED", actorUserId: ctx.userId, data: { action: "removed" } });
  });
}

/** Active-client usage for the dashboard / students page. */
export async function getActiveClientUsage(ctx: TenantContext) {
  return withTenant(ctx.agencyId, async (tx) => {
    const sub = await tx.subscription.findUnique({ where: { agencyId: ctx.agencyId }, select: { plan: { select: { name: true, maxActiveClients: true } } } });
    const active = await tx.student.count({ where: { agencyId: ctx.agencyId, status: "ACTIVE" } });
    return { active, limit: sub?.plan.maxActiveClients ?? null, planName: sub?.plan.name ?? "" };
  });
}

export { STUDENT_STATUS_LABELS };
