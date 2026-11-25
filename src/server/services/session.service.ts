import "server-only";
import { prisma } from "@/lib/prisma";
import type { RequestMeta } from "@/lib/security/request-meta";
import type { PlatformRole } from "@/generated/prisma/enums";
import type { DbClient } from "@/server/repositories/types";

/** Absolute session lifetime. Kept in sync with Auth.js `session.maxAge`. */
export const SESSION_MAX_AGE_SECONDS = 7 * 24 * 60 * 60;

/** Avoid a DB write on every request: refresh lastSeenAt at most this often. */
const TOUCH_INTERVAL_MS = 5 * 60_000;

export type SessionUser = {
  id: string;
  name: string;
  email: string;
  platformRole: PlatformRole;
  sessionId: string;
};

export async function createSession(userId: string, meta: RequestMeta): Promise<string> {
  const session = await prisma.session.create({
    data: {
      userId,
      expiresAt: new Date(Date.now() + SESSION_MAX_AGE_SECONDS * 1000),
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    },
    select: { id: true },
  });
  return session.id;
}

/**
 * Validates a server-side session. Returns null if the session is unknown,
 * revoked, expired, or the user is suspended/deleted/unverified.
 */
export async function validateSession(sessionId: string): Promise<SessionUser | null> {
  const session = await prisma.session.findUnique({
    where: { id: sessionId },
    include: {
      user: {
        select: {
          id: true,
          name: true,
          email: true,
          platformRole: true,
          status: true,
          deletedAt: true,
          emailVerifiedAt: true,
        },
      },
    },
  });

  const now = Date.now();
  if (!session || session.revokedAt || session.expiresAt.getTime() <= now) return null;
  const { user } = session;
  if (user.status !== "ACTIVE" || user.deletedAt || !user.emailVerifiedAt) return null;

  if (now - session.lastSeenAt.getTime() > TOUCH_INTERVAL_MS) {
    await prisma.session
      .update({ where: { id: session.id }, data: { lastSeenAt: new Date(now) } })
      .catch(() => undefined);
  }

  return {
    id: user.id,
    name: user.name,
    email: user.email,
    platformRole: user.platformRole,
    sessionId: session.id,
  };
}

export async function revokeSession(sessionId: string): Promise<void> {
  await prisma.session.updateMany({
    where: { id: sessionId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
}

export async function revokeAllUserSessions(userId: string, db: DbClient = prisma): Promise<number> {
  const { count } = await db.session.updateMany({
    where: { userId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
  return count;
}
