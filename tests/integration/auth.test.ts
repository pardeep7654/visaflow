import { beforeEach, describe, expect, inject, it, vi } from "vitest";
import { extractToken, meta, resetDatabase, sys, type SentEmail } from "./helpers";
import type { EmailMessage } from "@/server/services/email/templates";

const sent: SentEmail[] = [];
vi.mock("@/server/services/email/email.service", () => ({
  sendEmail: vi.fn(async (to: string, message: EmailMessage) => {
    sent.push({ to, message });
    return true;
  }),
}));

const { prisma } = await import("@/lib/prisma");
const auth = await import("@/server/services/auth.service");
const sessions = await import("@/server/services/session.service");

const EMAIL = "counsellor@pathways.test";
const PASSWORD = "Sup3r-secret-pass";

async function registerAndVerify(email = EMAIL, password = PASSWORD) {
  await auth.registerUser({ name: "Test User", email, password }, meta);
  const token = extractToken(sent, "verify-email", email);
  expect(await auth.verifyEmail(token, meta)).toBe("verified");
}

describe.skipIf(!inject("dbAvailable"))("auth service (integration)", () => {
  beforeEach(async () => {
    sent.length = 0;
    await resetDatabase();
  });

  it("registers an unverified user with an Argon2id hash and emails a verification link", async () => {
    await auth.registerUser({ name: "Test User", email: EMAIL, password: PASSWORD }, meta);

    const user = await prisma.user.findUniqueOrThrow({ where: { email: EMAIL } });
    expect(user.emailVerifiedAt).toBeNull();
    expect(user.passwordHash.startsWith("$argon2id$")).toBe(true);
    expect(user.passwordHash).not.toContain(PASSWORD);
    expect(sent.map((s) => s.message.template)).toEqual(["verify-email"]);

    // Only the token hash is stored.
    const token = extractToken(sent, "verify-email", EMAIL);
    const stored = await prisma.verificationToken.findFirstOrThrow({ where: { userId: user.id } });
    expect(stored.tokenHash).not.toBe(token);

    const audit = await sys((tx) => tx.auditLog.findFirst({ where: { action: "auth.registered", entityId: user.id } }));
    expect(audit).not.toBeNull();
  });

  it("blocks login until the email is verified, then allows it", async () => {
    await auth.registerUser({ name: "Test User", email: EMAIL, password: PASSWORD }, meta);
    expect(await auth.authenticate(EMAIL, PASSWORD, meta)).toEqual({ ok: false, reason: "email_not_verified" });

    const token = extractToken(sent, "verify-email", EMAIL);
    expect(await auth.verifyEmail(token, meta)).toBe("verified");
    expect(await auth.verifyEmail(token, meta)).toBe("already_verified");

    const result = await auth.authenticate(EMAIL, PASSWORD, meta);
    expect(result.ok).toBe(true);
  });

  it("does not reveal existing accounts on duplicate registration", async () => {
    await registerAndVerify();
    sent.length = 0;
    await expect(
      auth.registerUser({ name: "Someone Else", email: EMAIL, password: "Another-pass-123" }, meta),
    ).resolves.toBeUndefined();
    expect(await prisma.user.count({ where: { email: EMAIL } })).toBe(1);
    expect(sent.map((s) => s.message.template)).toEqual(["account-exists"]);
  });

  it("returns the same error for unknown email and wrong password", async () => {
    await registerAndVerify();
    expect(await auth.authenticate("nobody@pathways.test", PASSWORD, meta)).toEqual({
      ok: false,
      reason: "invalid_credentials",
    });
    expect(await auth.authenticate(EMAIL, "wrong-password-1", meta)).toEqual({
      ok: false,
      reason: "invalid_credentials",
    });
  });

  it("locks the account after 5 failed attempts, even for the correct password", async () => {
    await registerAndVerify();
    for (let i = 0; i < 4; i++) {
      expect((await auth.authenticate(EMAIL, `wrong-${i}-password`, meta)).ok).toBe(false);
    }
    expect(await auth.authenticate(EMAIL, "wrong-final-password", meta)).toEqual({ ok: false, reason: "account_locked" });
    expect(await auth.authenticate(EMAIL, PASSWORD, meta)).toEqual({ ok: false, reason: "account_locked" });
  });

  it("creates revocable server-side sessions", async () => {
    await registerAndVerify();
    const user = await prisma.user.findUniqueOrThrow({ where: { email: EMAIL } });
    const sid = await sessions.createSession(user.id, meta);

    expect((await sessions.validateSession(sid))?.id).toBe(user.id);
    await sessions.revokeSession(sid);
    expect(await sessions.validateSession(sid)).toBeNull();
  });

  it("rejects sessions of suspended users", async () => {
    await registerAndVerify();
    const user = await prisma.user.findUniqueOrThrow({ where: { email: EMAIL } });
    const sid = await sessions.createSession(user.id, meta);
    await prisma.user.update({ where: { id: user.id }, data: { status: "SUSPENDED" } });
    expect(await sessions.validateSession(sid)).toBeNull();
  });

  it("resets the password with a single-use token and signs out every session", async () => {
    await registerAndVerify();
    const user = await prisma.user.findUniqueOrThrow({ where: { email: EMAIL } });
    const sid = await sessions.createSession(user.id, meta);

    await auth.requestPasswordReset(EMAIL, meta);
    const token = extractToken(sent, "password-reset", EMAIL);
    const NEW = "Brand-new-pass-456";

    expect(await auth.resetPassword(token, NEW, meta)).toBe("reset");
    expect(await auth.resetPassword(token, "Another-pass-789", meta)).toBe("invalid");

    expect(await sessions.validateSession(sid)).toBeNull();
    expect((await auth.authenticate(EMAIL, PASSWORD, meta)).ok).toBe(false);
    expect((await auth.authenticate(EMAIL, NEW, meta)).ok).toBe(true);
    expect(sent.some((s) => s.message.template === "password-changed")).toBe(true);
  });

  it("rejects expired verification tokens", async () => {
    await auth.registerUser({ name: "Test User", email: EMAIL, password: PASSWORD }, meta);
    const token = extractToken(sent, "verify-email", EMAIL);
    await prisma.verificationToken.updateMany({ data: { expiresAt: new Date(Date.now() - 1000) } });
    expect(await auth.verifyEmail(token, meta)).toBe("expired");
  });

  it("silently ignores password-reset requests for unknown emails", async () => {
    await expect(auth.requestPasswordReset("ghost@pathways.test", meta)).resolves.toBeUndefined();
    expect(sent).toHaveLength(0);
  });
});
