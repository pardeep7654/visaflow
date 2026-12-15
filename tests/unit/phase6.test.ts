import { describe, expect, it } from "vitest";
import {
  backoffMs,
  DEFAULT_MAX_ATTEMPTS,
  isNotificationType,
  isOptOutMessage,
  maskAddress,
  NOTIFICATION_TYPES,
  RETRY_BASE_MS,
  RETRY_CAP_MS,
  WHATSAPP_PURPOSES,
  WHATSAPP_VARIABLES,
} from "@/lib/notifications/constants";
import { hasPermission } from "@/lib/permissions";
import {
  agencyNotificationSettingsSchema,
  deliveryFiltersSchema,
  markReadSchema,
  notificationFiltersSchema,
  preferencesSchema,
  whatsappConfigSchema,
  whatsappTemplateSchema,
} from "@/lib/validations/notifications";
import { applicationUpdateSchema } from "@/lib/validations/applications";
import { fmtDate, renderClientMessage, renderMemberMessage } from "@/server/notifications/messages";
import { buildTemplateParameters, sanitizeTemplateParam, sendTemplateMessage } from "@/server/notifications/whatsapp-api";

const UUID = "0b4a8f4e-3c1d-4e5f-8a9b-1c2d3e4f5a6b";

describe("retry backoff", () => {
  it("doubles from the base delay with ±20% jitter", () => {
    expect(backoffMs(1, 0.5)).toBe(RETRY_BASE_MS);
    expect(backoffMs(2, 0.5)).toBe(RETRY_BASE_MS * 2);
    expect(backoffMs(3, 0.5)).toBe(RETRY_BASE_MS * 4);
    expect(backoffMs(1, 0)).toBe(Math.round(RETRY_BASE_MS * 0.8));
    expect(backoffMs(1, 1)).toBe(Math.round(RETRY_BASE_MS * 1.2));
  });

  it("is capped and never negative", () => {
    expect(backoffMs(50, 0.5)).toBe(RETRY_CAP_MS);
    expect(backoffMs(0, 0.5)).toBe(RETRY_BASE_MS);
    expect(backoffMs(-3, 0)).toBeGreaterThan(0);
    expect(DEFAULT_MAX_ATTEMPTS).toBeGreaterThanOrEqual(3);
  });
});

describe("address masking and opt-out keywords", () => {
  it("masks emails and phone numbers for logs", () => {
    expect(maskAddress("priya@example.in")).toBe("p••••@example.in");
    const phone = maskAddress("+919876543210");
    expect(phone.startsWith("+91")).toBe(true);
    expect(phone.endsWith("210")).toBe(true);
    expect(phone).not.toContain("98765");
  });

  it("recognises STOP-style replies, not ordinary messages", () => {
    for (const t of ["STOP", " stop ", "Stop.", "unsubscribe", "Opt out", "band karo", "STOP!"]) expect(isOptOutMessage(t)).toBe(true);
    for (const t of ["please don't stop", "stopping by tomorrow", "ok", "", "cancel my appointment"]) expect(isOptOutMessage(t)).toBe(false);
  });
});

describe("notification type registry", () => {
  it("knows every registered type and rejects others", () => {
    for (const t of Object.keys(NOTIFICATION_TYPES)) expect(isNotificationType(t)).toBe(true);
    expect(isNotificationType("evil.type")).toBe(false);
    expect(isNotificationType("__proto__")).toBe(false);
  });

  it("maps every WhatsApp purpose to its allowed variables", () => {
    for (const p of WHATSAPP_PURPOSES) expect(WHATSAPP_VARIABLES[p].length).toBeGreaterThan(0);
  });

  it("restricts WhatsApp history to roles with whatsapp:use", () => {
    expect(hasPermission("OWNER", "whatsapp:use")).toBe(true);
    expect(hasPermission("ACCOUNTANT", "agency:settings")).toBe(false);
  });
});

describe("WhatsApp template parameters", () => {
  it("orders named variables into {{1}}, {{2}}, …", () => {
    expect(buildTemplateParameters(["client_name", "reference"], { reference: "APP-1", client_name: "Priya" })).toEqual({ ok: true, params: ["Priya", "APP-1"] });
  });

  it("reports missing or blank variables instead of sending", () => {
    expect(buildTemplateParameters(["client_name", "status"], { client_name: "Priya", status: "  " })).toEqual({ ok: false, missing: ["status"] });
  });

  it("strips newlines/tabs and limits length (Meta rejects them in parameters)", () => {
    expect(sanitizeTemplateParam("Line 1\n\nLine\t2    end")).toBe("Line 1 Line 2 end");
    expect(sanitizeTemplateParam("x".repeat(900))).toHaveLength(500);
  });
});

describe("WhatsApp Cloud API adapter (mocked fetch)", () => {
  const base = { baseUrl: "https://graph.example.test/", version: "v21.0", phoneNumberId: "1234567890", accessToken: "EAAG-secret-token-value", toE164: "+919876543210", templateName: "application_update", language: "en", params: ["Priya", "APP-1"] };
  const respond = (status: number, body: unknown) => (async () => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } })) as unknown as typeof fetch;

  it("posts a template message with the bearer token and returns the message id", async () => {
    let seen: { url: string; init: RequestInit } | null = null;
    const fetchImpl = (async (url: string, init: RequestInit) => {
      seen = { url, init };
      return new Response(JSON.stringify({ messages: [{ id: "wamid.ABC" }] }), { status: 200 });
    }) as unknown as typeof fetch;
    const r = await sendTemplateMessage({ ...base, fetchImpl });
    expect(r).toEqual({ ok: true, providerMessageId: "wamid.ABC" });
    expect(seen!.url).toBe("https://graph.example.test/v21.0/1234567890/messages");
    expect((seen!.init.headers as Record<string, string>).Authorization).toBe("Bearer EAAG-secret-token-value");
    const body = JSON.parse(String(seen!.init.body));
    expect(body).toMatchObject({ messaging_product: "whatsapp", to: "919876543210", type: "template", template: { name: "application_update", language: { code: "en" } } });
    expect(body.template.components[0].parameters).toEqual([{ type: "text", text: "Priya" }, { type: "text", text: "APP-1" }]);
  });

  it("omits components for templates without parameters", async () => {
    let body: { template: Record<string, unknown> } | null = null;
    const fetchImpl = (async (_u: string, init: RequestInit) => {
      body = JSON.parse(String(init.body));
      return new Response(JSON.stringify({ messages: [{ id: "wamid.X" }] }), { status: 200 });
    }) as unknown as typeof fetch;
    await sendTemplateMessage({ ...base, params: [], fetchImpl });
    expect(body!.template.components).toBeUndefined();
  });

  it("classifies throttling and server errors as retryable", async () => {
    expect(await sendTemplateMessage({ ...base, fetchImpl: respond(429, { error: { code: 130429, message: "Rate limit hit" } }) })).toMatchObject({ ok: false, retryable: true, code: "rate_limited" });
    expect(await sendTemplateMessage({ ...base, fetchImpl: respond(503, {}) })).toMatchObject({ ok: false, retryable: true, code: "http_503" });
    const network = (async () => {
      throw new TypeError("fetch failed");
    }) as unknown as typeof fetch;
    expect(await sendTemplateMessage({ ...base, fetchImpl: network })).toMatchObject({ ok: false, retryable: true, code: "network_error" });
  });

  it("classifies permanent errors (bad template, invalid number) as final", async () => {
    const bad = await sendTemplateMessage({ ...base, fetchImpl: respond(400, { error: { code: 132001, message: "Template name does not exist in the translation" } }) });
    expect(bad).toMatchObject({ ok: false, retryable: false });
    const undeliverable = await sendTemplateMessage({ ...base, fetchImpl: respond(400, { error: { code: 131026, message: "Message undeliverable" } }) });
    expect(undeliverable).toMatchObject({ ok: false, retryable: false, code: "undeliverable" });
  });

  it("never echoes the access token in error results", async () => {
    const r = await sendTemplateMessage({ ...base, fetchImpl: respond(401, { error: { code: 190, message: "Invalid OAuth access token." } }) });
    expect(JSON.stringify(r)).not.toContain(base.accessToken);
  });
});

describe("message rendering", () => {
  it("renders member messages with relative links", () => {
    const m = renderMemberMessage("application.status_changed", { referenceNo: "APP-7", studentName: "Priya", from: "DRAFT", to: "SUBMITTED", applicationId: UUID }, "Acme");
    expect(m.link).toBe(`/applications/${UUID}`);
    expect(m.title).toContain("APP-7");
  });

  it("renders client messages and the template variables", () => {
    const c = renderClientMessage("client.application_status", { referenceNo: "APP-7", to: "APPROVED", country: "Canada" }, { agencyName: "Acme", clientName: "Priya" });
    expect(c.subject).toContain("APP-7");
    expect(c.variables).toMatchObject({ client_name: "Priya", agency_name: "Acme", reference: "APP-7", country: "Canada" });
    expect(c.variables.status).toBeTruthy();
  });

  it("formats date-only values in IST without shifting the day", () => {
    expect(fmtDate("2026-03-01")).toContain("1");
    expect(fmtDate("2026-03-01")).toMatch(/Mar/);
    expect(fmtDate("")).toBe("");
  });
});

/** ADR-010: schemas must accept their own output (client parses, server parses again). */
const idempotent = <T>(schema: { parse: (v: unknown) => T }, input: unknown) => {
  const once = schema.parse(input);
  expect(schema.parse(once)).toEqual(once);
  return once;
};

describe("Phase 6 validation schemas", () => {
  it("agency settings: day lists accept text or arrays, dedupe and sort; idempotent", () => {
    const out = idempotent(agencyNotificationSettingsSchema, {
      inAppEnabled: true,
      emailEnabled: true,
      whatsappEnabled: false,
      clientEmailEnabled: true,
      clientWhatsappEnabled: false,
      emailFromName: "Acme Visas",
      emailReplyTo: "Office@Acme.in",
      taskDueLeadMinutes: "120",
      followUpLeadMinutes: 60,
      documentExpiryDays: "7, 30 30",
      applicationDeadlineDays: [3, 14],
      missingDocumentIntervalDays: "7",
    });
    expect(out.documentExpiryDays).toEqual([30, 7]);
    expect(out.applicationDeadlineDays).toEqual([14, 3]);
    expect(out.emailReplyTo).toBe("office@acme.in");
  });

  it("agency settings: rejects header injection and bad ranges", () => {
    const base = { inAppEnabled: true, emailEnabled: true, whatsappEnabled: true, clientEmailEnabled: true, clientWhatsappEnabled: true, emailFromName: null, emailReplyTo: null, taskDueLeadMinutes: 0, followUpLeadMinutes: 0, documentExpiryDays: "30", applicationDeadlineDays: "3", missingDocumentIntervalDays: 7 };
    expect(agencyNotificationSettingsSchema.safeParse(base).success).toBe(true);
    expect(agencyNotificationSettingsSchema.safeParse({ ...base, emailFromName: "Acme\r\nBcc: x@y.z" }).success).toBe(false);
    expect(agencyNotificationSettingsSchema.safeParse({ ...base, documentExpiryDays: "0" }).success).toBe(false);
    expect(agencyNotificationSettingsSchema.safeParse({ ...base, documentExpiryDays: "1,2,3,4,5,6" }).success).toBe(false);
    expect(agencyNotificationSettingsSchema.safeParse({ ...base, missingDocumentIntervalDays: 0 }).success).toBe(false);
  });

  it("preferences: one entry per category", () => {
    const row = { category: "TASKS", inApp: true, email: false, whatsapp: false, reminderFrequency: "DAILY" };
    idempotent(preferencesSchema, { categories: [row] });
    expect(preferencesSchema.safeParse({ categories: [row, row] }).success).toBe(false);
  });

  it("WhatsApp config: blank secrets mean keep; numeric ids; idempotent", () => {
    const out = idempotent(whatsappConfigSchema, { phoneNumberId: "1234567890", businessAccountId: "9876543210", displayPhoneNumber: "+91 98765 43210", accessToken: "", appSecret: "  ", defaultLanguage: "en_US", isEnabled: true });
    expect(out.accessToken).toBeNull();
    expect(out.appSecret).toBeNull();
    expect(whatsappConfigSchema.safeParse({ ...out, phoneNumberId: "abc" }).success).toBe(false);
    expect(whatsappConfigSchema.safeParse({ ...out, accessToken: "short" }).success).toBe(false);
    expect(whatsappConfigSchema.safeParse({ ...out, accessToken: "has spaces in the token value" }).success).toBe(false);
  });

  it("WhatsApp templates: only known variables, UTILITY for client updates; idempotent", () => {
    const out = idempotent(whatsappTemplateSchema, { templateId: "", purpose: "APPLICATION_STATUS", templateName: "application_update", language: "en", category: "UTILITY", parameters: "client_name, reference status" });
    expect(out.parameters).toEqual(["client_name", "reference", "status"]);
    expect(whatsappTemplateSchema.safeParse({ ...out, parameters: ["passport_number"] }).success).toBe(false);
    expect(whatsappTemplateSchema.safeParse({ ...out, category: "MARKETING" }).success).toBe(false);
    expect(whatsappTemplateSchema.safeParse({ ...out, templateName: "Application Update" }).success).toBe(false);
    expect(whatsappTemplateSchema.safeParse({ ...out, purpose: "STAFF_ALERT", parameters: ["member_name"], category: "MARKETING" }).success).toBe(true);
  });

  it("mark-read and filter schemas", () => {
    expect(markReadSchema.safeParse({ all: true }).success).toBe(true);
    expect(markReadSchema.safeParse({ ids: [UUID] }).success).toBe(true);
    expect(markReadSchema.safeParse({ ids: [] }).success).toBe(false);
    expect(markReadSchema.safeParse({ ids: ["not-a-uuid"] }).success).toBe(false);
    expect(notificationFiltersSchema.parse({ category: "BOGUS", unread: "1", page: "2" })).toEqual({ category: undefined, unread: "1", page: 2 });
    expect(deliveryFiltersSchema.parse({ tab: "failed", status: "nope", channel: "WHATSAPP" })).toMatchObject({ tab: "failed", status: undefined, channel: "WHATSAPP" });
  });

  it("application deadline is an optional ISO date", () => {
    const base = { applicationId: UUID, visaType: "STUDY", country: "Canada", universityId: "", courseId: "", intake: "", externalRef: "" };
    expect(idempotent(applicationUpdateSchema, { ...base, deadline: "2027-01-15" }).deadline).toBe("2027-01-15");
    expect(applicationUpdateSchema.parse({ ...base, deadline: "" }).deadline).toBeNull();
    expect(applicationUpdateSchema.safeParse({ ...base, deadline: "15/01/2027" }).success).toBe(false);
  });
});
