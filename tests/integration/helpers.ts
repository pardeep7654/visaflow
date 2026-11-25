import { prisma } from "@/lib/prisma";
import type { EmailMessage } from "@/server/services/email/templates";

export const meta = { ipAddress: "203.0.113.10", userAgent: "vitest" };

/** Wipes every application table (keeps the migrations table). */
export async function resetDatabase() {
  const rows = await prisma.$queryRaw<{ tablename: string }[]>`
    SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'
  `;
  if (rows.length === 0) return;
  const tables = rows.map((r) => `"public"."${r.tablename}"`).join(", ");
  await prisma.$executeRawUnsafe(`TRUNCATE TABLE ${tables} RESTART IDENTITY CASCADE`);
}

export async function seedStarterPlan() {
  return prisma.plan.create({
    data: {
      code: "STARTER",
      name: "Starter",
      monthlyPrice: "1999.00",
      yearlyPrice: "19990.00",
      maxStaff: 3,
      maxBranches: 1,
      maxStorageMb: 5120,
      trialDays: 14,
    },
  });
}

/** Captured outgoing emails (sendEmail is mocked in each suite). */
export type SentEmail = { to: string; message: EmailMessage };

export function extractToken(sent: SentEmail[], template: string, to: string): string {
  const mail = [...sent].reverse().find((m) => m.message.template === template && m.to === to);
  if (!mail) throw new Error(`No "${template}" email sent to ${to}`);
  const match = mail.message.text.match(/token=([A-Za-z0-9_%-]+)/);
  if (!match?.[1]) throw new Error("No token in email");
  return decodeURIComponent(match[1]);
}

