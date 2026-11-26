import { beforeEach, describe, expect, inject, it, vi } from "vitest";
import { meta, resetDatabase, seedPlans, sys } from "./helpers";

vi.mock("@/server/services/email/email.service", () => ({ sendEmail: vi.fn(async () => true) }));

const { prisma } = await import("@/lib/prisma");
const { AppError } = await import("@/lib/errors");
const { createAgencySchema } = await import("@/lib/validations/agency");
const agencies = await import("@/server/services/agency.service");
const rateLimit = await import("@/server/services/rate-limit.service");

async function makeUser(email: string) {
  return prisma.user.create({
    data: { email, name: "Owner", passwordHash: "$argon2id$placeholder", emailVerifiedAt: new Date() },
  });
}

function agencyInput(slug: string) {
  return createAgencySchema.parse({
    name: `Agency ${slug}`,
    slug,
    email: `office@${slug}.test`,
    phone: "+919814012345",
    city: "Ludhiana",
    state: "Punjab",
  });
}

describe.skipIf(!inject("dbAvailable"))("agency onboarding (integration)", () => {
  beforeEach(async () => {
    await resetDatabase();
    await seedPlans();
  });

  it("creates agency, head office, owner membership, trial subscription and audit trail atomically", async () => {
    const user = await makeUser("owner@a.test");
    const agency = await agencies.createAgency(user.id, agencyInput("pathways-ldh"), meta);

    const full = await sys((tx) =>
      tx.agency.findUniqueOrThrow({
        where: { id: agency.id },
        include: { branches: true, memberships: true, subscription: true, subEvents: true, auditLogs: true },
      }),
    );
    expect(full.onboardingCompletedAt).not.toBeNull();
    expect(full.branches).toHaveLength(1);
    expect(full.branches[0]).toMatchObject({ code: "HO", isHeadOffice: true });
    expect(full.memberships).toHaveLength(1);
    expect(full.memberships[0]).toMatchObject({ userId: user.id, role: "OWNER", status: "ACTIVE", branchId: full.branches[0]!.id });
    expect(full.subscription?.status).toBe("TRIALING");
    expect(full.subscription!.trialEndsAt!.getTime()).toBeGreaterThan(Date.now() + 13 * 86_400_000);
    expect(full.subEvents.map((e) => e.type)).toEqual(["trial_started"]);
    expect(full.auditLogs.map((a) => a.action)).toEqual(["agency.created"]);

    const workspaces = await agencies.listUserWorkspaces(user.id);
    expect(workspaces.map((w) => w.slug)).toEqual(["pathways-ldh"]);
  });

  it("rejects a taken slug with a field error", async () => {
    const a = await makeUser("a@a.test");
    const b = await makeUser("b@b.test");
    await agencies.createAgency(a.id, agencyInput("same-slug"), meta);

    const err = await agencies.createAgency(b.id, agencyInput("same-slug"), meta).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AppError);
    expect((err as InstanceType<typeof AppError>).fieldErrors?.slug).toBeDefined();
    expect(await sys((tx) => tx.agency.count())).toBe(1);
  });

  it("does not list another user's agencies", async () => {
    const a = await makeUser("a@a.test");
    const b = await makeUser("b@b.test");
    await agencies.createAgency(a.id, agencyInput("agency-a"), meta);
    expect(await agencies.listUserWorkspaces(b.id)).toEqual([]);
  });

  it("database rejects a membership pointing at another agency's branch (composite FK)", async () => {
    const a = await makeUser("a@a.test");
    const b = await makeUser("b@b.test");
    const agencyA = await agencies.createAgency(a.id, agencyInput("agency-a"), meta);
    const agencyB = await agencies.createAgency(b.id, agencyInput("agency-b"), meta);

    const branchB = await sys((tx) => tx.branch.findFirstOrThrow({ where: { agencyId: agencyB.id } }));
    const membershipA = await sys((tx) => tx.membership.findFirstOrThrow({ where: { agencyId: agencyA.id } }));

    // System mode (RLS allows everything) so that ONLY the composite FK can stop it.
    // P2003 = foreign key constraint violation (rejected by PostgreSQL, not app code).
    await expect(
      sys((tx) => tx.membership.update({ where: { id: membershipA.id }, data: { branchId: branchB.id } })),
    ).rejects.toMatchObject({ code: "P2003" });
    const unchanged = await sys((tx) => tx.membership.findUniqueOrThrow({ where: { id: membershipA.id } }));
    expect(unchanged.branchId).not.toBe(branchB.id);
  });

  it("fails cleanly when the plan catalogue has not been seeded", async () => {
    await prisma.plan.deleteMany();
    const user = await makeUser("a@a.test");
    await expect(agencies.createAgency(user.id, agencyInput("no-plan"), meta)).rejects.toMatchObject({
      code: "PLAN_NOT_CONFIGURED",
    });
    expect(await sys((tx) => tx.agency.count())).toBe(0);
  });
});

describe.skipIf(!inject("dbAvailable"))("rate limiter (integration)", () => {
  beforeEach(resetDatabase);

  it("allows up to the limit then blocks within the window", async () => {
    const rule = { limit: 3, windowSeconds: 60 };
    const results = [];
    for (let i = 0; i < 4; i++) results.push(await rateLimit.consumeRateLimit("test:key", rule));
    expect(results.map((r) => r.allowed)).toEqual([true, true, true, false]);
    expect(results[3]!.retryAfterSeconds).toBeGreaterThan(0);
  });

  it("stores hashed keys, not raw identifiers", async () => {
    await rateLimit.consumeRateLimit("login:email:someone@pathways.test", { limit: 5, windowSeconds: 60 });
    const bucket = await prisma.rateLimitBucket.findFirstOrThrow();
    expect(bucket.key).not.toContain("someone");
  });
});
