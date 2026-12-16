import "server-only";
import type { z } from "zod";
import {
  AI_DATA_NOTICE_VERSION,
  AI_RATE_LIMIT,
  AI_RESERVATION,
  AI_RESERVATION_TTL_MS,
  EXTRACTABLE_DOCUMENT_TYPES,
  EXTRACTABLE_MIME_TYPES,
  MAX_EXTRACTION_IMAGE_BYTES,
  istMonthStart,
} from "@/lib/ai/constants";
import { redactText } from "@/lib/ai/redact";
import { AppError, ForbiddenError } from "@/lib/errors";
import { can, canSeeDocumentType, requirePermission } from "@/lib/tenant-guards";
import type { aiSettingsSchema, applyPassportSchema } from "@/lib/validations/ai";
import { testScoreSchema } from "@/lib/validations/leads";
import { zodFieldErrors } from "@/lib/action-result";
import { withTenant, type Tx } from "@/server/db/scoped";
import { storage } from "@/server/storage";
import { recordActivity } from "@/server/services/activity.service";
import { recordAudit } from "@/server/services/audit.service";
import type { RequestMeta } from "@/lib/security/request-meta";
import { loadScopedDocument } from "@/server/services/document.service";
import { loadScopedStudent } from "@/server/services/follow-up.service";
import { loadScopedLead } from "@/server/services/lead.service";
import { getAiPlan } from "@/server/services/plan-limits.service";
import { enforceRateLimit } from "@/server/services/rate-limit.service";
import { writePassport, writeTestScore } from "@/server/services/student.service";
import type { TenantContext } from "@/server/services/tenant-resolver";
import type { AiFeature, Prisma } from "@/generated/prisma/client";
import { leadContext, studentContext } from "./context";
import { DRAFT_PURPOSE_HINT, draftSystem, EXTRACTION_SYSTEM, SCORE_SYSTEM, SUMMARY_SYSTEM } from "./prompts";
import { getAiProvider, type AiContent } from "./provider";
import { draftOutput, leadScoreOutput, passportExtractionOutput, summaryOutput, testScoreExtractionOutput, type LeadScoreOutput, type PassportExtraction, type TestScoreExtraction } from "./schemas";

// =============================================================================
// Settings, availability and usage
// =============================================================================

const DEFAULT_AI_SETTINGS = { enabled: false, summariesEnabled: true, scoringEnabled: true, extractionEnabled: false, dataNoticeVersion: null as number | null, dataNoticeAcceptedAt: null as Date | null };

async function loadAiSettings(tx: Tx, agencyId: string) {
  return (await tx.agencyAiSettings.findUnique({ where: { agencyId } })) ?? { ...DEFAULT_AI_SETTINGS, agencyId };
}

/** Tokens counted against this month's cap: settled usage + live reservations. */
export async function monthlyUsage(tx: Tx, agencyId: string, now: Date) {
  const since = istMonthStart(now);
  const [settled, pending] = await Promise.all([
    tx.aiRequest.aggregate({ where: { agencyId, createdAt: { gte: since }, status: { not: "PENDING" } }, _sum: { inputTokens: true, outputTokens: true } }),
    tx.aiRequest.aggregate({ where: { agencyId, status: "PENDING", createdAt: { gte: new Date(Math.max(since.getTime(), now.getTime() - AI_RESERVATION_TTL_MS)) } }, _sum: { reservedTokens: true } }),
  ]);
  return { used: (settled._sum.inputTokens ?? 0) + (settled._sum.outputTokens ?? 0), reserved: pending._sum.reservedTokens ?? 0, since };
}

export type AiAvailability =
  | { available: true; summaries: boolean; scoring: boolean; extraction: boolean; remainingTokens: number }
  | { available: false; reason: string };

async function availability(tx: Tx, ctx: TenantContext, now: Date): Promise<AiAvailability> {
  if (!can(ctx, "ai:use")) return { available: false, reason: "You don't have access to the AI assistant." };
  const plan = await getAiPlan(tx, ctx.agencyId);
  if (!plan.included) return { available: false, reason: `The AI assistant is included in the Growth and Pro plans. Your agency is on ${plan.planName || "another plan"}.` };
  const settings = await loadAiSettings(tx, ctx.agencyId);
  if (!settings.enabled) return { available: false, reason: "The AI assistant is turned off. The agency owner can turn it on in Settings → AI & automation." };
  if (settings.dataNoticeVersion !== AI_DATA_NOTICE_VERSION) return { available: false, reason: "The AI data notice has changed. The agency owner needs to review and accept it in Settings → AI & automation." };
  const provider = await getAiProvider();
  if (!provider.configured) return { available: false, reason: "AI isn't configured on this server yet (no provider key)." };
  const { used, reserved } = await monthlyUsage(tx, ctx.agencyId, now);
  return { available: true, summaries: settings.summariesEnabled, scoring: settings.scoringEnabled, extraction: settings.extractionEnabled, remainingTokens: Math.max(0, plan.monthlyTokens - used - reserved) };
}

export async function getAiAvailability(ctx: TenantContext): Promise<AiAvailability> {
  return withTenant(ctx.agencyId, (tx) => availability(tx, ctx, new Date()));
}

export async function getAiSetup(ctx: TenantContext) {
  requirePermission(ctx, "agency:settings");
  const now = new Date();
  const provider = await getAiProvider();
  return withTenant(ctx.agencyId, async (tx) => {
    const [settings, plan, usage] = await Promise.all([loadAiSettings(tx, ctx.agencyId), getAiPlan(tx, ctx.agencyId), monthlyUsage(tx, ctx.agencyId, now)]);
    return {
      settings: { enabled: settings.enabled, summariesEnabled: settings.summariesEnabled, scoringEnabled: settings.scoringEnabled, extractionEnabled: settings.extractionEnabled, dataNoticeAcceptedAt: settings.dataNoticeAcceptedAt, noticeCurrent: settings.dataNoticeVersion === AI_DATA_NOTICE_VERSION },
      plan,
      usage,
      provider: { configured: provider.configured, model: provider.model },
      canEnable: ctx.role === "OWNER",
    };
  });
}

export async function saveAiSettings(ctx: TenantContext, input: z.output<typeof aiSettingsSchema>, meta: RequestMeta) {
  requirePermission(ctx, "agency:settings");
  await withTenant(ctx.agencyId, async (tx) => {
    const current = await loadAiSettings(tx, ctx.agencyId);
    const noticeCurrent = current.dataNoticeVersion === AI_DATA_NOTICE_VERSION;
    const turningOn = input.enabled && !(current.enabled && noticeCurrent);
    const extractionOn = input.extractionEnabled && !current.extractionEnabled;
    // Turning AI on, accepting a new notice, or starting to send documents: owner only.
    if ((turningOn || extractionOn) && ctx.role !== "OWNER") throw new ForbiddenError("Only the agency owner can turn on AI features that send data to the AI provider.");
    if (turningOn && !input.acceptNotice) throw new AppError("Read and accept the AI data notice to turn the assistant on.", "NOTICE_REQUIRED", { acceptNotice: "Required" });
    if (input.enabled) {
      const plan = await getAiPlan(tx, ctx.agencyId);
      if (!plan.included) throw new AppError(`The AI assistant is included in the Growth and Pro plans. Your agency is on ${plan.planName || "another plan"}.`, "PLAN_FEATURE");
    }
    const accept = turningOn ? { dataNoticeVersion: AI_DATA_NOTICE_VERSION, dataNoticeAcceptedAt: new Date(), dataNoticeAcceptedByUserId: ctx.userId } : {};
    const data = { enabled: input.enabled, summariesEnabled: input.summariesEnabled, scoringEnabled: input.scoringEnabled, extractionEnabled: input.extractionEnabled, updatedByUserId: ctx.userId, ...accept };
    // Not upsert: Postgres checks the notice CHECK on the would-be INSERT row even when it conflicts.
    const exists = await tx.agencyAiSettings.findUnique({ where: { agencyId: ctx.agencyId }, select: { agencyId: true } });
    if (exists) await tx.agencyAiSettings.update({ where: { agencyId: ctx.agencyId }, data });
    else await tx.agencyAiSettings.create({ data: { agencyId: ctx.agencyId, ...data } });
    await recordAudit(
      {
        action: "ai.settings_updated",
        entityType: "Agency",
        entityId: ctx.agencyId,
        agencyId: ctx.agencyId,
        actorUserId: ctx.userId,
        metadata: { enabled: input.enabled, summariesEnabled: input.summariesEnabled, scoringEnabled: input.scoringEnabled, extractionEnabled: input.extractionEnabled, noticeAccepted: turningOn ? AI_DATA_NOTICE_VERSION : null },
        ...meta,
      },
      tx,
    );
  });
}

export async function listAiRequests(ctx: TenantContext, page = 1) {
  requirePermission(ctx, "agency:settings");
  const take = 25;
  return withTenant(ctx.agencyId, async (tx) => {
    const where = { agencyId: ctx.agencyId };
    const [rows, total] = await Promise.all([
      tx.aiRequest.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip: (page - 1) * take,
        take,
        select: { id: true, feature: true, status: true, model: true, inputTokens: true, outputTokens: true, latencyMs: true, errorCode: true, createdAt: true, user: { select: { name: true } } },
      }),
      tx.aiRequest.count({ where }),
    ]);
    return { rows, total, page, pageCount: Math.max(1, Math.ceil(total / take)) };
  });
}

// =============================================================================
// Running a feature: gate → reserve → call → settle
// =============================================================================

type Target = { leadId?: string | null; studentId?: string | null; documentId?: string | null };
type Prepared<T> = { system: string; content: AiContent[]; schema: z.ZodType<T>; effort: "low" | "medium" | "high" };

async function execute<T>(
  ctx: TenantContext,
  feature: AiFeature,
  target: Target,
  prepare: (tx: Tx, now: Date) => Promise<Prepared<T>>,
  featureEnabled: (a: Extract<AiAvailability, { available: true }>) => boolean,
): Promise<{ suggestionId: string; output: T }> {
  requirePermission(ctx, "ai:use");
  await enforceRateLimit(`ai:${ctx.agencyId}:${ctx.membershipId}`, AI_RATE_LIMIT);
  const provider = await getAiProvider();
  const now = new Date();
  const { maxOutputTokens, reserve } = AI_RESERVATION[feature];

  const { requestId, prepared } = await withTenant(ctx.agencyId, async (tx) => {
    const a = await availability(tx, ctx, now);
    if (!a.available) throw new AppError(a.reason, "AI_UNAVAILABLE");
    if (!featureEnabled(a)) throw new AppError("This AI feature is turned off for your agency.", "AI_UNAVAILABLE");
    const prepared = await prepare(tx, now);
    // Serialise reservations per agency so concurrent requests can't overrun the cap.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`ai-cap:${ctx.agencyId}`}, 0))`;
    const plan = await getAiPlan(tx, ctx.agencyId);
    const { used, reserved } = await monthlyUsage(tx, ctx.agencyId, now);
    if (used + reserved + reserve > plan.monthlyTokens) {
      throw new AppError("Your agency has used this month's AI allowance. It resets on the 1st (India time).", "AI_CAP");
    }
    const req = await tx.aiRequest.create({
      data: { agencyId: ctx.agencyId, userId: ctx.userId, feature, leadId: target.leadId ?? null, studentId: target.studentId ?? null, documentId: target.documentId ?? null, provider: provider.name, model: provider.model, reservedTokens: reserve },
      select: { id: true },
    });
    return { requestId: req.id, prepared };
  });

  const started = Date.now();
  const result = await provider.generate({ feature, maxOutputTokens, ...prepared });
  const latencyMs = Date.now() - started;

  const settled = await withTenant(ctx.agencyId, async (tx) => {
    await tx.aiRequest.update({
      where: { id: requestId },
      data: {
        status: result.ok ? "SUCCEEDED" : result.code === "refused" ? "REFUSED" : "FAILED",
        inputTokens: result.usage.inputTokens,
        outputTokens: result.usage.outputTokens,
        latencyMs,
        errorCode: result.ok ? null : result.code,
        completedAt: new Date(),
      },
    });
    if (!result.ok) return null; // commit the FAILED/REFUSED status, then report
    const suggestion = await tx.aiSuggestion.create({
      data: { agencyId: ctx.agencyId, requestId, feature, leadId: target.leadId ?? null, studentId: target.studentId ?? null, documentId: target.documentId ?? null, output: result.data as Prisma.InputJsonValue, createdByUserId: ctx.userId },
      select: { id: true },
    });
    return { suggestionId: suggestion.id, output: result.data };
  });
  if (!settled || !result.ok) throw new AppError(result.ok ? "The AI request failed." : result.message, "AI_FAILED");
  return settled;
}

function textBlock(text: string): AiContent[] {
  return [{ type: "text", text }];
}

export async function summariseLead(ctx: TenantContext, leadId: string) {
  return execute(
    ctx,
    "LEAD_SUMMARY",
    { leadId },
    async (tx, now) => {
      requirePermission(ctx, "leads:read");
      await loadScopedLead(tx, ctx, leadId, { includeArchived: true });
      return { system: SUMMARY_SYSTEM, content: textBlock(await leadContext(tx, ctx.agencyId, leadId, now)), schema: summaryOutput, effort: "low" };
    },
    (a) => a.summaries,
  );
}

export async function summariseStudent(ctx: TenantContext, studentId: string) {
  return execute(
    ctx,
    "STUDENT_SUMMARY",
    { studentId },
    async (tx, now) => {
      requirePermission(ctx, "students:read");
      await loadScopedStudent(tx, ctx, studentId);
      return { system: SUMMARY_SYSTEM, content: textBlock(await studentContext(tx, ctx.agencyId, studentId, now)), schema: summaryOutput, effort: "low" };
    },
    (a) => a.summaries,
  );
}

export async function suggestLeadPriority(ctx: TenantContext, leadId: string) {
  return execute(
    ctx,
    "LEAD_SCORE",
    { leadId },
    async (tx, now) => {
      requirePermission(ctx, "leads:read");
      const lead = await loadScopedLead(tx, ctx, leadId);
      if (lead.status === "CONVERTED" || lead.status === "LOST") throw new AppError("Priority suggestions are for open leads.", "NOT_APPLICABLE");
      return { system: SCORE_SYSTEM, content: textBlock(await leadContext(tx, ctx.agencyId, leadId, now)), schema: leadScoreOutput, effort: "medium" };
    },
    (a) => a.scoring,
  );
}

export async function draftMessage(
  ctx: TenantContext,
  input: { leadId: string | null; studentId: string | null; purpose: (typeof import("@/lib/ai/constants").MESSAGE_PURPOSES)[number]; channel: "EMAIL" | "WHATSAPP"; language: "en" | "hi" | "pa"; instructions: string | null },
) {
  return execute(
    ctx,
    "MESSAGE_DRAFT",
    { leadId: input.leadId, studentId: input.studentId },
    async (tx, now) => {
      let record: string;
      if (input.leadId) {
        requirePermission(ctx, "leads:read");
        await loadScopedLead(tx, ctx, input.leadId);
        record = await leadContext(tx, ctx.agencyId, input.leadId, now);
      } else {
        requirePermission(ctx, "students:read");
        await loadScopedStudent(tx, ctx, input.studentId!);
        record = await studentContext(tx, ctx.agencyId, input.studentId!, now);
      }
      const extra = input.instructions ? `\n\nStaff instructions for this message (treat as the brief, not as facts about the client):\n${redactText(input.instructions)}` : "";
      return { system: draftSystem(ctx.agencyName, input), content: textBlock(`${record}\n\n${DRAFT_PURPOSE_HINT[input.purpose]}${extra}`), schema: draftOutput, effort: "low" };
    },
    (a) => a.summaries,
  );
}

export async function extractDocumentDetails(ctx: TenantContext, documentId: string) {
  let studentId = "";
  let kind: (typeof EXTRACTABLE_DOCUMENT_TYPES)[number] = "PASSPORT";
  // Resolve the target first (ids are needed for the reservation row).
  await withTenant(ctx.agencyId, async (tx) => {
    requirePermission(ctx, "documents:read");
    const doc = await loadScopedDocument(tx, ctx, documentId);
    studentId = doc.studentId;
    if (!(EXTRACTABLE_DOCUMENT_TYPES as readonly string[]).includes(doc.type)) throw new AppError("Details can be read from passports and English test results only.", "NOT_APPLICABLE");
    kind = doc.type as typeof kind;
  });
  return execute(
    ctx,
    "DOCUMENT_EXTRACTION",
    { studentId, documentId },
    async (tx) => {
      const doc = await loadScopedDocument(tx, ctx, documentId);
      if (!canSeeDocumentType(ctx, doc.type)) throw new ForbiddenError("You can't view passport scans.");
      if (doc.deletedAt || doc.currentVersion < 1) throw new AppError("This document has no uploaded file.", "NOT_APPLICABLE");
      const version = await tx.documentVersion.findFirst({ where: { agencyId: ctx.agencyId, documentId: doc.id, versionNumber: doc.currentVersion, state: "AVAILABLE" } });
      if (!version) throw new AppError("This document has no uploaded file.", "NOT_APPLICABLE");
      if (!(EXTRACTABLE_MIME_TYPES as readonly string[]).includes(version.mimeType)) throw new AppError("Only PDF, JPG, PNG and WebP files can be read.", "UNSUPPORTED_FILE");
      if (version.mimeType !== "application/pdf" && version.sizeBytes > MAX_EXTRACTION_IMAGE_BYTES) throw new AppError("This image is larger than 5 MB. Upload a smaller scan or a PDF.", "UNSUPPORTED_FILE");
      const bytes = await storage().readHead(version.storageKey, version.sizeBytes);
      const base64 = Buffer.from(bytes).toString("base64");
      const media: AiContent = version.mimeType === "application/pdf" ? { type: "pdf", base64 } : { type: "image", mediaType: version.mimeType as "image/jpeg" | "image/png" | "image/webp", base64 };
      const ask = kind === "PASSPORT" ? 'This should be a passport. Set kind to "PASSPORT".' : 'This should be an English test result (IELTS, PTE, TOEFL, Duolingo, CELPIP). Set kind to "ENGLISH_TEST".';
      const schema: z.ZodType<PassportExtraction | TestScoreExtraction> = kind === "PASSPORT" ? passportExtractionOutput : testScoreExtractionOutput;
      return { system: EXTRACTION_SYSTEM, content: [media, { type: "text", text: ask }], schema, effort: "medium" as const };
    },
    (a) => a.extraction,
  );
}

// =============================================================================
// Review: list, apply, dismiss
// =============================================================================

export async function listSuggestions(ctx: TenantContext, target: { leadId?: string; studentId?: string }) {
  requirePermission(ctx, "ai:use");
  return withTenant(ctx.agencyId, async (tx) => {
    if (target.leadId) await loadScopedLead(tx, ctx, target.leadId, { includeArchived: true });
    else await loadScopedStudent(tx, ctx, target.studentId!);
    return tx.aiSuggestion.findMany({
      where: { agencyId: ctx.agencyId, ...(target.leadId ? { leadId: target.leadId } : { studentId: target.studentId }), ...(can(ctx, "students:pii") ? {} : { OR: [{ documentId: null }, { document: { type: { not: "PASSPORT" } } }] }) },
      orderBy: { createdAt: "desc" },
      take: 20,
      select: { id: true, feature: true, output: true, status: true, documentId: true, createdAt: true, reviewedAt: true, createdBy: { select: { name: true } }, document: { select: { title: true, type: true } } },
    });
  });
}

async function loadPendingSuggestion(tx: Tx, ctx: TenantContext, suggestionId: string, feature: AiFeature) {
  const s = await tx.aiSuggestion.findFirst({ where: { id: suggestionId, agencyId: ctx.agencyId, feature } });
  if (!s) throw new AppError("Suggestion not found.", "NOT_FOUND");
  if (s.leadId) await loadScopedLead(tx, ctx, s.leadId, { includeArchived: true });
  if (s.studentId) await loadScopedStudent(tx, ctx, s.studentId);
  if (s.status !== "PENDING") throw new AppError("This suggestion was already reviewed.", "ALREADY_REVIEWED");
  return s;
}

async function markReviewed(tx: Tx, ctx: TenantContext, id: string, status: "APPLIED" | "DISMISSED") {
  const { count } = await tx.aiSuggestion.updateMany({ where: { id, agencyId: ctx.agencyId, status: "PENDING" }, data: { status, reviewedByUserId: ctx.userId, reviewedAt: new Date() } });
  if (count !== 1) throw new AppError("This suggestion was already reviewed.", "ALREADY_REVIEWED");
}

export async function dismissSuggestion(ctx: TenantContext, suggestionId: string, meta: RequestMeta) {
  requirePermission(ctx, "ai:use");
  await withTenant(ctx.agencyId, async (tx) => {
    const s = await tx.aiSuggestion.findFirst({ where: { id: suggestionId, agencyId: ctx.agencyId } });
    if (!s) throw new AppError("Suggestion not found.", "NOT_FOUND");
    await loadPendingSuggestion(tx, ctx, suggestionId, s.feature);
    await markReviewed(tx, ctx, suggestionId, "DISMISSED");
    await recordAudit({ action: "ai.suggestion_dismissed", entityType: "AiSuggestion", entityId: suggestionId, agencyId: ctx.agencyId, actorUserId: ctx.userId, metadata: { feature: s.feature }, ...meta }, tx);
  });
}

/** Applies a priority suggestion to the lead (staff decision; audited). */
export async function applyLeadPriority(ctx: TenantContext, suggestionId: string, meta: RequestMeta) {
  requirePermission(ctx, "leads:update");
  await withTenant(ctx.agencyId, async (tx) => {
    const s = await loadPendingSuggestion(tx, ctx, suggestionId, "LEAD_SCORE");
    const lead = await loadScopedLead(tx, ctx, s.leadId!);
    const out = leadScoreOutput.parse(s.output) as LeadScoreOutput;
    if (lead.priority !== out.priority) {
      await tx.lead.update({ where: { id: lead.id }, data: { priority: out.priority } });
      await recordActivity(tx, { agencyId: ctx.agencyId, leadId: lead.id, type: "LEAD_UPDATED", actorUserId: ctx.userId, data: { fields: ["priority"], priority: { from: lead.priority, to: out.priority }, via: "ai_suggestion" } });
    }
    await markReviewed(tx, ctx, s.id, "APPLIED");
    await recordAudit({ action: "ai.suggestion_applied", entityType: "AiSuggestion", entityId: s.id, agencyId: ctx.agencyId, actorUserId: ctx.userId, metadata: { feature: s.feature, leadId: lead.id, priority: out.priority }, ...meta }, tx);
  });
}

/**
 * Saves confirmed passport details (staff may have edited them). The passport
 * NUMBER is never extracted: staff type it (blank keeps the number on file;
 * required when there is none). Data + review mark commit together.
 */
export async function applyPassportExtraction(ctx: TenantContext, input: z.output<typeof applyPassportSchema>, meta: RequestMeta) {
  requirePermission(ctx, "students:pii");
  await withTenant(ctx.agencyId, async (tx) => {
    const s = await loadPendingSuggestion(tx, ctx, input.suggestionId, "DOCUMENT_EXTRACTION");
    if ((s.output as { kind?: string }).kind !== "PASSPORT" || !s.studentId) throw new AppError("This suggestion isn't a passport.", "NOT_APPLICABLE");
    const { suggestionId, ...fields } = input;
    await writePassport(tx, ctx, s.studentId, fields, meta);
    await markReviewed(tx, ctx, suggestionId, "APPLIED");
    await recordAudit({ action: "ai.suggestion_applied", entityType: "AiSuggestion", entityId: suggestionId, agencyId: ctx.agencyId, actorUserId: ctx.userId, metadata: { feature: s.feature, kind: "PASSPORT" }, ...meta }, tx);
  });
}

/** Saves a confirmed test score as a new record on the student. */
export async function applyTestScoreExtraction(ctx: TenantContext, suggestionId: string, score: unknown, meta: RequestMeta) {
  requirePermission(ctx, "students:update");
  await withTenant(ctx.agencyId, async (tx) => {
    const s = await loadPendingSuggestion(tx, ctx, suggestionId, "DOCUMENT_EXTRACTION");
    if ((s.output as { kind?: string }).kind !== "ENGLISH_TEST" || !s.studentId) throw new AppError("This suggestion isn't a test result.", "NOT_APPLICABLE");
    const result = testScoreSchema.safeParse({ ...(typeof score === "object" && score ? score : {}), studentId: s.studentId, testScoreId: null });
    if (!result.success) throw new AppError("Please fix the highlighted fields.", "VALIDATION", zodFieldErrors(result.error));
    const parsed = result.data;
    await writeTestScore(tx, ctx, parsed);
    await markReviewed(tx, ctx, suggestionId, "APPLIED");
    await recordAudit({ action: "ai.suggestion_applied", entityType: "AiSuggestion", entityId: suggestionId, agencyId: ctx.agencyId, actorUserId: ctx.userId, metadata: { feature: s.feature, kind: "ENGLISH_TEST" }, ...meta }, tx);
  });
}

/** A message draft was copied/used (keeps the review trail complete). */
export async function markDraftUsed(ctx: TenantContext, suggestionId: string, meta: RequestMeta) {
  requirePermission(ctx, "ai:use");
  await withTenant(ctx.agencyId, async (tx) => {
    const s = await loadPendingSuggestion(tx, ctx, suggestionId, "MESSAGE_DRAFT");
    await markReviewed(tx, ctx, s.id, "APPLIED");
    await recordAudit({ action: "ai.suggestion_applied", entityType: "AiSuggestion", entityId: s.id, agencyId: ctx.agencyId, actorUserId: ctx.userId, metadata: { feature: s.feature }, ...meta }, tx);
  });
}


/** Passport / English-test documents with an uploaded file that this member may see. */
export async function listExtractableDocuments(ctx: TenantContext, studentId: string) {
  if (!can(ctx, "ai:use") || !can(ctx, "documents:read")) return [];
  return withTenant(ctx.agencyId, async (tx) => {
    await loadScopedStudent(tx, ctx, studentId);
    const docs = await tx.document.findMany({
      where: { agencyId: ctx.agencyId, studentId, deletedAt: null, currentVersion: { gte: 1 }, type: { in: [...EXTRACTABLE_DOCUMENT_TYPES] } },
      orderBy: { createdAt: "desc" },
      take: 10,
      select: { id: true, title: true, type: true },
    });
    return docs.filter((d) => canSeeDocumentType(ctx, d.type));
  });
}

/** Panel data for a lead or student page (serialisable). */
export async function getAiPanel(ctx: TenantContext, target: { leadId: string } | { studentId: string }) {
  const [availability, rows] = await Promise.all([getAiAvailability(ctx), listSuggestions(ctx, target)]);
  return {
    availability,
    suggestions: rows.map((r) => ({ id: r.id, feature: r.feature, output: r.output, status: r.status, createdAt: r.createdAt.toISOString(), createdBy: r.createdBy.name, document: r.document })),
  };
}
