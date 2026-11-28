"use server";

import { z } from "zod";
import {
  educationSchema,
  passportSchema,
  studentAssignSchema,
  studentIdSchema,
  studentProfileSchema,
  studentStatusSchema,
  testScoreSchema,
  type EducationInput,
  type PassportInput,
  type StudentProfileInput,
  type TestScoreInput,
} from "@/lib/validations/leads";
import { parseInput, runTenantAction } from "@/server/actions/tenant-action";
import {
  assignStudent,
  changeStudentStatus,
  deleteEducation,
  deleteTestScore,
  revealPassportNumber,
  saveEducation,
  savePassport,
  saveTestScore,
  updateStudentProfile,
} from "@/server/services/student.service";

const id = z.uuid();

export async function updateStudentProfileAction(agencySlug: string, input: StudentProfileInput) {
  return runTenantAction(agencySlug, "student.update_failed", (ctx) => updateStudentProfile(ctx, parseInput(studentProfileSchema, input)));
}

export async function changeStudentStatusAction(agencySlug: string, input: { studentId: string; status: string }) {
  return runTenantAction(agencySlug, "student.status_failed", (ctx, meta) => changeStudentStatus(ctx, parseInput(studentStatusSchema, input), meta));
}

export async function assignStudentAction(agencySlug: string, input: { studentId: string; membershipId?: string | null }) {
  return runTenantAction(agencySlug, "student.assign_failed", (ctx, meta) => assignStudent(ctx, parseInput(studentAssignSchema, input), meta));
}

export async function savePassportAction(agencySlug: string, input: PassportInput) {
  return runTenantAction(agencySlug, "student.passport_failed", (ctx, meta) => savePassport(ctx, parseInput(passportSchema, input), meta));
}

/** Returns the full passport number (students:pii only; audited). Never cached. */
export async function revealPassportAction(agencySlug: string, studentId: string) {
  return runTenantAction(agencySlug, "student.passport_reveal_failed", (ctx, meta) => revealPassportNumber(ctx, parseInput(studentIdSchema, studentId), meta));
}

export async function saveEducationAction(agencySlug: string, input: EducationInput) {
  return runTenantAction(agencySlug, "student.education_failed", (ctx) => saveEducation(ctx, parseInput(educationSchema, input)));
}

export async function deleteEducationAction(agencySlug: string, studentId: string, educationId: string) {
  return runTenantAction(agencySlug, "student.education_delete_failed", (ctx) => deleteEducation(ctx, parseInput(id, studentId), parseInput(id, educationId)));
}

export async function saveTestScoreAction(agencySlug: string, input: TestScoreInput) {
  return runTenantAction(agencySlug, "student.test_score_failed", (ctx) => saveTestScore(ctx, parseInput(testScoreSchema, input)));
}

export async function deleteTestScoreAction(agencySlug: string, studentId: string, testScoreId: string) {
  return runTenantAction(agencySlug, "student.test_score_delete_failed", (ctx) => deleteTestScore(ctx, parseInput(id, studentId), parseInput(id, testScoreId)));
}
