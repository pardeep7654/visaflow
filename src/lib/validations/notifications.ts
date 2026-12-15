import { z } from "zod";
import { NOTIFICATION_CATEGORIES, WHATSAPP_PURPOSES, WHATSAPP_VARIABLES } from "@/lib/notifications/constants";
import { text, uuid } from "@/lib/validations/leads";

/* Idempotent schemas — see ARCHITECTURE.md ADR-010. */

const dayList = (label: string) =>
  z
    .union([z.string(), z.array(z.coerce.number())])
    .transform((v) => (typeof v === "string" ? v.split(/[\s,]+/).filter(Boolean).map(Number) : v))
    .refine((arr) => arr.every((n) => Number.isInteger(n) && n >= 1 && n <= 365), `${label}: whole days between 1 and 365`)
    .refine((arr) => arr.length <= 5, `${label}: at most 5 values`)
    .transform((arr) => [...new Set(arr)].sort((a, b) => b - a));

export const preferencesSchema = z.object({
  categories: z
    .array(
      z.object({
        category: z.enum(NOTIFICATION_CATEGORIES),
        inApp: z.boolean(),
        email: z.boolean(),
        whatsapp: z.boolean(),
        reminderFrequency: z.enum(["ONCE", "DAILY"]),
      }),
    )
    .min(1)
    .max(NOTIFICATION_CATEGORIES.length)
    .refine((arr) => new Set(arr.map((c) => c.category)).size === arr.length, "Each category once"),
});
export type PreferencesInput = z.input<typeof preferencesSchema>;

export const agencyNotificationSettingsSchema = z.object({
  inAppEnabled: z.boolean(),
  emailEnabled: z.boolean(),
  whatsappEnabled: z.boolean(),
  clientEmailEnabled: z.boolean(),
  clientWhatsappEnabled: z.boolean(),
  emailFromName: text(80).refine((v) => v === null || !/[<>"\r\n]/.test(v), "No < > or quotes"),
  emailReplyTo: z
    .string()
    .trim()
    .toLowerCase()
    .nullish()
    .transform((v) => (v ? v : null))
    .refine((v) => v === null || /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v), "Enter a valid email address"),
  taskDueLeadMinutes: z.coerce.number().int().min(0).max(10080),
  followUpLeadMinutes: z.coerce.number().int().min(0).max(10080),
  documentExpiryDays: dayList("Document expiry reminders"),
  applicationDeadlineDays: dayList("Deadline reminders"),
  missingDocumentIntervalDays: z.coerce.number().int().min(1).max(90),
});
export type AgencyNotificationSettingsInput = z.input<typeof agencyNotificationSettingsSchema>;

const optionalSecret = (min: number, label: string) =>
  z
    .string()
    .trim()
    .nullish()
    .transform((v) => (v ? v : null))
    .refine((v) => v === null || (v.length >= min && v.length <= 1000 && !/\s/.test(v)), `${label} looks invalid`);

export const whatsappConfigSchema = z.object({
  phoneNumberId: z.string().trim().regex(/^[0-9]{5,30}$/, "The phone number ID is a number from WhatsApp Manager"),
  businessAccountId: z.string().trim().regex(/^[0-9]{5,30}$/, "The WhatsApp Business Account ID is a number"),
  displayPhoneNumber: text(30),
  /** Blank on update = keep the stored token. */
  accessToken: optionalSecret(20, "Access token"),
  appSecret: optionalSecret(16, "App secret"),
  defaultLanguage: z.string().trim().regex(/^[a-z]{2,3}(_[A-Z]{2})?$/, "Use a WhatsApp language code, e.g. en or en_US"),
  isEnabled: z.boolean(),
  regenerateVerifyToken: z.boolean().default(false),
});
export type WhatsAppConfigInput = z.input<typeof whatsappConfigSchema>;

export const whatsappTemplateSchema = z
  .object({
    templateId: z
      .string()
      .nullish()
      .transform((v) => (v ? v : null))
      .pipe(uuid.nullable()),
    purpose: z.enum(WHATSAPP_PURPOSES),
    templateName: z.string().trim().regex(/^[a-z0-9_]{1,512}$/, "Use the exact template name (lowercase, digits, underscores)"),
    language: z.string().trim().regex(/^[a-z]{2,3}(_[A-Z]{2})?$/, "Use a WhatsApp language code, e.g. en or hi"),
    category: z.enum(["UTILITY", "MARKETING"]),
    parameters: z
      .union([z.string(), z.array(z.string())])
      .transform((v) => (typeof v === "string" ? v.split(/[\s,]+/).filter(Boolean) : v).map((p) => p.trim()))
      .refine((arr) => arr.length <= 20, "At most 20 parameters"),
    isActive: z.boolean().default(true),
  })
  .superRefine((d, ctx) => {
    const allowed = WHATSAPP_VARIABLES[d.purpose];
    const bad = d.parameters.filter((p) => !allowed.includes(p));
    if (bad.length) ctx.addIssue({ code: "custom", path: ["parameters"], message: `Unknown for this purpose: ${bad.join(", ")}. Available: ${allowed.join(", ")}` });
    // Marketing templates aren't used for reminders/updates (consent rules differ).
    if (d.category === "MARKETING" && d.purpose !== "STAFF_ALERT") ctx.addIssue({ code: "custom", path: ["category"], message: "Reminders and updates must use UTILITY templates" });
  });
export type WhatsAppTemplateInput = z.input<typeof whatsappTemplateSchema>;

export const markReadSchema = z.union([z.object({ ids: z.array(uuid).min(1).max(100) }), z.object({ all: z.literal(true) })]);

export const notificationFiltersSchema = z.object({
  category: z.enum(NOTIFICATION_CATEGORIES).optional().catch(undefined),
  unread: z.enum(["1"]).optional().catch(undefined),
  page: z.coerce.number().int().min(1).max(10_000).optional().catch(undefined),
});

export const deliveryFiltersSchema = z.object({
  tab: z.enum(["log", "failed", "consents"]).optional().catch(undefined),
  status: z.enum(["QUEUED", "PROCESSING", "SENT", "DELIVERED", "READ", "FAILED", "SKIPPED", "CANCELLED"]).optional().catch(undefined),
  channel: z.enum(["IN_APP", "EMAIL", "WHATSAPP"]).optional().catch(undefined),
  page: z.coerce.number().int().min(1).max(10_000).optional().catch(undefined),
});
