import { describe, expect, it } from "vitest";
import { AI_RESERVATION, istMonthStart } from "@/lib/ai/constants";
import { redactSnippet, redactText } from "@/lib/ai/redact";
import { automationBackoffMs, matchesConditions } from "@/lib/automation/constants";
import { PLAN_CATALOGUE as PLANS } from "@/lib/billing/catalogue";
import { hasPermission, PERMISSIONS } from "@/lib/permissions";
import { aiSettingsSchema, applyPassportSchema, draftRequestSchema } from "@/lib/validations/ai";
import { automationRuleSchema } from "@/lib/validations/automation";
import { leadScoreOutput, passportExtractionOutput, summaryOutput } from "@/server/ai/schemas";

const uuid = "0190a3c4-0000-7000-8000-000000000001";
const uuid2 = "0190a3c4-0000-7000-8000-000000000002";

describe("redaction", () => {
  it("replaces contact details and ID numbers", () => {
    const out = redactText("Call +91 98765 43210 or 9876543210, mail ravi.k@example.com, Aadhaar 1234 5678 9012, PAN ABCDE1234F, passport N1234567, see https://x.io/a?t=1");
    expect(out).not.toMatch(/98765|9876543210|example\.com|1234 5678|ABCDE1234F|N1234567|x\.io/);
    expect(out).toContain("[phone]");
    expect(out).toContain("[email]");
    expect(out).toContain("[id-number]");
    expect(out).toContain("[link]");
  });

  it("keeps dates, scores and amounts", () => {
    const out = redactText("IELTS 7.5 on 2026-11-02, intake 2027-01, budget 25,00,000, met on 12/10/2026");
    expect(out).toContain("2026-11-02");
    expect(out).toContain("7.5");
    expect(out).toContain("12/10/2026");
    expect(out).toContain("2027-01");
  });

  it("truncates snippets", () => {
    expect(redactSnippet("a".repeat(1000), 50).length).toBeLessThanOrEqual(51);
  });
});

describe("AI month and caps", () => {
  it("starts the month at IST midnight on the 1st", () => {
    // 2026-12-31 20:00 UTC is already 1 Jan 01:30 IST.
    expect(istMonthStart(new Date("2026-12-31T20:00:00Z")).toISOString()).toBe("2026-12-31T18:30:00.000Z");
    expect(istMonthStart(new Date("2026-12-15T10:00:00Z")).toISOString()).toBe("2026-11-30T18:30:00.000Z");
  });

  it("reserves at least the output budget for every feature", () => {
    for (const r of Object.values(AI_RESERVATION)) expect(r.reserve).toBeGreaterThan(r.maxOutputTokens);
  });

  it("includes AI only on Growth and Pro, with a cap", () => {
    for (const p of PLANS) {
      if (p.features.aiAssistant) expect(p.features.aiMonthlyTokens).toBeGreaterThan(0);
      else expect(p.features.aiMonthlyTokens).toBe(0);
    }
    expect(PLANS.filter((p) => p.features.aiAssistant).map((p) => p.name).sort()).toEqual(["Growth", "Pro"]);
  });
});

describe("AI validation", () => {
  it("settings schema is idempotent and defaults acceptNotice to false", () => {
    const once = aiSettingsSchema.parse({ enabled: true, summariesEnabled: true, scoringEnabled: false, extractionEnabled: false });
    expect(once.acceptNotice).toBe(false);
    expect(aiSettingsSchema.parse(once)).toEqual(once);
  });

  it("draft needs exactly one target and instructions for CUSTOM", () => {
    expect(draftRequestSchema.safeParse({ leadId: uuid, studentId: uuid2, purpose: "FOLLOW_UP", channel: "EMAIL", language: "en" }).success).toBe(false);
    expect(draftRequestSchema.safeParse({ leadId: uuid, purpose: "CUSTOM", channel: "EMAIL", language: "en" }).success).toBe(false);
    const ok = draftRequestSchema.parse({ leadId: uuid, purpose: "CUSTOM", channel: "WHATSAPP", language: "pa", instructions: " Ask about IELTS " });
    expect(ok.instructions).toBe("Ask about IELTS");
    expect(draftRequestSchema.parse(ok)).toEqual(ok);
  });

  it("passport apply: blank number allowed, bad number and date order rejected, idempotent", () => {
    const ok = applyPassportSchema.parse({ suggestionId: uuid, number: "", issuingCountry: "India", issueDate: "2020-01-01", expiryDate: "2030-01-01", placeOfIssue: "Chandigarh" });
    expect(ok.number).toBeNull();
    expect(applyPassportSchema.parse(ok)).toEqual(ok);
    expect(applyPassportSchema.parse({ ...ok, number: "n 123-4567" }).number).toBe("N1234567");
    expect(applyPassportSchema.safeParse({ ...ok, number: "12" }).success).toBe(false);
    expect(applyPassportSchema.safeParse({ ...ok, expiryDate: "2019-01-01" }).success).toBe(false);
  });

  it("output schemas accept well-formed results", () => {
    expect(summaryOutput.safeParse({ summary: "s", keyPoints: [], nextSteps: ["x"] }).success).toBe(true);
    expect(leadScoreOutput.safeParse({ priority: "HIGH", score: 80, reasons: ["r"], nextAction: "call" }).success).toBe(true);
    expect(leadScoreOutput.safeParse({ priority: "CRITICAL", score: 80, reasons: [], nextAction: "call" }).success).toBe(false);
    expect(
      passportExtractionOutput.safeParse({ kind: "PASSPORT", fullName: null, nationality: null, dateOfBirth: null, issueDate: null, expiryDate: null, placeOfIssue: null, issuingCountry: null, confidenceNotes: [] }).success,
    ).toBe(true);
  });
});

describe("automation", () => {
  it("matches conditions (empty = any, countries case-insensitive)", () => {
    expect(matchesConditions({}, {})).toBe(true);
    expect(matchesConditions({ statusTo: ["INTERESTED"] }, { statusTo: "INTERESTED" })).toBe(true);
    expect(matchesConditions({ statusTo: ["INTERESTED"] }, { statusTo: "LOST" })).toBe(false);
    expect(matchesConditions({ countries: ["Canada"] }, { country: " canada " })).toBe(true);
    expect(matchesConditions({ branchIds: [uuid] }, { branchId: null })).toBe(false);
    expect(matchesConditions({ branchIds: [uuid], visaTypes: [] }, { branchId: uuid, visaType: "WORK" })).toBe(true);
  });

  it("backs off exponentially with a cap", () => {
    expect(automationBackoffMs(1, 0.5)).toBe(60_000);
    expect(automationBackoffMs(3, 0.5)).toBe(240_000);
    expect(automationBackoffMs(20, 0.5)).toBe(3_600_000);
  });

  const base = { name: "Assign", trigger: "LEAD_CREATED" as const, conditions: {}, actions: [{ type: "ASSIGN_LEAD" as const, strategy: "LEAST_LOADED" as const }] };

  it("rule schema is idempotent", () => {
    const once = automationRuleSchema.parse({ ...base, actions: [...base.actions, { type: "CREATE_TASK", title: "Call", dueInDays: "2", priority: "HIGH", assignTo: "RECORD_ASSIGNEE" }] });
    expect(automationRuleSchema.parse(once)).toEqual(once);
    expect(once.actions[1]).toMatchObject({ dueInDays: 2 });
  });

  it("rejects lead-only actions on non-lead triggers and mismatched statuses", () => {
    expect(automationRuleSchema.safeParse({ ...base, trigger: "STUDENT_CREATED" }).success).toBe(false);
    expect(automationRuleSchema.safeParse({ ...base, trigger: "LEAD_STATUS_CHANGED", conditions: { statusTo: ["SUBMITTED"] } }).success).toBe(false);
    expect(automationRuleSchema.safeParse({ ...base, trigger: "LEAD_STATUS_CHANGED", conditions: { statusTo: ["CONVERTED"] } }).success).toBe(false);
    expect(automationRuleSchema.safeParse({ ...base, trigger: "LEAD_STATUS_CHANGED", conditions: { statusTo: ["INTERESTED"] } }).success).toBe(true);
    expect(automationRuleSchema.safeParse({ ...base, trigger: "DOCUMENT_REJECTED", conditions: { sourceIds: [uuid] }, actions: [{ type: "NOTIFY", target: "RECORD_ASSIGNEE", message: "x" }] }).success).toBe(false);
  });

  it("requires a member when one is chosen, and caps actions", () => {
    expect(automationRuleSchema.safeParse({ ...base, actions: [{ type: "ASSIGN_LEAD", strategy: "MEMBER" }] }).success).toBe(false);
    expect(automationRuleSchema.safeParse({ ...base, actions: [{ type: "ASSIGN_LEAD", strategy: "MEMBER", membershipId: uuid }] }).success).toBe(true);
    const six = Array.from({ length: 6 }, () => ({ type: "NOTIFY", target: "RECORD_ASSIGNEE", message: "m" }));
    expect(automationRuleSchema.safeParse({ ...base, actions: six }).success).toBe(false);
    expect(automationRuleSchema.safeParse({ ...base, actions: [base.actions[0], base.actions[0]] }).success).toBe(false);
  });

  it("automation:manage is an admin-level permission", () => {
    expect(PERMISSIONS).toContain("automation:manage");
    expect(hasPermission("OWNER", "automation:manage")).toBe(true);
    expect(hasPermission("ADMIN", "automation:manage")).toBe(true);
    expect(hasPermission("COUNSELLOR", "automation:manage")).toBe(false);
    expect(hasPermission("COUNSELLOR", "ai:use")).toBe(true);
  });
});
