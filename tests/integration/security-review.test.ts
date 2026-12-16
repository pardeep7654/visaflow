import { beforeEach, describe, expect, inject, it, vi } from "vitest";
import { addMember, extractToken, makeAgency, makeUser, meta, resetDatabase, seedPlans, sys, tenantCtx, type SentEmail } from "./helpers";
import type { EmailMessage } from "@/server/services/email/templates";

const sent: SentEmail[] = [];
vi.mock("@/server/services/email/email.service", () => ({
  sendEmail: vi.fn(async (to: string, message: EmailMessage) => {
    sent.push({ to, message });
    return true;
  }),
}));

const { withTenant } = await import("@/server/db/scoped");
const team = await import("@/server/services/team.service");
const invitations = await import("@/server/services/invitation.service");
const branches = await import("@/server/services/branch.service");
const { branchSchema } = await import("@/lib/validations/team");

const ready = inject("dbAvailable");
const code = (p: Promise<unknown>) => p.then(() => "OK", (e: unknown) => (e as { code?: string }).code ?? String(e));
const tally = (codes: string[]) => codes.reduce<Record<string, number>>((acc, c) => ({ ...acc, [c]: (acc[c] ?? 0) + 1 }), {});

beforeEach(async () => {
  sent.length = 0;
  if (!ready) return;
  await resetDatabase();
  await seedPlans();
});

describe.skipIf(!ready)("concurrency: plan limits cannot be oversold", () => {
  it("allocates the last seat to exactly one of several simultaneous invitations", async () => {
    const A = await makeAgency("race-seats"); // STARTER: 2 seats, owner uses 1
    const results = await Promise.all(
      Array.from({ length: 5 }, (_, i) =>
        code(team.inviteMember(A.ownerCtx, { email: `racer${i}@race.test`, role: "ACCOUNTANT", branchId: null }, meta)),
      ),
    );
    expect(tally(results)).toEqual({ OK: 1, SEAT_LIMIT: 4 });
    const open = await sys((tx) => tx.invitation.count({ where: { agencyId: A.agency.id, acceptedAt: null, revokedAt: null } }));
    expect(open).toBe(1);
  });

  it("creates at most the allowed number of branches under concurrent requests", async () => {
    const P = await makeAgency("race-branches", "PRO"); // PRO: 10 branches, HO uses 1
    const results = await Promise.all(
      Array.from({ length: 12 }, (_, i) =>
        code(branches.createBranch(P.ownerCtx, branchSchema.parse({ name: `B${i}`, code: `B${i}`, city: "Mohali", state: "Punjab" }), meta)),
      ),
    );
    expect(tally(results)).toEqual({ OK: 9, BRANCH_LIMIT: 3 });
    expect(await sys((tx) => tx.branch.count({ where: { agencyId: P.agency.id, isActive: true } }))).toBe(10);
  });

  it("accepts an invitation exactly once when the link is used twice at the same time", async () => {
    const A = await makeAgency("race-accept", "GROWTH");
    const invitee = await makeUser("double@race.test");
    await team.inviteMember(A.ownerCtx, { email: invitee.email, role: "ACCOUNTANT", branchId: null }, meta);
    const token = extractToken(sent, "invitation", invitee.email);
    const results = await Promise.all([
      code(invitations.acceptInvitation(token, { id: invitee.id, email: invitee.email }, meta)),
      code(invitations.acceptInvitation(token, { id: invitee.id, email: invitee.email }, meta)),
    ]);
    expect(results.filter((r) => r === "OK")).toHaveLength(1);
    expect(await sys((tx) => tx.membership.count({ where: { agencyId: A.agency.id, userId: invitee.id } }))).toBe(1);
  });
});

describe.skipIf(!ready)("connection-pool safety", () => {
  it("never mixes tenants when many tenant transactions run concurrently on the pool", async () => {
    const A = await makeAgency("pool-a");
    const B = await makeAgency("pool-b");
    const runs = Array.from({ length: 40 }, (_, i) => {
      const target = i % 2 === 0 ? A : B;
      return withTenant(target.agency.id, async (tx) => {
        const rows = await tx.branch.findMany({ select: { agencyId: true } });
        return { expected: target.agency.id, seen: [...new Set(rows.map((r) => r.agencyId))] };
      });
    });
    for (const r of await Promise.all(runs)) expect(r.seen).toEqual([r.expected]);
  });

  it("does not leak tenant settings into a later transaction after an error", async () => {
    const A = await makeAgency("pool-err");
    await expect(
      withTenant(A.agency.id, async (tx) => {
        await tx.branch.count();
        throw new Error("boom");
      }),
    ).rejects.toThrow("boom");
    const { prisma } = await import("@/lib/prisma");
    expect(await prisma.branch.count()).toBe(0);
  });
});

describe.skipIf(!ready)("plan changes", () => {
  it("after a downgrade, existing access is kept but new seats/branches are blocked", async () => {
    const P = await makeAgency("downgrade", "PRO");
    const moh = await branches.createBranch(P.ownerCtx, branchSchema.parse({ name: "Mohali", code: "MOH", city: "Mohali", state: "Punjab" }), meta);
    const m1 = await addMember(P.agency.id, "downgrade", "COUNSELLOR", moh.id);
    await addMember(P.agency.id, "downgrade", "ACCOUNTANT", null);

    // Downgrade to STARTER (2 users, 1 branch): agency is now over both limits.
    await sys(async (tx) => {
      const starter = await tx.plan.findUniqueOrThrow({ where: { code: "STARTER" } });
      await tx.subscription.update({ where: { agencyId: P.agency.id }, data: { planId: starter.id } });
    });

    // Existing members keep working (no lock-out on downgrade)…
    expect((await tenantCtx(m1.user.id, "downgrade")).role).toBe("COUNSELLOR");
    // …but nothing new can be added until they are within limits.
    expect(await code(team.inviteMember(P.ownerCtx, { email: "new@dg.test", role: "ACCOUNTANT", branchId: null }, meta))).toBe("SEAT_LIMIT");
    expect(await code(branches.createBranch(P.ownerCtx, branchSchema.parse({ name: "Jal", code: "JAL", city: "Jalandhar", state: "Punjab" }), meta))).toBe("BRANCH_LIMIT");
    // Deactivating frees capacity but reactivation is blocked while over the limit.
    await team.setMemberActive(P.ownerCtx, m1.membership.id, false, meta);
    expect(await code(team.setMemberActive(P.ownerCtx, m1.membership.id, true, meta))).toBe("SEAT_LIMIT");
  });

  it("purchased extra seats raise the limit (₹399/user pricing lives on the plan)", async () => {
    const A = await makeAgency("extra-seats");
    const plan = await sys((tx) => tx.subscription.findUniqueOrThrow({ where: { agencyId: A.agency.id }, include: { plan: true } }));
    expect(plan.plan.extraUserMonthlyPrice.toFixed(2)).toBe("399.00");
    await team.inviteMember(A.ownerCtx, { email: "one@xs.test", role: "ACCOUNTANT", branchId: null }, meta);
    expect(await code(team.inviteMember(A.ownerCtx, { email: "two@xs.test", role: "ACCOUNTANT", branchId: null }, meta))).toBe("SEAT_LIMIT");
    await sys((tx) => tx.subscription.update({ where: { agencyId: A.agency.id }, data: { extraSeats: 2 } }));
    expect(await code(team.inviteMember(A.ownerCtx, { email: "two@xs.test", role: "ACCOUNTANT", branchId: null }, meta))).toBe("OK");
    // The database rejects negative extra seats.
    await expect(sys((tx) => tx.subscription.update({ where: { agencyId: A.agency.id }, data: { extraSeats: -1 } }))).rejects.toThrow();
  });
});

describe.skipIf(!ready)("invitation security", () => {
  it("stores only a hash, and a guessed or tampered token is rejected", async () => {
    const A = await makeAgency("inv-sec", "GROWTH");
    await team.inviteMember(A.ownerCtx, { email: "target@inv.test", role: "ACCOUNTANT", branchId: null }, meta);
    const token = extractToken(sent, "invitation", "target@inv.test");
    const row = await sys((tx) => tx.invitation.findFirstOrThrow({ where: { agencyId: A.agency.id } }));
    expect(row.tokenHash).toMatch(/^[a-f0-9]{64}$/);
    expect(JSON.stringify(row)).not.toContain(token);
    const tampered = token.slice(0, -1) + (token.endsWith("A") ? "B" : "A");
    expect((await invitations.getInvitationPreview(tampered)).status).toBe("invalid");
    expect(await code(invitations.acceptInvitationWithNewAccount({ token: tampered, name: "X", password: "Attacker-pass-1" }, meta))).toBe("INVALID");
  });

  it("never logs the invitee email or the token in audit metadata", async () => {
    const A = await makeAgency("inv-audit", "GROWTH");
    await team.inviteMember(A.ownerCtx, { email: "private.person@inv.test", role: "ACCOUNTANT", branchId: null }, meta);
    const token = extractToken(sent, "invitation", "private.person@inv.test");
    const logs = await sys((tx) => tx.auditLog.findMany({ where: { agencyId: A.agency.id } }));
    const dump = JSON.stringify(logs);
    expect(dump).not.toContain("private.person");
    expect(dump).not.toContain(token);
  });

  it("a new account created via invitation is verified; an unverified existing account cannot accept until verified", async () => {
    const A = await makeAgency("inv-verify", "GROWTH");
    const unverified = await sys((tx) =>
      tx.user.create({ data: { email: "unverified@inv.test", name: "U", passwordHash: "$argon2id$placeholder" } }),
    );
    await team.inviteMember(A.ownerCtx, { email: unverified.email, role: "ACCOUNTANT", branchId: null }, meta);
    const token = extractToken(sent, "invitation", unverified.email);
    // Existing account: the invite page offers sign-in (not account creation)…
    expect(await invitations.getInvitationPreview(token)).toMatchObject({ status: "open", accountExists: true });
    expect(await code(invitations.acceptInvitationWithNewAccount({ token, name: "Imposter", password: "Imposter-pass-1" }, meta))).toBe("ACCOUNT_EXISTS");
    // …and an unverified user cannot obtain a session (session validation requires a verified email).
    const { createSession, validateSession } = await import("@/server/services/session.service");
    expect(await validateSession(await createSession(unverified.id, meta))).toBeNull();
  });
});

describe("guardrail: RLS system mode is confined to reviewed files", () => {
  it("only allow-listed modules use withSystem / enterSystemMode", async () => {
    const { readdirSync, readFileSync, statSync } = await import("node:fs");
    const path = await import("node:path");
    const ALLOWED = new Set([
      "src/server/db/scoped.ts",
      "src/server/services/agency.service.ts",
      "src/server/services/audit.service.ts",
      "src/server/services/auth.service.ts",
      // Phase 4: purge of abandoned uploads across agencies (scripts only).
      "src/server/services/document-maintenance.service.ts",
      // Phase 6: delivery worker (claims across agencies), reminder scan (lists
      // agencies only) and the WhatsApp webhook (finds the agency by URL key).
      "src/server/notifications/worker.ts",
      "src/server/notifications/reminders.ts",
      "src/server/automation/engine.ts",
      "src/server/notifications/whatsapp-webhook.ts",
      "src/server/services/invitation.service.ts",
      "src/server/services/tenant-resolver.ts",
    ]);
    const found: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const full = path.join(dir, name);
        if (name === "generated") continue;
        if (statSync(full).isDirectory()) walk(full);
        else if (/\.(ts|tsx)$/.test(name) && /\b(withSystem|enterSystemMode)\(/.test(readFileSync(full, "utf8"))) {
          found.push(path.relative(process.cwd(), full).split(path.sep).join("/"));
        }
      }
    };
    walk(path.join(process.cwd(), "src"));
    expect(found.filter((f) => !ALLOWED.has(f))).toEqual([]);
  });
});
