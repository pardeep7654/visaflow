import { z } from "zod";
import {
  CONSENT_SOURCES,
  CONSENT_TYPES,
  EDUCATION_LEVELS,
  FOLLOW_UP_OUTCOMES,
  FOLLOW_UP_TYPES,
  LEAD_PRIORITIES,
  LEAD_STATUSES,
  STUDENT_STATUSES,
  TEST_SCORE_STATUSES,
  TEST_TYPES,
  VISA_TYPES,
} from "@/lib/leads/constants";
import { normalizePhone } from "@/lib/phone";

/*
 * IMPORTANT: every schema here must be IDEMPOTENT (accept its own output).
 * Forms validate on the client and send the PARSED values to the Server
 * Action, which parses them again. See ARCHITECTURE.md ADR-010.
 */

export const uuid = z.uuid("Invalid identifier");

export const text = (max: number, msg?: string) =>
  z
    .string()
    .trim()
    .max(max, msg ?? `Use at most ${max} characters`)
    .nullish()
    .transform((v) => (v ? v : null));

export const optionalId = z
  .string()
  .nullish()
  .transform((v) => (v ? v : null))
  .pipe(uuid.nullable());

export function optionalEnum<const T extends readonly [string, ...string[]]>(values: T, message = "Select a valid option") {
  return z
    .union([z.literal(""), z.null(), z.enum(values, { error: message })])
    .optional()
    .transform((v) => (v ? v : null));
}

const email = z
  .string()
  .trim()
  .toLowerCase()
  .nullish()
  .transform((v) => (v ? v : undefined))
  .pipe(z.email("Enter a valid email address").max(254).optional())
  .transform((v) => v ?? null);

const countryCode = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]{2}$/, "Select a country")
  .default("IN");

export const intake = z
  .string()
  .trim()
  .nullish()
  .transform((v) => (v ? v : null))
  .refine((v) => v === null || /^\d{4}-(0[1-9]|1[0-2])$/.test(v), "Use the format YYYY-MM");

export const money = z
  .union([z.literal(""), z.null(), z.coerce.number({ error: "Enter an amount" })])
  .optional()
  .transform((v) => (v === "" || v === null || v === undefined ? null : v))
  .refine((v) => v === null || (Number.isFinite(v) && v >= 0 && v <= 9_999_999_999), "Enter a valid amount")
  .transform((v) => (v === null ? null : Number(v.toFixed(2))));

export const isoDateTime = z
  .string()
  .refine((v) => !Number.isNaN(Date.parse(v)), "Enter a valid date and time");

export const isoDate = z
  .string()
  .trim()
  .nullish()
  .transform((v) => (v ? v : null))
  .refine((v) => v === null || (/^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v))), "Enter a valid date");

/** Phone fields validated against the chosen country (or an explicit +code). */
function withPhones<T extends z.ZodType<{ phone: string; phoneCountry: string; altPhone?: string | null }>>(schema: T) {
  return schema.superRefine((d, ctx) => {
    if (!normalizePhone(d.phone, d.phoneCountry)) {
      ctx.addIssue({ code: "custom", path: ["phone"], message: "Enter a valid phone number (add the country code if it isn't from the selected country)" });
    }
    if (d.altPhone && !normalizePhone(d.altPhone, d.phoneCountry)) {
      ctx.addIssue({ code: "custom", path: ["altPhone"], message: "Enter a valid phone number" });
    }
  });
}

// -----------------------------------------------------------------------------
// Leads
// -----------------------------------------------------------------------------

export const leadSchema = withPhones(
  z.object({
    fullName: z.string().trim().min(2, "Enter the full name").max(120),
    email,
    phone: z.string().trim().min(5, "Enter a phone number").max(32),
    phoneCountry: countryCode,
    altPhone: text(32),
    city: text(80),
    state: text(80),
    countryOfInterest: text(60),
    preferredDestination: text(120),
    visaType: optionalEnum(VISA_TYPES),
    interestedCourse: text(160),
    educationLevel: optionalEnum(EDUCATION_LEVELS),
    sourceId: optionalId,
    priority: z.enum(LEAD_PRIORITIES).default("MEDIUM"),
    budget: money,
    intake,
    /** Only honoured for users allowed to choose (see lead.service). */
    branchId: optionalId,
    assignedMembershipId: optionalId,
    /** Set after the user reviewed duplicate warnings and chose to continue. */
    acknowledgeDuplicates: z.boolean().optional().default(false),
  }),
);

export type LeadInput = z.input<typeof leadSchema>;
export type LeadData = z.output<typeof leadSchema>;

export const leadStatusChangeSchema = z
  .object({
    leadId: uuid,
    toStatus: z.enum(LEAD_STATUSES),
    reason: text(500),
  })
  .refine((d) => d.toStatus !== "LOST" || !!d.reason, { path: ["reason"], message: "Give a reason for marking the lead as lost" });

export const leadAssignSchema = z.object({
  leadId: uuid,
  /** Empty = unassign. */
  membershipId: optionalId,
  /** Optional branch move (agency-wide users only). */
  branchId: optionalId,
  reason: text(500),
});

export const leadConvertSchema = z.object({
  leadId: uuid,
  /** Counsellor responsible for the student (defaults to the lead's counsellor). */
  assignedMembershipId: optionalId,
});

export const leadIdSchema = uuid;

export const leadFiltersSchema = z.object({
  q: z.string().trim().max(100).optional().catch(undefined),
  status: z.enum(LEAD_STATUSES).optional().catch(undefined),
  priority: z.enum(LEAD_PRIORITIES).optional().catch(undefined),
  sourceId: uuid.optional().catch(undefined),
  branchId: uuid.optional().catch(undefined),
  /** "me" | "unassigned" | membership id */
  assignee: z.union([z.literal("me"), z.literal("unassigned"), uuid]).optional().catch(undefined),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().catch(undefined),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().catch(undefined),
  archived: z.enum(["1"]).optional().catch(undefined),
  page: z.coerce.number().int().min(1).max(10_000).optional().catch(undefined),
});

export type LeadFilters = z.output<typeof leadFiltersSchema>;

export const leadSourceSchema = z.object({
  name: z.string().trim().min(2, "Enter a name").max(60),
});

// -----------------------------------------------------------------------------
// Follow-ups, notes, consent
// -----------------------------------------------------------------------------

const parentRef = z
  .object({ leadId: optionalId, studentId: optionalId })
  .refine((d) => (d.leadId ? 1 : 0) + (d.studentId ? 1 : 0) === 1, { message: "Exactly one of lead or student is required" });

export const followUpSchema = z
  .object({
    leadId: optionalId,
    studentId: optionalId,
    type: z.enum(FOLLOW_UP_TYPES, { error: "Select a type" }),
    scheduledAt: isoDateTime,
    assignedMembershipId: optionalId,
    notes: text(2000),
  })
  .refine((d) => (d.leadId ? 1 : 0) + (d.studentId ? 1 : 0) === 1, { message: "Exactly one of lead or student is required" })
  .refine((d) => Date.parse(d.scheduledAt) > Date.now() - 24 * 3_600_000, { path: ["scheduledAt"], message: "Choose a date that isn't in the past" });

export type FollowUpInput = z.input<typeof followUpSchema>;

export const followUpCompleteSchema = z.object({
  followUpId: uuid,
  outcome: z.enum(FOLLOW_UP_OUTCOMES, { error: "Select an outcome" }),
  notes: text(2000),
});

export type FollowUpCompleteInput = z.input<typeof followUpCompleteSchema>;

export const followUpFiltersSchema = z.object({
  view: z.enum(["list", "calendar"]).optional().catch(undefined),
  mine: z.enum(["1"]).optional().catch(undefined),
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).optional().catch(undefined),
  /** One counsellor's work (members with tasks:read_all). */
  assignee: uuid.optional().catch(undefined),
});

export const noteSchema = z
  .object({ leadId: optionalId, studentId: optionalId, body: z.string().trim().min(1, "Write a note").max(5000) })
  .refine((d) => (d.leadId ? 1 : 0) + (d.studentId ? 1 : 0) === 1, { message: "Exactly one of lead or student is required" });

export type NoteInput = z.input<typeof noteSchema>;

export const consentSchema = z
  .object({
    leadId: optionalId,
    studentId: optionalId,
    type: z.enum(CONSENT_TYPES, { error: "Select a consent type" }),
    source: z.enum(CONSENT_SOURCES, { error: "Select how consent was given" }),
    notes: text(500),
  })
  .refine((d) => (d.leadId ? 1 : 0) + (d.studentId ? 1 : 0) === 1, { message: "Exactly one of lead or student is required" });

export type ConsentInput = z.input<typeof consentSchema>;

export const consentWithdrawSchema = z.object({ consentId: uuid, notes: text(500) });

// -----------------------------------------------------------------------------
// Students
// -----------------------------------------------------------------------------

export const GENDERS = ["Female", "Male", "Other", "Prefer not to say"] as const;
export const MARITAL_STATUSES = ["Single", "Married", "Divorced", "Widowed", "Other"] as const;

export const studentProfileSchema = withPhones(
  z.object({
    studentId: uuid,
    fullName: z.string().trim().min(2, "Enter the full name").max(120),
    dateOfBirth: isoDate.refine((v) => {
      if (v === null) return true;
      const age = (Date.now() - Date.parse(v)) / (365.25 * 86_400_000);
      return age >= 10 && age <= 100;
    }, "Enter a valid date of birth"),
    gender: optionalEnum(GENDERS),
    maritalStatus: optionalEnum(MARITAL_STATUSES),
    nationality: text(60),
    email,
    phone: z.string().trim().min(5, "Enter a phone number").max(32),
    phoneCountry: countryCode,
    altPhone: text(32),
    addressLine1: text(160),
    addressLine2: text(160),
    city: text(80),
    state: text(80),
    postalCode: text(12),
    preferredCountries: z
      .union([z.array(z.string()), z.string()])
      .optional()
      .transform((v) => (Array.isArray(v) ? v : (v ?? "").split(",")))
      .transform((arr) => [...new Set(arr.map((s) => s.trim()).filter(Boolean))].slice(0, 10))
      .refine((arr) => arr.every((s) => s.length <= 60), "Country names are too long"),
    preferredCourses: text(500),
    intake,
    visaType: optionalEnum(VISA_TYPES),
  }),
);

export type StudentProfileInput = z.input<typeof studentProfileSchema>;

export const studentStatusSchema = z.object({ studentId: uuid, status: z.enum(STUDENT_STATUSES) });

export const studentAssignSchema = z.object({ studentId: uuid, membershipId: optionalId });

export const studentFiltersSchema = z.object({
  q: z.string().trim().max(100).optional().catch(undefined),
  status: z.enum(STUDENT_STATUSES).optional().catch(undefined),
  branchId: uuid.optional().catch(undefined),
  assignee: z.union([z.literal("me"), z.literal("unassigned"), uuid]).optional().catch(undefined),
  page: z.coerce.number().int().min(1).max(10_000).optional().catch(undefined),
});

export type StudentFilters = z.output<typeof studentFiltersSchema>;

/** Passport numbers: 6–20 letters/digits (international formats vary). */
export const passportSchema = z
  .object({
    studentId: uuid,
    number: z
      .string()
      .trim()
      .toUpperCase()
      .transform((v) => v.replace(/[\s-]/g, ""))
      .pipe(z.string().regex(/^[A-Z0-9]{6,20}$/, "Enter 6–20 letters or digits")),
    issuingCountry: text(60),
    issueDate: isoDate,
    expiryDate: isoDate,
    placeOfIssue: text(80),
  })
  .refine((d) => !d.issueDate || !d.expiryDate || d.expiryDate > d.issueDate, { path: ["expiryDate"], message: "Expiry must be after the issue date" });

export type PassportInput = z.input<typeof passportSchema>;

const year = z
  .union([z.literal(""), z.null(), z.coerce.number().int()])
  .optional()
  .transform((v) => (v === "" || v === null || v === undefined ? null : v))
  .refine((v) => v === null || (v >= 1950 && v <= 2100), "Enter a valid year");

export const educationSchema = z
  .object({
    studentId: uuid,
    educationId: optionalId,
    level: z.enum(EDUCATION_LEVELS, { error: "Select a level" }),
    institution: z.string().trim().min(2, "Enter the institution").max(160),
    boardOrUniversity: text(160),
    fieldOfStudy: text(120),
    country: text(60),
    startYear: year,
    endYear: year,
    result: text(40),
    backlogs: z
      .union([z.literal(""), z.null(), z.coerce.number().int().min(0, "Cannot be negative").max(99)])
      .optional()
      .transform((v) => (v === "" || v === null || v === undefined ? null : v)),
  })
  .refine((d) => !d.startYear || !d.endYear || d.endYear >= d.startYear, { path: ["endYear"], message: "End year must be after the start year" });

export type EducationInput = z.input<typeof educationSchema>;

/** Overall score ranges per test (sections share the same scale except TOEFL). */
export const TEST_SCORE_RANGES: Record<(typeof TEST_TYPES)[number], { min: number; max: number; step: number; sectionMax?: number }> = {
  IELTS_ACADEMIC: { min: 0, max: 9, step: 0.5 },
  IELTS_GENERAL: { min: 0, max: 9, step: 0.5 },
  PTE_ACADEMIC: { min: 10, max: 90, step: 1 },
  TOEFL_IBT: { min: 0, max: 120, step: 1, sectionMax: 30 },
  DUOLINGO: { min: 10, max: 160, step: 5 },
  CELPIP: { min: 1, max: 12, step: 1 },
  OTHER: { min: 0, max: 200, step: 0.1 },
};

const score = z
  .union([z.literal(""), z.null(), z.coerce.number()])
  .optional()
  .transform((v) => (v === "" || v === null || v === undefined ? null : v));

export const testScoreSchema = z
  .object({
    studentId: uuid,
    testScoreId: optionalId,
    testType: z.enum(TEST_TYPES, { error: "Select a test" }),
    status: z.enum(TEST_SCORE_STATUSES).default("TAKEN"),
    testDate: isoDate,
    overall: score,
    listening: score,
    reading: score,
    writing: score,
    speaking: score,
    expiryDate: isoDate,
  })
  .superRefine((d, ctx) => {
    const r = TEST_SCORE_RANGES[d.testType];
    const check = (field: "overall" | "listening" | "reading" | "writing" | "speaking", max: number) => {
      const v = d[field];
      if (v === null) return;
      if (v < (field === "overall" ? r.min : 0) || v > max) {
        ctx.addIssue({ code: "custom", path: [field], message: `Must be between ${field === "overall" ? r.min : 0} and ${max}` });
      }
    };
    check("overall", r.max);
    for (const f of ["listening", "reading", "writing", "speaking"] as const) check(f, r.sectionMax ?? r.max);
    if (d.status === "TAKEN" && d.overall === null) ctx.addIssue({ code: "custom", path: ["overall"], message: "Enter the overall score" });
  });

export type TestScoreInput = z.input<typeof testScoreSchema>;

export const studentIdSchema = uuid;
export { parentRef };
