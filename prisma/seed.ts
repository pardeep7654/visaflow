/**
 * Seed script (run with `npm run db:seed`).
 *
 * 1. Plan catalogue — reference data from src/lib/billing/catalogue.ts
 *    (approved brochure pricing). Idempotent upsert, safe in every environment.
 * 2. Demo agency + owner — ONLY when SEED_DEMO=true and NODE_ENV !== production.
 */
import "dotenv/config";
import { randomBytes } from "node:crypto";
import { PrismaPg } from "@prisma/adapter-pg";
import { hash } from "@node-rs/argon2";
import { PrismaClient } from "../src/generated/prisma/client";
import { BILLING_RULES, PLAN_CATALOGUE } from "../src/lib/billing/catalogue";

const connectionString = process.env.DATABASE_URL;
if (!connectionString) throw new Error("DATABASE_URL is not set");

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });

async function seedPlans() {
  for (const plan of PLAN_CATALOGUE) {
    const data = {
      name: plan.name,
      description: plan.description,
      monthlyPrice: plan.monthlyPrice,
      yearlyPrice: plan.yearlyPrice,
      currency: BILLING_RULES.currency,
      trialDays: BILLING_RULES.trialDays,
      maxStaff: plan.maxStaff,
      maxBranches: plan.maxBranches,
      maxActiveClients: plan.maxActiveClients,
      maxStorageMb: plan.maxStorageMb,
      extraUserMonthlyPrice: BILLING_RULES.extraUserMonthlyPrice,
      setupFee: BILLING_RULES.setupFee,
      features: plan.features,
      sortOrder: plan.sortOrder,
      isActive: true,
    };
    // The catalogue module is the source of truth until the super-admin plan
    // editor exists (Phase 8), so existing rows are updated to match it.
    // Razorpay plan ids are never touched here.
    await prisma.plan.upsert({ where: { code: plan.code }, update: data, create: { code: plan.code, ...data } });
  }
  console.log(`✓ Plans upserted: ${PLAN_CATALOGUE.map((p) => `${p.code} ₹${p.monthlyPrice}/mo`).join(", ")}`);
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
  const trialEndsAt = new Date(now.getTime() + BILLING_RULES.trialDays * 86_400_000);

  await prisma.$transaction(async (tx) => {
    // Row Level Security: seeding tenant tables is a system operation.
    await tx.$queryRaw`SELECT set_config('app.rls_mode', 'system', true)`;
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
