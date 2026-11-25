/**
 * Seed script (run with `npm run db:seed`).
 *
 * 1. Plan catalogue — reference data, idempotent upsert, safe in every
 *    environment. Prices are placeholders to be confirmed by the business.
 * 2. Demo agency + owner — ONLY when SEED_DEMO=true and NODE_ENV !== production.
 */
import "dotenv/config";
import { randomBytes } from "node:crypto";
import { PrismaPg } from "@prisma/adapter-pg";
import { hash } from "@node-rs/argon2";
import { PrismaClient } from "../src/generated/prisma/client";

const connectionString = process.env.DATABASE_URL;
if (!connectionString) throw new Error("DATABASE_URL is not set");

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });

const PLANS = [
  {
    code: "STARTER" as const,
    name: "Starter",
    description: "For a single-office consultancy getting organised.",
    monthlyPrice: "1999.00",
    yearlyPrice: "19990.00",
    maxStaff: 3,
    maxBranches: 1,
    maxLeadsPerMonth: 500,
    maxStorageMb: 5 * 1024,
    features: { whatsapp: false, ai: false, automation: false },
    sortOrder: 1,
  },
  {
    code: "PROFESSIONAL" as const,
    name: "Professional",
    description: "For growing agencies with multiple counsellors.",
    monthlyPrice: "4999.00",
    yearlyPrice: "49990.00",
    maxStaff: 10,
    maxBranches: 3,
    maxLeadsPerMonth: 3000,
    maxStorageMb: 25 * 1024,
    features: { whatsapp: true, ai: true, automation: false },
    sortOrder: 2,
  },
  {
    code: "BUSINESS" as const,
    name: "Business",
    description: "For multi-branch agencies that need automation and scale.",
    monthlyPrice: "9999.00",
    yearlyPrice: "99990.00",
    maxStaff: 30,
    maxBranches: 10,
    maxLeadsPerMonth: null,
    maxStorageMb: 100 * 1024,
    features: { whatsapp: true, ai: true, automation: true },
    sortOrder: 3,
  },
];

async function seedPlans() {
  for (const plan of PLANS) {
    await prisma.plan.upsert({
      where: { code: plan.code },
      // Do not overwrite prices/limits an admin may have changed later.
      update: {},
      create: { ...plan, trialDays: 14 },
    });
  }
  console.log(`✓ Plans ensured: ${PLANS.map((p) => p.code).join(", ")}`);
}

async function seedDemo() {
  if (process.env.NODE_ENV === "production") {
    console.warn("! SEED_DEMO ignored in production");
    return;
  }
  const email = "owner@demo-agency.test";
  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing) {
    console.log(`✓ Demo owner already exists (${email}) — skipping`);
    return;
  }

  const password = `Demo-${randomBytes(6).toString("base64url")}1`;
  const passwordHash = await hash(password, { algorithm: 2, memoryCost: 19_456, timeCost: 2, parallelism: 1 });
  const starter = await prisma.plan.findUniqueOrThrow({ where: { code: "STARTER" } });
  const now = new Date();
  const trialEndsAt = new Date(now.getTime() + 14 * 86_400_000);

  await prisma.$transaction(async (tx) => {
    const user = await tx.user.create({
      data: { email, name: "Demo Owner", passwordHash, emailVerifiedAt: now },
    });
    const agency = await tx.agency.create({
      data: {
        name: "Demo Overseas Consultants",
        slug: "demo-overseas",
        email: "office@demo-agency.test",
        phone: "+919814000000",
        city: "Jalandhar",
        state: "Punjab",
        createdById: user.id,
        onboardingCompletedAt: now,
      },
    });
    const branch = await tx.branch.create({
      data: { agencyId: agency.id, name: "Head Office", code: "HO", city: "Jalandhar", state: "Punjab", isHeadOffice: true },
    });
    await tx.membership.create({
      data: { agencyId: agency.id, userId: user.id, role: "OWNER", branchId: branch.id, joinedAt: now },
    });
    const sub = await tx.subscription.create({
      data: {
        agencyId: agency.id,
        planId: starter.id,
        status: "TRIALING",
        trialEndsAt,
        currentPeriodStart: now,
        currentPeriodEnd: trialEndsAt,
      },
    });
    await tx.subscriptionEvent.create({
      data: { agencyId: agency.id, subscriptionId: sub.id, type: "trial_started", data: { plan: "STARTER", seeded: true } },
    });
  });

  console.log("✓ Demo agency created (development only)");
  console.log(`  URL:      /demo-overseas/dashboard`);
  console.log(`  Email:    ${email}`);
  console.log(`  Password: ${password}   (shown once — not stored anywhere in plain text)`);
}

async function main() {
  await seedPlans();
  if (process.env.SEED_DEMO === "true") await seedDemo();
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
