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

const team = await import("@/server/services/team.service");
const invitations = await import("@/server/services/invitation.service");
const branches = await import("@/server/services/branch.service");
const roles = await import("@/server/services/role-policy.service");
const settings = await import("@/server/services/agency-settings.service");
const { branchSchema, agencyProfileSchema } = await import("@/lib/validations/team");

const code = (p: Promise<unknown>) => p.then(() => "OK", (e: unknown) => (e as { code?: string }).code ?? String(e));

function branchInput(name: string, branchCode: string) {
  return branchSchema.parse({ name, code: branchCode, city: "Mohali", state: "Punjab" });
}

const ready = inject("dbAvailable");

beforeEach(async () => {
  sent.length = 0;
  if (!ready) return;
  await resetDatabase();
  await seedPlans();
});

// =============================================================================
describe.skipIf(!ready)("invitation workflow", () => {
  it("invites, emails a single-use link, and lets a new person join with a fresh account", async () => {
    const A = await makeAgency("inv-a", "GROWTH");
    const { invitationId, emailed } = await team.inviteMember(
      A.ownerCtx,
      { email: "new.counsellor@inv-a.test", role: "COUNSELLOR", branchId: A.headOffice.id },
      meta,
    );
    expect(emailed).toBe(true);
    const token = extractToken(sent, "invitation", "new.counsellor@inv-a.test");

    // Only the hash is stored.
    const stored = await sys((tx) => tx.invitation.findUniqueOrThrow({ where: { id: invitationId } }));
    expect(stored.tokenHash).not.toBe(token);
    expect(stored.expiresAt.getTime()).toBeGreaterThan(Date.now() + 6 * 86_400_000);

    const preview = await invitations.getInvitationPreview(token);
    expect(preview).toMatchObject({ status: "open", role: "COUNSELLOR", agencyName: "Agency inv-a", accountExists: false });

    const res = await invitations.acceptInvitationWithNewAccount({ token, name: "New Counsellor", password: "Counsellor-pass-1" }, meta);
    expect(res).toEqual({ agencySlug: "inv-a", email: "new.counsellor@inv-a.test" });

    const user = await sys((tx) => tx.user.findUniqueOrThrow({ where: { email: "new.counsellor@inv-a.test" } }));
    expect(user.emailVerifiedAt).not.toBeNull();
    expect(user.passwordHash.startsWith("$argon2id$")).toBe(true);
    const ctx = await tenantCtx(user.id, "inv-a");
    expect(ctx.role).toBe("COUNSELLOR");
    expect(ctx.branchId).toBe(A.headOffice.id);

    // Single use.
    expect(await code(invitations.acceptInvitationWithNewAccount({ token, name: "X", password: "Another-pass-1" }, meta))).toBe("ACCOUNT_EXISTS");
    expect(await code(invitations.acceptInvitation(token, { id: user.id, email: user.email }, meta))).toBe("USED");
    expect((await invitations.getInvitationPreview(token)).status).toBe("accepted");

    const actions = await sys((tx) => tx.auditLog.findMany({ where: { agencyId: A.agency.id }, select: { action: true } }));
    expect(actions.map((a) => a.action)).toEqual(expect.arrayContaining(["invitation.created", "invitation.accepted"]));
  });

  it("lets an existing verified user accept only when signed in with the invited email", async () => {
    const A = await makeAgency("inv-b", "GROWTH");
    const invited = await makeUser("existing@inv-b.test");
    const other = await makeUser("someone.else@inv-b.test");
    await team.inviteMember(A.ownerCtx, { email: invited.email, role: "ACCOUNTANT", branchId: null }, meta);
    const token = extractToken(sent, "invitation", invited.email);

    expect((await invitations.getInvitationPreview(token)).status === "open" && (await invitations.getInvitationPreview(token))).toMatchObject({ accountExists: true });
    expect(await code(invitations.acceptInvitation(token, { id: other.id, email: other.email }, meta))).toBe("EMAIL_MISMATCH");
    expect(await invitations.acceptInvitation(token, { id: invited.id, email: invited.email }, meta)).toEqual({ agencySlug: "inv-b" });
    expect((await tenantCtx(invited.id, "inv-b")).role).toBe("ACCOUNTANT");
  });

  it("rejects expired, revoked and superseded (resent) links", async () => {
    const A = await makeAgency("inv-c", "GROWTH");
    const { invitationId } = await team.inviteMember(A.ownerCtx, { email: "late@inv-c.test", role: "ACCOUNTANT", branchId: null }, meta);
    const first = extractToken(sent, "invitation", "late@inv-c.test");

    await team.resendInvitation(A.ownerCtx, invitationId, meta);
    const second = extractToken(sent, "invitation", "late@inv-c.test");
    expect(second).not.toBe(first);
    expect((await invitations.getInvitationPreview(first)).status).toBe("invalid");

    await sys((tx) => tx.invitation.update({ where: { id: invitationId }, data: { expiresAt: new Date(Date.now() - 1000) } }));
    expect((await invitations.getInvitationPreview(second)).status).toBe("expired");
    expect(await code(invitations.acceptInvitationWithNewAccount({ token: second, name: "Late", password: "Late-pass-123" }, meta))).toBe("EXPIRED");

    await team.resendInvitation(A.ownerCtx, invitationId, meta);
    const third = extractToken(sent, "invitation", "late@inv-c.test");
    await team.revokeInvitation(A.ownerCtx, invitationId, meta);
    expect((await invitations.getInvitationPreview(third)).status).toBe("revoked");
    expect(await code(invitations.acceptInvitationWithNewAccount({ token: third, name: "Late", password: "Late-pass-123" }, meta))).toBe("USED");
  });

  it("refuses to invite someone who is already a member", async () => {
    const A = await makeAgency("inv-d", "GROWTH");
    expect(await code(team.inviteMember(A.ownerCtx, { email: A.owner.email, role: "ADMIN", branchId: null }, meta))).toBe("ALREADY_MEMBER");
  });

  it("re-admits a previously removed member through a new invitation", async () => {
    const A = await makeAgency("inv-e", "GROWTH");
    const m = await addMember(A.agency.id, "inv-e", "COUNSELLOR", A.headOffice.id);
    await team.removeMember(A.ownerCtx, m.membership.id, meta);
    await team.inviteMember(A.ownerCtx, { email: m.user.email, role: "DOCUMENT_EXECUTIVE", branchId: A.headOffice.id }, meta);
    const token = extractToken(sent, "invitation", m.user.email);
    await invitations.acceptInvitation(token, { id: m.user.id, email: m.user.email }, meta);
    expect((await tenantCtx(m.user.id, "inv-e")).role).toBe("DOCUMENT_EXECUTIVE");
  });
});

// =============================================================================
describe.skipIf(!ready)("plan limits", () => {
  it("enforces Starter's 2-user limit, counting pending invitations as seats", async () => {
    const A = await makeAgency("seat-a"); // STARTER: 2 users
    const first = await team.inviteMember(A.ownerCtx, { email: "one@seat-a.test", role: "COUNSELLOR", branchId: A.headOffice.id }, meta);
    expect(await code(team.inviteMember(A.ownerCtx, { email: "two@seat-a.test", role: "COUNSELLOR", branchId: A.headOffice.id }, meta))).toBe("SEAT_LIMIT");

    await team.revokeInvitation(A.ownerCtx, first.invitationId, meta);
    expect(await code(team.inviteMember(A.ownerCtx, { email: "two@seat-a.test", role: "COUNSELLOR", branchId: A.headOffice.id }, meta))).toBe("OK");
  });

  it("counts purchased extra seats", async () => {
    const A = await makeAgency("seat-b");
    await sys((tx) => tx.subscription.update({ where: { agencyId: A.agency.id }, data: { extraSeats: 1 } }));
    await team.inviteMember(A.ownerCtx, { email: "one@seat-b.test", role: "COUNSELLOR", branchId: A.headOffice.id }, meta);
    expect(await code(team.inviteMember(A.ownerCtx, { email: "two@seat-b.test", role: "COUNSELLOR", branchId: A.headOffice.id }, meta))).toBe("OK");
  });

  it("blocks reactivation when it would exceed the seat limit", async () => {
    const A = await makeAgency("seat-c");
    const m = await addMember(A.agency.id, "seat-c", "COUNSELLOR", A.headOffice.id);
    await team.setMemberActive(A.ownerCtx, m.membership.id, false, meta);
    await team.inviteMember(A.ownerCtx, { email: "fill@seat-c.test", role: "COUNSELLOR", branchId: A.headOffice.id }, meta);
    expect(await code(team.setMemberActive(A.ownerCtx, m.membership.id, true, meta))).toBe("SEAT_LIMIT");
  });

  it("allows a single branch on Starter and Growth, multiple on Pro", async () => {
    const S = await makeAgency("br-starter");
    expect(await code(branches.createBranch(S.ownerCtx, branchInput("Mohali", "MOH"), meta))).toBe("BRANCH_LIMIT");
    const P = await makeAgency("br-pro", "PRO");
    expect(await code(branches.createBranch(P.ownerCtx, branchInput("Mohali", "MOH"), meta))).toBe("OK");
    expect(await code(branches.createBranch(P.ownerCtx, branchInput("Jalandhar", "JAL"), meta))).toBe("OK");
  });
});

// =============================================================================
describe.skipIf(!ready)("staff management rules", () => {
  it("changes role and branch, and deactivation blocks the member's next request", async () => {
    const A = await makeAgency("staff-a", "PRO");
    const mohali = await branches.createBranch(A.ownerCtx, branchInput("Mohali", "MOH"), meta);
    const m = await addMember(A.agency.id, "staff-a", "COUNSELLOR", A.headOffice.id);

    await team.updateMemberAccess(A.ownerCtx, { membershipId: m.membership.id, role: "DOCUMENT_EXECUTIVE", branchId: mohali.id }, meta);
    const after = await tenantCtx(m.user.id, "staff-a");
    expect(after.role).toBe("DOCUMENT_EXECUTIVE");
    expect(after.branchId).toBe(mohali.id);

    await team.setMemberActive(A.ownerCtx, m.membership.id, false, meta);
    const { loadTenantContext } = await import("@/server/services/tenant-resolver");
    expect((await loadTenantContext(m.user.id, "staff-a")).status).toBe("not_member");

    await team.setMemberActive(A.ownerCtx, m.membership.id, true, meta);
    expect((await loadTenantContext(m.user.id, "staff-a")).status).toBe("ok");

    await team.removeMember(A.ownerCtx, m.membership.id, meta);
    expect((await loadTenantContext(m.user.id, "staff-a")).status).toBe("not_member");
    // Removal keeps the row (history) and the user account.
    const row = await sys((tx) => tx.membership.findUniqueOrThrow({ where: { id: m.membership.id } }));
    expect(row.status).toBe("REMOVED");
    expect(await sys((tx) => tx.user.count({ where: { id: m.user.id } }))).toBe(1);
  });

  it("forbids changing your own access", async () => {
    const A = await makeAgency("staff-b");
    expect(await code(team.updateMemberAccess(A.ownerCtx, { membershipId: A.ownerCtx.membershipId, role: "ADMIN", branchId: null }, meta))).toBe("FORBIDDEN");
    expect(await code(team.setMemberActive(A.ownerCtx, A.ownerCtx.membershipId, false, meta))).toBe("FORBIDDEN");
    expect(await code(team.removeMember(A.ownerCtx, A.ownerCtx.membershipId, meta))).toBe("FORBIDDEN");
  });

  it("enforces the role hierarchy for admins", async () => {
    const A = await makeAgency("staff-c", "GROWTH");
    const admin = await addMember(A.agency.id, "staff-c", "ADMIN", null);
    expect(await code(team.inviteMember(admin.ctx, { email: "o@staff-c.test", role: "OWNER", branchId: null }, meta))).toBe("FORBIDDEN");
    expect(await code(team.inviteMember(admin.ctx, { email: "a@staff-c.test", role: "ADMIN", branchId: null }, meta))).toBe("FORBIDDEN");
    expect(await code(team.inviteMember(admin.ctx, { email: "c@staff-c.test", role: "COUNSELLOR", branchId: A.headOffice.id }, meta))).toBe("OK");
    // Admins cannot touch the owner.
    expect(await code(team.setMemberActive(admin.ctx, A.ownerCtx.membershipId, false, meta))).toBe("FORBIDDEN");
    expect(await code(team.removeMember(admin.ctx, A.ownerCtx.membershipId, meta))).toBe("FORBIDDEN");
  });

  it("requires team:manage — counsellors cannot invite or manage", async () => {
    const A = await makeAgency("staff-d", "GROWTH");
    const c = await addMember(A.agency.id, "staff-d", "COUNSELLOR", A.headOffice.id);
    const other = await addMember(A.agency.id, "staff-d", "DOCUMENT_EXECUTIVE", A.headOffice.id);
    expect(await code(team.inviteMember(c.ctx, { email: "x@staff-d.test", role: "COUNSELLOR", branchId: A.headOffice.id }, meta))).toBe("FORBIDDEN");
    expect(await code(team.removeMember(c.ctx, other.membership.id, meta))).toBe("FORBIDDEN");
    expect(await code(team.listMembers(c.ctx))).toBe("FORBIDDEN");
  });

  it("requires a branch for branch-restricted roles", async () => {
    const A = await makeAgency("staff-e", "GROWTH");
    expect(await code(team.inviteMember(A.ownerCtx, { email: "x@staff-e.test", role: "COUNSELLOR", branchId: null }, meta))).toBe("BRANCH_REQUIRED");
    // Accountants have branches:all by default, so no branch is needed.
    expect(await code(team.inviteMember(A.ownerCtx, { email: "y@staff-e.test", role: "ACCOUNTANT", branchId: null }, meta))).toBe("OK");
  });

  it("keeps at least one active owner", async () => {
    const A = await makeAgency("staff-f", "GROWTH");
    const second = await addMember(A.agency.id, "staff-f", "OWNER", null);
    // Two owners: one may demote the other…
    await team.updateMemberAccess(second.ctx, { membershipId: A.ownerCtx.membershipId, role: "ADMIN", branchId: null }, meta);
    // …and the remaining owner is protected (no one else may act on them).
    const adminCtx = await tenantCtx(A.owner.id, "staff-f");
    expect(await code(team.updateMemberAccess(adminCtx, { membershipId: second.membership.id, role: "ADMIN", branchId: null }, meta))).toBe("FORBIDDEN");
    const owners = await sys((tx) => tx.membership.count({ where: { agencyId: A.agency.id, role: "OWNER", status: "ACTIVE" } }));
    expect(owners).toBe(1);
  });
});

// =============================================================================
describe.skipIf(!ready)("cross-agency access", () => {
  it("cannot read or modify another agency's members, invitations or branches by id", async () => {
    const A = await makeAgency("x-agency-a", "PRO");
    const B = await makeAgency("x-agency-b", "PRO");
    const bMember = await addMember(B.agency.id, "x-agency-b", "COUNSELLOR", B.headOffice.id);
    const { invitationId: bInvite } = await team.inviteMember(B.ownerCtx, { email: "b@x.test", role: "ACCOUNTANT", branchId: null }, meta);

    expect(await code(team.updateMemberAccess(A.ownerCtx, { membershipId: bMember.membership.id, role: "ADMIN", branchId: null }, meta))).toBe("NOT_FOUND");
    expect(await code(team.setMemberActive(A.ownerCtx, bMember.membership.id, false, meta))).toBe("NOT_FOUND");
    expect(await code(team.removeMember(A.ownerCtx, bMember.membership.id, meta))).toBe("NOT_FOUND");
    expect(await code(team.revokeInvitation(A.ownerCtx, bInvite, meta))).toBe("NOT_FOUND");
    expect(await code(team.resendInvitation(A.ownerCtx, bInvite, meta))).toBe("NOT_FOUND");
    expect(await code(branches.updateBranch(A.ownerCtx, B.headOffice.id, branchInput("Hijack", "HJK"), meta))).toBe("NOT_FOUND");
    expect(await code(branches.setBranchActive(A.ownerCtx, B.headOffice.id, false, meta))).toBe("NOT_FOUND");
    expect(await code(branches.assignBranchManager(A.ownerCtx, A.headOffice.id, bMember.membership.id, meta))).toBe("NOT_FOUND");
    // Inviting into another agency's branch.
    expect(await code(team.inviteMember(A.ownerCtx, { email: "z@x.test", role: "COUNSELLOR", branchId: B.headOffice.id }, meta))).toBe("NOT_FOUND");

    // Lists never include B's data.
    const members = await team.listMembers(A.ownerCtx);
    expect(members.every((m) => m.id !== bMember.membership.id)).toBe(true);
    expect((await branches.listBranches(A.ownerCtx)).every((b) => b.id !== B.headOffice.id)).toBe(true);
    expect((await team.listOpenInvitations(A.ownerCtx)).length).toBe(0);

    // B is untouched.
    const still = await sys((tx) => tx.membership.findUniqueOrThrow({ where: { id: bMember.membership.id } }));
    expect(still).toMatchObject({ status: "ACTIVE", role: "COUNSELLOR" });
  });

  it("a member of agency B gets no tenant context for agency A", async () => {
    await makeAgency("x-agency-c");
    const B = await makeAgency("x-agency-d");
    const { loadTenantContext } = await import("@/server/services/tenant-resolver");
    expect((await loadTenantContext(B.owner.id, "x-agency-c")).status).toBe("not_member");
  });

  it("supports one user in several agencies with separate roles", async () => {
    const A = await makeAgency("multi-a", "GROWTH");
    const B = await makeAgency("multi-b", "GROWTH");
    const user = await makeUser("multi@agencies.test");
    await sys(async (tx) => {
      await tx.membership.create({ data: { agencyId: A.agency.id, userId: user.id, role: "ADMIN", status: "ACTIVE" } });
      await tx.membership.create({ data: { agencyId: B.agency.id, userId: user.id, role: "ACCOUNTANT", status: "SUSPENDED" } });
    });
    const { listUserWorkspaces } = await import("@/server/services/agency.service");
    // Only ACTIVE memberships are offered in the agency switcher.
    expect((await listUserWorkspaces(user.id)).map((w) => w.slug)).toEqual(["multi-a"]);
    expect((await tenantCtx(user.id, "multi-a")).role).toBe("ADMIN");
    const { loadTenantContext } = await import("@/server/services/tenant-resolver");
    expect((await loadTenantContext(user.id, "multi-b")).status).toBe("not_member");
  });
});

// =============================================================================
describe.skipIf(!ready)("branch-level access", () => {
  async function setup() {
    const A = await makeAgency("branch-scope", "PRO");
    const mohali = await branches.createBranch(A.ownerCtx, branchInput("Mohali", "MOH"), meta);
    // Let branch managers manage staff in this agency (custom policy).
    const { DEFAULT_ROLE_PERMISSIONS } = await import("@/lib/permissions");
    await roles.updateRolePermissions(A.ownerCtx, "BRANCH_MANAGER", [...DEFAULT_ROLE_PERMISSIONS.BRANCH_MANAGER, "team:manage"], meta);
    const manager = await addMember(A.agency.id, "branch-scope", "BRANCH_MANAGER", mohali.id);
    const mohaliStaff = await addMember(A.agency.id, "branch-scope", "COUNSELLOR", mohali.id);
    const hoStaff = await addMember(A.agency.id, "branch-scope", "COUNSELLOR", A.headOffice.id);
    return { A, mohali, manager, mohaliStaff, hoStaff };
  }

  it("branch managers only see their own branch's people and branches", async () => {
    const { manager, mohali, mohaliStaff, hoStaff } = await setup();
    expect(manager.ctx.branchScope).toEqual({ all: false, branchId: mohali.id });
    const ids = (await team.listMembers(manager.ctx)).map((m) => m.id);
    expect(ids).toContain(mohaliStaff.membership.id);
    expect(ids).not.toContain(hoStaff.membership.id);
    expect((await branches.listBranches(manager.ctx)).map((b) => b.id)).toEqual([mohali.id]);
    const overview = await team.getTeamOverview(manager.ctx);
    expect(overview.byBranch.map((b) => b.branchId)).toEqual([mohali.id]);
  });

  it("branch managers cannot manage staff of other branches or invite into them", async () => {
    const { A, manager, mohali, mohaliStaff, hoStaff } = await setup();
    expect(await code(team.setMemberActive(manager.ctx, hoStaff.membership.id, false, meta))).toBe("NOT_FOUND");
    expect(await code(team.updateMemberAccess(manager.ctx, { membershipId: mohaliStaff.membership.id, role: "COUNSELLOR", branchId: A.headOffice.id }, meta))).toBe("NOT_FOUND");
    expect(await code(team.inviteMember(manager.ctx, { email: "ho@x.test", role: "COUNSELLOR", branchId: A.headOffice.id }, meta))).toBe("NOT_FOUND");
    expect(await code(team.inviteMember(manager.ctx, { email: "nobranch@x.test", role: "ACCOUNTANT", branchId: null }, meta))).toBe("BRANCH_REQUIRED");
    // Within their branch and below their rank: allowed.
    expect(await code(team.inviteMember(manager.ctx, { email: "moh@x.test", role: "COUNSELLOR", branchId: mohali.id }, meta))).toBe("OK");
    expect(await code(team.setMemberActive(manager.ctx, mohaliStaff.membership.id, false, meta))).toBe("OK");
    // Cannot create branches (agency-wide action).
    expect(await code(branches.createBranch(manager.ctx, branchInput("Rogue", "RGE"), meta))).toBe("FORBIDDEN");
  });
});

// =============================================================================
describe.skipIf(!ready)("branch management", () => {
  it("creates, edits, switches head office, and protects it from deactivation", async () => {
    const A = await makeAgency("branch-mgmt", "PRO");
    const moh = await branches.createBranch(A.ownerCtx, branchInput("Mohali", "MOH"), meta);
    expect(await code(branches.createBranch(A.ownerCtx, branchInput("Mohali 2", "MOH"), meta))).toBe("CODE_TAKEN");

    await branches.updateBranch(A.ownerCtx, moh.id, branchSchema.parse({ name: "Mohali Phase 7", code: "MOH", city: "Mohali", state: "Punjab", phone: "+91 98140 11111" }), meta);
    expect(await code(branches.setBranchActive(A.ownerCtx, A.headOffice.id, false, meta))).toBe("HEAD_OFFICE");

    await branches.setHeadOffice(A.ownerCtx, moh.id, meta);
    const list = await branches.listBranches(A.ownerCtx);
    expect(list.filter((b) => b.isHeadOffice).map((b) => b.id)).toEqual([moh.id]);
    expect(list.find((b) => b.id === moh.id)?.name).toBe("Mohali Phase 7");
  });

  it("blocks deactivating a branch with active staff and revokes its open invitations", async () => {
    const A = await makeAgency("branch-deact", "PRO");
    const moh = await branches.createBranch(A.ownerCtx, branchInput("Mohali", "MOH"), meta);
    const m = await addMember(A.agency.id, "branch-deact", "COUNSELLOR", moh.id);
    expect(await code(branches.setBranchActive(A.ownerCtx, moh.id, false, meta))).toBe("BRANCH_HAS_MEMBERS");

    await team.updateMemberAccess(A.ownerCtx, { membershipId: m.membership.id, role: "COUNSELLOR", branchId: A.headOffice.id }, meta);
    const { invitationId } = await team.inviteMember(A.ownerCtx, { email: "pending@moh.test", role: "COUNSELLOR", branchId: moh.id }, meta);
    await branches.setBranchActive(A.ownerCtx, moh.id, false, meta);
    const inv = await sys((tx) => tx.invitation.findUniqueOrThrow({ where: { id: invitationId } }));
    expect(inv.revokedAt).not.toBeNull();
  });

  it("assigns a branch manager (Branch Manager role only) and moves them to that branch", async () => {
    const A = await makeAgency("branch-mgr", "PRO");
    const moh = await branches.createBranch(A.ownerCtx, branchInput("Mohali", "MOH"), meta);
    const c = await addMember(A.agency.id, "branch-mgr", "COUNSELLOR", A.headOffice.id);
    const bm = await addMember(A.agency.id, "branch-mgr", "BRANCH_MANAGER", A.headOffice.id);
    expect(await code(branches.assignBranchManager(A.ownerCtx, moh.id, c.membership.id, meta))).toBe("INVALID_ROLE");

    await branches.assignBranchManager(A.ownerCtx, moh.id, bm.membership.id, meta);
    const list = await branches.listBranches(A.ownerCtx);
    expect(list.find((b) => b.id === moh.id)?.manager?.id).toBe(bm.membership.id);
    expect((await tenantCtx(bm.user.id, "branch-mgr")).branchId).toBe(moh.id);

    // Demoting the manager clears the assignment.
    await team.updateMemberAccess(A.ownerCtx, { membershipId: bm.membership.id, role: "COUNSELLOR", branchId: moh.id }, meta);
    const after = await branches.listBranches(A.ownerCtx);
    expect(after.find((b) => b.id === moh.id)?.manager).toBeNull();
  });
});

// =============================================================================
describe.skipIf(!ready)("permission management", () => {
  it("lets the owner customise a role, which takes effect on the next request", async () => {
    const A = await makeAgency("perm-a", "GROWTH");
    const c = await addMember(A.agency.id, "perm-a", "COUNSELLOR", A.headOffice.id);
    expect(c.ctx.permissions.has("leads:delete")).toBe(false);

    await roles.updateRolePermissions(A.ownerCtx, "COUNSELLOR", ["leads:read", "leads:delete", "billing:manage"], meta);
    const ctx = await tenantCtx(c.user.id, "perm-a");
    expect([...ctx.permissions].sort()).toEqual(["leads:delete", "leads:read"]); // owner-only stripped

    await roles.resetRolePermissions(A.ownerCtx, "COUNSELLOR", meta);
    expect((await tenantCtx(c.user.id, "perm-a")).permissions.has("leads:delete")).toBe(false);
  });

  it("only the owner can change role permissions, and policies are per agency", async () => {
    const A = await makeAgency("perm-b", "GROWTH");
    const B = await makeAgency("perm-c", "GROWTH");
    const admin = await addMember(A.agency.id, "perm-b", "ADMIN", null);
    expect(await code(roles.updateRolePermissions(admin.ctx, "COUNSELLOR", [], meta))).toBe("FORBIDDEN");

    await roles.updateRolePermissions(A.ownerCtx, "COUNSELLOR", [], meta);
    const bCounsellor = await addMember(B.agency.id, "perm-c", "COUNSELLOR", B.headOffice.id);
    expect(bCounsellor.ctx.permissions.has("leads:read")).toBe(true);
  });
});

// =============================================================================
describe.skipIf(!ready)("agency settings", () => {
  it("updates the profile and audits changed field names only", async () => {
    const A = await makeAgency("settings-a", "GROWTH");
    const data = agencyProfileSchema.parse({
      name: "Pathways Immigration",
      email: "hello@pathways.test",
      phone: "+91 98140 22222",
      city: "Ludhiana",
      state: "Punjab",
      gstin: "03ABCDE1234F1Z5",
      establishedYear: "2015",
      postalCode: "141001",
      about: "Study visas for Canada & Australia",
    });
    await settings.updateAgencyProfile(A.ownerCtx, data, meta);
    const profile = await settings.getAgencyProfile(A.ownerCtx);
    expect(profile).toMatchObject({ name: "Pathways Immigration", gstin: "03ABCDE1234F1Z5", establishedYear: 2015 });
    const log = await sys((tx) => tx.auditLog.findFirstOrThrow({ where: { agencyId: A.agency.id, action: "agency.updated" } }));
    expect((log.metadata as { changed: string[] }).changed).toEqual(expect.arrayContaining(["name", "gstin"]));
  });

  it("accepts real PNG logos and rejects disguised or oversized files", async () => {
    const A = await makeAgency("settings-b", "GROWTH");
    const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
    await settings.uploadAgencyLogo(A.ownerCtx, png, meta);
    expect((await settings.getAgencyLogo(A.ownerCtx))?.mimeType).toBe("image/png");

    const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
    expect(await code(settings.uploadAgencyLogo(A.ownerCtx, svg, meta))).toBe("INVALID_IMAGE");
    expect(await code(settings.uploadAgencyLogo(A.ownerCtx, new Uint8Array(600 * 1024), meta))).toBe("FILE_TOO_LARGE");

    const c = await addMember(A.agency.id, "settings-b", "COUNSELLOR", A.headOffice.id);
    expect(await code(settings.uploadAgencyLogo(c.ctx, png, meta))).toBe("FORBIDDEN");
    await settings.removeAgencyLogo(A.ownerCtx, meta);
    expect(await settings.getAgencyLogo(A.ownerCtx)).toBeNull();
  });
});

