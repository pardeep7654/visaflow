import { z } from "zod";
import { MESSAGE_CHANNELS, MESSAGE_LANGUAGES, MESSAGE_PURPOSES } from "@/lib/ai/constants";
import { isoDate, optionalId, text, uuid } from "@/lib/validations/leads";

/* Idempotent schemas — see ARCHITECTURE.md ADR-010. */

export const aiSettingsSchema = z.object({
  enabled: z.boolean(),
  /** Must be ticked (by the owner) to turn AI on or accept a new notice version. */
  acceptNotice: z.boolean().default(false),
  summariesEnabled: z.boolean(),
  scoringEnabled: z.boolean(),
  extractionEnabled: z.boolean(),
});
export type AiSettingsInput = z.input<typeof aiSettingsSchema>;

const target = {
  leadId: optionalId,
  studentId: optionalId,
};
const oneTarget = <T extends { leadId: string | null; studentId: string | null }>(d: T) => (d.leadId ? 1 : 0) + (d.studentId ? 1 : 0) === 1;

export const aiTargetSchema = z.object(target).refine(oneTarget, "Exactly one of lead or student is required");

export const draftRequestSchema = z
  .object({
    ...target,
    purpose: z.enum(MESSAGE_PURPOSES),
    channel: z.enum(MESSAGE_CHANNELS),
    language: z.enum(MESSAGE_LANGUAGES),
    instructions: text(500),
  })
  .refine(oneTarget, "Exactly one of lead or student is required")
  .refine((d) => d.purpose !== "CUSTOM" || !!d.instructions, { path: ["instructions"], message: "Describe the message you need" });
export type DraftRequestInput = z.input<typeof draftRequestSchema>;

export const suggestionIdSchema = z.object({ suggestionId: uuid });

/**
 * Confirming a passport extraction. The passport NUMBER is never read by AI:
 * staff type it (blank = keep the number already on file).
 */
export const applyPassportSchema = z
  .object({
    suggestionId: uuid,
    number: z
      .string()
      .trim()
      .toUpperCase()
      .transform((v) => v.replace(/[\s-]/g, ""))
      .pipe(z.union([z.literal(""), z.string().regex(/^[A-Z0-9]{6,20}$/, "Enter 6–20 letters or digits")]))
      .nullish()
      .transform((v) => (v ? v : null)),
    issuingCountry: text(60),
    issueDate: isoDate,
    expiryDate: isoDate,
    placeOfIssue: text(80),
  })
  .refine((d) => !d.issueDate || !d.expiryDate || d.expiryDate > d.issueDate, { path: ["expiryDate"], message: "Expiry must be after the issue date" });
export type ApplyPassportInput = z.input<typeof applyPassportSchema>;
