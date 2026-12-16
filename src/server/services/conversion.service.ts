import "server-only";
import { enqueueAutomation } from "@/server/automation/enqueue";
import { notifyClient } from "@/server/notifications/notify";
import { AppError } from "@/lib/errors";
import { isUniqueViolation } from "@/lib/db-errors";
import { CONVERTIBLE_STATUSES, LEAD_STATUS_LABELS } from "@/lib/leads/constants";
import type { RequestMeta } from "@/lib/security/request-meta";
import { requirePermission } from "@/lib/tenant-guards";
import { withTenant } from "@/server/db/scoped";
import { recordActivity } from "@/server/services/activity.service";
import { recordAudit } from "@/server/services/audit.service";
import { listAssignableMembers, loadScopedLead } from "@/server/services/lead.service";
import { assertActiveClientCapacity } from "@/server/services/plan-limits.service";
import type { TenantContext } from "@/server/services/tenant-resolver";

/**
 * Converts a lead into a student, ATOMICALLY (one transaction):
 *  1. Locks the agency's subscription row and checks the active-client limit
 *     (only ACTIVE students count) — serialises concurrent conversions.
 *  2. Locks the lead row (SELECT … FOR UPDATE) and re-checks it is convertible
 *     and not already converted. A unique index on Student(agencyId, leadId)
 *     is the final guard against double conversion.
 *  3. Creates the student (lead kept intact), copies GRANTED consents, marks the
 *     lead CONVERTED, records status history, activity and audit entries.
 */
export async function convertLead(
  ctx: TenantContext,
  input: { leadId: string; assignedMembershipId: string | null },
  meta: RequestMeta,
): Promise<{ studentId: string; referenceNo: string }> {
  requirePermission(ctx, "leads:convert");
  try {
    return await withTenant(ctx.agencyId, async (tx) => {
      // Scope check first (other agencies / branches / owners → not found).
      await loadScopedLead(tx, ctx, input.leadId);

      // Lock order is always: subscription → lead (avoids deadlocks).
      await assertActiveClientCapacity(tx, ctx.agencyId);
      await tx.$queryRaw`SELECT id FROM "Lead" WHERE id = ${input.leadId}::uuid FOR UPDATE`;
      const lead = await tx.lead.findUniqueOrThrow({ where: { id: input.leadId }, include: { student: { select: { id: true } } } });

      if (lead.student || lead.status === "CONVERTED") throw new AppError("This lead has already been converted to a student.", "ALREADY_CONVERTED");
      if (!CONVERTIBLE_STATUSES.includes(lead.status)) {
        throw new AppError(`Only leads marked Interested can be converted (this one is ${LEAD_STATUS_LABELS[lead.status]}).`, "NOT_CONVERTIBLE");
      }

      // Responsible counsellor: chosen, else the lead's counsellor, else the converter.
      const eligible = await listAssignableMembers(tx, ctx.agencyId, lead.branchId);
      const isEligible = (id: string | null): id is string => !!id && eligible.some((m) => m.id === id);
      if (input.assignedMembershipId && !isEligible(input.assignedMembershipId)) {
        throw new AppError("That team member can't be assigned students in this branch.", "INVALID_ASSIGNEE", { assignedMembershipId: "Choose someone in this branch" });
      }
      const counsellor: string | null =
        [input.assignedMembershipId, lead.assignedMembershipId, ctx.membershipId].find((id) => isEligible(id ?? null)) ?? null;

      // Reference number: sequential per agency (safe — we hold the agency lock).
      const count = await tx.student.count({ where: { agencyId: ctx.agencyId } });
      const referenceNo = `STU-${String(count + 1).padStart(6, "0")}`;
      const now = new Date();

      const student = await tx.student.create({
        data: {
          agencyId: ctx.agencyId,
          branchId: lead.branchId,
          leadId: lead.id,
          referenceNo,
          assignedMembershipId: counsellor,
          fullName: lead.fullName,
          email: lead.email,
          phone: lead.phone,
          phoneCountry: lead.phoneCountry,
          phoneE164: lead.phoneE164,
          altPhone: lead.altPhone,
          city: lead.city,
          state: lead.state,
          preferredCountries: lead.countryOfInterest ? [lead.countryOfInterest] : [],
          preferredCourses: lead.interestedCourse,
          intake: lead.intake,
          visaType: lead.visaType,
          status: "ACTIVE",
          convertedAt: now,
          convertedByUserId: ctx.userId,
          convertedForMembershipId: counsellor,
        },
        select: { id: true, referenceNo: true },
      });

      // Copy GRANTED consents to the student; originals stay on the lead.
      const consents = await tx.consentRecord.findMany({ where: { agencyId: ctx.agencyId, leadId: lead.id, status: "GRANTED" } });
      for (const c of consents) {
        await tx.consentRecord.create({
          data: {
            agencyId: ctx.agencyId,
            studentId: student.id,
            type: c.type,
            status: "GRANTED",
            source: c.source,
            grantedAt: c.grantedAt,
            notes: c.notes,
            recordedByUserId: c.recordedByUserId,
            copiedFromId: c.id,
          },
        });
      }

      await tx.lead.update({ where: { id: lead.id }, data: { status: "CONVERTED", convertedAt: now, lostReason: null } });
      await tx.leadStatusChange.create({
        data: { agencyId: ctx.agencyId, leadId: lead.id, fromStatus: lead.status, toStatus: "CONVERTED", reason: `Converted to student ${referenceNo}`, changedByUserId: ctx.userId },
      });
      await recordActivity(tx, {
        agencyId: ctx.agencyId,
        leadId: lead.id,
        studentId: student.id,
        type: "LEAD_CONVERTED",
        actorUserId: ctx.userId,
        data: { referenceNo, counsellorMembershipId: counsellor, consentsCopied: consents.length },
      });
      await recordAudit(
        {
          action: "lead.converted",
          entityType: "Lead",
          entityId: lead.id,
          agencyId: ctx.agencyId,
          actorUserId: ctx.userId,
          metadata: { studentId: student.id, referenceNo, counsellorMembershipId: counsellor },
          ...meta,
        },
        tx,
      );
      await notifyClient(tx, { agencyId: ctx.agencyId, type: "client.welcome", target: { studentId: student.id }, payload: { studentId: student.id }, dedupeKey: `welcome:${student.id}` });
      await enqueueAutomation(tx, {
        agencyId: ctx.agencyId,
        trigger: "STUDENT_CREATED",
        eventKey: `student-created:${student.id}`,
        studentId: student.id,
        facts: { branchId: lead.branchId, sourceId: lead.sourceId, visaType: lead.visaType, country: lead.countryOfInterest },
      });
      return { studentId: student.id, referenceNo: student.referenceNo };
    });
  } catch (err) {
    if (isUniqueViolation(err)) throw new AppError("This lead has already been converted to a student.", "ALREADY_CONVERTED");
    throw err;
  }
}
