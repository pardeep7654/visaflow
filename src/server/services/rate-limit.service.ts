import "server-only";
import { prisma } from "@/lib/prisma";
import { RateLimitError } from "@/lib/errors";
import { hashToken } from "@/lib/security/tokens";

export type RateLimitRule = {
  /** Max attempts allowed within the window. */
  limit: number;
  /** Window length in seconds. */
  windowSeconds: number;
};

export type RateLimitOutcome = {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
};

/** Common rules, kept together so limits are easy to audit. */
export const RATE_LIMITS = {
  loginPerIp: { limit: 20, windowSeconds: 15 * 60 },
  loginPerEmail: { limit: 8, windowSeconds: 15 * 60 },
  registerPerIp: { limit: 5, windowSeconds: 60 * 60 },
  emailPerAddress: { limit: 3, windowSeconds: 60 * 60 },
  emailPerIp: { limit: 10, windowSeconds: 60 * 60 },
  resetPasswordPerIp: { limit: 10, windowSeconds: 60 * 60 },
  createAgencyPerUser: { limit: 5, windowSeconds: 24 * 60 * 60 },
  invitationsPerAgency: { limit: 50, windowSeconds: 24 * 60 * 60 },
  acceptInvitationPerIp: { limit: 20, windowSeconds: 60 * 60 },
} satisfies Record<string, RateLimitRule>;

/**
 * Atomically increments a fixed-window counter in Postgres.
 * Keys are hashed so identifiers like emails are not stored in clear text.
 */
export async function consumeRateLimit(key: string, rule: RateLimitRule): Promise<RateLimitOutcome> {
  const hashedKey = hashToken(key);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + rule.windowSeconds * 1000);

  const rows = await prisma.$queryRaw<{ count: number; expiresAt: Date }[]>`
    INSERT INTO "RateLimitBucket" ("key", "count", "windowStart", "expiresAt")
    VALUES (${hashedKey}, 1, ${now}, ${expiresAt})
    ON CONFLICT ("key") DO UPDATE SET
      "count" = CASE WHEN "RateLimitBucket"."expiresAt" <= ${now} THEN 1 ELSE "RateLimitBucket"."count" + 1 END,
      "windowStart" = CASE WHEN "RateLimitBucket"."expiresAt" <= ${now} THEN ${now} ELSE "RateLimitBucket"."windowStart" END,
      "expiresAt" = CASE WHEN "RateLimitBucket"."expiresAt" <= ${now} THEN ${expiresAt} ELSE "RateLimitBucket"."expiresAt" END
    RETURNING "count", "expiresAt"
  `;

  const row = rows[0];
  if (!row) return { allowed: true, remaining: rule.limit - 1, retryAfterSeconds: 0 };

  const count = Number(row.count);
  const retryAfterSeconds = Math.max(0, Math.ceil((row.expiresAt.getTime() - now.getTime()) / 1000));
  return {
    allowed: count <= rule.limit,
    remaining: Math.max(0, rule.limit - count),
    retryAfterSeconds: count <= rule.limit ? 0 : retryAfterSeconds,
  };
}

/** Throws RateLimitError when the limit is exceeded. */
export async function enforceRateLimit(key: string, rule: RateLimitRule): Promise<void> {
  const outcome = await consumeRateLimit(key, rule);
  if (!outcome.allowed) throw new RateLimitError(outcome.retryAfterSeconds);
}

/** Housekeeping: delete expired buckets (run from a cron job). */
export async function purgeExpiredRateLimits(): Promise<number> {
  const { count } = await prisma.rateLimitBucket.deleteMany({ where: { expiresAt: { lt: new Date() } } });
  return count;
}
