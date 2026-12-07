import { prisma } from "@/lib/prisma";
import { withSystem } from "@/server/db/scoped";
import { BILLING_RULES, PLAN_CATALOGUE } from "@/lib/billing/catalogue";

/** Tests inspect tenant tables in RLS system mode (default deny otherwise). */
export const sys = withSystem;
import type { EmailMessage } from "@/server/services/email/templates";

export const meta = { ipAddress: "203.0.113.10", userAgent: "vitest" };

/** Wipes every application table (keeps the migrations table). */
export async function resetDatabase() {
  // Second, independent guard (runs in every test worker before any TRUNCATE).
  const db = (await prisma.$queryRaw<{ db: string }[]>`SELECT current_database() AS db`)[0]?.db ?? "";
  if (!/_test$/.test(db)) throw new Error(`Refusing to TRUNCATE non-test database "${db}".`);
  const rows = await prisma.$queryRaw<{ tablename: string }[]>`
    SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'
  `;
  if (rows.length === 0) return;
  const tables = rows.map((r) => `"public"."${r.tablename}"`).join(", ");
  await prisma.$executeRawUnsafe(`TRUNCATE TABLE ${tables} RESTART IDENTITY CASCADE`);
}

/** Seeds the approved plan catalogue (all plans). Returns the STARTER plan. */
export async function seedPlans() {
  for (const p of PLAN_CATALOGUE) {
    await prisma.plan.create({
      data: {
        code: p.code,
        name: p.name,
        monthlyPrice: p.monthlyPrice,
        yearlyPrice: p.yearlyPrice,
        maxStaff: p.maxStaff,
        maxBranches: p.maxBranches,
        maxActiveClients: p.maxActiveClients,
        maxStorageMb: p.maxStorageMb,
        extraUserMonthlyPrice: BILLING_RULES.extraUserMonthlyPrice,
        setupFee: BILLING_RULES.setupFee,
        trialDays: BILLING_RULES.trialDays,
        features: p.features,
      },
    });
  }
}

/** @deprecated use seedPlans */
export const seedStarterPlan = seedPlans;

/** Captured outgoing emails (sendEmail is mocked in each suite). */
export type SentEmail = { to: string; message: EmailMessage };

export function extractToken(sent: SentEmail[], template: string, to: string): string {
  const mail = [...sent].reverse().find((m) => m.message.template === template && m.to === to);
  if (!mail) throw new Error(`No "${template}" email sent to ${to}`);
  const match = mail.message.text.match(/token=([A-Za-z0-9_%-]+)/);
  if (!match?.[1]) throw new Error("No token in email");
  return decodeURIComponent(match[1]);
}


// -----------------------------------------------------------------------------
// Phase 2 helpers
// -----------------------------------------------------------------------------

/** Builds a TenantContext exactly as production does (membership + policies). */
export async function tenantCtx(userId: string, slug: string) {
  const { loadTenantContext } = await import("@/server/services/tenant-resolver");
  const result = await loadTenantContext(userId, slug);
  if (result.status !== "ok") throw new Error(`No tenant context for ${slug}: ${result.status}`);
  return result.ctx;
}

let userSeq = 0;
export async function makeUser(email?: string, name = "Test User") {
  userSeq += 1;
  return prisma.user.create({
    data: {
      email: (email ?? `user${userSeq}-${Date.now()}@test.local`).toLowerCase(),
      name,
      passwordHash: "$argon2id$placeholder",
      emailVerifiedAt: new Date(),
    },
  });
}

/** Creates an agency (via the real onboarding service) owned by a new user. */
export async function makeAgency(slug: string, plan: "STARTER" | "GROWTH" | "PRO" = "STARTER") {
  const { createAgency } = await import("@/server/services/agency.service");
  const { createAgencySchema } = await import("@/lib/validations/agency");
  const owner = await makeUser(`owner@${slug}.test`, `Owner ${slug}`);
  const agency = await createAgency(
    owner.id,
    createAgencySchema.parse({ name: `Agency ${slug}`, slug, email: `office@${slug}.test`, phone: "+919814012345", city: "Ludhiana", state: "Punjab" }),
    meta,
  );
  if (plan !== "STARTER") {
    await withSystem(async (tx) => {
      const p = await tx.plan.findUniqueOrThrow({ where: { code: plan } });
      await tx.subscription.update({ where: { agencyId: agency.id }, data: { planId: p.id } });
    });
  }
  const headOffice = await withSystem((tx) => tx.branch.findFirstOrThrow({ where: { agencyId: agency.id, isHeadOffice: true } }));
  return { agency, owner, ownerCtx: await tenantCtx(owner.id, slug), headOffice };
}

/** Adds an ACTIVE member directly (bypassing invitations) for setup purposes. */
export async function addMember(
  agencyId: string,
  slug: string,
  role: "OWNER" | "ADMIN" | "BRANCH_MANAGER" | "COUNSELLOR" | "ACCOUNTANT" | "DOCUMENT_EXECUTIVE",
  branchId: string | null,
) {
  const user = await makeUser(undefined, `${role} user`);
  const membership = await withSystem((tx) =>
    tx.membership.create({ data: { agencyId, userId: user.id, role, branchId, status: "ACTIVE", joinedAt: new Date() } }),
  );
  return { user, membership, ctx: await tenantCtx(user.id, slug) };
}

// -----------------------------------------------------------------------------
// Phase 3 helpers
// -----------------------------------------------------------------------------

type Ctx = Awaited<ReturnType<typeof tenantCtx>>;

/** Creates a lead through the real service (acknowledging duplicates). */
export async function makeLead(ctx: Ctx, overrides: Record<string, unknown> = {}) {
  const { createLead } = await import("@/server/services/lead.service");
  const { leadSchema } = await import("@/lib/validations/leads");
  const result = await createLead(
    ctx,
    leadSchema.parse({ fullName: "Test Lead", phone: `98${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}`, acknowledgeDuplicates: true, ...overrides }),
    meta,
  );
  if (result.status !== "created") throw new Error("expected lead to be created");
  return result.leadId;
}

/** Moves a lead through the pipeline to INTERESTED (ready to convert). */
export async function makeInterested(ctx: Ctx, leadId: string) {
  const { changeLeadStatus } = await import("@/server/services/lead.service");
  for (const toStatus of ["CONTACTED", "QUALIFIED", "INTERESTED"] as const) await changeLeadStatus(ctx, { leadId, toStatus, reason: null });
}

// -----------------------------------------------------------------------------
// Phase 4 helpers
// -----------------------------------------------------------------------------

/** Creates a student through the real lead → conversion flow. */
export async function makeStudent(ctx: Ctx, leadOverrides: Record<string, unknown> = {}, assignedMembershipId: string | null = null) {
  const { convertLead } = await import("@/server/services/conversion.service");
  const leadId = await makeLead(ctx, leadOverrides);
  await makeInterested(ctx, leadId);
  const { studentId } = await convertLead(ctx, { leadId, assignedMembershipId }, meta);
  return studentId;
}

export const FILES = {
  pdf: () => Buffer.from("%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n"),
  png: () => Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]),
  html: () => Buffer.from("<!doctype html><script>alert(1)</script>"),
};

/** Sends bytes to a signed upload URL exactly as a browser would (local storage route). */
export async function putToSignedUrl(upload: { url: string; headers: Record<string, string> }, body: Buffer) {
  const route = await import("@/app/api/storage/local/route");
  const req = new Request(new URL(upload.url, "http://localhost:3000"), { method: "PUT", headers: upload.headers, body: new Uint8Array(body) });
  return route.PUT(req);
}

/** Fetches a signed download URL through the local storage route. */
export async function getFromSignedUrl(url: string) {
  const route = await import("@/app/api/storage/local/route");
  return route.GET(new Request(new URL(url, "http://localhost:3000")));
}

/** Request → upload → complete, through the real services. */
export async function uploadDocument(
  ctx: Ctx,
  input: { studentId: string; type?: string; applicationId?: string | null; documentId?: string | null; checklistItemId?: string | null; expiryDate?: string | null; fileName?: string; contentType?: string; body?: Buffer },
) {
  const docs = await import("@/server/services/document.service");
  const { documentUploadRequestSchema } = await import("@/lib/validations/applications");
  const body = input.body ?? FILES.pdf();
  const req = await docs.requestDocumentUpload(
    ctx,
    documentUploadRequestSchema.parse({
      studentId: input.studentId,
      documentId: input.documentId ?? null,
      type: input.documentId ? null : (input.type ?? "ACADEMIC"),
      title: null,
      applicationId: input.applicationId ?? null,
      expiryDate: input.expiryDate ?? null,
      fileName: input.fileName ?? "certificate.pdf",
      contentType: input.contentType ?? "application/pdf",
      sizeBytes: body.length,
    }),
  );
  const put = await putToSignedUrl(req.upload, body);
  if (put.status !== 200) throw Object.assign(new Error(`upload failed: ${put.status}`), { code: `HTTP_${put.status}` });
  const done = await docs.completeDocumentUpload(ctx, { versionId: req.versionId, checklistItemId: input.checklistItemId ?? null }, meta);
  return { ...done, versionId: req.versionId };
}
