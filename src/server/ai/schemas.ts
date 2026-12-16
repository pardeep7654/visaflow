import { z } from "zod";
import { TEST_TYPES } from "@/lib/leads/constants";

/**
 * Structured-output schemas sent to the model (and re-validated on return).
 * Kept flat and simple; length limits are enforced client-side by the SDK.
 */
export const summaryOutput = z.object({
  summary: z.string().describe("3-6 sentence overview for a counsellor"),
  keyPoints: z.array(z.string()).describe("Up to 6 short facts that matter"),
  nextSteps: z.array(z.string()).describe("Up to 4 concrete next actions for staff"),
});
export type SummaryOutput = z.infer<typeof summaryOutput>;

export const draftOutput = z.object({
  subject: z.string().nullable().describe("Email subject line, or null for WhatsApp"),
  body: z.string().describe("The message text, ready for staff to edit and send"),
});
export type DraftOutput = z.infer<typeof draftOutput>;

export const leadScoreOutput = z.object({
  priority: z.enum(["LOW", "MEDIUM", "HIGH", "URGENT"]).describe("Suggested follow-up priority"),
  score: z.number().int().describe("0-100: how promising and time-sensitive the enquiry looks"),
  reasons: z.array(z.string()).describe("2-5 short reasons grounded in the record"),
  nextAction: z.string().describe("One recommended next step for the counsellor"),
});
export type LeadScoreOutput = z.infer<typeof leadScoreOutput>;

const isoDateOrNull = z.string().nullable().describe("YYYY-MM-DD, or null if not visible");

export const passportExtractionOutput = z.object({
  kind: z.literal("PASSPORT"),
  fullName: z.string().nullable(),
  nationality: z.string().nullable(),
  dateOfBirth: isoDateOrNull,
  issueDate: isoDateOrNull,
  expiryDate: isoDateOrNull,
  placeOfIssue: z.string().nullable(),
  issuingCountry: z.string().nullable(),
  confidenceNotes: z.array(z.string()).describe("Anything unclear or unreadable"),
});

export const testScoreExtractionOutput = z.object({
  kind: z.literal("ENGLISH_TEST"),
  testType: z.enum(TEST_TYPES).nullable(),
  candidateName: z.string().nullable(),
  testDate: isoDateOrNull,
  overall: z.number().nullable(),
  listening: z.number().nullable(),
  reading: z.number().nullable(),
  writing: z.number().nullable(),
  speaking: z.number().nullable(),
  confidenceNotes: z.array(z.string()).describe("Anything unclear or unreadable"),
});

export type PassportExtraction = z.infer<typeof passportExtractionOutput>;
export type TestScoreExtraction = z.infer<typeof testScoreExtractionOutput>;
