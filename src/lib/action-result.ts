import type { z } from "zod";

/**
 * Uniform return shape for Server Actions. Errors are user-safe messages;
 * internal details are never sent to the client.
 */
export type ActionResult<T = undefined> =
  | { ok: true; data: T; message?: string }
  | { ok: false; error: string; code?: string; fieldErrors?: Record<string, string> };

export function actionError(
  error: string,
  extra?: { code?: string; fieldErrors?: Record<string, string> },
): ActionResult<never> {
  return { ok: false, error, ...extra };
}

/** Flattens Zod issues into `{ field: firstMessage }`. */
export function zodFieldErrors(error: z.ZodError): Record<string, string> {
  const out: Record<string, string> = {};
  for (const issue of error.issues) {
    const key = issue.path.join(".") || "form";
    out[key] ??= issue.message;
  }
  return out;
}
