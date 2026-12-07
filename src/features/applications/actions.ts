"use server";

import { z } from "zod";
import {
  applicationAssignSchema,
  applicationChecklistItemSchema,
  applicationCreateSchema,
  applicationNoteSchema,
  applicationStatusSchema,
  applicationUpdateSchema,
  catalogueActiveSchema,
  checklistItemSchema,
  checklistLinkSchema,
  checklistSchema,
  checklistWaiveSchema,
  courseSchema,
  universitySchema,
  type ApplicationChecklistItemInput,
  type ApplicationCreateInput,
  type ApplicationNoteInput,
  type ApplicationStatusInput,
  type ApplicationUpdateInput,
  type ChecklistInput,
  type ChecklistItemInput,
  type CourseInput,
  type UniversityInput,
} from "@/lib/validations/applications";
import { parseInput, runTenantAction } from "@/server/actions/tenant-action";
import {
  addApplicationChecklistItem,
  addApplicationNote,
  assignApplication,
  changeApplicationStatus,
  createApplication,
  deleteApplication,
  linkChecklistDocument,
  removeApplicationChecklistItem,
  removeChecklistWaiver,
  updateApplication,
  waiveChecklistItem,
} from "@/server/services/application.service";
import {
  deleteChecklistItem,
  saveChecklist,
  saveChecklistItem,
  saveCourse,
  saveUniversity,
  setChecklistActive,
  setCourseActive,
  setUniversityActive,
} from "@/server/services/catalogue.service";

const id = z.uuid();

// Applications ---------------------------------------------------------------

export async function createApplicationAction(agencySlug: string, input: ApplicationCreateInput) {
  return runTenantAction(agencySlug, "application.create_failed", (ctx, meta) => createApplication(ctx, parseInput(applicationCreateSchema, input), meta));
}

export async function updateApplicationAction(agencySlug: string, input: ApplicationUpdateInput) {
  return runTenantAction(agencySlug, "application.update_failed", (ctx) => updateApplication(ctx, parseInput(applicationUpdateSchema, input)));
}

export async function changeApplicationStatusAction(agencySlug: string, input: ApplicationStatusInput) {
  return runTenantAction(agencySlug, "application.status_failed", (ctx, meta) => changeApplicationStatus(ctx, parseInput(applicationStatusSchema, input), meta));
}

export async function assignApplicationAction(agencySlug: string, input: { applicationId: string; membershipId?: string | null }) {
  return runTenantAction(agencySlug, "application.assign_failed", (ctx, meta) => assignApplication(ctx, parseInput(applicationAssignSchema, input), meta));
}

export async function deleteApplicationAction(agencySlug: string, applicationId: string) {
  return runTenantAction(agencySlug, "application.delete_failed", (ctx, meta) => deleteApplication(ctx, parseInput(id, applicationId), meta));
}

export async function addApplicationNoteAction(agencySlug: string, input: ApplicationNoteInput) {
  return runTenantAction(agencySlug, "application.note_failed", (ctx) => addApplicationNote(ctx, parseInput(applicationNoteSchema, input)));
}

// Application checklist ------------------------------------------------------

export async function addApplicationChecklistItemAction(agencySlug: string, input: ApplicationChecklistItemInput) {
  return runTenantAction(agencySlug, "application.checklist_add_failed", (ctx) => addApplicationChecklistItem(ctx, parseInput(applicationChecklistItemSchema, input)));
}

export async function removeApplicationChecklistItemAction(agencySlug: string, itemId: string) {
  return runTenantAction(agencySlug, "application.checklist_remove_failed", (ctx) => removeApplicationChecklistItem(ctx, parseInput(id, itemId)));
}

export async function waiveChecklistItemAction(agencySlug: string, input: { itemId: string; reason: string }) {
  return runTenantAction(agencySlug, "application.checklist_waive_failed", (ctx, meta) => waiveChecklistItem(ctx, parseInput(checklistWaiveSchema, input), meta));
}

export async function removeChecklistWaiverAction(agencySlug: string, itemId: string) {
  return runTenantAction(agencySlug, "application.checklist_unwaive_failed", (ctx, meta) => removeChecklistWaiver(ctx, parseInput(id, itemId), meta));
}

export async function linkChecklistDocumentAction(agencySlug: string, input: { itemId: string; documentId: string | null }) {
  return runTenantAction(agencySlug, "application.checklist_link_failed", (ctx) => linkChecklistDocument(ctx, parseInput(checklistLinkSchema, input)));
}

// Catalogue ------------------------------------------------------------------

export async function saveUniversityAction(agencySlug: string, input: UniversityInput) {
  return runTenantAction(agencySlug, "university.save_failed", (ctx, meta) => saveUniversity(ctx, parseInput(universitySchema, input), meta));
}

export async function setUniversityActiveAction(agencySlug: string, input: { id: string; isActive: boolean }) {
  return runTenantAction(agencySlug, "university.toggle_failed", (ctx, meta) => setUniversityActive(ctx, parseInput(catalogueActiveSchema, input), meta));
}

export async function saveCourseAction(agencySlug: string, input: CourseInput) {
  return runTenantAction(agencySlug, "course.save_failed", (ctx, meta) => saveCourse(ctx, parseInput(courseSchema, input), meta));
}

export async function setCourseActiveAction(agencySlug: string, input: { id: string; isActive: boolean }) {
  return runTenantAction(agencySlug, "course.toggle_failed", (ctx, meta) => setCourseActive(ctx, parseInput(catalogueActiveSchema, input), meta));
}

export async function saveChecklistAction(agencySlug: string, input: ChecklistInput) {
  return runTenantAction(agencySlug, "checklist.save_failed", (ctx, meta) => saveChecklist(ctx, parseInput(checklistSchema, input), meta));
}

export async function setChecklistActiveAction(agencySlug: string, input: { id: string; isActive: boolean }) {
  return runTenantAction(agencySlug, "checklist.toggle_failed", (ctx, meta) => setChecklistActive(ctx, parseInput(catalogueActiveSchema, input), meta));
}

export async function saveChecklistItemAction(agencySlug: string, input: ChecklistItemInput) {
  return runTenantAction(agencySlug, "checklist.item_save_failed", (ctx) => saveChecklistItem(ctx, parseInput(checklistItemSchema, input)));
}

export async function deleteChecklistItemAction(agencySlug: string, input: { checklistId: string; itemId: string }) {
  return runTenantAction(agencySlug, "checklist.item_delete_failed", (ctx) =>
    deleteChecklistItem(ctx, parseInput(z.object({ checklistId: id, itemId: id }), input)),
  );
}
