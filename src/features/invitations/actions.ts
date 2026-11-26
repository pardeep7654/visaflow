"use server";

import { CredentialsSignin } from "next-auth";
import { signIn } from "@/lib/auth";
import { actionError, type ActionResult } from "@/lib/action-result";
import { getRequestMeta } from "@/lib/security/request-meta";
import { acceptWithNewAccountSchema, invitationTokenSchema, type AcceptWithNewAccountInput } from "@/lib/validations/team";
import { getCurrentUser } from "@/server/auth/session";
import { handleActionError } from "@/server/actions/handle-error";
import { parseInput } from "@/server/actions/tenant-action";
import { acceptInvitation, acceptInvitationWithNewAccount } from "@/server/services/invitation.service";

/** Signed-in user accepts. The session (not the client) decides who accepts. */
export async function acceptInvitationAction(token: string): Promise<ActionResult<{ redirectTo: string }>> {
  try {
    const user = await getCurrentUser();
    if (!user) return actionError("Sign in to accept this invitation.", { code: "UNAUTHENTICATED" });
    const { agencySlug } = await acceptInvitation(parseInput(invitationTokenSchema, token), user, await getRequestMeta());
    return { ok: true, data: { redirectTo: `/${agencySlug}/dashboard?joined=1` } };
  } catch (err) {
    return handleActionError(err, "invitation.accept_failed");
  }
}

/** New person: creates the account for the invited email, joins, and signs in. */
export async function acceptWithNewAccountAction(input: AcceptWithNewAccountInput): Promise<ActionResult<{ redirectTo: string }>> {
  try {
    const data = parseInput(acceptWithNewAccountSchema, input);
    const { agencySlug, email } = await acceptInvitationWithNewAccount(
      { token: data.token, name: data.name, password: data.password },
      await getRequestMeta(),
    );
    try {
      await signIn("credentials", { email, password: data.password, redirect: false });
    } catch (err) {
      // Account and membership exist; fall back to a normal sign-in.
      if (err instanceof CredentialsSignin) return { ok: true, data: { redirectTo: "/login?joined=1" } };
      throw err;
    }
    return { ok: true, data: { redirectTo: `/${agencySlug}/dashboard?joined=1` } };
  } catch (err) {
    return handleActionError(err, "invitation.accept_new_account_failed");
  }
}
