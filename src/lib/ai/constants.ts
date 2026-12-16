import type { AiFeature } from "@/generated/prisma/enums";

/** Bump when the data notice text changes: owners must accept the new version. */
export const AI_DATA_NOTICE_VERSION = 1;

export const AI_DATA_NOTICE = [
  "AI features send parts of your client records to Anthropic (the Claude AI provider) to generate summaries, message drafts, priority suggestions and document details.",
  "VisaFlow sends names, lead/application details, notes and follow-up history. Phone numbers, email addresses, passport numbers and other ID numbers are replaced with placeholders before anything is sent.",
  "Document extraction (if you turn it on) sends the selected document image or PDF itself, which can contain personal data such as a passport number.",
  "Anthropic processes this data to return the result under its commercial API terms (API data is not used to train models by default). Every AI request is logged (who, when, which feature, how many tokens). What is sent is not stored; the AI's answer is saved on the record as a suggestion for staff to review.",
  "AI output can be wrong. Staff must review every suggestion before using it. AI never decides visa eligibility.",
];

export const AI_FEATURE_LABELS: Record<AiFeature, string> = {
  LEAD_SUMMARY: "Lead summary",
  STUDENT_SUMMARY: "Student summary",
  MESSAGE_DRAFT: "Message draft",
  LEAD_SCORE: "Priority suggestion",
  DOCUMENT_EXTRACTION: "Document extraction",
};

/** Tokens reserved against the monthly cap before a call (settled to actual usage after). */
export const AI_RESERVATION: Record<AiFeature, { maxOutputTokens: number; reserve: number }> = {
  LEAD_SUMMARY: { maxOutputTokens: 4000, reserve: 16_000 },
  STUDENT_SUMMARY: { maxOutputTokens: 4000, reserve: 20_000 },
  MESSAGE_DRAFT: { maxOutputTokens: 4000, reserve: 12_000 },
  LEAD_SCORE: { maxOutputTokens: 3000, reserve: 12_000 },
  DOCUMENT_EXTRACTION: { maxOutputTokens: 3000, reserve: 40_000 },
};

/** A PENDING reservation older than this no longer counts (crashed request). */
export const AI_RESERVATION_TTL_MS = 10 * 60_000;

/** Per-member request limit (on top of the agency's monthly token cap). */
export const AI_RATE_LIMIT = { limit: 30, windowSeconds: 10 * 60 };

export const MESSAGE_PURPOSES = ["FOLLOW_UP", "DOCUMENT_REQUEST", "STATUS_UPDATE", "APPOINTMENT_REMINDER", "CUSTOM"] as const;
export type MessagePurpose = (typeof MESSAGE_PURPOSES)[number];
export const MESSAGE_PURPOSE_LABELS: Record<MessagePurpose, string> = {
  FOLLOW_UP: "Follow-up after counselling",
  DOCUMENT_REQUEST: "Request missing documents",
  STATUS_UPDATE: "Application status update",
  APPOINTMENT_REMINDER: "Appointment reminder",
  CUSTOM: "Custom (describe below)",
};

export const MESSAGE_CHANNELS = ["EMAIL", "WHATSAPP"] as const;
export const MESSAGE_LANGUAGES = ["en", "hi", "pa"] as const;
export const MESSAGE_LANGUAGE_LABELS: Record<(typeof MESSAGE_LANGUAGES)[number], string> = { en: "English", hi: "Hindi", pa: "Punjabi" };

/** Documents the assistant can read details from, and the mime types it accepts. */
export const EXTRACTABLE_DOCUMENT_TYPES = ["PASSPORT", "ENGLISH_TEST"] as const;
export const EXTRACTABLE_MIME_TYPES = ["application/pdf", "image/jpeg", "image/png", "image/webp"] as const;
/** The Claude API accepts images up to 5 MB each. */
export const MAX_EXTRACTION_IMAGE_BYTES = 5 * 1024 * 1024;

/** First instant of the current month in Asia/Kolkata (the cap resets then). */
export function istMonthStart(now: Date): Date {
  const ist = new Date(now.getTime() + 5.5 * 3_600_000);
  return new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), 1) - 5.5 * 3_600_000);
}
