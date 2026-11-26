import { z } from "zod";
import { INDIAN_STATES } from "@/lib/constants/regions";

/** Top-level paths that agency slugs must never shadow. */
export const RESERVED_SLUGS = new Set([
  "admin", "api", "app", "auth", "billing", "check-email", "dashboard", "docs", "forgot-password",
  "help", "invite", "login", "logout", "onboarding", "pricing", "register", "reset-password", "settings",
  "signup", "static", "status", "super-admin", "support", "verify-email", "webhooks", "workspaces",
  "www", "_next",
]);

export const SLUG_PATTERN = /^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$/;

export const agencySlugSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(SLUG_PATTERN, "Use 3–40 lowercase letters, numbers or hyphens (no leading/trailing hyphen)")
  .refine((s) => !s.includes("--"), "Avoid consecutive hyphens")
  .refine((s) => !RESERVED_SLUGS.has(s), "This URL is reserved, please choose another");

/** Indian mobile/landline in loose E.164-ish form: optional +91, 10 digits. */
export const indianPhoneSchema = z
  .string()
  .trim()
  .transform((v) => v.replace(/[\s()-]/g, ""))
  .pipe(z.string().regex(/^(\+91)?[6-9]\d{9}$|^(\+91)?0\d{9,10}$/, "Enter a valid Indian phone number"));

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .transform((v) => (v ? v : undefined));

export const createAgencySchema = z.object({
  name: z.string().trim().min(2, "Enter the agency name").max(120),
  slug: agencySlugSchema,
  email: z.string().trim().toLowerCase().pipe(z.email("Enter a valid email address")),
  phone: indianPhoneSchema,
  city: z.string().trim().min(2, "Enter the city").max(80),
  state: z.enum(INDIAN_STATES, { error: "Select a state" }),
  gstin: z
    .string()
    .trim()
    .toUpperCase()
    .optional()
    .transform((v) => (v ? v : undefined))
    .refine(
      (v) => v === undefined || /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(v),
      "Enter a valid 15-character GSTIN",
    ),
  website: optionalText(200).refine(
    (v) => v === undefined || /^https?:\/\/[^\s]+$/.test(v),
    "Enter a full URL starting with https://",
  ),
});

export type CreateAgencyInput = z.input<typeof createAgencySchema>;
export type CreateAgencyData = z.output<typeof createAgencySchema>;

/** Derives a URL slug suggestion from an agency name. */
export function slugify(name: string): string {
  return name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/-{2,}/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/g, "");
}
