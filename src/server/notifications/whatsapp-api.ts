import "server-only";

/*
 * Minimal client for the official WhatsApp Business Platform Cloud API
 * (Meta Graph API: POST /{version}/{phone-number-id}/messages). Template
 * messages only — business-initiated messages must use Meta-approved
 * templates. No unofficial or browser-based automation.
 */

export type ProviderResult =
  | { ok: true; providerMessageId: string | null }
  | { ok: false; retryable: boolean; code: string; message: string };

/**
 * Meta rejects template parameters containing new lines, tabs or more than
 * four consecutive spaces; keep them short and single-line.
 */
export function sanitizeTemplateParam(value: string): string {
  return value.replace(/[\r\n\t]+/g, " ").replace(/ {2,}/g, " ").trim().slice(0, 500);
}

/** Orders the template's {{1}}, {{2}}, … from named variables; a missing variable is an error. */
export function buildTemplateParameters(parameterNames: readonly string[], variables: Record<string, string>): { ok: true; params: string[] } | { ok: false; missing: string[] } {
  const missing = parameterNames.filter((n) => !variables[n]?.trim());
  if (missing.length) return { ok: false, missing };
  return { ok: true, params: parameterNames.map((n) => sanitizeTemplateParam(variables[n]!)) };
}

/** Retryable Cloud API error codes (throttling / temporary). Everything else is permanent. */
const RETRYABLE_CODES = new Set([1, 2, 4, 17, 341, 80007, 130429, 131000, 131016, 131048, 131056, 133004]);

/** Graph error codes worth a clear name in logs (never includes tokens). */
const CODE_NAMES: Record<number, string> = {
  190: "access_token_invalid",
  10: "permission_denied",
  100: "invalid_parameter",
  130429: "rate_limited",
  131026: "undeliverable",
  131047: "outside_customer_service_window",
  131048: "spam_rate_limited",
  131056: "pair_rate_limited",
  132000: "template_param_count_mismatch",
  132001: "template_not_found",
  132005: "template_text_too_long",
  132007: "template_policy_violation",
  132012: "template_param_format",
  132015: "template_paused",
  132016: "template_disabled",
  133010: "phone_not_registered",
};

export async function sendTemplateMessage(input: {
  baseUrl: string;
  version: string;
  phoneNumberId: string;
  accessToken: string;
  toE164: string;
  templateName: string;
  language: string;
  params: string[];
  fetchImpl?: typeof fetch;
}): Promise<ProviderResult> {
  const doFetch = input.fetchImpl ?? fetch;
  const body = {
    messaging_product: "whatsapp",
    recipient_type: "individual",
    to: input.toE164.replace(/^\+/, ""),
    type: "template",
    template: {
      name: input.templateName,
      language: { code: input.language },
      ...(input.params.length ? { components: [{ type: "body", parameters: input.params.map((text) => ({ type: "text", text })) }] } : {}),
    },
  };
  let res: Response;
  try {
    res = await doFetch(`${input.baseUrl.replace(/\/$/, "")}/${input.version}/${encodeURIComponent(input.phoneNumberId)}/messages`, {
      method: "POST",
      headers: { Authorization: `Bearer ${input.accessToken}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    return { ok: false, retryable: true, code: "network_error", message: "Could not reach the WhatsApp API" };
  }
  const json = (await res.json().catch(() => null)) as { messages?: { id?: string }[]; error?: { code?: number; error_subcode?: number; message?: string } } | null;
  if (res.ok && json?.messages?.[0]?.id) return { ok: true, providerMessageId: json.messages[0].id };
  const code = json?.error?.code ?? 0;
  const retryable = res.status === 429 || res.status >= 500 || RETRYABLE_CODES.has(code);
  // Meta's message can echo request data but never the bearer token; keep it short anyway.
  const message = (json?.error?.message ?? `HTTP ${res.status}`).slice(0, 300);
  return { ok: false, retryable, code: CODE_NAMES[code] ?? (code ? `meta_${code}` : `http_${res.status}`), message };
}
