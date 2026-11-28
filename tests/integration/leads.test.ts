import { beforeEach, describe, expect, inject, it, vi } from "vitest";
import { addMember, makeAgency, makeLead, meta, resetDatabase, seedPlans, sys } from "./helpers";

vi.mock("@/server/services/email/email.service", () => ({ sendEmail: vi.fn(async () => true) }));

const leads = await import("@/server/services/lead.service");
const followUps = await import("@/server/services/follow-up.service");
const notes = await import("@/server/services/note-consent.service");
const branches = await import("@/server/services/branch.service");
const { leadSchema } = await import("@/lib/validations/leads");
const { branchSchema } = await import("@/lib/validations/team");
const { withTenant } = await import("@/server/db/scoped");

const ready = inject("dbAvailable");
const code = (p: Promise<unknown>) => p.then(() => "OK", (e: unknown) => (e as { code?: string }).code ?? String(e));

beforeEach(async () => {
  if (!ready) return;
  await resetDatabase();
  await seedPlans();
});

/** Agency on PRO with two branches, a branch manager + counsellor in Mohali and a counsellor in HO. */
async function world(slug = "leads-a") {
  const A = await makeAgency(slug, "PRO");
  const moh = await branches.createBranch(A.ownerCtx, branchSchema.parse({ name: "Mohali", code: "MOH", city: "Mohali", state: "Punjab" }), meta);
  const manager = await addMember(A.agency.id, slug, "BRANCH_MANAGER", moh.id);
  const counsellor = await addMember(A.agency.id, slug, "COUNSELLOR", moh.id);
  const otherCounsellor = await addMember(A.agency.id, slug, "COUNSELLOR", A.headOffice.id);
  return { A, moh, manager, counsellor, otherCounsellor };
}

// =============================================================================
describe.skipIf(!ready)("lead creation, phone normalisation & assignment defaults", () => {
  it("stores E.164 for national and international formats", async () => {
    const { A } = await world();
    const id1 = await makeLead(A.ownerCtx, { phone: "098140 12345" });
    const id2 = await makeLead(A.ownerCtx, { phone: "+1 416 555 0123", phoneCountry: "IN" });
    const id3 = await makeLead(A.ownerCtx, { phone: "020 7946 0958", phoneCountry: "GB" });
    const rows = await sys((tx) => tx.lead.findMany({ where: { id: { in: [id1, id2, id3] } }, select: { id: true, phoneE164: true } }));
    const byId = Object.fromEntries(rows.map((r) => [r.id, r.phoneE164]));
    expect(byId[id1]).toBe("+919814012345");
    expect(byId[id2]).toBe("+14165550123");
    expect(byId[id3]).toBe("+442079460958");
  });

  it("rejects invalid phone numbers with a field error", () => {
    const r = leadSchema.safeParse({ fullName: "X Y", phone: "12345" });
    expect(r.success).toBe(false);
    expect(r.error?.issues[0]?.path).toEqual(["phone"]);
  });

  it("leaves leads created by managers unassigned, but a counsellor keeps their own lead", async () => {
    const { A, counsellor } = await world();
    const byOwner = await makeLead(A.ownerCtx);
    const byCounsellor = await makeLead(counsellor.ctx);
    const rows = await sys((tx) => tx.lead.findMany({ where: { id: { in: [byOwner, byCounsellor] } } }));
    expect(rows.find((r) => r.id === byOwner)?.assignedMembershipId).toBeNull();
    const own = rows.find((r) => r.id === byCounsellor)!;
    expect(own.assignedMembershipId).toBe(counsellor.membership.id);
    expect(own.branchId).toBe(counsellor.membership.branchId);
  });

  it("forbids choosing an assignee without leads:assign, and branch-restricted users cannot create in other branches", async () => {
    const { A, counsellor, otherCounsellor } = await world();
    expect(await code(makeLead(counsellor.ctx, { assignedMembershipId: counsellor.membership.id }))).toBe("FORBIDDEN");
    expect(await code(makeLead(counsellor.ctx, { branchId: A.headOffice.id }))).toBe("NOT_FOUND");
    // An owner cannot assign a Mohali lead to a Head Office counsellor.
    const moh = counsellor.membership.branchId!;
    expect(await code(makeLead(A.ownerCtx, { branchId: moh, assignedMembershipId: otherCounsellor.membership.id }))).toBe("INVALID_ASSIGNEE");
  });

  it("writes status history and a LEAD_CREATED activity", async () => {
    const { A } = await world();
    const id = await makeLead(A.ownerCtx);
    const history = await sys((tx) => tx.leadStatusChange.findMany({ where: { leadId: id } }));
    expect(history.map((h) => [h.fromStatus, h.toStatus])).toEqual([[null, "NEW"]]);
    const acts = await sys((tx) => tx.activityLog.findMany({ where: { leadId: id } }));
    expect(acts.map((a) => a.type)).toEqual(["LEAD_CREATED"]);
  });
});

// =============================================================================
describe.skipIf(!ready)("duplicate detection (warning with override)", () => {
  it("matches the same number in different formats and the same email in any case", async () => {
    const { A } = await world();
    await makeLead(A.ownerCtx, { phone: "+91 98140 12345", email: "Harpreet@Example.com" });
    const r1 = await leads.createLead(A.ownerCtx, leadSchema.parse({ fullName: "Second", phone: "098140-12345" }), meta);
    expect(r1.status).toBe("duplicates");
    const r2 = await leads.createLead(A.ownerCtx, leadSchema.parse({ fullName: "Third", phone: "+1 416 555 0123", email: "harpreet@EXAMPLE.com" }), meta);
    expect(r2.status === "duplicates" && r2.matches[0]?.matchedOn).toEqual(["email"]);
  });

  it("does not treat the same digits in another country as a duplicate", async () => {
    const { A } = await world();
    await makeLead(A.ownerCtx, { phone: "2079460958", phoneCountry: "GB" }); // +44…
    const r = await leads.createLead(A.ownerCtx, leadSchema.parse({ fullName: "Other", phone: "+61 2 7946 0958" }), meta);
    expect(r.status).toBe("created");
  });

  it("creates anyway when the user acknowledges the warning", async () => {
    const { A } = await world();
    await makeLead(A.ownerCtx, { phone: "+919814099999" });
    const r = await leads.createLead(A.ownerCtx, leadSchema.parse({ fullName: "Sibling", phone: "+919814099999", acknowledgeDuplicates: true }), meta);
    expect(r.status).toBe("created");
  });

  it("never reveals details of duplicates outside the user's scope", async () => {
    const { A, counsellor } = await world();
    await makeLead(A.ownerCtx, { fullName: "Secret Person", phone: "+919814077777", branchId: A.headOffice.id });
    const r = await leads.createLead(counsellor.ctx, leadSchema.parse({ fullName: "New", phone: "+919814077777" }), meta);
    expect(r.status).toBe("duplicates");
    if (r.status !== "duplicates") return;
    expect(r.matches).toEqual([{ kind: "lead", visible: false, matchedOn: ["phone"] }]);
    expect(JSON.stringify(r.matches)).not.toContain("Secret");
  });
});

// =============================================================================
describe.skipIf(!ready)("access scope: branch, ownership, unassigned, cross-agency", () => {
  it("counsellors see only leads assigned to them; unassigned leads need leads:read_all", async () => {
    const { A, counsellor, manager } = await world();
    const moh = counsellor.membership.branchId!;
    const unassigned = await makeLead(A.ownerCtx, { branchId: moh });
    const mine = await makeLead(A.ownerCtx, { branchId: moh, assignedMembershipId: counsellor.membership.id });
    const theirs = await makeLead(A.ownerCtx, { branchId: moh, assignedMembershipId: manager.membership.id });

    const seen = (await leads.listLeads(counsellor.ctx, {})).rows.map((r) => r.id);
    expect(seen).toEqual([mine]);
    expect(await code(leads.getLeadDetail(counsellor.ctx, unassigned))).toBe("NOT_FOUND");
    expect(await code(leads.getLeadDetail(counsellor.ctx, theirs))).toBe("NOT_FOUND");

    // Branch manager (read_all, branch-scoped) sees all three, including unassigned.
    const mgr = (await leads.listLeads(manager.ctx, {})).rows.map((r) => r.id).sort();
    expect(mgr).toEqual([unassigned, mine, theirs].sort());
  });

  it("branch managers never see other branches — and filters cannot widen scope", async () => {
    const { A, manager } = await world();
    const ho = await makeLead(A.ownerCtx, { branchId: A.headOffice.id });
    expect((await leads.listLeads(manager.ctx, {})).rows.map((r) => r.id)).not.toContain(ho);
    // Attempted widening via a filter for another branch / another assignee.
    expect((await leads.listLeads(manager.ctx, { branchId: A.headOffice.id })).rows).toEqual([]);
    const pipe = await leads.getPipeline(manager.ctx, { branchId: A.headOffice.id });
    expect(pipe.flatMap((c) => c.leads)).toEqual([]);
    expect(await code(leads.getLeadDetail(manager.ctx, ho))).toBe("NOT_FOUND");
  });

  it("a counsellor cannot widen to other people's leads with an assignee filter", async () => {
    const { A, counsellor, manager } = await world();
    const theirs = await makeLead(A.ownerCtx, { branchId: counsellor.membership.branchId, assignedMembershipId: manager.membership.id });
    const rows = (await leads.listLeads(counsellor.ctx, { assignee: manager.membership.id })).rows.map((r) => r.id);
    expect(rows).not.toContain(theirs);
  });

  it("another agency can neither read nor modify a lead by id", async () => {
    const { A } = await world("leads-x1");
    const B = await makeAgency("leads-x2", "PRO");
    const id = await makeLead(A.ownerCtx);
    expect(await code(leads.getLeadDetail(B.ownerCtx, id))).toBe("NOT_FOUND");
    expect(await code(leads.changeLeadStatus(B.ownerCtx, { leadId: id, toStatus: "CONTACTED", reason: null }))).toBe("NOT_FOUND");
    expect(await code(leads.assignLead(B.ownerCtx, { leadId: id, membershipId: null, branchId: null, reason: null }, meta))).toBe("NOT_FOUND");
    expect(await code(leads.setLeadArchived(B.ownerCtx, id, true, meta))).toBe("NOT_FOUND");
    expect(await withTenant(B.agency.id, (tx) => tx.lead.findUnique({ where: { id } }))).toBeNull();
  });
});

// =============================================================================
describe.skipIf(!ready)("pipeline status transitions", () => {
  it("allows valid moves, rejects invalid ones, requires a reason for LOST, and records history", async () => {
    const { A } = await world();
    const id = await makeLead(A.ownerCtx);
    expect(await code(leads.changeLeadStatus(A.ownerCtx, { leadId: id, toStatus: "INTERESTED", reason: null }))).toBe("INVALID_TRANSITION");
    await leads.changeLeadStatus(A.ownerCtx, { leadId: id, toStatus: "CONTACTED", reason: null });
    expect(await code(leads.changeLeadStatus(A.ownerCtx, { leadId: id, toStatus: "CONVERTED", reason: null }))).toBe("USE_CONVERSION");
    // DB constraint backs the LOST reason rule.
    await expect(sys((tx) => tx.lead.update({ where: { id }, data: { status: "LOST" } }))).rejects.toThrow();
    await leads.changeLeadStatus(A.ownerCtx, { leadId: id, toStatus: "LOST", reason: "Chose another agency" });
    await leads.changeLeadStatus(A.ownerCtx, { leadId: id, toStatus: "NEW", reason: null });
    const history = await sys((tx) => tx.leadStatusChange.findMany({ where: { leadId: id }, orderBy: { createdAt: "asc" } }));
    expect(history.map((h) => h.toStatus)).toEqual(["NEW", "CONTACTED", "LOST", "NEW"]);
    expect(history[2]?.reason).toBe("Chose another agency");
  });
});

// =============================================================================
describe.skipIf(!ready)("assignment", () => {
  it("assigns within the branch, records history + audit, and moves pending follow-ups", async () => {
    const { A, counsellor, manager } = await world();
    const id = await makeLead(manager.ctx);
    await followUps.scheduleFollowUp(manager.ctx, { leadId: id, studentId: null, type: "CALL", scheduledAt: new Date(Date.now() + 86_400_000).toISOString(), assignedMembershipId: null, notes: null });
    await leads.assignLead(manager.ctx, { leadId: id, membershipId: counsellor.membership.id, branchId: null, reason: "Punjabi speaker" }, meta);

    const lead = await sys((tx) => tx.lead.findUniqueOrThrow({ where: { id } }));
    expect(lead.assignedMembershipId).toBe(counsellor.membership.id);
    const hist = await sys((tx) => tx.leadAssignment.findMany({ where: { leadId: id } }));
    expect(hist.at(-1)).toMatchObject({ toMembershipId: counsellor.membership.id, reason: "Punjabi speaker" });
    expect(await sys((tx) => tx.auditLog.count({ where: { action: "lead.assigned", entityId: id } }))).toBe(1);
    const fu = await sys((tx) => tx.followUp.findFirstOrThrow({ where: { leadId: id } }));
    expect(fu.assignedMembershipId).toBe(counsellor.membership.id);
    // The counsellor can now see it.
    expect((await leads.listLeads(counsellor.ctx, {})).rows.map((r) => r.id)).toContain(id);
    void A;
  });

  it("rejects assigning to someone outside the lead's branch, and branch moves need agency-wide access", async () => {
    const { A, manager, otherCounsellor } = await world();
    const id = await makeLead(manager.ctx);
    expect(await code(leads.assignLead(manager.ctx, { leadId: id, membershipId: otherCounsellor.membership.id, branchId: null, reason: null }, meta))).toBe("INVALID_ASSIGNEE");
    expect(await code(leads.assignLead(manager.ctx, { leadId: id, membershipId: null, branchId: A.headOffice.id, reason: null }, meta))).toBe("FORBIDDEN");
    // The owner may move it to Head Office and assign the HO counsellor.
    await leads.assignLead(A.ownerCtx, { leadId: id, membershipId: otherCounsellor.membership.id, branchId: A.headOffice.id, reason: null }, meta);
    const lead = await sys((tx) => tx.lead.findUniqueOrThrow({ where: { id } }));
    expect(lead).toMatchObject({ branchId: A.headOffice.id, assignedMembershipId: otherCounsellor.membership.id });
    // …after which the Mohali manager can no longer see it.
    expect(await code(leads.getLeadDetail(manager.ctx, id))).toBe("NOT_FOUND");
  });

  it("counsellors cannot reassign leads", async () => {
    const { A, counsellor, manager } = await world();
    const id = await makeLead(counsellor.ctx);
    expect(await code(leads.assignLead(counsellor.ctx, { leadId: id, membershipId: manager.membership.id, branchId: null, reason: null }, meta))).toBe("FORBIDDEN");
    void A;
  });
});

// =============================================================================
describe.skipIf(!ready)("archive, follow-ups, notes, consent and activity integrity", () => {
  it("archives and restores (leads:delete only), hiding archived leads from lists", async () => {
    const { A, counsellor } = await world();
    const id = await makeLead(counsellor.ctx);
    expect(await code(leads.setLeadArchived(counsellor.ctx, id, true, meta))).toBe("FORBIDDEN");
    await leads.setLeadArchived(A.ownerCtx, id, true, meta);
    expect((await leads.listLeads(A.ownerCtx, {})).rows.map((r) => r.id)).not.toContain(id);
    expect((await leads.listLeads(A.ownerCtx, { archived: "1" })).rows.map((r) => r.id)).toContain(id);
    await leads.setLeadArchived(A.ownerCtx, id, false, meta);
    expect((await leads.listLeads(A.ownerCtx, {})).rows.map((r) => r.id)).toContain(id);
  });

  it("schedules and completes follow-ups, keeping nextFollowUpAt in sync and flagging overdue ones", async () => {
    const { A } = await world();
    const id = await makeLead(A.ownerCtx);
    const soon = new Date(Date.now() + 3_600_000).toISOString();
    const f = await followUps.scheduleFollowUp(A.ownerCtx, { leadId: id, studentId: null, type: "WHATSAPP", scheduledAt: soon, assignedMembershipId: null, notes: "Share brochure" });
    expect((await sys((tx) => tx.lead.findUniqueOrThrow({ where: { id } }))).nextFollowUpAt?.toISOString()).toBe(soon);
    // Make one overdue.
    const old = await followUps.scheduleFollowUp(A.ownerCtx, { leadId: id, studentId: null, type: "CALL", scheduledAt: new Date(Date.now() - 3_600_000).toISOString(), assignedMembershipId: null, notes: null });
    const board = await followUps.getFollowUpBoard(A.ownerCtx, { mine: false });
    expect(board.overdue.map((r) => r.id)).toContain(old.id);

    await followUps.completeFollowUp(A.ownerCtx, { followUpId: old.id, outcome: "NO_ANSWER", notes: null });
    await followUps.completeFollowUp(A.ownerCtx, { followUpId: f.id, outcome: "INTERESTED", notes: "Wants Canada" });
    expect(await code(followUps.completeFollowUp(A.ownerCtx, { followUpId: f.id, outcome: "OTHER", notes: null }))).toBe("ALREADY_CLOSED");
    expect((await sys((tx) => tx.lead.findUniqueOrThrow({ where: { id } }))).nextFollowUpAt).toBeNull();
  });

  it("a counsellor cannot schedule follow-ups on leads they cannot see", async () => {
    const { A, counsellor } = await world();
    const id = await makeLead(A.ownerCtx, { branchId: A.headOffice.id });
    expect(await code(followUps.scheduleFollowUp(counsellor.ctx, { leadId: id, studentId: null, type: "CALL", scheduledAt: new Date(Date.now() + 3_600_000).toISOString(), assignedMembershipId: null, notes: null }))).toBe("NOT_FOUND");
  });

  it("records consent and withdrawal (audited), notes are never copied into the activity log", async () => {
    const { A } = await world();
    const id = await makeLead(A.ownerCtx);
    const c = await notes.recordConsent(A.ownerCtx, { leadId: id, studentId: null, type: "WHATSAPP", source: "VERBAL", notes: null });
    expect(await code(notes.recordConsent(A.ownerCtx, { leadId: id, studentId: null, type: "WHATSAPP", source: "EMAIL", notes: null }))).toBe("ALREADY_GRANTED");
    await notes.withdrawConsent(A.ownerCtx, { consentId: c.id, notes: "Asked to stop" }, meta);
    const row = await sys((tx) => tx.consentRecord.findUniqueOrThrow({ where: { id: c.id } }));
    expect(row).toMatchObject({ status: "WITHDRAWN" });
    expect(row.withdrawnAt).not.toBeNull();
    expect(await sys((tx) => tx.auditLog.count({ where: { action: "consent.withdrawn", entityId: c.id } }))).toBe(1);

    await notes.addNote(A.ownerCtx, { leadId: id, studentId: null, body: "Confidential: father's income ₹12L" });
    const acts = await sys((tx) => tx.activityLog.findMany({ where: { leadId: id } }));
    expect(JSON.stringify(acts)).not.toContain("income");
  });

  it("the database enforces exactly one parent and an append-only activity log", async () => {
    const { A } = await world();
    const id = await makeLead(A.ownerCtx);
    await expect(sys((tx) => tx.note.create({ data: { agencyId: A.agency.id, body: "orphan", authorUserId: A.owner.id } }))).rejects.toThrow();
    const act = await sys((tx) => tx.activityLog.findFirstOrThrow({ where: { leadId: id } }));
    await expect(sys((tx) => tx.activityLog.update({ where: { id: act.id }, data: { data: { tampered: true } } }))).rejects.toThrow(/append-only/);
    await expect(sys((tx) => tx.activityLog.delete({ where: { id: act.id } }))).rejects.toThrow(/append-only/);
  });
});

