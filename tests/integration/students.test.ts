import { beforeEach, describe, expect, inject, it, vi } from "vitest";
import { addMember, makeAgency, makeInterested, makeLead, meta, resetDatabase, seedPlans, sys } from "./helpers";

vi.mock("@/server/services/email/email.service", () => ({ sendEmail: vi.fn(async () => true) }));

const conversion = await import("@/server/services/conversion.service");
const students = await import("@/server/services/student.service");
const leads = await import("@/server/services/lead.service");
const notes = await import("@/server/services/note-consent.service");
const branches = await import("@/server/services/branch.service");
const { branchSchema } = await import("@/lib/validations/team");
const { passportSchema } = await import("@/lib/validations/leads");

const ready = inject("dbAvailable");
const code = (p: Promise<unknown>) => p.then(() => "OK", (e: unknown) => (e as { code?: string }).code ?? String(e));
const tally = (codes: string[]) => codes.reduce<Record<string, number>>((a, c) => ({ ...a, [c]: (a[c] ?? 0) + 1 }), {});

beforeEach(async () => {
  if (!ready) return;
  await resetDatabase();
  await seedPlans();
});

async function setActiveClientLimit(agencyId: string, limit: number | null) {
  await sys(async (tx) => {
    const sub = await tx.subscription.findUniqueOrThrow({ where: { agencyId } });
    await tx.plan.update({ where: { id: sub.planId }, data: { maxActiveClients: limit } });
  });
}

// =============================================================================
describe.skipIf(!ready)("lead → student conversion", () => {
  it("is atomic: creates one student, keeps the lead, copies consents, records history", async () => {
    const A = await makeAgency("conv-a", "GROWTH");
    const c = await addMember(A.agency.id, "conv-a", "COUNSELLOR", A.headOffice.id);
    const leadId = await makeLead(A.ownerCtx, { fullName: "Gurpreet Singh", email: "G@x.in", countryOfInterest: "Canada", intake: "2027-09", assignedMembershipId: c.membership.id });
    await notes.recordConsent(A.ownerCtx, { leadId, studentId: null, type: "DATA_PROCESSING", source: "WRITTEN_FORM", notes: null });
    const withdrawn = await notes.recordConsent(A.ownerCtx, { leadId, studentId: null, type: "MARKETING", source: "VERBAL", notes: null });
    await notes.withdrawConsent(A.ownerCtx, { consentId: withdrawn.id, notes: null }, meta);
    await notes.addNote(A.ownerCtx, { leadId, studentId: null, body: "Prefers Toronto" });
    await makeInterested(A.ownerCtx, leadId);

    const { studentId, referenceNo } = await conversion.convertLead(A.ownerCtx, { leadId, assignedMembershipId: null }, meta);
    expect(referenceNo).toBe("STU-000001");

    const [lead, student] = await sys(async (tx) => [
      await tx.lead.findUniqueOrThrow({ where: { id: leadId } }),
      await tx.student.findUniqueOrThrow({ where: { id: studentId }, include: { consents: true } }),
    ] as const);
    expect(lead).toMatchObject({ status: "CONVERTED", fullName: "Gurpreet Singh" }); // lead preserved
    expect(lead.convertedAt).not.toBeNull();
    expect(student).toMatchObject({
      leadId,
      status: "ACTIVE",
      email: "g@x.in",
      preferredCountries: ["Canada"],
      intake: "2027-09",
      assignedMembershipId: c.membership.id,
      convertedForMembershipId: c.membership.id,
      convertedByUserId: A.owner.id,
    });
    // Only GRANTED consents are copied, with a link to the original.
    expect(student.consents.map((x) => x.type)).toEqual(["DATA_PROCESSING"]);
    expect(student.consents[0]?.copiedFromId).not.toBeNull();
    // Lead history preserved and visible from the student.
    const history = await sys((tx) => tx.leadStatusChange.findMany({ where: { leadId }, orderBy: { createdAt: "asc" } }));
    expect(history.at(-1)).toMatchObject({ fromStatus: "INTERESTED", toStatus: "CONVERTED" });
    const timeline = await notes.getTimeline(A.ownerCtx, { studentId });
    expect(timeline.map((t) => t.type)).toEqual(expect.arrayContaining(["LEAD_CREATED", "LEAD_CONVERTED", "NOTE_ADDED"]));
    const studentNotes = await notes.listNotes(A.ownerCtx, { studentId, originLeadId: leadId });
    expect(studentNotes.map((n) => n.body)).toContain("Prefers Toronto");
    expect(await sys((tx) => tx.auditLog.count({ where: { action: "lead.converted", entityId: leadId } }))).toBe(1);
  });

  it("refuses to convert twice — including under concurrent requests", async () => {
    const A = await makeAgency("conv-b", "GROWTH");
    const leadId = await makeLead(A.ownerCtx);
    await makeInterested(A.ownerCtx, leadId);
    const results = await Promise.all(
      Array.from({ length: 5 }, () => code(conversion.convertLead(A.ownerCtx, { leadId, assignedMembershipId: null }, meta))),
    );
    expect(tally(results)).toEqual({ OK: 1, ALREADY_CONVERTED: 4 });
    expect(await sys((tx) => tx.student.count({ where: { leadId } }))).toBe(1);
    expect(await code(conversion.convertLead(A.ownerCtx, { leadId, assignedMembershipId: null }, meta))).toBe("ALREADY_CONVERTED");
  });

  it("only converts INTERESTED leads, and requires leads:convert", async () => {
    const A = await makeAgency("conv-c", "GROWTH");
    const acc = await addMember(A.agency.id, "conv-c", "ACCOUNTANT", null);
    const leadId = await makeLead(A.ownerCtx);
    expect(await code(conversion.convertLead(A.ownerCtx, { leadId, assignedMembershipId: null }, meta))).toBe("NOT_CONVERTIBLE");
    await makeInterested(A.ownerCtx, leadId);
    expect(await code(conversion.convertLead(acc.ctx, { leadId, assignedMembershipId: null }, meta))).toBe("FORBIDDEN");
  });

  it("converted leads are read-only and cannot be reassigned", async () => {
    const A = await makeAgency("conv-d", "GROWTH");
    const leadId = await makeLead(A.ownerCtx);
    await makeInterested(A.ownerCtx, leadId);
    await conversion.convertLead(A.ownerCtx, { leadId, assignedMembershipId: null }, meta);
    expect(await code(leads.changeLeadStatus(A.ownerCtx, { leadId, toStatus: "LOST", reason: "x" }))).toBe("INVALID_TRANSITION");
    expect(await code(leads.assignLead(A.ownerCtx, { leadId, membershipId: null, branchId: null, reason: null }, meta))).toBe("READ_ONLY");
  });
});

// =============================================================================
describe.skipIf(!ready)("active-client limit (only ACTIVE students count)", () => {
  it("blocks conversion at the limit with a clear error; leads don't count", async () => {
    const A = await makeAgency("lim-a"); // STARTER
    await setActiveClientLimit(A.agency.id, 2);
    const ids: string[] = [];
    for (let i = 0; i < 4; i++) {
      const id = await makeLead(A.ownerCtx);
      await makeInterested(A.ownerCtx, id);
      ids.push(id);
    }
    await conversion.convertLead(A.ownerCtx, { leadId: ids[0]!, assignedMembershipId: null }, meta);
    await conversion.convertLead(A.ownerCtx, { leadId: ids[1]!, assignedMembershipId: null }, meta);
    const err = await conversion.convertLead(A.ownerCtx, { leadId: ids[2]!, assignedMembershipId: null }, meta).catch((e: Error & { code: string }) => e);
    expect((err as { code: string }).code).toBe("ACTIVE_CLIENT_LIMIT");
    expect((err as Error).message).toMatch(/allows 2 active clients/);
    // The failed conversion left no trace (atomic).
    expect((await sys((tx) => tx.lead.findUniqueOrThrow({ where: { id: ids[2]! } }))).status).toBe("INTERESTED");
  });

  it("completing a student frees capacity; reactivating is limit-checked", async () => {
    const A = await makeAgency("lim-b");
    await setActiveClientLimit(A.agency.id, 1);
    const l1 = await makeLead(A.ownerCtx);
    const l2 = await makeLead(A.ownerCtx);
    await makeInterested(A.ownerCtx, l1);
    await makeInterested(A.ownerCtx, l2);
    const s1 = await conversion.convertLead(A.ownerCtx, { leadId: l1, assignedMembershipId: null }, meta);
    await students.changeStudentStatus(A.ownerCtx, { studentId: s1.studentId, status: "COMPLETED" }, meta);
    const s2 = await conversion.convertLead(A.ownerCtx, { leadId: l2, assignedMembershipId: null }, meta);
    expect(await code(students.changeStudentStatus(A.ownerCtx, { studentId: s1.studentId, status: "ACTIVE" }, meta))).toBe("ACTIVE_CLIENT_LIMIT");
    // Non-ACTIVE transitions are always allowed.
    await students.changeStudentStatus(A.ownerCtx, { studentId: s2.studentId, status: "ON_HOLD" }, meta);
    await students.changeStudentStatus(A.ownerCtx, { studentId: s1.studentId, status: "ACTIVE" }, meta);
  });

  it("never exceeds the limit under concurrent conversions", async () => {
    const A = await makeAgency("lim-c");
    await setActiveClientLimit(A.agency.id, 3);
    const ids: string[] = [];
    for (let i = 0; i < 8; i++) {
      const id = await makeLead(A.ownerCtx);
      await makeInterested(A.ownerCtx, id);
      ids.push(id);
    }
    const results = await Promise.all(ids.map((leadId) => code(conversion.convertLead(A.ownerCtx, { leadId, assignedMembershipId: null }, meta))));
    expect(tally(results)).toEqual({ OK: 3, ACTIVE_CLIENT_LIMIT: 5 });
    expect(await sys((tx) => tx.student.count({ where: { agencyId: A.agency.id, status: "ACTIVE" } }))).toBe(3);
    // Reference numbers stay unique and sequential under concurrency.
    const refs = (await sys((tx) => tx.student.findMany({ where: { agencyId: A.agency.id }, select: { referenceNo: true } }))).map((s) => s.referenceNo).sort();
    expect(refs).toEqual(["STU-000001", "STU-000002", "STU-000003"]);
  });

  it("an upgrade to an unlimited plan lifts the limit; a downgrade keeps existing students but blocks new ones", async () => {
    const A = await makeAgency("lim-d"); // STARTER: 500
    await setActiveClientLimit(A.agency.id, 1);
    const l1 = await makeLead(A.ownerCtx);
    const l2 = await makeLead(A.ownerCtx);
    await makeInterested(A.ownerCtx, l1);
    await makeInterested(A.ownerCtx, l2);
    await conversion.convertLead(A.ownerCtx, { leadId: l1, assignedMembershipId: null }, meta);
    expect(await code(conversion.convertLead(A.ownerCtx, { leadId: l2, assignedMembershipId: null }, meta))).toBe("ACTIVE_CLIENT_LIMIT");
    // Upgrade to GROWTH (unlimited clients).
    await sys(async (tx) => {
      const growth = await tx.plan.findUniqueOrThrow({ where: { code: "GROWTH" } });
      await tx.subscription.update({ where: { agencyId: A.agency.id }, data: { planId: growth.id } });
    });
    expect(await code(conversion.convertLead(A.ownerCtx, { leadId: l2, assignedMembershipId: null }, meta))).toBe("OK");
    // Downgrade back to the (limit 1) STARTER: both students stay ACTIVE…
    await sys(async (tx) => {
      const starter = await tx.plan.findUniqueOrThrow({ where: { code: "STARTER" } });
      await tx.subscription.update({ where: { agencyId: A.agency.id }, data: { planId: starter.id } });
    });
    expect(await sys((tx) => tx.student.count({ where: { agencyId: A.agency.id, status: "ACTIVE" } }))).toBe(2);
    // …but a new conversion is blocked.
    const l3 = await makeLead(A.ownerCtx);
    await makeInterested(A.ownerCtx, l3);
    expect(await code(conversion.convertLead(A.ownerCtx, { leadId: l3, assignedMembershipId: null }, meta))).toBe("ACTIVE_CLIENT_LIMIT");
  });
});

// =============================================================================
describe.skipIf(!ready)("passport privacy", () => {
  async function studentWithPassport(slug: string) {
    const A = await makeAgency(slug, "PRO");
    const moh = await branches.createBranch(A.ownerCtx, branchSchema.parse({ name: "Mohali", code: "MOH", city: "Mohali", state: "Punjab" }), meta);
    const counsellor = await addMember(A.agency.id, slug, "COUNSELLOR", moh.id);
    const docExec = await addMember(A.agency.id, slug, "DOCUMENT_EXECUTIVE", moh.id);
    const leadId = await makeLead(A.ownerCtx, { branchId: moh.id, assignedMembershipId: counsellor.membership.id });
    await makeInterested(A.ownerCtx, leadId);
    const { studentId } = await conversion.convertLead(A.ownerCtx, { leadId, assignedMembershipId: null }, meta);
    await students.savePassport(A.ownerCtx, passportSchema.parse({ studentId, number: "z 1234-5678", issuingCountry: "India", expiryDate: "2033-01-31", issueDate: "2023-02-01" }), meta);
    return { A, counsellor, docExec, studentId };
  }

  it("encrypts the number at rest; nothing sensitive appears in the DB, activity or audit", async () => {
    const { A, studentId } = await studentWithPassport("pp-a");
    const row = await sys((tx) => tx.studentPassport.findUniqueOrThrow({ where: { studentId } }));
    expect(row.numberCiphertext).toMatch(/^v1:/);
    expect(row.numberCiphertext).not.toContain("Z12345678");
    expect(row.numberLast4).toBe("5678");
    const dump = JSON.stringify(await sys(async (tx) => [await tx.activityLog.findMany({ where: { agencyId: A.agency.id } }), await tx.auditLog.findMany({ where: { agencyId: A.agency.id } })]));
    expect(dump).not.toContain("Z12345678");
    expect(dump).not.toContain(row.numberCiphertext);
  });

  it("shows only a masked number in the profile; full number requires students:pii and is audited", async () => {
    const { A, counsellor, docExec, studentId } = await studentWithPassport("pp-b");
    const detail = await students.getStudentDetail(counsellor.ctx, studentId);
    expect(detail.passport?.masked).toBe("••••5678");
    expect(JSON.stringify(detail)).not.toContain("Z12345678");
    // Counsellor (no students:pii by default) is refused.
    expect(await code(students.revealPassportNumber(counsellor.ctx, studentId, meta))).toBe("FORBIDDEN");
    expect(await code(students.savePassport(counsellor.ctx, passportSchema.parse({ studentId, number: "N9999999" }), meta))).toBe("FORBIDDEN");
    // Document executive (students:pii) can reveal; it is audited.
    expect(await students.revealPassportNumber(docExec.ctx, studentId, meta)).toBe("Z12345678");
    expect(await sys((tx) => tx.auditLog.count({ where: { action: "student.passport_revealed", entityId: studentId } }))).toBe(1);
    void A;
  });

  it("a ciphertext copied onto another student cannot be decrypted (bound to its record)", async () => {
    const { A, studentId } = await studentWithPassport("pp-c");
    const other = await makeLead(A.ownerCtx);
    await makeInterested(A.ownerCtx, other);
    const s2 = await conversion.convertLead(A.ownerCtx, { leadId: other, assignedMembershipId: null }, meta);
    const original = await sys((tx) => tx.studentPassport.findUniqueOrThrow({ where: { studentId } }));
    await sys((tx) =>
      tx.studentPassport.create({
        data: { studentId: s2.studentId, agencyId: A.agency.id, numberCiphertext: original.numberCiphertext, numberLast4: "5678", keyVersion: 1, updatedByUserId: A.owner.id },
      }),
    );
    await expect(students.revealPassportNumber(A.ownerCtx, s2.studentId, meta)).rejects.toThrow();
  });

  it("the database rejects a plaintext passport number", async () => {
    const { A, studentId } = await studentWithPassport("pp-d");
    await expect(sys((tx) => tx.studentPassport.update({ where: { studentId }, data: { numberCiphertext: "Z12345678" } }))).rejects.toThrow();
    void A;
  });
});

// =============================================================================
describe.skipIf(!ready)("student scope", () => {
  it("counsellors see only their students; other branches and agencies see nothing", async () => {
    const A = await makeAgency("st-scope", "PRO");
    const moh = await branches.createBranch(A.ownerCtx, branchSchema.parse({ name: "Mohali", code: "MOH", city: "Mohali", state: "Punjab" }), meta);
    const c1 = await addMember(A.agency.id, "st-scope", "COUNSELLOR", moh.id);
    const c2 = await addMember(A.agency.id, "st-scope", "COUNSELLOR", moh.id);
    const hoManager = await addMember(A.agency.id, "st-scope", "BRANCH_MANAGER", A.headOffice.id);
    const lead = await makeLead(A.ownerCtx, { branchId: moh.id, assignedMembershipId: c1.membership.id });
    await makeInterested(A.ownerCtx, lead);
    const { studentId } = await conversion.convertLead(A.ownerCtx, { leadId: lead, assignedMembershipId: null }, meta);

    expect((await students.listStudents(c1.ctx, {})).rows.map((r) => r.id)).toEqual([studentId]);
    expect((await students.listStudents(c2.ctx, {})).rows).toEqual([]);
    expect(await code(students.getStudentDetail(c2.ctx, studentId))).toBe("NOT_FOUND");
    expect((await students.listStudents(hoManager.ctx, { branchId: moh.id })).rows).toEqual([]); // filter can't widen
    expect(await code(students.getStudentDetail(hoManager.ctx, studentId))).toBe("NOT_FOUND");
    const B = await makeAgency("st-scope-b", "PRO");
    expect(await code(students.getStudentDetail(B.ownerCtx, studentId))).toBe("NOT_FOUND");
    expect(await code(students.changeStudentStatus(B.ownerCtx, { studentId, status: "WITHDRAWN" }, meta))).toBe("NOT_FOUND");
  });
});

// =============================================================================
describe.skipIf(!ready)("PII key rotation (scripts/rotate-pii-key.ts)", () => {
  const v1 = () => process.env.PII_ENCRYPTION_KEY!;
  const runScript = async (args: string[], keys: { current: string; previous: string }) => {
    const { spawnSync } = await import("node:child_process");
    const r = spawnSync("npx", ["tsx", "scripts/rotate-pii-key.ts", ...args], {
      env: { ...process.env, DATABASE_URL: process.env.TEST_DATABASE_URL!, PII_ENCRYPTION_KEY: keys.current, PII_ENCRYPTION_PREVIOUS_KEYS: keys.previous },
      encoding: "utf8",
      shell: true,
    });
    return { code: r.status, out: `${r.stdout}${r.stderr}` };
  };

  async function studentsWithPassports(slug: string, numbers: string[]) {
    const A = await makeAgency(slug, "GROWTH");
    const ids: string[] = [];
    for (const number of numbers) {
      const leadId = await makeLead(A.ownerCtx);
      await makeInterested(A.ownerCtx, leadId);
      const { studentId } = await conversion.convertLead(A.ownerCtx, { leadId, assignedMembershipId: null }, meta);
      await students.savePassport(A.ownerCtx, passportSchema.parse({ studentId, number }), meta);
      ids.push(studentId);
    }
    return { A, ids };
  }

  it("re-encrypts every v1 passport to v2; all remain readable with only the new key", async () => {
    expect(v1().startsWith("v1:")).toBe(true);
    const numbers = ["R7654321", "K1112223", "P9990001"];
    const { A, ids } = await studentsWithPassports("rotate-a", numbers);
    const v2 = "v2:" + Buffer.alloc(32, 42).toString("base64");

    const dry = await runScript(["--dry-run"], { current: v2, previous: v1() });
    expect(dry.out).toMatch(/\[dry-run\] 3 passport record/);
    // A dry run changes nothing.
    expect(await sys((tx) => tx.studentPassport.count({ where: { keyVersion: 1 } }))).toBe(3);

    const real = await runScript([], { current: v2, previous: v1() });
    expect(real.code).toBe(0);
    expect(real.out).toMatch(/Re-encrypted 3 passport record\(s\) to key v2\. Failed: 0\./);
    for (const n of numbers) expect(real.out).not.toContain(n);

    const rows = await sys((tx) => tx.studentPassport.findMany({ where: { studentId: { in: ids } } }));
    expect(rows.every((r) => r.keyVersion === 2 && r.numberCiphertext.startsWith("v2:"))).toBe(true);
    expect((await runScript(["--dry-run"], { current: v2, previous: v1() })).out).toMatch(/\[dry-run\] 0 passport record/);

    // The app configured with ONLY the new key reads every record.
    const original = v1();
    process.env.PII_ENCRYPTION_KEY = v2;
    process.env.PII_ENCRYPTION_PREVIOUS_KEYS = "";
    try {
      for (const [i, id] of ids.entries()) expect(await students.revealPassportNumber(A.ownerCtx, id, meta)).toBe(numbers[i]);
    } finally {
      process.env.PII_ENCRYPTION_KEY = original;
      process.env.PII_ENCRYPTION_PREVIOUS_KEYS = "";
    }
  }, 180_000);

  it("fails safely when the old key is missing: rows untouched, ids reported, non-zero exit", async () => {
    const { A, ids } = await studentsWithPassports("rotate-b", ["F5556667"]);
    const before = await sys((tx) => tx.studentPassport.findUniqueOrThrow({ where: { studentId: ids[0]! } }));
    const v3 = "v3:" + Buffer.alloc(32, 99).toString("base64");

    const res = await runScript([], { current: v3, previous: "" }); // v1 deliberately NOT provided
    expect(res.code).not.toBe(0);
    expect(res.out).toContain(`Could not re-encrypt passport for student ${ids[0]} (key v1)`);
    expect(res.out).toMatch(/Failed: 1\./);
    expect(res.out).not.toContain("F5556667");

    const after = await sys((tx) => tx.studentPassport.findUniqueOrThrow({ where: { studentId: ids[0]! } }));
    expect(after.numberCiphertext).toBe(before.numberCiphertext); // byte-for-byte unchanged
    expect(after.keyVersion).toBe(1);
    // Still readable with the correct (v1) key.
    expect(await students.revealPassportNumber(A.ownerCtx, ids[0]!, meta)).toBe("F5556667");
  }, 180_000);
});
