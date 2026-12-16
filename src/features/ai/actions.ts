"use server";

import { z } from "zod";
import { aiSettingsSchema, aiTargetSchema, applyPassportSchema, draftRequestSchema, suggestionIdSchema, type AiSettingsInput, type ApplyPassportInput, type DraftRequestInput } from "@/lib/validations/ai";
import { parseInput, runTenantAction } from "@/server/actions/tenant-action";
import {
  applyLeadPriority,
  applyPassportExtraction,
  applyTestScoreExtraction,
  dismissSuggestion,
  draftMessage,
  extractDocumentDetails,
  markDraftUsed,
  saveAiSettings,
  suggestLeadPriority,
  summariseLead,
  summariseStudent,
} from "@/server/ai/service";

const id = z.uuid();

export async function saveAiSettingsAction(agencySlug: string, input: AiSettingsInput) {
  return runTenantAction(agencySlug, "ai.settings_failed", (ctx, meta) => saveAiSettings(ctx, parseInput(aiSettingsSchema, input), meta));
}

export async function summariseAction(agencySlug: string, input: { leadId?: string | null; studentId?: string | null }) {
  return runTenantAction(agencySlug, "ai.summary_failed", async (ctx) => {
    const t = parseInput(aiTargetSchema, input);
    return t.leadId ? summariseLead(ctx, t.leadId) : summariseStudent(ctx, t.studentId!);
  });
}

export async function suggestPriorityAction(agencySlug: string, leadId: string) {
  return runTenantAction(agencySlug, "ai.score_failed", (ctx) => suggestLeadPriority(ctx, parseInput(id, leadId)));
}

export async function draftMessageAction(agencySlug: string, input: DraftRequestInput) {
  return runTenantAction(agencySlug, "ai.draft_failed", (ctx) => draftMessage(ctx, parseInput(draftRequestSchema, input)));
}

export async function extractDocumentAction(agencySlug: string, documentId: string) {
  return runTenantAction(agencySlug, "ai.extract_failed", (ctx) => extractDocumentDetails(ctx, parseInput(id, documentId)));
}

export async function dismissSuggestionAction(agencySlug: string, suggestionId: string) {
  return runTenantAction(agencySlug, "ai.dismiss_failed", (ctx, meta) => dismissSuggestion(ctx, parseInput(suggestionIdSchema, { suggestionId }).suggestionId, meta), { message: "Suggestion dismissed" });
}

export async function applyPriorityAction(agencySlug: string, suggestionId: string) {
  return runTenantAction(agencySlug, "ai.apply_failed", (ctx, meta) => applyLeadPriority(ctx, parseInput(suggestionIdSchema, { suggestionId }).suggestionId, meta));
}

export async function markDraftUsedAction(agencySlug: string, suggestionId: string) {
  return runTenantAction(agencySlug, "ai.apply_failed", (ctx, meta) => markDraftUsed(ctx, parseInput(suggestionIdSchema, { suggestionId }).suggestionId, meta));
}

export async function applyPassportAction(agencySlug: string, input: ApplyPassportInput) {
  return runTenantAction(agencySlug, "ai.apply_failed", (ctx, meta) => applyPassportExtraction(ctx, parseInput(applyPassportSchema, input), meta));
}

export async function applyTestScoreAction(agencySlug: string, suggestionId: string, score: unknown) {
  return runTenantAction(agencySlug, "ai.apply_failed", (ctx, meta) => applyTestScoreExtraction(ctx, parseInput(suggestionIdSchema, { suggestionId }).suggestionId, score, meta));
}
