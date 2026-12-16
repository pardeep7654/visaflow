import "server-only";
import { enqueueAutomation } from "@/server/automation/enqueue";
import { actorName, notifyMembers } from "@/server/notifications/notify";
import { AppError, ForbiddenError } from "@/lib/errors";
import { LEAD_STATUS_LABELS, LEAD_STATUSES, PAGE_SIZE, canTransition } from "@/lib/leads/constants";
import { resolvePermissions, type Permission } from "@/lib/permissions";
import { normalizeEmail, normalizePhone } from "@/lib/phone";
import type { RequestMeta } from "@/lib/security/request-meta";
import { can, canSeeLead, canSeeStudent, inBranchScope, leadScopeWhere, requirePermission } from "@/lib/tenant-guards";
import type { LeadData, LeadFilters } from "@/lib/validations/leads";
import { withTenant, type Tx } from "@/server/db/scoped";
import { recordActivity } from "@/server/services/activity.service";
import { recordAudit } from "@/server/services/audit.service";
import type { TenantContext } from "@/server/services/tenant-resolver";
import type { LeadStatus, MembershipRole } from "@/generated/prisma/enums";
import type { Prisma } from "@/generated/prisma/client";

const notFound = () => new AppError("Lead not found.", "NOT_FOUND");

// -----------------------------------------------------------------------------
// Shared helpers
// -----------------------------------------------------------------------------

/** Loads a lead the member may see (other agencies / branches / owners look identical: not found). */
export async function loadScopedLead(tx: Tx, ctx: TenantContext, leadId: string, opts: { includeArchived?: boolean } = {}) {
  const lead = await tx.lead.findFirst({
    where: { id: leadId, ...leadScopeWhere(ctx), ...(opts.includeArchived ? {} : { archivedAt: null }) },
  });
  if (!lead) throw notFound();
  return lead;
}

export async function rolePolicies(tx: Tx, agencyId: string) {
  const rows = await tx.agencyRolePolicy.findMany({ where: { agencyId }, select: { role: true, permissions: true } });
  const map = new Map(rows.map((r) => [r.role, r.permissions]));
  return (role: MembershipRole) => resolvePermissions(role, map.get(role) ?? null);
}

/** Members who may be assigned leads of `branchId`: active, can read leads, and work in that branch (or agency-wide). */
export async function listAssignableMembers(tx: Tx, agencyId: string, branchId: string) {
  return listBranchMembersWith(tx, agencyId, branchId, "leads:read");
}

/** Active members holding `permission` who work in `branchId` (or agency-wide). */
export async function listBranchMembersWith(tx: Tx, agencyId: string, branchId: string, permission: Permission) {
  const perms = await rolePolicies(tx, agencyId);
  const members = await tx.membership.findMany({
    where: { agencyId, status: "ACTIVE" },
    select: { id: true, role: true, branchId: true, user: { select: { name: true } } },
    orderBy: { createdAt: "asc" },
  });
  return members
    .filter((m) => {
      const p = perms(m.role);
      return p.has(permission) && (m.branchId === branchId || p.has("branches:all"));
    })
    .map((m) => ({ id: m.id, name: m.user.name, role: m.role }));
}

async function assertAssignable(tx: Tx, agencyId: string, membershipId: string, branchId: string) {
  const eligible = await listAssignableMembers(tx, agencyId, branchId);
  if (!eligible.some((m) => m.id === membershipId)) {
    throw new AppError("That team member can't be assigned leads in this branch.", "INVALID_ASSIGNEE", {
      assignedMembershipId: "Choose a counsellor who works in this branch",
    });
  }
}

/** Resolves the branch for a new lead: own branch for branch-restricted members. */
async function resolveBranch(tx: Tx, ctx: TenantContext, requested: string | null) {
  let branchId = requested ?? ctx.branchId;
  if (!branchId && ctx.branchScope.all) {
    const ho = await tx.branch.findFirst({ where: { agencyId: ctx.agencyId, isHeadOffice: true, deletedAt: null }, select: { id: true } });
    branchId = ho?.id ?? null;
  }
  if (!branchId) throw new AppError("Select a branch.", "BRANCH_REQUIRED", { branchId: "Select a branch" });
  const branch = await tx.branch.findFirst({ where: { id: branchId, agencyId: ctx.agencyId, deletedAt: null }, select: { id: true, isActive: true } });
  if (!branch || !inBranchScope(ctx, branch.id)) throw new AppError("Branch not found.", "NOT_FOUND", { branchId: "Select a valid branch" });
  if (!branch.isActive) throw new AppError("That branch is inactive.", "BRANCH_INACTIVE", { branchId: "This branch is inactive" });
  return branch.id;
}

async function syncNextFollowUp(tx: Tx, leadId: string) {
  const next = await tx.followUp.findFirst({
    where: { leadId, status: "PENDING" },
    orderBy: { scheduledAt: "asc" },
    select: { scheduledAt: true },
  });
  await tx.lead.update({ where: { id: leadId }, data: { nextFollowUpAt: next?.scheduledAt ?? null } });
}
export { syncNextFollowUp };

// -----------------------------------------------------------------------------
// Duplicate detection (warning with intentional override — never a hard block)
// -----------------------------------------------------------------------------

export type DuplicateMatch =
  | { kind: "lead" | "student"; visible: true; id: string; name: string; status: string; branch: string; matchedOn: ("phone" | "email")[] }
  | { kind: "lead" | "student"; visible: false; matchedOn: ("phone" | "email")[] };

/**
 * Finds leads/students in the agency with the same E.164 phone (primary or
 * alternate) or the same normalised email. Matches the member cannot access
 * are returned WITHOUT any identifying detail.
 */
export async function findDuplicates(
  tx: Tx,
  ctx: TenantContext,
  input: { phones: string[]; email: string | null; excludeLeadId?: string },
): Promise<DuplicateMatch[]> {
  const phones = [...new Set(input.phones)];
  if (phones.length === 0 && !input.email) return [];
  const contactOr = (fields: { phone: string[]; email: string }) => [
    ...fields.phone.flatMap((f) => (phones.length ? [{ [f]: { in: phones } }] : [])),
    ...(input.email ? [{ [fields.email]: input.email }] : []),
  ];

  const [leads, students] = [
    await tx.lead.findMany({
      where: {
        agencyId: ctx.agencyId,
        archivedAt: null,
        ...(input.excludeLeadId ? { id: { not: input.excludeLeadId } } : {}),
        OR: contactOr({ phone: ["phoneE164", "altPhoneE164"], email: "email" }) as Prisma.LeadWhereInput[],
      },
      select: { id: true, fullName: true, status: true, branchId: true, assignedMembershipId: true, phoneE164: true, altPhoneE164: true, email: true, branch: { select: { name: true } } },
      take: 20,
    }),
    await tx.student.findMany({
      where: {
        agencyId: ctx.agencyId,
        ...(input.excludeLeadId ? { OR: [{ leadId: null }, { leadId: { not: input.excludeLeadId } }] } : {}),
        AND: [{ OR: contactOr({ phone: ["phoneE164"], email: "email" }) as Prisma.StudentWhereInput[] }],
      },
      select: { id: true, fullName: true, status: true, branchId: true, assignedMembershipId: true, phoneE164: true, email: true, branch: { select: { name: true } } },
      take: 20,
    }),
  ];

  const matchedOn = (r: { phoneE164: string | null; altPhoneE164?: string | null; email: string | null }) => {
    const on: ("phone" | "email")[] = [];
    if ((r.phoneE164 && phones.includes(r.phoneE164)) || (r.altPhoneE164 && phones.includes(r.altPhoneE164))) on.push("phone");
    if (input.email && r.email === input.email) on.push("email");
    return on;
  };

  return [
    ...leads.map((l): DuplicateMatch =>
      canSeeLead(ctx, l)
        ? { kind: "lead", visible: true, id: l.id, name: l.fullName, status: LEAD_STATUS_LABELS[l.status], branch: l.branch.name, matchedOn: matchedOn(l) }
        : { kind: "lead", visible: false, matchedOn: matchedOn(l) },
    ),
    ...students.map((s): DuplicateMatch =>
      canSeeStudent(ctx, s)
        ? { kind: "student", visible: true, id: s.id, name: s.fullName, status: s.status, branch: s.branch.name, matchedOn: matchedOn(s) }
        : { kind: "student", visible: false, matchedOn: matchedOn(s) },
    ),
  ];
}

function contactFields(data: Pick<LeadData, "phone" | "phoneCountry" | "altPhone" | "email">) {
  const phone = normalizePhone(data.phone, data.phoneCountry);
  const alt = normalizePhone(data.altPhone, data.phoneCountry);
  return {
    phone: data.phone,
    phoneCountry: data.phoneCountry,
    phoneE164: phone?.e164 ?? null,
    altPhone: data.altPhone,
    altPhoneE164: alt?.e164 ?? null,
    email: normalizeEmail(data.email),
  };
}

// -----------------------------------------------------------------------------
// Create / update
// -----------------------------------------------------------------------------

export type CreateLeadResult = { status: "created"; leadId: string } | { status: "duplicates"; matches: DuplicateMatch[] };

export async function createLead(ctx: TenantContext, data: LeadData, meta: RequestMeta): Promise<CreateLeadResult> {
  requirePermission(ctx, "leads:create");
  return withTenant(ctx.agencyId, async (tx) => {
    const branchId = await resolveBranch(tx, ctx, data.branchId);
    const contact = contactFields(data);

    if (!data.acknowledgeDuplicates) {
      const matches = await findDuplicates(tx, ctx, { phones: [contact.phoneE164, contact.altPhoneE164].filter((p): p is string => !!p), email: contact.email });
      if (matches.length) return { status: "duplicates", matches };
    }

    if (data.sourceId) {
      const source = await tx.leadSource.findFirst({ where: { id: data.sourceId, agencyId: ctx.agencyId, isActive: true } });
      if (!source) throw new AppError("Lead source not found.", "NOT_FOUND", { sourceId: "Select a valid source" });
    }

    // Assignment: explicit choice needs leads:assign. A creator who can only see
    // their OWN leads keeps the lead (otherwise they could not see what they
    // created). Everyone else creates unassigned leads (approved rule).
    let assignee: string | null = null;
    if (data.assignedMembershipId) {
      if (!can(ctx, "leads:assign")) throw new ForbiddenError("You can't assign leads.");
      await assertAssignable(tx, ctx.agencyId, data.assignedMembershipId, branchId);
      assignee = data.assignedMembershipId;
    } else if (!can(ctx, "leads:read_all")) {
      assignee = ctx.membershipId;
    }

    const lead = await tx.lead.create({
      data: {
        agencyId: ctx.agencyId,
        branchId,
        sourceId: data.sourceId,
        assignedMembershipId: assignee,
        createdByUserId: ctx.userId,
        fullName: data.fullName,
        ...contact,
        city: data.city,
        state: data.state,
        countryOfInterest: data.countryOfInterest,
        preferredDestination: data.preferredDestination,
        visaType: data.visaType,
        interestedCourse: data.interestedCourse,
        educationLevel: data.educationLevel,
        priority: data.priority,
        budget: data.budget,
        intake: data.intake,
      },
      select: { id: true },
    });

    await tx.leadStatusChange.create({ data: { agencyId: ctx.agencyId, leadId: lead.id, fromStatus: null, toStatus: "NEW", changedByUserId: ctx.userId } });
    if (assignee) {
      await tx.leadAssignment.create({
        data: { agencyId: ctx.agencyId, leadId: lead.id, toMembershipId: assignee, toBranchId: branchId, assignedByUserId: ctx.userId, reason: "Assigned at creation" },
      });
    }
    await recordActivity(tx, {
      agencyId: ctx.agencyId,
      leadId: lead.id,
      type: "LEAD_CREATED",
      actorUserId: ctx.userId,
      data: { duplicatesAcknowledged: data.acknowledgeDuplicates, assigned: !!assignee },
    });
    await enqueueAutomation(tx, {
      agencyId: ctx.agencyId,
      trigger: "LEAD_CREATED",
      eventKey: `lead-created:${lead.id}`,
      leadId: lead.id,
      facts: { branchId, sourceId: data.sourceId, visaType: data.visaType, country: data.countryOfInterest },
    });
    void meta;
    return { status: "created", leadId: lead.id };
  });
}

export type UpdateLeadResult = { status: "updated" } | { status: "duplicates"; matches: DuplicateMatch[] };

/** Edits lead details. Status, branch and assignment have their own operations. */
export async function updateLead(ctx: TenantContext, leadId: string, data: LeadData, meta: RequestMeta): Promise<UpdateLeadResult> {
  requirePermission(ctx, "leads:update");
  return withTenant(ctx.agencyId, async (tx) => {
    const lead = await loadScopedLead(tx, ctx, leadId);
    if (lead.status === "CONVERTED") throw new AppError("Converted leads are read-only. Edit the student profile instead.", "READ_ONLY");
    const contact = contactFields(data);

    const contactChanged = contact.phoneE164 !== lead.phoneE164 || contact.altPhoneE164 !== lead.altPhoneE164 || contact.email !== lead.email;
    if (contactChanged && !data.acknowledgeDuplicates) {
      const matches = await findDuplicates(tx, ctx, {
        phones: [contact.phoneE164, contact.altPhoneE164].filter((p): p is string => !!p),
        email: contact.email,
        excludeLeadId: lead.id,
      });
      if (matches.length) return { status: "duplicates", matches };
    }
    if (data.sourceId && data.sourceId !== lead.sourceId) {
      const source = await tx.leadSource.findFirst({ where: { id: data.sourceId, agencyId: ctx.agencyId, isActive: true } });
      if (!source) throw new AppError("Lead source not found.", "NOT_FOUND", { sourceId: "Select a valid source" });
    }

    const next = {
      fullName: data.fullName,
      ...contact,
      city: data.city,
      state: data.state,
      countryOfInterest: data.countryOfInterest,
      preferredDestination: data.preferredDestination,
      visaType: data.visaType,
      interestedCourse: data.interestedCourse,
      educationLevel: data.educationLevel,
      sourceId: data.sourceId,
      priority: data.priority,
      budget: data.budget,
      intake: data.intake,
    };
    const changed = (Object.keys(next) as (keyof typeof next)[]).filter((k) => {
      const before = lead[k as keyof typeof lead];
      const after = next[k];
      return String(before ?? "") !== String(after ?? "");
    });
    if (changed.length === 0) return { status: "updated" };

    await tx.lead.update({ where: { id: lead.id }, data: next });
    // Field NAMES only — never values (may contain personal data).
    await recordActivity(tx, { agencyId: ctx.agencyId, leadId: lead.id, type: "LEAD_UPDATED", actorUserId: ctx.userId, data: { fields: changed } });
    void meta;
    return { status: "updated" };
  });
}

// -----------------------------------------------------------------------------
// Pipeline status
// -----------------------------------------------------------------------------

export async function changeLeadStatus(ctx: TenantContext, input: { leadId: string; toStatus: LeadStatus; reason: string | null }) {
  requirePermission(ctx, "leads:update");
  if (input.toStatus === "CONVERTED") {
    throw new AppError("Use “Convert to student” to convert a lead.", "USE_CONVERSION");
  }
  await withTenant(ctx.agencyId, async (tx) => {
    const lead = await loadScopedLead(tx, ctx, input.leadId);
    if (lead.status === input.toStatus) return;
    if (!canTransition(lead.status, input.toStatus)) {
      throw new AppError(
        `A lead can't move from ${LEAD_STATUS_LABELS[lead.status]} to ${LEAD_STATUS_LABELS[input.toStatus]}.`,
        "INVALID_TRANSITION",
      );
    }
    // Optimistic concurrency: only succeeds if nobody changed the status meanwhile.
    const { count } = await tx.lead.updateMany({
      where: { id: lead.id, status: lead.status },
      data: { status: input.toStatus, lostReason: input.toStatus === "LOST" ? input.reason : null },
    });
    if (count !== 1) throw new AppError("This lead was just updated by someone else. Refresh and try again.", "CONFLICT");
    const change = await tx.leadStatusChange.create({
      data: { agencyId: ctx.agencyId, leadId: lead.id, fromStatus: lead.status, toStatus: input.toStatus, reason: input.reason, changedByUserId: ctx.userId },
      select: { id: true },
    });
    await enqueueAutomation(tx, {
      agencyId: ctx.agencyId,
      trigger: "LEAD_STATUS_CHANGED",
      eventKey: `lead-status:${lead.id}:${change.id}`,
      leadId: lead.id,
      facts: { statusTo: input.toStatus, branchId: lead.branchId, sourceId: lead.sourceId, visaType: lead.visaType, country: lead.countryOfInterest },
    });
    await recordActivity(tx, {
      agencyId: ctx.agencyId,
      leadId: lead.id,
      type: "LEAD_STATUS_CHANGED",
      actorUserId: ctx.userId,
      data: { from: lead.status, to: input.toStatus, ...(input.reason ? { reason: input.reason } : {}) },
    });
  });
}

// -----------------------------------------------------------------------------
// Assignment
// -----------------------------------------------------------------------------

export async function assignLead(
  ctx: TenantContext,
  input: { leadId: string; membershipId: string | null; branchId: string | null; reason: string | null },
  meta: RequestMeta,
) {
  requirePermission(ctx, "leads:assign");
  await withTenant(ctx.agencyId, async (tx) => {
    const lead = await loadScopedLead(tx, ctx, input.leadId);
    if (lead.status === "CONVERTED") throw new AppError("Converted leads can't be reassigned. Reassign the student instead.", "READ_ONLY");

    let targetBranch = lead.branchId;
    if (input.branchId && input.branchId !== lead.branchId) {
      // Moving between branches is an agency-wide action.
      if (!ctx.branchScope.all) throw new ForbiddenError("Only agency-wide staff can move leads between branches.");
      const branch = await tx.branch.findFirst({ where: { id: input.branchId, agencyId: ctx.agencyId, deletedAt: null, isActive: true } });
      if (!branch) throw new AppError("Branch not found.", "NOT_FOUND", { branchId: "Select an active branch" });
      targetBranch = branch.id;
    }

    let targetAssignee = input.membershipId;
    if (targetAssignee) {
      await assertAssignable(tx, ctx.agencyId, targetAssignee, targetBranch);
    } else if (input.membershipId === null && targetBranch !== lead.branchId && lead.assignedMembershipId) {
      // Branch move without a new assignee: keep the counsellor only if still eligible.
      const eligible = await listAssignableMembers(tx, ctx.agencyId, targetBranch);
      targetAssignee = eligible.some((m) => m.id === lead.assignedMembershipId) ? lead.assignedMembershipId : null;
    }

    if (targetAssignee === lead.assignedMembershipId && targetBranch === lead.branchId) return;

    await tx.lead.update({ where: { id: lead.id }, data: { assignedMembershipId: targetAssignee, branchId: targetBranch } });
    // Pending follow-ups move with the lead.
    await tx.followUp.updateMany({
      where: { leadId: lead.id, status: "PENDING" },
      data: { branchId: targetBranch, assignedMembershipId: targetAssignee },
    });
    await tx.leadAssignment.create({
      data: {
        agencyId: ctx.agencyId,
        leadId: lead.id,
        fromMembershipId: lead.assignedMembershipId,
        toMembershipId: targetAssignee,
        fromBranchId: lead.branchId,
        toBranchId: targetBranch,
        reason: input.reason,
        assignedByUserId: ctx.userId,
      },
    });
    const data = { fromMembershipId: lead.assignedMembershipId, toMembershipId: targetAssignee, fromBranchId: lead.branchId, toBranchId: targetBranch };
    await recordActivity(tx, { agencyId: ctx.agencyId, leadId: lead.id, type: "LEAD_ASSIGNED", actorUserId: ctx.userId, data });
    await recordAudit({ action: "lead.assigned", entityType: "Lead", entityId: lead.id, agencyId: ctx.agencyId, actorUserId: ctx.userId, metadata: data, ...meta }, tx);
    if (targetAssignee && targetAssignee !== lead.assignedMembershipId) {
      await notifyMembers(tx, { agencyId: ctx.agencyId, type: "lead.assigned", membershipIds: [targetAssignee], excludeMembershipId: ctx.membershipId, payload: { leadId: lead.id, name: lead.fullName, assignedBy: await actorName(tx, ctx.userId) }, dedupeKey: `lead-assigned:${lead.id}:${targetAssignee}:${Date.now()}` });
    }
  });
}

// -----------------------------------------------------------------------------
// Archive (safe delete) / restore
// -----------------------------------------------------------------------------

export async function setLeadArchived(ctx: TenantContext, leadId: string, archived: boolean, meta: RequestMeta) {
  requirePermission(ctx, "leads:delete");
  await withTenant(ctx.agencyId, async (tx) => {
    const lead = await loadScopedLead(tx, ctx, leadId, { includeArchived: true });
    if (!!lead.archivedAt === archived) return;
    await tx.lead.update({
      where: { id: lead.id },
      data: archived ? { archivedAt: new Date(), archivedByUserId: ctx.userId } : { archivedAt: null, archivedByUserId: null },
    });
    await recordActivity(tx, { agencyId: ctx.agencyId, leadId: lead.id, type: archived ? "LEAD_ARCHIVED" : "LEAD_RESTORED", actorUserId: ctx.userId });
    await recordAudit(
      { action: archived ? "lead.archived" : "lead.restored", entityType: "Lead", entityId: lead.id, agencyId: ctx.agencyId, actorUserId: ctx.userId, ...meta },
      tx,
    );
  });
}

// -----------------------------------------------------------------------------
// Reads
// -----------------------------------------------------------------------------

/**
 * Scope and user filters are SEPARATE clauses combined with AND, so a filter
 * (e.g. ?branchId=…) can only narrow the member's scope, never replace it.
 */
function filterWhere(ctx: TenantContext, f: LeadFilters): Prisma.LeadWhereInput {
  const scope = leadScopeWhere(ctx) as Prisma.LeadWhereInput;
  const where: Prisma.LeadWhereInput = {};
  where.archivedAt = f.archived === "1" && can(ctx, "leads:delete") ? { not: null } : null;
  if (f.status) where.status = f.status;
  if (f.priority) where.priority = f.priority;
  if (f.sourceId) where.sourceId = f.sourceId;
  if (f.branchId) where.branchId = f.branchId;
  if (f.assignee === "me") where.assignedMembershipId = ctx.membershipId;
  else if (f.assignee === "unassigned") where.assignedMembershipId = null;
  else if (f.assignee) where.assignedMembershipId = f.assignee;
  if (f.from || f.to) {
    where.createdAt = {
      ...(f.from ? { gte: new Date(`${f.from}T00:00:00+05:30`) } : {}),
      ...(f.to ? { lte: new Date(`${f.to}T23:59:59.999+05:30`) } : {}),
    };
  }
  if (f.q) {
    const digits = f.q.replace(/\D/g, "");
    where.OR = [
      { fullName: { contains: f.q, mode: "insensitive" } },
      { email: { contains: f.q.toLowerCase() } },
      ...(digits.length >= 4 ? [{ phoneE164: { contains: digits } }, { altPhoneE164: { contains: digits } }] : []),
    ];
  }
  return { AND: [scope, where] };
}

const listSelect = {
  id: true,
  fullName: true,
  email: true,
  phone: true,
  status: true,
  priority: true,
  countryOfInterest: true,
  interestedCourse: true,
  intake: true,
  nextFollowUpAt: true,
  createdAt: true,
  updatedAt: true,
  archivedAt: true,
  source: { select: { name: true } },
  branch: { select: { id: true, name: true } },
  assignee: { select: { id: true, user: { select: { name: true } } } },
} satisfies Prisma.LeadSelect;

export async function listLeads(ctx: TenantContext, filters: LeadFilters) {
  const page = filters.page ?? 1;
  return withTenant(ctx.agencyId, async (tx) => {
    const where = filterWhere(ctx, filters);
    const total = await tx.lead.count({ where });
    const rows = await tx.lead.findMany({ where, select: listSelect, orderBy: { createdAt: "desc" }, skip: (page - 1) * PAGE_SIZE, take: PAGE_SIZE });
    return { rows, total, page, pageCount: Math.max(1, Math.ceil(total / PAGE_SIZE)) };
  });
}

export type LeadListRow = Awaited<ReturnType<typeof listLeads>>["rows"][number];

const BOARD_LIMIT = 50;

/** Kanban board: counts per status plus the most recently updated leads in each column. */
export async function getPipeline(ctx: TenantContext, filters: LeadFilters) {
  return withTenant(ctx.agencyId, async (tx) => {
    const base = filterWhere(ctx, { ...filters, status: undefined, archived: undefined });
    const counts = await tx.lead.groupBy({ by: ["status"], where: base, _count: { _all: true } });
    const columns = [];
    for (const status of LEAD_STATUSES) {
      const leads = await tx.lead.findMany({ where: { ...base, status }, select: listSelect, orderBy: { updatedAt: "desc" }, take: BOARD_LIMIT });
      columns.push({ status, total: counts.find((c) => c.status === status)?._count._all ?? 0, leads });
    }
    return columns;
  });
}

export async function getLeadStats(ctx: TenantContext) {
  return withTenant(ctx.agencyId, async (tx) => {
    const scope = { ...(leadScopeWhere(ctx) as Prisma.LeadWhereInput), archivedAt: null };
    const byStatus = await tx.lead.groupBy({ by: ["status"], where: scope, _count: { _all: true } });
    const monthStart = new Date();
    monthStart.setDate(1);
    monthStart.setHours(0, 0, 0, 0);
    const newThisMonth = await tx.lead.count({ where: { ...scope, createdAt: { gte: monthStart } } });
    const overdueFollowUps = await tx.followUp.count({
      where: { agencyId: ctx.agencyId, status: "PENDING", scheduledAt: { lt: new Date() }, lead: scope },
    });
    const bySource = await tx.lead.groupBy({ by: ["sourceId"], where: scope, _count: { _all: true } });
    const sources = await tx.leadSource.findMany({ where: { agencyId: ctx.agencyId }, select: { id: true, name: true } });
    const total = byStatus.reduce((n, r) => n + r._count._all, 0);
    const converted = byStatus.find((r) => r.status === "CONVERTED")?._count._all ?? 0;
    return {
      total,
      newThisMonth,
      overdueFollowUps,
      conversionRate: total ? Math.round((converted / total) * 1000) / 10 : 0,
      byStatus: LEAD_STATUSES.map((s) => ({ status: s, count: byStatus.find((r) => r.status === s)?._count._all ?? 0 })),
      topSources: bySource
        .map((r) => ({ name: sources.find((s) => s.id === r.sourceId)?.name ?? "No source", count: r._count._all }))
        .sort((a, b) => b.count - a.count)
        .slice(0, 6),
    };
  });
}

export async function getLeadDetail(ctx: TenantContext, leadId: string) {
  return withTenant(ctx.agencyId, async (tx) => {
    await loadScopedLead(tx, ctx, leadId, { includeArchived: true });
    const lead = await tx.lead.findUniqueOrThrow({
      where: { id: leadId },
      include: {
        source: { select: { id: true, name: true } },
        branch: { select: { id: true, name: true } },
        assignee: { select: { id: true, user: { select: { name: true } } } },
        createdBy: { select: { name: true } },
        student: { select: { id: true, referenceNo: true } },
      },
    });
    const assignable = await listAssignableMembers(tx, ctx.agencyId, lead.branchId);
    return { lead, assignable };
  });
}

/** Branches & counsellors offered in lead forms/filters, within the member's scope. */
export async function getLeadFormOptions(ctx: TenantContext) {
  return withTenant(ctx.agencyId, async (tx) => {
    const branches = await tx.branch.findMany({
      where: { agencyId: ctx.agencyId, deletedAt: null, isActive: true, ...(ctx.branchScope.all ? {} : { id: ctx.branchScope.branchId ?? "00000000-0000-0000-0000-000000000000" }) },
      orderBy: [{ isHeadOffice: "desc" }, { name: "asc" }],
      select: { id: true, name: true },
    });
    const sources = await tx.leadSource.findMany({ where: { agencyId: ctx.agencyId, isActive: true }, orderBy: [{ sortOrder: "asc" }, { name: "asc" }], select: { id: true, name: true } });
    const counsellors: { id: string; name: string; branchIds: string[] | "all" }[] = [];
    const perms = await rolePolicies(tx, ctx.agencyId);
    const members = await tx.membership.findMany({ where: { agencyId: ctx.agencyId, status: "ACTIVE" }, select: { id: true, role: true, branchId: true, user: { select: { name: true } } } });
    for (const m of members) {
      const p = perms(m.role);
      if (!p.has("leads:read")) continue;
      const inScope = ctx.branchScope.all || p.has("branches:all") || m.branchId === ctx.branchScope.branchId;
      if (inScope) counsellors.push({ id: m.id, name: m.user.name, branchIds: p.has("branches:all") ? "all" : m.branchId ? [m.branchId] : [] });
    }
    return { branches, sources, counsellors };
  });
}

/** Status-change and assignment history for the lead overview. */
export async function getLeadHistory(ctx: TenantContext, leadId: string) {
  return withTenant(ctx.agencyId, async (tx) => {
    await loadScopedLead(tx, ctx, leadId, { includeArchived: true });
    const statusChanges = await tx.leadStatusChange.findMany({
      where: { agencyId: ctx.agencyId, leadId },
      orderBy: { createdAt: "desc" },
      select: { id: true, fromStatus: true, toStatus: true, reason: true, createdAt: true, changedBy: { select: { name: true } } },
    });
    const assignments = await tx.leadAssignment.findMany({
      where: { agencyId: ctx.agencyId, leadId },
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        reason: true,
        createdAt: true,
        assignedBy: { select: { name: true } },
        fromMembership: { select: { user: { select: { name: true } } } },
        toMembership: { select: { user: { select: { name: true } } } },
        fromBranch: { select: { name: true } },
        toBranch: { select: { name: true } },
      },
    });
    return { statusChanges, assignments };
  });
}

/** membershipId → name, including former members (timeline history). Requires any lead/student read access. */
export async function getMembershipNames(ctx: TenantContext): Promise<Map<string, string>> {
  if (!can(ctx, "leads:read") && !can(ctx, "students:read")) throw new ForbiddenError();
  const rows = await withTenant(ctx.agencyId, (tx) =>
    tx.membership.findMany({ where: { agencyId: ctx.agencyId }, select: { id: true, user: { select: { name: true } } } }),
  );
  return new Map(rows.map((r) => [r.id, r.user.name]));
}
