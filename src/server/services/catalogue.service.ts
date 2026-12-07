import "server-only";
import { isUniqueViolation } from "@/lib/db-errors";
import { AppError, ForbiddenError } from "@/lib/errors";
import type { RequestMeta } from "@/lib/security/request-meta";
import { can, requirePermission } from "@/lib/tenant-guards";
import type { ChecklistInput, ChecklistItemInput, CourseInput, UniversityInput } from "@/lib/validations/applications";
import { withTenant } from "@/server/db/scoped";
import { recordAudit } from "@/server/services/audit.service";
import type { TenantContext } from "@/server/services/tenant-resolver";
import type { z } from "zod";
import type { checklistItemSchema, checklistSchema, courseSchema, universitySchema } from "@/lib/validations/applications";

/**
 * Per-agency catalogue: universities, courses and document checklist
 * templates. Managed with `catalogue:manage`; readable by anyone who works on
 * applications (for the application form).
 */

type University = z.output<typeof universitySchema>;
type Course = z.output<typeof courseSchema>;
type Checklist = z.output<typeof checklistSchema>;
type ChecklistItem = z.output<typeof checklistItemSchema>;
export type { ChecklistInput, ChecklistItemInput, CourseInput, UniversityInput };

function requireCatalogueRead(ctx: TenantContext) {
  if (!can(ctx, "catalogue:manage") && !can(ctx, "applications:read")) throw new ForbiddenError();
}

// -----------------------------------------------------------------------------
// Universities & courses
// -----------------------------------------------------------------------------

export async function listUniversities(ctx: TenantContext, opts: { includeInactive?: boolean } = {}) {
  requireCatalogueRead(ctx);
  return withTenant(ctx.agencyId, (tx) =>
    tx.university.findMany({
      where: { agencyId: ctx.agencyId, ...(opts.includeInactive ? {} : { isActive: true }) },
      orderBy: [{ country: "asc" }, { name: "asc" }],
      select: {
        id: true,
        name: true,
        country: true,
        city: true,
        website: true,
        notes: true,
        isActive: true,
        _count: { select: { applications: true } },
        courses: {
          where: opts.includeInactive ? {} : { isActive: true },
          orderBy: { name: "asc" },
          select: { id: true, name: true, level: true, durationMonths: true, tuitionFee: true, currency: true, intakeMonths: true, isActive: true },
        },
      },
    }),
  );
}

export type UniversityRow = Awaited<ReturnType<typeof listUniversities>>[number];

const duplicateUniversity = () => new AppError("This university is already in your catalogue for that country.", "DUPLICATE", { name: "Already exists" });

export async function saveUniversity(ctx: TenantContext, input: University, meta: RequestMeta) {
  requirePermission(ctx, "catalogue:manage");
  const { universityId, ...data } = input;
  try {
    return await withTenant(ctx.agencyId, async (tx) => {
      if (universityId) {
        const existing = await tx.university.findFirst({ where: { id: universityId, agencyId: ctx.agencyId } });
        if (!existing) throw new AppError("University not found.", "NOT_FOUND");
        await tx.university.update({ where: { id: existing.id }, data });
        await recordAudit({ action: "university.updated", entityType: "University", entityId: existing.id, agencyId: ctx.agencyId, actorUserId: ctx.userId, metadata: { name: data.name, country: data.country }, ...meta }, tx);
        return { id: existing.id };
      }
      const created = await tx.university.create({ data: { agencyId: ctx.agencyId, ...data }, select: { id: true } });
      await recordAudit({ action: "university.created", entityType: "University", entityId: created.id, agencyId: ctx.agencyId, actorUserId: ctx.userId, metadata: { name: data.name, country: data.country }, ...meta }, tx);
      return created;
    });
  } catch (err) {
    if (isUniqueViolation(err)) throw duplicateUniversity();
    throw err;
  }
}

/** Deactivated universities stay on existing applications but can't be chosen for new ones. */
export async function setUniversityActive(ctx: TenantContext, input: { id: string; isActive: boolean }, meta: RequestMeta) {
  requirePermission(ctx, "catalogue:manage");
  await withTenant(ctx.agencyId, async (tx) => {
    const { count } = await tx.university.updateMany({ where: { id: input.id, agencyId: ctx.agencyId }, data: { isActive: input.isActive } });
    if (!count) throw new AppError("University not found.", "NOT_FOUND");
    await recordAudit({ action: "university.updated", entityType: "University", entityId: input.id, agencyId: ctx.agencyId, actorUserId: ctx.userId, metadata: { isActive: input.isActive }, ...meta }, tx);
  });
}

export async function saveCourse(ctx: TenantContext, input: Course, meta: RequestMeta) {
  requirePermission(ctx, "catalogue:manage");
  const { courseId, universityId, ...data } = input;
  try {
    return await withTenant(ctx.agencyId, async (tx) => {
      const university = await tx.university.findFirst({ where: { id: universityId, agencyId: ctx.agencyId } });
      if (!university) throw new AppError("University not found.", "NOT_FOUND");
      if (courseId) {
        // The course must belong to THIS university (moving courses between universities is not allowed).
        const existing = await tx.course.findFirst({ where: { id: courseId, agencyId: ctx.agencyId, universityId } });
        if (!existing) throw new AppError("Course not found.", "NOT_FOUND");
        await tx.course.update({ where: { id: existing.id }, data });
        await recordAudit({ action: "course.updated", entityType: "Course", entityId: existing.id, agencyId: ctx.agencyId, actorUserId: ctx.userId, metadata: { universityId, name: data.name }, ...meta }, tx);
        return { id: existing.id };
      }
      const created = await tx.course.create({ data: { agencyId: ctx.agencyId, universityId, ...data }, select: { id: true } });
      await recordAudit({ action: "course.created", entityType: "Course", entityId: created.id, agencyId: ctx.agencyId, actorUserId: ctx.userId, metadata: { universityId, name: data.name }, ...meta }, tx);
      return created;
    });
  } catch (err) {
    if (isUniqueViolation(err)) throw new AppError("This university already has a course with that name.", "DUPLICATE", { name: "Already exists" });
    throw err;
  }
}

export async function setCourseActive(ctx: TenantContext, input: { id: string; isActive: boolean }, meta: RequestMeta) {
  requirePermission(ctx, "catalogue:manage");
  await withTenant(ctx.agencyId, async (tx) => {
    const { count } = await tx.course.updateMany({ where: { id: input.id, agencyId: ctx.agencyId }, data: { isActive: input.isActive } });
    if (!count) throw new AppError("Course not found.", "NOT_FOUND");
    await recordAudit({ action: "course.updated", entityType: "Course", entityId: input.id, agencyId: ctx.agencyId, actorUserId: ctx.userId, metadata: { isActive: input.isActive }, ...meta }, tx);
  });
}

// -----------------------------------------------------------------------------
// Checklist templates (start empty — each agency defines its own)
// -----------------------------------------------------------------------------

export async function listChecklists(ctx: TenantContext) {
  requireCatalogueRead(ctx);
  return withTenant(ctx.agencyId, (tx) =>
    tx.documentChecklist.findMany({
      where: { agencyId: ctx.agencyId },
      orderBy: [{ country: "asc" }, { visaType: "asc" }],
      select: {
        id: true,
        name: true,
        country: true,
        visaType: true,
        isActive: true,
        items: { orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }], select: { id: true, label: true, documentType: true, required: true } },
      },
    }),
  );
}

export type ChecklistRow = Awaited<ReturnType<typeof listChecklists>>[number];

export async function saveChecklist(ctx: TenantContext, input: Checklist, meta: RequestMeta) {
  requirePermission(ctx, "catalogue:manage");
  const { checklistId, ...data } = input;
  try {
    return await withTenant(ctx.agencyId, async (tx) => {
      if (checklistId) {
        const existing = await tx.documentChecklist.findFirst({ where: { id: checklistId, agencyId: ctx.agencyId } });
        if (!existing) throw new AppError("Checklist not found.", "NOT_FOUND");
        await tx.documentChecklist.update({ where: { id: existing.id }, data });
        await recordAudit({ action: "checklist.updated", entityType: "DocumentChecklist", entityId: existing.id, agencyId: ctx.agencyId, actorUserId: ctx.userId, metadata: { country: data.country, visaType: data.visaType }, ...meta }, tx);
        return { id: existing.id };
      }
      const created = await tx.documentChecklist.create({ data: { agencyId: ctx.agencyId, ...data }, select: { id: true } });
      await recordAudit({ action: "checklist.created", entityType: "DocumentChecklist", entityId: created.id, agencyId: ctx.agencyId, actorUserId: ctx.userId, metadata: { country: data.country, visaType: data.visaType }, ...meta }, tx);
      return created;
    });
  } catch (err) {
    if (isUniqueViolation(err)) throw new AppError("There is already a checklist for this country and visa type.", "DUPLICATE", { visaType: "Already has a checklist" });
    throw err;
  }
}

export async function setChecklistActive(ctx: TenantContext, input: { id: string; isActive: boolean }, meta: RequestMeta) {
  requirePermission(ctx, "catalogue:manage");
  await withTenant(ctx.agencyId, async (tx) => {
    const { count } = await tx.documentChecklist.updateMany({ where: { id: input.id, agencyId: ctx.agencyId }, data: { isActive: input.isActive } });
    if (!count) throw new AppError("Checklist not found.", "NOT_FOUND");
    await recordAudit({ action: "checklist.updated", entityType: "DocumentChecklist", entityId: input.id, agencyId: ctx.agencyId, actorUserId: ctx.userId, metadata: { isActive: input.isActive }, ...meta }, tx);
  });
}

/** Template changes affect NEW applications only; existing applications keep their own copy. */
export async function saveChecklistItem(ctx: TenantContext, input: ChecklistItem) {
  requirePermission(ctx, "catalogue:manage");
  const { checklistId, itemId, ...data } = input;
  try {
    await withTenant(ctx.agencyId, async (tx) => {
      const checklist = await tx.documentChecklist.findFirst({ where: { id: checklistId, agencyId: ctx.agencyId } });
      if (!checklist) throw new AppError("Checklist not found.", "NOT_FOUND");
      if (itemId) {
        const { count } = await tx.documentChecklistItem.updateMany({ where: { id: itemId, agencyId: ctx.agencyId, checklistId }, data });
        if (!count) throw new AppError("Checklist item not found.", "NOT_FOUND");
        return;
      }
      const max = await tx.documentChecklistItem.aggregate({ where: { agencyId: ctx.agencyId, checklistId }, _max: { sortOrder: true } });
      await tx.documentChecklistItem.create({ data: { agencyId: ctx.agencyId, checklistId, ...data, sortOrder: (max._max.sortOrder ?? 0) + 1 } });
    });
  } catch (err) {
    if (isUniqueViolation(err)) throw new AppError("This checklist already has an item with that name.", "DUPLICATE", { label: "Already in the checklist" });
    throw err;
  }
}

export async function deleteChecklistItem(ctx: TenantContext, input: { checklistId: string; itemId: string }) {
  requirePermission(ctx, "catalogue:manage");
  await withTenant(ctx.agencyId, async (tx) => {
    const { count } = await tx.documentChecklistItem.deleteMany({ where: { id: input.itemId, agencyId: ctx.agencyId, checklistId: input.checklistId } });
    if (!count) throw new AppError("Checklist item not found.", "NOT_FOUND");
  });
}
