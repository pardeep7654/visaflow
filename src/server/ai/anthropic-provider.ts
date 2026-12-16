import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { env } from "@/lib/env";
import { logger } from "@/lib/logger";
import { NO_USAGE, type AiCallInput, type AiContent, type AiProvider, type AiResult, type AiUsage } from "./provider";

/**
 * Claude via the official Anthropic SDK (Messages API, structured outputs).
 *
 * - Structured outputs: `output_config.format` from the feature's Zod schema;
 *   the SDK parses and validates the JSON (`parsed_output`).
 * - Safety: on a policy refusal the API re-runs the request on a fallback model
 *   (server-side fallbacks, beta). A refusal that survives is reported, never retried.
 * - Retries: the SDK retries 429/5xx/connection errors itself (2 retries).
 * - Logs carry ids, model, token counts and error classes only — never content.
 */
const FALLBACK_BETA = "server-side-fallback-2026-07-01";

function toBlocks(content: AiContent[]): Anthropic.Beta.BetaContentBlockParam[] {
  // Documents and images go before the instruction text.
  const media = content.filter((c) => c.type !== "text");
  const texts = content.filter((c) => c.type === "text");
  return [...media, ...texts].map((c): Anthropic.Beta.BetaContentBlockParam => {
    if (c.type === "text") return { type: "text", text: c.text };
    if (c.type === "image") return { type: "image", source: { type: "base64", media_type: c.mediaType, data: c.base64 } };
    return { type: "document", source: { type: "base64", media_type: "application/pdf", data: c.base64 } };
  });
}

function usageOf(u: Anthropic.Beta.BetaUsage | undefined): AiUsage {
  if (!u) return NO_USAGE;
  return { inputTokens: u.input_tokens + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0), outputTokens: u.output_tokens };
}

export function createAnthropicProvider(): AiProvider {
  const e = env();
  const model = e.AI_MODEL;
  const configured = !!e.ANTHROPIC_API_KEY;
  // ANTHROPIC_BASE_URL (official SDK setting) is honoured automatically — E2E points it at a local mock.
  const client = configured ? new Anthropic({ apiKey: e.ANTHROPIC_API_KEY, timeout: 90_000, maxRetries: 2 }) : null;

  return {
    name: "anthropic",
    model,
    configured,
    async generate<T>(input: AiCallInput<T>): Promise<AiResult<T>> {
      if (!client) return { ok: false, code: "not_configured", message: "The AI provider is not configured on this server.", usage: NO_USAGE };
      try {
        const response = await client.beta.messages.parse({
          model,
          max_tokens: input.maxOutputTokens,
          betas: [FALLBACK_BETA],
          fallbacks: "default",
          system: input.system,
          messages: [{ role: "user", content: toBlocks(input.content) }],
          output_config: { effort: input.effort, format: betaZodOutputFormat(input.schema) },
        });
        const usage = usageOf(response.usage);
        if (response.stop_reason === "refusal") {
          logger.warn("ai.refused", { feature: input.feature, model: response.model, category: response.stop_details?.category ?? null });
          return { ok: false, code: "refused", message: "The AI declined this request.", usage };
        }
        if (response.stop_reason === "max_tokens" || !response.parsed_output) {
          return { ok: false, code: "invalid_output", message: "The AI returned an incomplete answer. Try again.", usage };
        }
        return { ok: true, data: response.parsed_output as T, usage, model: response.model };
      } catch (err) {
        if (err instanceof Anthropic.RateLimitError) return { ok: false, code: "rate_limited", message: "The AI service is busy. Try again in a minute.", usage: NO_USAGE };
        if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError) {
          logger.error("ai.auth_error", undefined, { feature: input.feature });
          return { ok: false, code: "not_configured", message: "The AI provider rejected this server's credentials.", usage: NO_USAGE };
        }
        if (err instanceof Anthropic.BadRequestError) {
          const tooLarge = /too large|too long|exceed/i.test(err.message);
          logger.warn("ai.bad_request", { feature: input.feature, status: err.status, tooLarge });
          return { ok: false, code: tooLarge ? "too_large" : "provider_error", message: tooLarge ? "This file is too large for the AI to read." : "The AI couldn't process this request.", usage: NO_USAGE };
        }
        if (err instanceof Anthropic.InternalServerError) return { ok: false, code: "overloaded", message: "The AI service is temporarily unavailable. Try again shortly.", usage: NO_USAGE };
        if (err instanceof Anthropic.APIError) {
          logger.error("ai.api_error", undefined, { feature: input.feature, status: err.status });
          return { ok: false, code: "provider_error", message: "The AI service returned an error.", usage: NO_USAGE };
        }
        // Validation of the model's JSON against the schema, or a network failure.
        logger.error("ai.error", undefined, { feature: input.feature, errorClass: err instanceof Error ? err.name : "unknown" });
        return { ok: false, code: err instanceof Error && /parse|zod|valid/i.test(err.message) ? "invalid_output" : "provider_error", message: "The AI request failed. Try again.", usage: NO_USAGE };
      }
    },
  };
}
