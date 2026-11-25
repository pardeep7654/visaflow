import "server-only";
import { prisma } from "@/lib/prisma";
import type { DbClient } from "./types";

export const userRepository = {
  findByEmail(email: string, db: DbClient = prisma) {
    return db.user.findFirst({ where: { email, deletedAt: null } });
  },

  findById(id: string, db: DbClient = prisma) {
    return db.user.findFirst({ where: { id, deletedAt: null } });
  },

  create(data: { name: string; email: string; passwordHash: string }, db: DbClient = prisma) {
    return db.user.create({ data, select: { id: true, name: true, email: true } });
  },

  /** Increments the failure counter atomically and locks the account at the threshold. */
  recordFailedLogin(id: string, lockThreshold: number, lockMinutes: number): Promise<{ locked: boolean }> {
    return prisma.$transaction(async (tx) => {
      const user = await tx.user.update({
        where: { id },
        data: { failedLoginCount: { increment: 1 } },
        select: { failedLoginCount: true },
      });
      if (user.failedLoginCount < lockThreshold) return { locked: false };
      await tx.user.update({
        where: { id },
        data: { failedLoginCount: 0, lockedUntil: new Date(Date.now() + lockMinutes * 60_000) },
      });
      return { locked: true };
    });
  },

  recordSuccessfulLogin(id: string, db: DbClient = prisma) {
    return db.user.update({
      where: { id },
      data: { failedLoginCount: 0, lockedUntil: null, lastLoginAt: new Date() },
    });
  },
};
