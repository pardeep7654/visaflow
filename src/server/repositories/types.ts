import type { Prisma, PrismaClient } from "@/generated/prisma/client";

/** Either the root client or an interactive-transaction client. */
export type DbClient = PrismaClient | Prisma.TransactionClient;
