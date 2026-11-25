import "server-only";
import { prisma } from "@/lib/prisma";
import { generateToken, hashToken } from "@/lib/security/tokens";
import type { TokenPurpose } from "@/generated/prisma/enums";
import type { DbClient } from "./types";

export const verificationTokenRepository = {
  /**
   * Issues a new single-use token, invalidating any outstanding token of the
   * same purpose for the user. Returns the RAW token (only ever put in a link).
   */
  async issue(userId: string, purpose: TokenPurpose, ttlMinutes: number, db: DbClient = prisma) {
    const token = generateToken();
    const now = new Date();
    await db.verificationToken.updateMany({
      where: { userId, purpose, consumedAt: null },
      data: { consumedAt: now },
    });
    await db.verificationToken.create({
      data: {
        userId,
        purpose,
        tokenHash: hashToken(token),
        expiresAt: new Date(now.getTime() + ttlMinutes * 60_000),
      },
    });
    return token;
  },

  findByRawToken(token: string, purpose: TokenPurpose, db: DbClient = prisma) {
    return db.verificationToken.findFirst({
      where: { tokenHash: hashToken(token), purpose },
      include: { user: { select: { id: true, name: true, email: true, status: true, deletedAt: true } } },
    });
  },

  /**
   * Marks a token consumed only if it is still unconsumed. Returns false when a
   * concurrent request already used it (prevents double use / races).
   */
  async consume(id: string, db: DbClient = prisma): Promise<boolean> {
    const { count } = await db.verificationToken.updateMany({
      where: { id, consumedAt: null },
      data: { consumedAt: new Date() },
    });
    return count === 1;
  },
};
