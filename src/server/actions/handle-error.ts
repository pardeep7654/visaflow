import "server-only";
import { unstable_rethrow } from "next/navigation";
import { actionError, type ActionResult } from "@/lib/action-result";
import { AppError } from "@/lib/errors";
import { logger } from "@/lib/logger";

/**
 * Converts any thrown error into a user-safe ActionResult. Next.js control
 * flow (redirect / notFound) is re-thrown. Unknown errors are logged and a
 * generic message is returned so internals never leak to the browser.
 */
export function handleActionError(err: unknown, event: string): ActionResult<never> {
  unstable_rethrow(err);
  if (err instanceof AppError) {
    return actionError(err.message, { code: err.code, fieldErrors: err.fieldErrors });
  }
  logger.error(event, err);
  return actionError("Something went wrong. Please try again.", { code: "INTERNAL" });
}
