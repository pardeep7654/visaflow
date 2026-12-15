import { z } from "zod";
import {
  APPLICATION_STATUSES,
  DOCUMENT_MIMES,
  DOCUMENT_TYPES,
  MAX_DOCUMENT_BYTES,
} from "@/lib/applications/constants";
import { DESTINATION_COUNTRIES, EDUCATION_LEVELS, VISA_TYPES } from "@/lib/leads/constants";
import { intake, isoDate, money, optionalEnum, optionalId, text, uuid } from "@/lib/validations/leads";

/*
 * IMPORTANT: every schema here must be IDEMPOTENT (accept its own output).
 * See ARCHITECTURE.md ADR-010.
 */

const country = z.enum(DESTINATION_COUNTRIES, { error: "Select a country" });

const website = z
  .string()
  .trim()
  .nullish()
  .transform((v) => (v ? v : null))
  .refine((v) => v === null || (/^https?:\/\/[^\s]+$/i.test(v) && v.length <= 300), "Enter a full web address (https://…)");

const reason = (max = 500) => z.string().trim().min(3, "Give a short reason").max(max);

// -----------------------------------------------------------------------------
// Catalogue
// -----------------------------------------------------------------------------

export const universitySchema = z.object({
  universityId: optionalId,
  name: z.string().trim().min(2, "Enter the university name").max(150),
  country,
  city: text(80),
  website,
  notes: text(1000),
});
export type UniversityInput = z.input<typeof universitySchema>;

const intakeMonths = z
  .array(z.coerce.number().int().min(1).max(12))
  .max(12)
  .default([])
  .transform((arr) => [...new Set(arr)].sort((a, b) => a - b));

const currency = z
  .string()
  .trim()
  .toUpperCase()
  .nullish()
  .transform((v) => (v ? v : null))
  .refine((v) => v === null || /^[A-Z]{3}$/.test(v), "Use a 3-letter currency code, e.g. CAD");

export const courseSchema = z
  .object({
    courseId: optionalId,
    universityId: uuid,
    name: z.string().trim().min(2, "Enter the course name").max(200),
    level: optionalEnum(EDUCATION_LEVELS),
    durationMonths: z
      .union([z.literal(""), z.null(), z.coerce.number().int("Whole months only").min(1, "At least 1 month").max(120, "At most 120 months")])
      .optional()
      .transform((v) => (v === "" || v === undefined ? null : v)),
    tuitionFee: money,
    currency,
    intakeMonths,
  })
  .refine((d) => d.tuitionFee === null || d.currency !== null, { path: ["currency"], message: "Add the fee currency" });
export type CourseInput = z.input<typeof courseSchema>;

export const catalogueActiveSchema = z.object({ id: uuid, isActive: z.boolean() });

// -----------------------------------------------------------------------------
// Checklist templates
// -----------------------------------------------------------------------------

export const checklistSchema = z.object({
  checklistId: optionalId,
  name: z.string().trim().min(2, "Enter a name").max(120),
  country,
  visaType: z.enum(VISA_TYPES, { error: "Select a visa type" }),
});
export type ChecklistInput = z.input<typeof checklistSchema>;

export const checklistItemSchema = z.object({
  checklistId: uuid,
  itemId: optionalId,
  label: z.string().trim().min(2, "Describe the document").max(150),
  documentType: z.enum(DOCUMENT_TYPES, { error: "Select a document type" }),
  required: z.boolean().default(true),
});
export type ChecklistItemInput = z.input<typeof checklistItemSchema>;

// -----------------------------------------------------------------------------
// Applications
// -----------------------------------------------------------------------------

const applicationFields = {
  visaType: z.enum(VISA_TYPES, { error: "Select a visa type" }),
  country,
  universityId: optionalId,
  courseId: optionalId,
  intake,
  externalRef: text(80),
  /** Submission deadline (drives deadline reminders). */
  deadline: isoDate,
};

const courseNeedsUniversity = <T extends { universityId: string | null; courseId: string | null }>(d: T) => !d.courseId || !!d.universityId;

export const applicationCreateSchema = z
  .object({ studentId: uuid, assignedMembershipId: optionalId, ...applicationFields })
  .refine(courseNeedsUniversity, { path: ["courseId"], message: "Choose the university first" });
export type ApplicationCreateInput = z.input<typeof applicationCreateSchema>;

export const applicationUpdateSchema = z
  .object({ applicationId: uuid, ...applicationFields })
  .refine(courseNeedsUniversity, { path: ["courseId"], message: "Choose the university first" });
export type ApplicationUpdateInput = z.input<typeof applicationUpdateSchema>;

export const applicationStatusSchema = z.object({
  applicationId: uuid,
  status: z.enum(APPLICATION_STATUSES),
  /** The version the user was looking at (optimistic concurrency). */
  expectedVersion: z.number().int().min(0),
  reason: text(500),
});
export type ApplicationStatusInput = z.input<typeof applicationStatusSchema>;

export const applicationAssignSchema = z.object({ applicationId: uuid, membershipId: optionalId });

export const applicationNoteSchema = z.object({
  applicationId: uuid,
  body: z.string().trim().min(1, "Write a note").max(5000),
});
export type ApplicationNoteInput = z.input<typeof applicationNoteSchema>;

export const applicationFiltersSchema = z.object({
  q: z.string().trim().max(100).optional().catch(undefined),
  status: z.enum(APPLICATION_STATUSES).optional().catch(undefined),
  country: z.enum(DESTINATION_COUNTRIES).optional().catch(undefined),
  visaType: z.enum(VISA_TYPES).optional().catch(undefined),
  branchId: uuid.optional().catch(undefined),
  assignee: z.union([z.literal("me"), z.literal("unassigned"), uuid]).optional().catch(undefined),
  intake: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).optional().catch(undefined),
  view: z.enum(["list", "board"]).optional().catch(undefined),
  page: z.coerce.number().int().min(1).max(10_000).optional().catch(undefined),
});
export type ApplicationFilters = z.output<typeof applicationFiltersSchema>;

// Application checklist
export const applicationChecklistItemSchema = z.object({
  applicationId: uuid,
  label: z.string().trim().min(2, "Describe the document").max(150),
  documentType: z.enum(DOCUMENT_TYPES, { error: "Select a document type" }),
  required: z.boolean().default(true),
});
export type ApplicationChecklistItemInput = z.input<typeof applicationChecklistItemSchema>;

export const checklistWaiveSchema = z.object({ itemId: uuid, reason: reason() });
export const checklistLinkSchema = z.object({ itemId: uuid, documentId: optionalId });

// -----------------------------------------------------------------------------
// Documents
// -----------------------------------------------------------------------------

export const documentUploadRequestSchema = z
  .object({
    studentId: uuid,
    /** New version of an existing document… */
    documentId: optionalId,
    /** …or a new document: */
    type: optionalEnum(DOCUMENT_TYPES),
    title: text(150),
    applicationId: optionalId,
    expiryDate: isoDate,
    fileName: z.string().trim().min(1).max(255),
    contentType: z.enum(DOCUMENT_MIMES, { error: "Upload a PDF, JPG, PNG, WebP or Word (.docx) file" }),
    sizeBytes: z
      .number()
      .int()
      .min(1, "The file is empty")
      .max(MAX_DOCUMENT_BYTES, "Files must be 10 MB or smaller"),
  })
  .refine((d) => !!d.documentId || !!d.type, { path: ["type"], message: "Select a document type" });
export type DocumentUploadRequestInput = z.input<typeof documentUploadRequestSchema>;

export const documentUploadCompleteSchema = z.object({
  versionId: uuid,
  /** Optional: attach the document to this application checklist item. */
  checklistItemId: optionalId,
});

export const documentUpdateSchema = z.object({
  documentId: uuid,
  title: z.string().trim().min(2, "Enter a title").max(150),
  type: z.enum(DOCUMENT_TYPES),
  expiryDate: isoDate,
});
export type DocumentUpdateInput = z.input<typeof documentUpdateSchema>;

export const documentReviewSchema = z.discriminatedUnion("decision", [
  z.object({ documentId: uuid, expectedVersion: z.number().int().min(1), decision: z.literal("VERIFIED") }),
  z.object({ documentId: uuid, expectedVersion: z.number().int().min(1), decision: z.literal("REJECTED"), reason: reason() }),
]);
export type DocumentReviewInput = z.input<typeof documentReviewSchema>;

export const documentAccessSchema = z.object({
  documentId: uuid,
  versionNumber: z.number().int().min(1).nullish().transform((v) => v ?? null),
  disposition: z.enum(["inline", "attachment"]).default("attachment"),
});

export const documentFiltersSchema = z.object({
  tab: z.enum(["review", "rejected", "expiring", "missing", "all"]).optional().catch(undefined),
  days: z.coerce.number().refine((n) => n === 30 || n === 60 || n === 90).optional().catch(undefined),
  type: z.enum(DOCUMENT_TYPES).optional().catch(undefined),
  q: z.string().trim().max(100).optional().catch(undefined),
  page: z.coerce.number().int().min(1).max(10_000).optional().catch(undefined),
});
export type DocumentFilters = z.output<typeof documentFiltersSchema>;
