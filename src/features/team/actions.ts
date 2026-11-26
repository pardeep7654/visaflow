"use server";

import { invitationIdSchema, inviteSchema, membershipIdSchema, updateMemberAccessSchema, type InviteInput, type UpdateMemberAccessInput } from "@/lib/validations/team";
import { parseInput, runTenantAction } from "@/server/actions/tenant-action";
import {
  inviteMember,
  removeMember,
  resendInvitation,
  revokeInvitation,
  setMemberActive,
  updateMemberAccess,
} from "@/server/services/team.service";

export async function inviteMemberAction(agencySlug: string, input: InviteInput) {
  return runTenantAction(agencySlug, "team.invite_failed", async (ctx, meta) => {
    const data = parseInput(inviteSchema, input);
    return inviteMember(ctx, data, meta);
  });
}

export async function resendInvitationAction(agencySlug: string, invitationId: string) {
  return runTenantAction(agencySlug, "team.resend_failed", (ctx, meta) =>
    resendInvitation(ctx, parseInput(invitationIdSchema, invitationId), meta),
  );
}

export async function revokeInvitationAction(agencySlug: string, invitationId: string) {
  return runTenantAction(agencySlug, "team.revoke_failed", (ctx, meta) =>
    revokeInvitation(ctx, parseInput(invitationIdSchema, invitationId), meta),
  );
}

export async function updateMemberAccessAction(agencySlug: string, input: UpdateMemberAccessInput) {
  return runTenantAction(agencySlug, "team.update_access_failed", (ctx, meta) =>
    updateMemberAccess(ctx, parseInput(updateMemberAccessSchema, input), meta),
  );
}

export async function setMemberActiveAction(agencySlug: string, membershipId: string, active: boolean) {
  return runTenantAction(agencySlug, "team.set_active_failed", (ctx, meta) =>
    setMemberActive(ctx, parseInput(membershipIdSchema, membershipId), active === true, meta),
  );
}

export async function removeMemberAction(agencySlug: string, membershipId: string) {
  return runTenantAction(agencySlug, "team.remove_failed", (ctx, meta) =>
    removeMember(ctx, parseInput(membershipIdSchema, membershipId), meta),
  );
}
