"use server";

import { assignManagerSchema, branchIdSchema, branchSchema, type BranchInput } from "@/lib/validations/team";
import { parseInput, runTenantAction } from "@/server/actions/tenant-action";
import { assignBranchManager, createBranch, setBranchActive, setHeadOffice, updateBranch } from "@/server/services/branch.service";

export async function createBranchAction(agencySlug: string, input: BranchInput) {
  return runTenantAction(agencySlug, "branch.create_failed", (ctx, meta) => createBranch(ctx, parseInput(branchSchema, input), meta));
}

export async function updateBranchAction(agencySlug: string, branchId: string, input: BranchInput) {
  return runTenantAction(agencySlug, "branch.update_failed", (ctx, meta) =>
    updateBranch(ctx, parseInput(branchIdSchema, branchId), parseInput(branchSchema, input), meta),
  );
}

export async function setHeadOfficeAction(agencySlug: string, branchId: string) {
  return runTenantAction(agencySlug, "branch.head_office_failed", (ctx, meta) =>
    setHeadOffice(ctx, parseInput(branchIdSchema, branchId), meta),
  );
}

export async function setBranchActiveAction(agencySlug: string, branchId: string, active: boolean) {
  return runTenantAction(agencySlug, "branch.set_active_failed", (ctx, meta) =>
    setBranchActive(ctx, parseInput(branchIdSchema, branchId), active === true, meta),
  );
}

export async function assignBranchManagerAction(agencySlug: string, input: { branchId: string; membershipId?: string }) {
  return runTenantAction(agencySlug, "branch.assign_manager_failed", (ctx, meta) => {
    const data = parseInput(assignManagerSchema, input);
    return assignBranchManager(ctx, data.branchId, data.membershipId, meta);
  });
}
