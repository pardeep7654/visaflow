import { beforeEach, afterEach, describe, expect, inject, it, vi } from "vitest";
import type { AiProvider } from "@/server/ai/provider";
import { addMember, FILES, makeAgency, makeLead, makeStudent, meta, resetDatabase, seedPlans, sys, uploadDocument } from "./helpers";

vi.mock("@/server/services/email/email.service", () => ({ sendEmail: vi.fn(async () => true), sendEmailWithResult: vi.fn(async () => ({ ok: true, id: "mock" })) }));

const ai = await import("@/server/ai/service");
const provider = await import("@/server/ai/provider");
const automation = await import("@/server/automation/service");
const engine = await import("@/server/automation/engine");
const notes = await import("@/server/services/note-consent.service");
const leads = await import("@/server/services/lead.service");
const apps = await import("@/server/services/application.service");
const { aiSettingsSchema, applyPassportSchema } = await import("@/lib/validations/ai");
const { automationRuleSchema } = await import("@/lib/validations/automation");
const { applicationCreateSchema } = await import("@/lib/validations/applications");

const ready = inject("dbAvailable");
const code = (p: Promise<unknown>) => p.then(() => "OK", (e: unknown) => (e as { code?: string }).code ?? String(e));

type Agency = Awaited<ReturnType<typeof makeAgency>>;
type Call = Parameters<AiProvider["generate"]>[0];

/** Fake provider: records what it was sent and returns canned output per feature. */
function fakeProvider(opts: { configured?: boolean; delayMs?: number; refuse?: boolean } = {}) {
  const calls: Call[] = [];
  const outputs: Record<string, unknown> = {
    LEAD_SUMMARY: { summary: "Enquiry about Canada study.", keyPoints: ["Wants Sept intake"], nextSteps: ["Book IELTS"] },
    STUDENT_SUMMARY: { summary: "Student file.", keyPoints: [], nextSteps: [] },
    MESSAGE_DRAFT: { subject: null, body: "Sat Sri Akal [name], following up." },
    LEAD_SCORE: { priority: "URGENT", score: 91, reasons: ["Intake soon"], nextAction: "Call today" },
  };
  const p: AiProvider & { calls: Call[]; extraction: unknown } = {
    name: "fake",
    model: "fake-model",
    configured: opts.configured ?? true,
    calls,
    extraction: { kind: "PASSPORT", fullName: "HARPREET KAUR", nationality: "INDIAN", dateOfBirth: "2003-04-05", issueDate: "2022-01-10", expiryDate: "2032-01-09", placeOfIssue: "CHANDIGARH", issuingCountry: "India", confidenceNotes: [] },
    async generate(input) {
      calls.push(input);
      if (opts.delayMs) await new Promise((r) => setTimeout(r, opts.delayMs));
      if (opts.refuse) return { ok: false, code: "refused", message: "The AI declined this request.", usage: { inputTokens: 900, outputTokens: 5 } };
      const data = input.feature === "DOCUMENT_EXTRACTION" ? p.extraction : outputs[input.feature];
      return { ok: true, data: input.schema.parse(data), usage: { inputTokens: 1200, outputTokens: 300 }, model: "fake-model" };
    },
  };
  return p;
}

const textSent = (c: Call) => c.content.map((b) => (b.type === "text" ? b.text : `[${b.type}]`)).join("\n") + "\n" + c.system;

async function enableAi(A: Agency, extra: Partial<{ extractionEnabled: boolean; scoringEnabled: boolean }> = {}) {
  await ai.saveAiSettings(A.ownerCtx, aiSettingsSchema.parse({ enabled: true, acceptNotice: true, summariesEnabled: true, scoringEnabled: true, extractionEnabled: false, ...extra }), meta);
}

beforeEach(async () => {
  if (!ready) return;
  await resetDatabase();
  await seedPlans();
});
afterEach(() => provider.setAiProviderForTests(undefined));

// =============================================================================
describe.skipIf(!ready)("AI assistant: opt-in and gating", () => {
  it("is off by default, plan-gated, owner-only to enable, and needs the notice accepted", async () => {
    provider.setAiProviderForTests(fakeProvider());
    const S = await makeAgency("ai-starter", "STARTER");
    const leadS = await makeLead(S.ownerCtx);
    expect(await code(ai.summariseLead(S.ownerCtx, leadS))).toBe("AI_UNAVAILABLE");
    expect(await code(ai.saveAiSettings(S.ownerCtx, aiSettingsSchema.parse({ enabled: true, acceptNotice: true, summariesEnabled: true, scoringEnabled: true, extractionEnabled: false }), meta))).toBe("PLAN_FEATURE");

    const A = await makeAgency("ai-growth", "GROWTH");
    const admin = await addMember(A.agency.id, "ai-growth", "ADMIN", null);
    const lead = await makeLead(A.ownerCtx);
    expect(await code(ai.summariseLead(A.ownerCtx, lead))).toBe("AI_UNAVAILABLE"); // off by default
    const on = aiSettingsSchema.parse({ enabled: true, acceptNotice: true, summariesEnabled: true, scoringEnabled: true, extractionEnabled: false });
    expect(await code(ai.saveAiSettings(admin.ctx, on, meta))).toBe("FORBIDDEN");
    expect(await code(ai.saveAiSettings(A.ownerCtx, { ...on, acceptNotice: false }, meta))).toBe("NOTICE_REQUIRED");
    await ai.saveAiSettings(A.ownerCtx, on, meta);
    const s = await sys((tx) => tx.agencyAiSettings.findUniqueOrThrow({ where: { agencyId: A.agency.id } }));
    expect(s).toMatchObject({ enabled: true, dataNoticeVersion: 1, dataNoticeAcceptedByUserId: A.owner.id });
    // Admin may change toggles once on, but not turn on document extraction.
    await ai.saveAiSettings(admin.ctx, { ...on, acceptNotice: false, scoringEnabled: false }, meta);
    expect(await code(ai.saveAiSettings(admin.ctx, { ...on, acceptNotice: false, extractionEnabled: true }, meta))).toBe("FORBIDDEN");
    expect(await code(ai.suggestLeadPriority(A.ownerCtx, lead))).toBe("AI_UNAVAILABLE"); // scoring toggled off

    // Accountants have no ai:use.
    const acct = await addMember(A.agency.id, "ai-growth", "ACCOUNTANT", null);
    expect(await code(ai.summariseLead(acct.ctx, lead))).toBe("FORBIDDEN");

    // No provider key → unavailable, nothing reserved.
    provider.setAiProviderForTests(fakeProvider({ configured: false }));
    expect(await code(ai.summariseLead(A.ownerCtx, lead))).toBe("AI_UNAVAILABLE");
    expect(await sys((tx) => tx.aiRequest.count())).toBe(0);
  });
});

describe.skipIf(!ready)("AI assistant: redaction, logging and review", () => {
  it("never sends contact details or ID numbers, logs the request and stores a pending suggestion", async () => {
    const fake = fakeProvider();
    provider.setAiProviderForTests(fake);
    const A = await makeAgency("ai-redact", "GROWTH");
    await enableAi(A);
    const lead = await makeLead(A.ownerCtx, { fullName: "Harpreet Kaur", phone: "9814098140", email: "harpreet.k@gmail.com", countryOfInterest: "Canada" });
    await notes.addNote(A.ownerCtx, { leadId: lead, studentId: null, body: "Called on +91 98765 43210, passport N7654321, email her at hk2003@yahoo.com. IELTS 7.0 on 2026-11-02." });

    const res = await ai.summariseLead(A.ownerCtx, lead);
    expect(res.output).toMatchObject({ summary: "Enquiry about Canada study." });
    const sent = textSent(fake.calls[0]!);
    expect(sent).toContain("Harpreet Kaur");
    expect(sent).toContain("2026-11-02");
    for (const secret of ["9814098140", "98140", "98765 43210", "N7654321", "harpreet.k@gmail.com", "hk2003@yahoo.com"]) expect(sent).not.toContain(secret);

    const req = await sys((tx) => tx.aiRequest.findFirstOrThrow({ where: { agencyId: A.agency.id } }));
    expect(req).toMatchObject({ status: "SUCCEEDED", feature: "LEAD_SUMMARY", inputTokens: 1200, outputTokens: 300, provider: "fake", leadId: lead });
    const sug = await sys((tx) => tx.aiSuggestion.findFirstOrThrow({ where: { requestId: req.id } }));
    expect(sug.status).toBe("PENDING");

    // Append-only at the database level.
    expect(await code(sys((tx) => tx.aiRequest.delete({ where: { id: req.id } })))).not.toBe("OK");
    expect(await code(sys((tx) => tx.aiRequest.update({ where: { id: req.id }, data: { inputTokens: 1 } })))).not.toBe("OK");
    expect(await code(sys((tx) => tx.aiSuggestion.update({ where: { id: sug.id }, data: { output: { summary: "tampered" } } })))).not.toBe("OK");
  });

  it("applies a priority suggestion once, audited; other agencies can't touch it", async () => {
    provider.setAiProviderForTests(fakeProvider());
    const A = await makeAgency("ai-apply", "PRO");
    const B = await makeAgency("ai-apply-b", "PRO");
    await enableAi(A);
    const lead = await makeLead(A.ownerCtx, { priority: "LOW" });
    const { suggestionId } = await ai.suggestLeadPriority(A.ownerCtx, lead);
    expect(await code(ai.applyLeadPriority(B.ownerCtx, suggestionId, meta))).toBe("NOT_FOUND");
    await ai.applyLeadPriority(A.ownerCtx, suggestionId, meta);
    expect((await sys((tx) => tx.lead.findUniqueOrThrow({ where: { id: lead } }))).priority).toBe("URGENT");
    expect(await code(ai.applyLeadPriority(A.ownerCtx, suggestionId, meta))).toBe("ALREADY_REVIEWED");
    expect(await code(ai.dismissSuggestion(A.ownerCtx, suggestionId, meta))).toBe("ALREADY_REVIEWED");
    expect(await sys((tx) => tx.auditLog.count({ where: { agencyId: A.agency.id, action: "ai.suggestion_applied" } }))).toBe(1);
    // A counsellor who can't see the lead can't use AI on it.
    const c = await addMember(A.agency.id, "ai-apply", "COUNSELLOR", A.headOffice.id);
    expect(await code(ai.summariseLead(c.ctx, lead))).toBe("NOT_FOUND");
  });

  it("records refusals without a suggestion", async () => {
    provider.setAiProviderForTests(fakeProvider({ refuse: true }));
    const A = await makeAgency("ai-refuse", "GROWTH");
    await enableAi(A);
    const lead = await makeLead(A.ownerCtx);
    expect(await code(ai.summariseLead(A.ownerCtx, lead))).toBe("AI_FAILED");
    const req = await sys((tx) => tx.aiRequest.findFirstOrThrow({ where: { agencyId: A.agency.id } }));
    expect(req).toMatchObject({ status: "REFUSED", errorCode: "refused", outputTokens: 5 });
    expect(await sys((tx) => tx.aiSuggestion.count())).toBe(0);
  });
});

describe.skipIf(!ready)("AI assistant: monthly cap", () => {
  it("blocks when the allowance is used and serialises concurrent reservations", async () => {
    provider.setAiProviderForTests(fakeProvider({ delayMs: 300 }));
    const A = await makeAgency("ai-cap", "GROWTH"); // 1,000,000 tokens
    await enableAi(A);
    const lead = await makeLead(A.ownerCtx);
    // Already used: leaves room for exactly one 16k reservation (cap 1,000,000).
    await sys((tx) =>
      tx.aiRequest.create({
        data: { agencyId: A.agency.id, userId: A.owner.id, feature: "LEAD_SUMMARY", leadId: lead, status: "SUCCEEDED", provider: "fake", model: "m", reservedTokens: 16_000, inputTokens: 984_000, outputTokens: 0, completedAt: new Date() },
      }),
    );
    const results = await Promise.all([code(ai.summariseLead(A.ownerCtx, lead)), code(ai.summariseLead(A.ownerCtx, lead))]);
    expect(results.sort()).toEqual(["AI_CAP", "OK"]);
    // Settled at actual usage (1,500) → now 985,500 used; another 16k doesn't fit.
    expect(await code(ai.summariseLead(A.ownerCtx, lead))).toBe("AI_CAP");
    const setup = await ai.getAiSetup(A.ownerCtx);
    expect(setup.usage.used).toBe(985_500);
  });
});

describe.skipIf(!ready)("AI assistant: document extraction", () => {
  it("is separately opt-in, sends the file, never fills the passport number, and saves on confirmation", async () => {
    const fake = fakeProvider();
    provider.setAiProviderForTests(fake);
    const A = await makeAgency("ai-extract", "PRO");
    await enableAi(A);
    const studentId = await makeStudent(A.ownerCtx);
    const academic = await uploadDocument(A.ownerCtx, { studentId, type: "ACADEMIC" });
    const passport = await uploadDocument(A.ownerCtx, { studentId, type: "PASSPORT", fileName: "passport.png", contentType: "image/png", body: FILES.png() });
    expect(await code(ai.extractDocumentDetails(A.ownerCtx, passport.documentId))).toBe("AI_UNAVAILABLE");
    await enableAi(A, { extractionEnabled: true });
    expect(await code(ai.extractDocumentDetails(A.ownerCtx, academic.documentId))).toBe("NOT_APPLICABLE");
    expect((await ai.listExtractableDocuments(A.ownerCtx, studentId)).map((d) => d.id)).toEqual([passport.documentId]);

    const { suggestionId } = await ai.extractDocumentDetails(A.ownerCtx, passport.documentId);
    const call = fake.calls.at(-1)!;
    expect(call.content[0]).toMatchObject({ type: "image", mediaType: "image/png", base64: FILES.png().toString("base64") });

    // Counsellors without passport access never see passport documents (hidden as not found).
    const c = await addMember(A.agency.id, "ai-extract", "COUNSELLOR", null);
    await sys((tx) => tx.student.update({ where: { id: studentId }, data: { assignedMembershipId: c.membership.id } }));
    if (!c.ctx.permissions.has("students:pii")) expect(await code(ai.extractDocumentDetails(c.ctx, passport.documentId))).toBe("NOT_FOUND");

    const base = { suggestionId, issuingCountry: "India", issueDate: "2022-01-10", expiryDate: "2032-01-09", placeOfIssue: "Chandigarh" };
    expect(await code(ai.applyPassportExtraction(A.ownerCtx, applyPassportSchema.parse({ ...base, number: "" }), meta))).toBe("VALIDATION");
    await ai.applyPassportExtraction(A.ownerCtx, applyPassportSchema.parse({ ...base, number: "P1234567" }), meta);
    const saved = await sys((tx) => tx.studentPassport.findUniqueOrThrow({ where: { studentId } }));
    expect(saved).toMatchObject({ numberLast4: "4567", placeOfIssue: "Chandigarh" });
    expect(saved.expiryDate?.toISOString().slice(0, 10)).toBe("2032-01-09");
    expect((await sys((tx) => tx.aiSuggestion.findUniqueOrThrow({ where: { id: suggestionId } }))).status).toBe("APPLIED");
  });
});

// =============================================================================
describe.skipIf(!ready)("automation rules", () => {
  const rule = (input: Record<string, unknown>) => automationRuleSchema.parse({ conditions: {}, ...input });
  const drain = async () => {
    const totals = { claimed: 0, success: 0, skip: 0, retry: 0, error: 0, lost: 0 };
    for (let i = 0; i < 5; i++) {
      const r = await engine.runAutomationBatch();
      for (const k of Object.keys(totals) as (keyof typeof totals)[]) totals[k] += r[k];
      if (!r.claimed) break;
    }
    return totals;
  };

  it("assigns new leads to the least-loaded counsellor and creates a task, exactly once", async () => {
    const A = await makeAgency("auto-assign", "STARTER"); // automation works on every plan
    const c1 = await addMember(A.agency.id, "auto-assign", "COUNSELLOR", A.headOffice.id);
    const c2 = await addMember(A.agency.id, "auto-assign", "COUNSELLOR", A.headOffice.id);
    await makeLead(c1.ctx); // c1 already has one open lead
    await automation.saveAutomationRule(
      A.ownerCtx,
      rule({
        name: "Assign Canada leads",
        trigger: "LEAD_CREATED",
        conditions: { countries: ["Canada"] },
        actions: [
          { type: "ASSIGN_LEAD", strategy: "LEAST_LOADED" },
          { type: "CREATE_TASK", title: "Call within a day", dueInDays: 1, priority: "HIGH", assignTo: "RECORD_ASSIGNEE" },
        ],
      }),
      meta,
    );
    const other = await makeLead(A.ownerCtx, { countryOfInterest: "Australia" });
    const lead = await makeLead(A.ownerCtx, { countryOfInterest: "Canada" });
    const queued = await sys((tx) => tx.automationExecution.findMany({ where: { agencyId: A.agency.id } }));
    expect(queued.map((e) => e.leadId)).toEqual([lead]); // conditions filtered the other lead

    expect(await drain()).toMatchObject({ claimed: 1, success: 1 });
    const l = await sys((tx) => tx.lead.findUniqueOrThrow({ where: { id: lead } }));
    expect(l.assignedMembershipId).toBe(c2.membership.id);
    const task = await sys((tx) => tx.task.findFirstOrThrow({ where: { leadId: lead } }));
    expect(task).toMatchObject({ title: "Call within a day", assignedMembershipId: c2.membership.id, priority: "HIGH", createdByUserId: A.owner.id });
    expect((await sys((tx) => tx.lead.findUniqueOrThrow({ where: { id: other } }))).assignedMembershipId).toBeNull();
    const assignedNote = await sys((tx) => tx.notificationDelivery.count({ where: { agencyId: A.agency.id, type: "lead.assigned", membershipId: c2.membership.id } }));
    expect(assignedNote).toBeGreaterThan(0);

    // Nothing left to run; re-enqueueing the same event is a no-op; final rows are immutable.
    expect(await drain()).toMatchObject({ claimed: 0 });
    const { enqueueAutomation } = await import("@/server/automation/enqueue");
    const { withTenant } = await import("@/server/db/scoped");
    expect(await withTenant(A.agency.id, (tx) => enqueueAutomation(tx, { agencyId: A.agency.id, trigger: "LEAD_CREATED", eventKey: `lead-created:${lead}`, leadId: lead, facts: { country: "Canada" } }))).toBe(0);
    const ex = queued[0]!;
    expect(await code(sys((tx) => tx.automationExecution.update({ where: { id: ex.id }, data: { status: "QUEUED", completedAt: null } })))).not.toBe("OK");
    expect(await sys((tx) => tx.task.count({ where: { leadId: lead } }))).toBe(1);
  });

  it("status-change rules notify the record's counsellor; skipped when the rule owner loses access", async () => {
    const A = await makeAgency("auto-status", "GROWTH");
    const admin = await addMember(A.agency.id, "auto-status", "ADMIN", null);
    const c = await addMember(A.agency.id, "auto-status", "COUNSELLOR", A.headOffice.id);
    await automation.saveAutomationRule(
      admin.ctx,
      rule({ name: "Interested alert", trigger: "LEAD_STATUS_CHANGED", conditions: { statusTo: ["INTERESTED"] }, actions: [{ type: "NOTIFY", target: "RECORD_ASSIGNEE", message: "Prepare the conversion." }, { type: "SET_LEAD_PRIORITY", priority: "HIGH" }] }),
      meta,
    );
    const lead = await makeLead(c.ctx); // counsellor keeps own lead
    for (const toStatus of ["CONTACTED", "QUALIFIED", "INTERESTED"] as const) await leads.changeLeadStatus(c.ctx, { leadId: lead, toStatus, reason: null });
    expect(await drain()).toMatchObject({ claimed: 1, success: 1 });
    expect((await sys((tx) => tx.lead.findUniqueOrThrow({ where: { id: lead } }))).priority).toBe("HIGH");
    const alert = await sys((tx) => tx.notificationDelivery.findFirstOrThrow({ where: { agencyId: A.agency.id, type: "automation.alert", channel: "IN_APP" } }));
    expect(alert.membershipId).toBe(c.membership.id);
    expect(alert.payload).toMatchObject({ message: "Prepare the conversion.", link: `/leads/${lead}` });

    // Rule owner suspended → later runs are skipped, not run with stale authority.
    await sys((tx) => tx.membership.update({ where: { id: admin.membership.id }, data: { status: "SUSPENDED" } }));
    const lead2 = await makeLead(c.ctx);
    for (const toStatus of ["CONTACTED", "QUALIFIED", "INTERESTED"] as const) await leads.changeLeadStatus(c.ctx, { leadId: lead2, toStatus, reason: null });
    expect(await drain()).toMatchObject({ claimed: 1, skip: 1 });
    const skipped = await sys((tx) => tx.automationExecution.findFirstOrThrow({ where: { leadId: lead2 } }));
    expect(skipped).toMatchObject({ status: "SKIPPED", lastErrorCode: "rule_owner_inactive" });
  });

  it("retries failures with backoff, marks FAILED after max attempts, and can be retried manually", async () => {
    const A = await makeAgency("auto-retry", "GROWTH");
    const studentId = await makeStudent(A.ownerCtx);
    await automation.saveAutomationRule(A.ownerCtx, rule({ name: "App alert", trigger: "APPLICATION_STATUS_CHANGED", actions: [{ type: "CREATE_TASK", title: "Check the file", dueInDays: 0, priority: "MEDIUM", assignTo: "RECORD_ASSIGNEE" }] }), meta);
    // Corrupt the stored actions so the run throws.
    await sys((tx) => tx.automationRule.updateMany({ where: { agencyId: A.agency.id }, data: { actions: [{ type: "BOGUS" }] } }));
    const { applicationId } = await apps.createApplication(A.ownerCtx, applicationCreateSchema.parse({ studentId, visaType: "STUDY", country: "Canada" }), meta);
    const { application } = await apps.getApplicationDetail(A.ownerCtx, applicationId);
    await apps.changeApplicationStatus(A.ownerCtx, { applicationId, status: "DOCUMENTS_PENDING", expectedVersion: application.version, reason: null }, meta);
    await sys((tx) => tx.automationExecution.updateMany({ where: { agencyId: A.agency.id }, data: { maxAttempts: 2 } }));

    expect(await drain()).toMatchObject({ claimed: 1, retry: 1 });
    let ex = await sys((tx) => tx.automationExecution.findFirstOrThrow({ where: { agencyId: A.agency.id } }));
    expect(ex).toMatchObject({ status: "QUEUED", attempts: 1 });
    expect(ex.nextAttemptAt.getTime()).toBeGreaterThan(Date.now() + 30_000);
    await sys((tx) => tx.automationExecution.update({ where: { id: ex.id }, data: { nextAttemptAt: new Date() } }));
    expect(await drain()).toMatchObject({ claimed: 1, error: 1 });
    ex = await sys((tx) => tx.automationExecution.findFirstOrThrow({ where: { id: ex.id } }));
    expect(ex).toMatchObject({ status: "FAILED", attempts: 2 });
    expect(await sys((tx) => tx.task.count({ where: { agencyId: A.agency.id, title: "Check the file" } }))).toBe(0);

    // Fix the rule, retry the run.
    await sys((tx) => tx.automationRule.updateMany({ where: { agencyId: A.agency.id }, data: { actions: [{ type: "CREATE_TASK", title: "Check the file", dueInDays: 0, priority: "MEDIUM", assignTo: "RECORD_ASSIGNEE" }] } }));
    await automation.retryAutomationExecution(A.ownerCtx, ex.id, meta);
    expect(await drain()).toMatchObject({ claimed: 1, success: 1 });
    expect(await sys((tx) => tx.task.count({ where: { agencyId: A.agency.id, title: "Check the file", applicationId } }))).toBe(1);
    expect(await code(automation.retryAutomationExecution(A.ownerCtx, ex.id, meta))).toBe("NOT_RETRYABLE");
  });

  it("is admin-only and tenant-isolated; references must belong to the agency", async () => {
    const A = await makeAgency("auto-iso", "GROWTH");
    const B = await makeAgency("auto-iso-b", "GROWTH");
    const c = await addMember(A.agency.id, "auto-iso", "COUNSELLOR", A.headOffice.id);
    const r = rule({ name: "R", trigger: "LEAD_CREATED", actions: [{ type: "SET_LEAD_PRIORITY", priority: "HIGH" }] });
    expect(await code(automation.saveAutomationRule(c.ctx, r, meta))).toBe("FORBIDDEN");
    const { ruleId } = await automation.saveAutomationRule(A.ownerCtx, r, meta);
    expect(await code(automation.getAutomationRule(B.ownerCtx, ruleId))).toBe("NOT_FOUND");
    expect(await code(automation.saveAutomationRule(B.ownerCtx, { ...r, ruleId }, meta))).toBe("NOT_FOUND");
    expect(await code(automation.deleteAutomationRule(B.ownerCtx, ruleId, meta))).toBe("NOT_FOUND");
    expect(await code(automation.saveAutomationRule(B.ownerCtx, rule({ ...r, conditions: { branchIds: [A.headOffice.id] } }), meta))).toBe("VALIDATION");
    expect(await code(automation.saveAutomationRule(B.ownerCtx, rule({ ...r, actions: [{ type: "NOTIFY", target: "MEMBER", membershipId: c.membership.id, message: "x" }] }), meta))).toBe("VALIDATION");
    expect(await automation.listAutomationRules(B.ownerCtx)).toEqual([]);

    // B's leads never queue A's rules; deleted rules stop matching.
    await makeLead(B.ownerCtx);
    expect(await sys((tx) => tx.automationExecution.count())).toBe(0);
    await automation.deleteAutomationRule(A.ownerCtx, ruleId, meta);
    await makeLead(A.ownerCtx);
    expect(await sys((tx) => tx.automationExecution.count())).toBe(0);
  });
});
