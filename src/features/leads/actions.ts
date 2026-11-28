"use server";

import {
  consentSchema,
  consentWithdrawSchema,
  followUpCompleteSchema,
  followUpSchema,
  leadAssignSchema,
  leadConvertSchema,
  leadIdSchema,
  leadSchema,
  leadSourceSchema,
  leadStatusChangeSchema,
  noteSchema,
  type ConsentInput,
  type FollowUpCompleteInput,
  type FollowUpInput,
  type LeadInput,
  type NoteInput,
} from "@/lib/validations/leads";
import { z } from "zod";
import { parseInput, runTenantAction } from "@/server/actions/tenant-action";
import { convertLead } from "@/server/services/conversion.service";
import { cancelFollowUp, completeFollowUp, scheduleFollowUp } from "@/server/services/follow-up.service";
import { createLeadSource, updateLeadSource } from "@/server/services/lead-source.service";
import { assignLead, changeLeadStatus, createLead, setLeadArchived, updateLead } from "@/server/services/lead.service";
import { addNote, recordConsent, setNotePinned, withdrawConsent } from "@/server/services/note-consent.service";

const id = z.uuid();

// Leads ----------------------------------------------------------------------

export async function createLeadAction(agencySlug: string, input: LeadInput) {
  return runTenantAction(agencySlug, "lead.create_failed", (ctx, meta) => createLead(ctx, parseInput(leadSchema, input), meta));
}

export async function updateLeadAction(agencySlug: string, leadId: string, input: LeadInput) {
  return runTenantAction(agencySlug, "lead.update_failed", (ctx, meta) =>
    updateLead(ctx, parseInput(leadIdSchema, leadId), parseInput(leadSchema, input), meta),
  );
}

export async function changeLeadStatusAction(agencySlug: string, input: { leadId: string; toStatus: string; reason?: string | null }) {
  return runTenantAction(agencySlug, "lead.status_failed", (ctx) => changeLeadStatus(ctx, parseInput(leadStatusChangeSchema, input)));
}

export async function assignLeadAction(agencySlug: string, input: { leadId: string; membershipId?: string | null; branchId?: string | null; reason?: string | null }) {
  return runTenantAction(agencySlug, "lead.assign_failed", (ctx, meta) => assignLead(ctx, parseInput(leadAssignSchema, input), meta));
}

export async function setLeadArchivedAction(agencySlug: string, leadId: string, archived: boolean) {
  return runTenantAction(agencySlug, "lead.archive_failed", (ctx, meta) => setLeadArchived(ctx, parseInput(leadIdSchema, leadId), archived === true, meta));
}

export async function convertLeadAction(agencySlug: string, input: { leadId: string; assignedMembershipId?: string | null }) {
  return runTenantAction(agencySlug, "lead.convert_failed", (ctx, meta) => convertLead(ctx, parseInput(leadConvertSchema, input), meta));
}

// Follow-ups -----------------------------------------------------------------

export async function scheduleFollowUpAction(agencySlug: string, input: FollowUpInput) {
  return runTenantAction(agencySlug, "followup.schedule_failed", (ctx) => scheduleFollowUp(ctx, parseInput(followUpSchema, input)));
}

export async function completeFollowUpAction(agencySlug: string, input: FollowUpCompleteInput) {
  return runTenantAction(agencySlug, "followup.complete_failed", (ctx) => completeFollowUp(ctx, parseInput(followUpCompleteSchema, input)));
}

export async function cancelFollowUpAction(agencySlug: string, followUpId: string) {
  return runTenantAction(agencySlug, "followup.cancel_failed", (ctx) => cancelFollowUp(ctx, parseInput(id, followUpId)));
}

// Notes & consent --------------------------------------------------------------

export async function addNoteAction(agencySlug: string, input: NoteInput) {
  return runTenantAction(agencySlug, "note.add_failed", (ctx) => addNote(ctx, parseInput(noteSchema, input)));
}

export async function setNotePinnedAction(agencySlug: string, noteId: string, pinned: boolean) {
  return runTenantAction(agencySlug, "note.pin_failed", (ctx) => setNotePinned(ctx, parseInput(id, noteId), pinned === true));
}

export async function recordConsentAction(agencySlug: string, input: ConsentInput) {
  return runTenantAction(agencySlug, "consent.record_failed", (ctx) => recordConsent(ctx, parseInput(consentSchema, input)));
}

export async function withdrawConsentAction(agencySlug: string, input: { consentId: string; notes?: string | null }) {
  return runTenantAction(agencySlug, "consent.withdraw_failed", (ctx, meta) => withdrawConsent(ctx, parseInput(consentWithdrawSchema, input), meta));
}

// Lead sources (settings) -----------------------------------------------------

export async function createLeadSourceAction(agencySlug: string, input: { name: string }) {
  return runTenantAction(agencySlug, "lead_source.create_failed", (ctx, meta) => createLeadSource(ctx, parseInput(leadSourceSchema, input).name, meta));
}

export async function updateLeadSourceAction(agencySlug: string, sourceId: string, input: { name?: string; isActive?: boolean }) {
  return runTenantAction(agencySlug, "lead_source.update_failed", (ctx, meta) => {
    const data = parseInput(z.object({ name: leadSourceSchema.shape.name.optional(), isActive: z.boolean().optional() }), input);
    return updateLeadSource(ctx, parseInput(id, sourceId), data, meta);
  });
}
