"use server";

import { redirect } from "next/navigation";
import { AuthError, CredentialsSignin } from "next-auth";
import { signIn, signOut } from "@/lib/auth";
import { actionError, zodFieldErrors, type ActionResult } from "@/lib/action-result";
import { getRequestMeta } from "@/lib/security/request-meta";
import { safeRedirectPath } from "@/lib/security/redirect";
import {
  forgotPasswordSchema,
  loginSchema,
  registerSchema,
  resendVerificationSchema,
  resetPasswordSchema,
  type ForgotPasswordInput,
  type LoginInput,
  type RegisterInput,
  type ResetPasswordInput,
} from "@/lib/validations/auth";
import { getCurrentUser } from "@/server/auth/session";
import { handleActionError } from "@/server/actions/handle-error";
import {
  registerUser,
  requestPasswordReset,
  resendVerificationEmail,
  resetPassword,
  verifyEmail,
} from "@/server/services/auth.service";
import { recordAudit } from "@/server/services/audit.service";
import { RATE_LIMITS, consumeRateLimit } from "@/server/services/rate-limit.service";
import { revokeSession } from "@/server/services/session.service";

export async function registerAction(input: RegisterInput): Promise<ActionResult> {
  const parsed = registerSchema.safeParse(input);
  if (!parsed.success) return actionError("Please fix the highlighted fields.", { fieldErrors: zodFieldErrors(parsed.error) });

  try {
    const { name, email, password } = parsed.data;
    await registerUser({ name, email, password }, await getRequestMeta());
    return { ok: true, data: undefined };
  } catch (err) {
    return handleActionError(err, "auth.register_failed");
  }
}

const LOGIN_MESSAGES: Record<string, string> = {
  invalid_credentials: "Incorrect email or password.",
  email_not_verified: "Please verify your email address before signing in.",
  account_locked: "Too many failed attempts. Your account is locked for 15 minutes.",
  account_suspended: "This account has been suspended. Contact your administrator.",
};

export async function loginAction(input: LoginInput): Promise<ActionResult<{ redirectTo: string }>> {
  const parsed = loginSchema.safeParse(input);
  if (!parsed.success) return actionError("Please fix the highlighted fields.", { fieldErrors: zodFieldErrors(parsed.error) });
  const { email, password, callbackUrl } = parsed.data;

  try {
    const meta = await getRequestMeta();
    const [byIp, byEmail] = await Promise.all([
      consumeRateLimit(`login:ip:${meta.ipAddress ?? "unknown"}`, RATE_LIMITS.loginPerIp),
      consumeRateLimit(`login:email:${email}`, RATE_LIMITS.loginPerEmail),
    ]);
    if (!byIp.allowed || !byEmail.allowed) {
      return actionError("Too many sign-in attempts. Please wait a few minutes and try again.", { code: "RATE_LIMITED" });
    }

    await signIn("credentials", { email, password, redirect: false });
  } catch (err) {
    if (err instanceof CredentialsSignin) {
      const code = err.code in LOGIN_MESSAGES ? err.code : "invalid_credentials";
      return actionError(LOGIN_MESSAGES[code] ?? LOGIN_MESSAGES.invalid_credentials!, { code });
    }
    if (err instanceof AuthError) return actionError("Sign-in failed. Please try again.", { code: "AUTH_ERROR" });
    return handleActionError(err, "auth.login_failed");
  }

  return { ok: true, data: { redirectTo: safeRedirectPath(callbackUrl) } };
}

export async function logoutAction(): Promise<void> {
  const user = await getCurrentUser();
  if (user) {
    await revokeSession(user.sessionId);
    const meta = await getRequestMeta();
    await recordAudit({
      action: "auth.logout",
      entityType: "User",
      entityId: user.id,
      actorUserId: user.id,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    });
  }
  await signOut({ redirectTo: "/login" });
}

/**
 * Consumes an email-verification token. Invoked by an explicit button press
 * (POST), never on page load, so link-scanning mail filters cannot use it up.
 */
export async function verifyEmailFormAction(formData: FormData): Promise<void> {
  const token = formData.get("token");
  if (typeof token !== "string" || token.length < 20 || token.length > 200) {
    redirect("/verify-email?status=invalid");
  }
  const outcome = await verifyEmail(token, await getRequestMeta());
  if (outcome === "verified" || outcome === "already_verified") redirect("/login?verified=1");
  redirect(`/verify-email?status=${outcome}`);
}

export async function forgotPasswordAction(input: ForgotPasswordInput): Promise<ActionResult> {
  const parsed = forgotPasswordSchema.safeParse(input);
  if (!parsed.success) return actionError("Enter a valid email address.", { fieldErrors: zodFieldErrors(parsed.error) });
  try {
    await requestPasswordReset(parsed.data.email, await getRequestMeta());
    return { ok: true, data: undefined };
  } catch (err) {
    return handleActionError(err, "auth.forgot_password_failed");
  }
}

export async function resendVerificationAction(input: { email: string }): Promise<ActionResult> {
  const parsed = resendVerificationSchema.safeParse(input);
  if (!parsed.success) return actionError("Enter a valid email address.", { fieldErrors: zodFieldErrors(parsed.error) });
  try {
    await resendVerificationEmail(parsed.data.email, await getRequestMeta());
    return { ok: true, data: undefined };
  } catch (err) {
    return handleActionError(err, "auth.resend_verification_failed");
  }
}

export async function resetPasswordAction(input: ResetPasswordInput): Promise<ActionResult> {
  const parsed = resetPasswordSchema.safeParse(input);
  if (!parsed.success) return actionError("Please fix the highlighted fields.", { fieldErrors: zodFieldErrors(parsed.error) });
  try {
    const outcome = await resetPassword(parsed.data.token, parsed.data.password, await getRequestMeta());
    if (outcome === "expired") return actionError("This reset link has expired. Please request a new one.", { code: "EXPIRED" });
    if (outcome === "invalid") return actionError("This reset link is invalid or has already been used.", { code: "INVALID" });
    return { ok: true, data: undefined };
  } catch (err) {
    return handleActionError(err, "auth.reset_password_failed");
  }
}
