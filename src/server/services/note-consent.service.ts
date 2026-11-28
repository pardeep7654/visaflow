import "server-only";
import { AppError } from "@/lib/errors";
import type { RequestMeta } from "@/lib/security/request-meta";
import { requirePermission } from "@/lib/tenant-guards";
import { withTenant, type Tx } from "@/server/db/scoped";
import { listTimeline, recordActivity } from "@/server/services/activity.service";
import { recordAudit } from "@/server/services/audit.service";
import { loadScopedStudent } from "@/server/services/follow-up.service";
import { loadScopedLead } from "@/server/services/lead.service";
import type { TenantContext } from "@/server/services/tenant-resolver";
import type { ConsentSource, ConsentType } from "@/generated/prisma/enums";

type Parent = { leadId: string | null; studentId: string | null };

/** Loads the parent (scoped) and requires the matching update permission. */
async function loadParentForWrite(tx: Tx, ctx: TenantContext, parent: Parent) {
  if (parent.leadId) {
    requirePermission(ctx, "leads:update");
    const lead = await loadScopedLead(tx, ctx, parent.leadId);
    return { leadId: lead.id, studentId: null };
  }
  requirePermission(ctx, "students:update");
  const student = await loadScopedStudent(tx, ctx, parent.studentId!);
  return { leadId: null, studentId: student.id };
}

// -----------------------------------------------------------------------------
// Notes — internal; never edited or deleted (history is preserved). Pin only.
// -----------------------------------------------------------------------------

export async function addNote(ctx: TenantContext, input: Parent & { body: string }) {
  return withTenant(ctx.agencyId, async (tx) => {
    const parent = await loadParentForWrite(tx, ctx, input);
    const note = await tx.note.create({ data: { agencyId: ctx.agencyId, ...parent, body: input.body, authorUserId: ctx.userId }, select: { id: true } });
    // The note body is NOT copied into the activity log.
    await recordActivity(tx, { agencyId: ctx.agencyId, ...parent, type: "NOTE_ADDED", actorUserId: ctx.userId, data: { noteId: note.id } });
    return note;
  });
}

export async function setNotePinned(ctx: TenantContext, noteId: string, pinned: boolean) {
  await withTenant(ctx.agencyId, async (tx) => {
    const note = await tx.note.findFirst({ where: { id: noteId, agencyId: ctx.agencyId } });
    if (!note) throw new AppError("Note not found.", "NOT_FOUND");
    await loadParentForWrite(tx, ctx, { leadId: note.leadId, studentId: note.studentId });
    await tx.note.update({ where: { id: note.id }, data: { pinned } });
  });
}

export async function listNotes(ctx: TenantContext, target: { leadId?: string; studentId?: string; originLeadId?: string | null }) {
  return withTenant(ctx.agencyId, async (tx) => {
    if (target.leadId) await loadScopedLead(tx, ctx, target.leadId, { includeArchived: true });
    if (target.studentId) await loadScopedStudent(tx, ctx, target.studentId);
    return tx.note.findMany({
      where: {
        agencyId: ctx.agencyId,
        OR: [
          ...(target.leadId ? [{ leadId: target.leadId }] : []),
          ...(target.studentId ? [{ studentId: target.studentId }] : []),
          // A student also shows the notes written on its original lead.
          ...(target.originLeadId ? [{ leadId: target.originLeadId }] : []),
        ],
      },
      orderBy: [{ pinned: "desc" }, { createdAt: "desc" }],
      select: { id: true, body: true, pinned: true, createdAt: true, leadId: true, studentId: true, author: { select: { name: true } } },
    });
  });
}

export type NoteRow = Awaited<ReturnType<typeof listNotes>>[number];

// -----------------------------------------------------------------------------
// Consent — never deleted; withdrawal is recorded on the same record.
// -----------------------------------------------------------------------------

export async function recordConsent(ctx: TenantContext, input: Parent & { type: ConsentType; source: ConsentSource; notes: string | null }) {
  return withTenant(ctx.agencyId, async (tx) => {
    const parent = await loadParentForWrite(tx, ctx, input);
    const existing = await tx.consentRecord.findFirst({ where: { agencyId: ctx.agencyId, ...parent, type: input.type, status: "GRANTED" } });
    if (existing) throw new AppError("This consent is already recorded as granted.", "ALREADY_GRANTED", { type: "Already granted" });
    const consent = await tx.consentRecord.create({
      data: { agencyId: ctx.agencyId, ...parent, type: input.type, source: input.source, notes: input.notes, grantedAt: new Date(), recordedByUserId: ctx.userId },
      select: { id: true },
    });
    await recordActivity(tx, { agencyId: ctx.agencyId, ...parent, type: "CONSENT_GRANTED", actorUserId: ctx.userId, data: { consentType: input.type, source: input.source } });
    return consent;
  });
}

export async function withdrawConsent(ctx: TenantContext, input: { consentId: string; notes: string | null }, meta: RequestMeta) {
  await withTenant(ctx.agencyId, async (tx) => {
    const consent = await tx.consentRecord.findFirst({ where: { id: input.consentId, agencyId: ctx.agencyId } });
    if (!consent) throw new AppError("Consent record not found.", "NOT_FOUND");
    const parent = await loadParentForWrite(tx, ctx, { leadId: consent.leadId, studentId: consent.studentId });
    const { count } = await tx.consentRecord.updateMany({
      where: { id: consent.id, status: "GRANTED" },
      data: {
        status: "WITHDRAWN",
        withdrawnAt: new Date(),
        withdrawnByUserId: ctx.userId,
        notes: input.notes ? [consent.notes, `Withdrawn: ${input.notes}`].filter(Boolean).join("\n") : consent.notes,
      },
    });
    if (count !== 1) throw new AppError("This consent is already withdrawn.", "ALREADY_WITHDRAWN");
    await recordActivity(tx, { agencyId: ctx.agencyId, ...parent, type: "CONSENT_WITHDRAWN", actorUserId: ctx.userId, data: { consentType: consent.type } });
    await recordAudit(
      { action: "consent.withdrawn", entityType: "ConsentRecord", entityId: consent.id, agencyId: ctx.agencyId, actorUserId: ctx.userId, metadata: { consentType: consent.type }, ...meta },
      tx,
    );
  });
}

export async function listConsents(ctx: TenantContext, target: { leadId?: string; studentId?: string }) {
  return withTenant(ctx.agencyId, async (tx) => {
    if (target.leadId) await loadScopedLead(tx, ctx, target.leadId, { includeArchived: true });
    if (target.studentId) await loadScopedStudent(tx, ctx, target.studentId);
    return tx.consentRecord.findMany({
      where: { agencyId: ctx.agencyId, ...(target.leadId ? { leadId: target.leadId } : { studentId: target.studentId }) },
      orderBy: [{ status: "asc" }, { grantedAt: "desc" }],
      select: {
        id: true,
        type: true,
        status: true,
        source: true,
        grantedAt: true,
        withdrawnAt: true,
        notes: true,
        copiedFromId: true,
        recordedBy: { select: { name: true } },
        withdrawnBy: { select: { name: true } },
      },
    });
  });
}

export type ConsentRow = Awaited<ReturnType<typeof listConsents>>[number];

/** Timeline of a lead, or a student plus its original lead. */
export async function getTimeline(ctx: TenantContext, target: { leadId?: string; studentId?: string }) {
  return withTenant(ctx.agencyId, async (tx) => {
    if (target.leadId) {
      await loadScopedLead(tx, ctx, target.leadId, { includeArchived: true });
      return listTimeline(tx, ctx.agencyId, { leadId: target.leadId });
    }
    const student = await loadScopedStudent(tx, ctx, target.studentId!);
    return listTimeline(tx, ctx.agencyId, { studentId: student.id, originLeadId: student.leadId });
  });
}
