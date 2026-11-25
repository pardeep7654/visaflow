"use server";

import { actionError, zodFieldErrors, type ActionResult } from "@/lib/action-result";
import { getRequestMeta } from "@/lib/security/request-meta";
import { agencySlugSchema, createAgencySchema, type CreateAgencyInput } from "@/lib/validations/agency";
import { requireUser } from "@/server/auth/session";
import { handleActionError } from "@/server/actions/handle-error";
import { createAgency, isSlugAvailable } from "@/server/services/agency.service";

export async function createAgencyAction(input: CreateAgencyInput): Promise<ActionResult<{ slug: string }>> {
  const user = await requireUser("/onboarding");

  const parsed = createAgencySchema.safeParse(input);
  if (!parsed.success) return actionError("Please fix the highlighted fields.", { fieldErrors: zodFieldErrors(parsed.error) });

  try {
    const agency = await createAgency(user.id, parsed.data, await getRequestMeta());
    return { ok: true, data: { slug: agency.slug } };
  } catch (err) {
    return handleActionError(err, "agency.create_failed");
  }
}

export async function checkSlugAction(slug: string): Promise<ActionResult<{ available: boolean }>> {
  await requireUser("/onboarding");
  const parsed = agencySlugSchema.safeParse(slug);
  if (!parsed.success) return { ok: true, data: { available: false } };
  return { ok: true, data: { available: await isSlugAvailable(parsed.data) } };
}
