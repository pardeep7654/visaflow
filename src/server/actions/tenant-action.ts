import "server-only";
import { revalidatePath } from "next/cache";
import type { z } from "zod";
import { zodFieldErrors, type ActionResult } from "@/lib/action-result";
import { AppError, ForbiddenError } from "@/lib/errors";
import { getRequestMeta, type RequestMeta } from "@/lib/security/request-meta";
import { tenantForAction, type TenantContext } from "@/lib/tenant";
import { handleActionError } from "@/server/actions/handle-error";

/** Parses client input; validation failures become user-facing field errors. */
export function parseInput<S extends z.ZodType>(schema: S, input: unknown): z.output<S> {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new AppError("Please fix the highlighted fields.", "VALIDATION", zodFieldErrors(parsed.error));
  return parsed.data;
}

/**
 * Standard wrapper for agency-scoped Server Actions.
 *
 * The slug only selects WHICH of the caller's memberships to use; the tenant,
 * role, permissions and branch scope are resolved server-side from the session
 * (tenantForAction). Nothing authorisation-related is taken from the client.
 */
export async function runTenantAction<T>(
  agencySlug: unknown,
  event: string,
  fn: (ctx: TenantContext, meta: RequestMeta) => Promise<T>,
  options: { message?: string } = {},
): Promise<ActionResult<T>> {
  try {
    if (typeof agencySlug !== "string" || agencySlug.length > 64) throw new ForbiddenError();
    const ctx = await tenantForAction(agencySlug);
    const data = await fn(ctx, await getRequestMeta());
    revalidatePath(`/${ctx.agencySlug}`, "layout");
    return { ok: true, data, message: options.message };
  } catch (err) {
    return handleActionError(err, event);
  }
}
