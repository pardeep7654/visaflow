import { beforeEach, describe, expect, inject, it, vi } from "vitest";
import { makeAgency, resetDatabase, seedPlans, sys } from "./helpers";

vi.mock("@/server/services/email/email.service", () => ({ sendEmail: vi.fn(async () => true) }));

const { prisma } = await import("@/lib/prisma");
const { withTenant } = await import("@/server/db/scoped");

/**
 * PostgreSQL Row Level Security: these tests deliberately issue queries
 * WITHOUT agencyId filters to prove the database itself enforces isolation.
 */
describe.skipIf(!inject("dbAvailable"))("Row Level Security (integration)", () => {
  let A: Awaited<ReturnType<typeof makeAgency>>;
  let B: Awaited<ReturnType<typeof makeAgency>>;

  beforeEach(async () => {
    await resetDatabase();
    await seedPlans();
    A = await makeAgency("rls-agency-a");
    B = await makeAgency("rls-agency-b");
  });

  it("denies everything when no access mode is set (default deny)", async () => {
    expect(await sys((tx) => tx.branch.count())).toBe(2);
    expect(await prisma.branch.count()).toBe(0);
    expect(await prisma.membership.findMany()).toEqual([]);
    expect(await prisma.agency.count()).toBe(0);
    expect(await prisma.subscription.count()).toBe(0);
  });

  it("tenant mode sees only its own agency's rows, even with no where-clause", async () => {
    await withTenant(A.agency.id, async (tx) => {
      const agencies = await tx.agency.findMany({ select: { id: true } });
      expect(agencies.map((a) => a.id)).toEqual([A.agency.id]);
      const branches = await tx.branch.findMany({ select: { agencyId: true } });
      expect(branches.every((b) => b.agencyId === A.agency.id)).toBe(true);
      expect(await tx.membership.count()).toBe(1);
      expect(await tx.subscription.count()).toBe(1);
    });
  });

  it("tenant mode cannot read another agency's row by id", async () => {
    const found = await withTenant(A.agency.id, (tx) => tx.branch.findUnique({ where: { id: B.headOffice.id } }));
    expect(found).toBeNull();
  });

  it("tenant mode cannot update or delete another agency's rows", async () => {
    const updated = await withTenant(A.agency.id, (tx) =>
      tx.branch.updateMany({ where: { id: B.headOffice.id }, data: { name: "Hijacked" } }),
    );
    expect(updated.count).toBe(0);
    const deleted = await withTenant(A.agency.id, (tx) => tx.membership.deleteMany({ where: { agencyId: B.agency.id } }));
    expect(deleted.count).toBe(0);
    const branchB = await sys((tx) => tx.branch.findUniqueOrThrow({ where: { id: B.headOffice.id } }));
    expect(branchB.name).toBe("Head Office");
  });

  it("tenant mode cannot insert rows for another agency (WITH CHECK)", async () => {
    await expect(
      withTenant(A.agency.id, (tx) =>
        tx.branch.create({ data: { agencyId: B.agency.id, name: "Planted", code: "PLT", city: "Mohali", state: "Punjab" } }),
      ),
    ).rejects.toThrow(/row-level security/i);
  });

  it("tenant mode cannot move a row into another agency", async () => {
    await expect(
      withTenant(A.agency.id, (tx) => tx.branch.update({ where: { id: A.headOffice.id }, data: { agencyId: B.agency.id } })),
    ).rejects.toThrow();
  });

  it("isolates audit logs, hiding platform-level rows from tenants", async () => {
    const visible = await withTenant(A.agency.id, (tx) => tx.auditLog.findMany({ select: { agencyId: true } }));
    expect(visible.length).toBeGreaterThan(0);
    expect(visible.every((r) => r.agencyId === A.agency.id)).toBe(true);
    const all = await sys((tx) => tx.auditLog.count());
    expect(all).toBeGreaterThan(visible.length);
  });

  it("enforces FORCE ROW LEVEL SECURITY on every tenant table", async () => {
    const rows = await prisma.$queryRaw<{ relname: string }[]>`
      SELECT relname FROM pg_class WHERE relkind = 'r' AND relrowsecurity AND relforcerowsecurity ORDER BY relname`;
    expect(rows.map((r) => r.relname)).toEqual([
      "Agency",
      "AgencyLogo",
      "AgencyRolePolicy",
      "AuditLog",
      "Branch",
      "Invitation",
      "Membership",
      "Subscription",
      "SubscriptionEvent",
      "UsageRecord",
    ]);
  });

  it("settings do not leak between transactions (transaction-local)", async () => {
    await withTenant(A.agency.id, (tx) => tx.branch.count());
    expect(await prisma.branch.count()).toBe(0);
  });
});
