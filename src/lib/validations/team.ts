import { z } from "zod";
import { INDIAN_STATES } from "@/lib/constants/regions";
import { PERMISSIONS } from "@/lib/permissions";
import { indianPhoneSchema } from "@/lib/validations/agency";
import { emailSchema } from "@/lib/validations/auth";

export const MEMBERSHIP_ROLES = [
  "OWNER",
  "ADMIN",
  "BRANCH_MANAGER",
  "COUNSELLOR",
  "ACCOUNTANT",
  "DOCUMENT_EXECUTIVE",
] as const;

const uuid = z.uuid("Invalid identifier");

/*
 * IMPORTANT: every schema here must be IDEMPOTENT (accept its own output).
 * Forms validate on the client and send the PARSED values to the Server
 * Action, which parses them again — so "" → null transforms must also accept
 * null as input. tests/unit/phase2.test.ts asserts parse(parse(x)) works.
 */

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `Use at most ${max} characters`)
    .nullish()
    .transform((v) => (v ? v : null));

const optionalPhone = z
  .string()
  .trim()
  .nullish()
  .transform((v) => (v ? v : undefined))
  .pipe(indianPhoneSchema.optional())
  .transform((v) => v ?? null);

const optionalEmail = z
  .string()
  .trim()
  .toLowerCase()
  .nullish()
  .transform((v) => (v ? v : undefined))
  .pipe(z.email("Enter a valid email address").optional())
  .transform((v) => v ?? null);

/** Empty string from a <select> means "no branch". */
const optionalBranchId = z
  .string()
  .nullish()
  .transform((v) => (v ? v : null))
  .pipe(uuid.nullable());

// -----------------------------------------------------------------------------
// Agency profile
// -----------------------------------------------------------------------------

export const agencyProfileSchema = z.object({
  name: z.string().trim().min(2, "Enter the agency name").max(120),
  legalName: optionalText(160),
  email: z.string().trim().toLowerCase().pipe(z.email("Enter a valid email address")),
  phone: indianPhoneSchema,
  website: optionalText(200).refine((v) => v === null || /^https?:\/\/\S+$/.test(v), "Enter a full URL starting with https://"),
  gstin: z
    .string()
    .trim()
    .toUpperCase()
    .nullish()
    .transform((v) => (v ? v : null))
    .refine((v) => v === null || /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(v), "Enter a valid 15-character GSTIN"),
  registrationNumber: optionalText(60),
  establishedYear: z
    .union([z.literal(""), z.null(), z.coerce.number().int()])
    .optional()
    .transform((v) => (v === "" || v === undefined || v === null ? null : v))
    .refine((v) => v === null || (v >= 1900 && v <= new Date().getFullYear()), "Enter a valid year"),
  about: optionalText(1000),
  addressLine1: optionalText(160),
  addressLine2: optionalText(160),
  city: z.string().trim().min(2, "Enter the city").max(80),
  state: z.enum(INDIAN_STATES, { error: "Select a state" }),
  postalCode: z
    .string()
    .trim()
    .nullish()
    .transform((v) => (v ? v : null))
    .refine((v) => v === null || /^[1-9]\d{5}$/.test(v), "Enter a 6-digit PIN code"),
});

export type AgencyProfileInput = z.input<typeof agencyProfileSchema>;
export type AgencyProfileData = z.output<typeof agencyProfileSchema>;

// -----------------------------------------------------------------------------
// Branches
// -----------------------------------------------------------------------------

export const branchSchema = z.object({
  name: z.string().trim().min(2, "Enter the branch name").max(80),
  code: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9-]{2,10}$/, "2–10 letters, numbers or hyphens (e.g. LDH, MOH-2)"),
  phone: optionalPhone,
  email: optionalEmail,
  addressLine1: optionalText(160),
  addressLine2: optionalText(160),
  city: z.string().trim().min(2, "Enter the city").max(80),
  state: z.enum(INDIAN_STATES, { error: "Select a state" }),
  postalCode: z
    .string()
    .trim()
    .nullish()
    .transform((v) => (v ? v : null))
    .refine((v) => v === null || /^[1-9]\d{5}$/.test(v), "Enter a 6-digit PIN code"),
});

export type BranchInput = z.input<typeof branchSchema>;
export type BranchData = z.output<typeof branchSchema>;

export const branchIdSchema = uuid;

export const assignManagerSchema = z.object({
  branchId: uuid,
  /** Empty = remove the manager. */
  membershipId: z
    .string()
    .nullish()
    .transform((v) => (v ? v : null))
    .pipe(uuid.nullable()),
});

// -----------------------------------------------------------------------------
// Staff
// -----------------------------------------------------------------------------

export const inviteSchema = z.object({
  email: emailSchema,
  role: z.enum(MEMBERSHIP_ROLES, { error: "Select a role" }),
  branchId: optionalBranchId,
});

export type InviteInput = z.input<typeof inviteSchema>;

export const updateMemberAccessSchema = z.object({
  membershipId: uuid,
  role: z.enum(MEMBERSHIP_ROLES, { error: "Select a role" }),
  branchId: optionalBranchId,
});

export type UpdateMemberAccessInput = z.input<typeof updateMemberAccessSchema>;

export const membershipIdSchema = uuid;
export const invitationIdSchema = uuid;

// -----------------------------------------------------------------------------
// Role permissions
// -----------------------------------------------------------------------------

export const rolePolicySchema = z.object({
  role: z.enum(["ADMIN", "BRANCH_MANAGER", "COUNSELLOR", "ACCOUNTANT", "DOCUMENT_EXECUTIVE"], {
    error: "The owner role cannot be customised",
  }),
  permissions: z.array(z.enum(PERMISSIONS as unknown as [string, ...string[]])).max(PERMISSIONS.length),
});

// -----------------------------------------------------------------------------
// Invitation acceptance
// -----------------------------------------------------------------------------

export const invitationTokenSchema = z.string().min(20).max(200);

export const acceptWithNewAccountSchema = z
  .object({
    token: invitationTokenSchema,
    name: z.string().trim().min(2, "Enter your full name").max(100),
    password: z
      .string()
      .min(10, "Use at least 10 characters")
      .max(128, "Use at most 128 characters")
      .regex(/[A-Za-z]/, "Include at least one letter")
      .regex(/[0-9]/, "Include at least one number"),
    confirmPassword: z.string(),
  })
  .refine((d) => d.password === d.confirmPassword, { path: ["confirmPassword"], message: "Passwords do not match" });

export type AcceptWithNewAccountInput = z.input<typeof acceptWithNewAccountSchema>;
