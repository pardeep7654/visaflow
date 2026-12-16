import "server-only";
import type { z } from "zod";
import type { AiFeature } from "@/generated/prisma/enums";

/**
 * Provider-independent AI boundary (like the Phase 6 channel providers).
 * Services build redacted content and a structured-output schema; a provider
 * returns validated data plus token usage. Claude is the only production
 * provider; tests inject a fake with `setAiProviderForTests`.
 */
export type AiContent =
  | { type: "text"; text: string }
  | { type: "image"; mediaType: "image/jpeg" | "image/png" | "image/webp"; base64: string }
  | { type: "pdf"; base64: string };

export type AiCallInput<T> = {
  feature: AiFeature;
  system: string;
  content: AiContent[];
  schema: z.ZodType<T>;
  maxOutputTokens: number;
  effort: "low" | "medium" | "high";
};

export type AiUsage = { inputTokens: number; outputTokens: number };

export type AiResult<T> =
  | { ok: true; data: T; usage: AiUsage; model: string }
  | { ok: false; code: AiErrorCode; message: string; usage: AiUsage };

export type AiErrorCode = "not_configured" | "refused" | "rate_limited" | "overloaded" | "invalid_output" | "too_large" | "provider_error";

export interface AiProvider {
  readonly name: string;
  readonly model: string;
  /** False when the provider can't be used (e.g. no API key). */
  readonly configured: boolean;
  generate<T>(input: AiCallInput<T>): Promise<AiResult<T>>;
}

let override: AiProvider | undefined;
let cached: AiProvider | undefined;

export async function getAiProvider(): Promise<AiProvider> {
  if (override) return override;
  if (!cached) {
    const { createAnthropicProvider } = await import("./anthropic-provider");
    cached = createAnthropicProvider();
  }
  return cached;
}

/** Test seam: replace the provider (undefined restores the real one). */
export function setAiProviderForTests(next: AiProvider | undefined) {
  override = next;
}

export const NO_USAGE: AiUsage = { inputTokens: 0, outputTokens: 0 };
