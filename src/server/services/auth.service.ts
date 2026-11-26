import "server-only";
import { prisma } from "@/lib/prisma";
import { env } from "@/lib/env";
import { logger } from "@/lib/logger";
import { isUniqueViolation } from "@/lib/db-errors";
import { hashPassword, verifyAgainstDummy, verifyPassword } from "@/lib/security/password";
import type { RequestMeta } from "@/lib/security/request-meta";
import { userRepository } from "@/server/repositories/user.repository";
import { verificationTokenRepository } from "@/server/repositories/verification-token.repository";
import { enterSystemMode } from "@/server/db/scoped";
import { recordAudit } from "@/server/services/audit.service";
import { RATE_LIMITS, enforceRateLimit } from "@/server/services/rate-limit.service";
import { revokeAllUserSessions } from "@/server/services/session.service";
import { sendEmail } from "@/server/services/email/email.service";
import {
  accountExistsTemplate,
  passwordChangedTemplate,
  passwordResetTemplate,
  verifyEmailTemplate,
} from "@/server/services/email/templates";

const EMAIL_VERIFICATION_TTL_MINUTES = 24 * 60;
const PASSWORD_RESET_TTL_MINUTES = 60;
const LOCK_THRESHOLD = 5;
const LOCK_MINUTES = 15;

function appUrl(path: string): string {
  return new URL(path, env().APP_URL).toString();
}

// -----------------------------------------------------------------------------
// Registration & email verification
// -----------------------------------------------------------------------------

/**
 * Registers a user and emails a verification link. To prevent account
 * enumeration the outcome is identical whether or not the email exists:
 * an existing account owner instead receives an "account exists" email.
 */
export async function registerUser(
  input: { name: string; email: string; password: string },
  meta: RequestMeta,
): Promise<void> {
  await enforceRateLimit(`register:ip:${meta.ipAddress ?? "unknown"}`, RATE_LIMITS.registerPerIp);
  await enforceRateLimit(`email:addr:${input.email}`, RATE_LIMITS.emailPerAddress);

  const existing = await userRepository.findByEmail(input.email);
  if (existing) {
    // Hash anyway so timing does not reveal that the account exists.
    await hashPassword(input.password);
    await sendEmail(input.email, accountExistsTemplate(appUrl("/login"), appUrl("/forgot-password")));
    return;
  }

  const passwordHash = await hashPassword(input.password);

  let created: { user: { id: string; name: string; email: string }; token: string };
  try {
    created = await prisma.$transaction(async (tx) => {
    // Platform-level audit rows (agencyId NULL) require system mode under RLS.
    await enterSystemMode(tx);
      const user = await userRepository.create(
        { name: input.name, email: input.email, passwordHash },
        tx,
      );
      const token = await verificationTokenRepository.issue(
        user.id,
        "EMAIL_VERIFICATION",
        EMAIL_VERIFICATION_TTL_MINUTES,
        tx,
      );
      await recordAudit(
        {
          action: "auth.registered",
          entityType: "User",
          entityId: user.id,
          actorUserId: user.id,
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
        },
        tx,
      );
      return { user, token };
    });
  } catch (err) {
    // Unique violation: a concurrent registration for the same email won the race.
    if (isUniqueViolation(err)) return;
    throw err;
  }

  const sent = await sendEmail(
    created.user.email,
    verifyEmailTemplate(created.user.name, appUrl(`/verify-email?token=${encodeURIComponent(created.token)}`)),
  );
  if (!sent) logger.warn("auth.verification_email_not_sent", { userId: created.user.id });
}

export type VerifyEmailOutcome = "verified" | "already_verified" | "invalid" | "expired";

export async function verifyEmail(token: string, meta: RequestMeta): Promise<VerifyEmailOutcome> {
  const record = await verificationTokenRepository.findByRawToken(token, "EMAIL_VERIFICATION");
  if (!record || record.user.deletedAt) return "invalid";
  if (record.consumedAt) {
    const user = await userRepository.findById(record.userId);
    return user?.emailVerifiedAt ? "already_verified" : "invalid";
  }
  if (record.expiresAt.getTime() <= Date.now()) return "expired";

  return prisma.$transaction(async (tx) => {
    // Platform-level audit rows (agencyId NULL) require system mode under RLS.
    await enterSystemMode(tx);
    const consumed = await verificationTokenRepository.consume(record.id, tx);
    if (!consumed) return "already_verified" as const;
    await tx.user.update({ where: { id: record.userId }, data: { emailVerifiedAt: new Date() } });
    await recordAudit(
      {
        action: "auth.email_verified",
        entityType: "User",
        entityId: record.userId,
        actorUserId: record.userId,
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
      },
      tx,
    );
    return "verified" as const;
  });
}

/** Re-sends a verification link. Always succeeds from the caller's view. */
export async function resendVerificationEmail(email: string, meta: RequestMeta): Promise<void> {
  await enforceRateLimit(`email:ip:${meta.ipAddress ?? "unknown"}`, RATE_LIMITS.emailPerIp);
  await enforceRateLimit(`email:addr:${email}`, RATE_LIMITS.emailPerAddress);

  const user = await userRepository.findByEmail(email);
  if (!user || user.emailVerifiedAt || user.status !== "ACTIVE") return;

  const token = await verificationTokenRepository.issue(user.id, "EMAIL_VERIFICATION", EMAIL_VERIFICATION_TTL_MINUTES);
  await sendEmail(user.email, verifyEmailTemplate(user.name, appUrl(`/verify-email?token=${encodeURIComponent(token)}`)));
}

// -----------------------------------------------------------------------------
// Credentials
// -----------------------------------------------------------------------------

export type AuthenticateResult =
  | { ok: true; user: { id: string; name: string; email: string } }
  | { ok: false; reason: "invalid_credentials" | "email_not_verified" | "account_locked" | "account_suspended" };

/**
 * Verifies email + password. Applies per-account lockout. Generic failures
 * ("invalid_credentials") are returned for unknown emails and wrong passwords
 * alike. Rate limiting by IP/email happens in the login action.
 */
export async function authenticate(email: string, password: string, meta: RequestMeta): Promise<AuthenticateResult> {
  const user = await userRepository.findByEmail(email);
  if (!user) {
    await verifyAgainstDummy(password);
    return { ok: false, reason: "invalid_credentials" };
  }

  if (user.lockedUntil && user.lockedUntil.getTime() > Date.now()) {
    await verifyAgainstDummy(password);
    return { ok: false, reason: "account_locked" };
  }

  const valid = await verifyPassword(user.passwordHash, password);
  if (!valid) {
    const { locked } = await userRepository.recordFailedLogin(user.id, LOCK_THRESHOLD, LOCK_MINUTES);
    await recordAudit({
      action: locked ? "auth.account_locked" : "auth.login_failed",
      entityType: "User",
      entityId: user.id,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    });
    return { ok: false, reason: locked ? "account_locked" : "invalid_credentials" };
  }

  // Only reveal account state AFTER the password is proven correct.
  if (user.status !== "ACTIVE") return { ok: false, reason: "account_suspended" };
  if (!user.emailVerifiedAt) return { ok: false, reason: "email_not_verified" };

  await userRepository.recordSuccessfulLogin(user.id);
  await recordAudit({
    action: "auth.login_succeeded",
    entityType: "User",
    entityId: user.id,
    actorUserId: user.id,
    ipAddress: meta.ipAddress,
    userAgent: meta.userAgent,
  });
  return { ok: true, user: { id: user.id, name: user.name, email: user.email } };
}

// -----------------------------------------------------------------------------
// Password reset
// -----------------------------------------------------------------------------

/** Sends a reset link if the account exists. Response is always generic. */
export async function requestPasswordReset(email: string, meta: RequestMeta): Promise<void> {
  await enforceRateLimit(`email:ip:${meta.ipAddress ?? "unknown"}`, RATE_LIMITS.emailPerIp);
  await enforceRateLimit(`email:addr:${email}`, RATE_LIMITS.emailPerAddress);

  const user = await userRepository.findByEmail(email);
  if (!user || user.status !== "ACTIVE") return;

  const token = await verificationTokenRepository.issue(user.id, "PASSWORD_RESET", PASSWORD_RESET_TTL_MINUTES);
  await recordAudit({
    action: "auth.password_reset_requested",
    entityType: "User",
    entityId: user.id,
    ipAddress: meta.ipAddress,
    userAgent: meta.userAgent,
  });
  await sendEmail(user.email, passwordResetTemplate(user.name, appUrl(`/reset-password?token=${encodeURIComponent(token)}`)));
}

export type ResetPasswordOutcome = "reset" | "invalid" | "expired";

/**
 * Sets a new password from a valid reset token, then revokes every session
 * for the user. Completing a reset also proves email ownership.
 */
export async function resetPassword(token: string, newPassword: string, meta: RequestMeta): Promise<ResetPasswordOutcome> {
  await enforceRateLimit(`reset:ip:${meta.ipAddress ?? "unknown"}`, RATE_LIMITS.resetPasswordPerIp);

  const record = await verificationTokenRepository.findByRawToken(token, "PASSWORD_RESET");
  if (!record || record.consumedAt || record.user.deletedAt || record.user.status !== "ACTIVE") return "invalid";
  if (record.expiresAt.getTime() <= Date.now()) return "expired";

  const passwordHash = await hashPassword(newPassword);

  const outcome = await prisma.$transaction(async (tx) => {
    // Platform-level audit rows (agencyId NULL) require system mode under RLS.
    await enterSystemMode(tx);
    const consumed = await verificationTokenRepository.consume(record.id, tx);
    if (!consumed) return "invalid" as const;
    const now = new Date();
    await tx.user.update({
      where: { id: record.userId },
      data: { passwordHash, failedLoginCount: 0, lockedUntil: null },
    });
    // Reset link proves control of the mailbox: verify email if still pending.
    await tx.user.updateMany({
      where: { id: record.userId, emailVerifiedAt: null },
      data: { emailVerifiedAt: now },
    });
    await revokeAllUserSessions(record.userId, tx);
    await recordAudit(
      {
        action: "auth.password_reset_completed",
        entityType: "User",
        entityId: record.userId,
        actorUserId: record.userId,
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
      },
      tx,
    );
    return "reset" as const;
  });

  if (outcome === "reset") {
    await sendEmail(record.user.email, passwordChangedTemplate(record.user.name, appUrl("/forgot-password")));
  }
  return outcome;
}

