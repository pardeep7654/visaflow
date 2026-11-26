"use server";

import { AppError } from "@/lib/errors";
import { LOGO_MAX_BYTES } from "@/lib/security/image";
import { agencyProfileSchema, rolePolicySchema, type AgencyProfileInput } from "@/lib/validations/team";
import { parseInput, runTenantAction } from "@/server/actions/tenant-action";
import { removeAgencyLogo, updateAgencyProfile, uploadAgencyLogo } from "@/server/services/agency-settings.service";
import { resetRolePermissions, updateRolePermissions } from "@/server/services/role-policy.service";

export async function updateAgencyProfileAction(agencySlug: string, input: AgencyProfileInput) {
  return runTenantAction(agencySlug, "agency.update_failed", (ctx, meta) =>
    updateAgencyProfile(ctx, parseInput(agencyProfileSchema, input), meta),
  );
}

export async function uploadAgencyLogoAction(agencySlug: string, formData: FormData) {
  return runTenantAction(agencySlug, "agency.logo_upload_failed", async (ctx, meta) => {
    const file = formData.get("logo");
    if (!(file instanceof File)) throw new AppError("Choose an image to upload.", "EMPTY_FILE");
    // Check size before reading the whole body into memory.
    if (file.size > LOGO_MAX_BYTES) throw new AppError("The logo must be 512 KB or smaller.", "FILE_TOO_LARGE");
    await uploadAgencyLogo(ctx, new Uint8Array(await file.arrayBuffer()), meta);
  });
}

export async function removeAgencyLogoAction(agencySlug: string) {
  return runTenantAction(agencySlug, "agency.logo_remove_failed", (ctx, meta) => removeAgencyLogo(ctx, meta));
}

export async function updateRolePermissionsAction(agencySlug: string, input: { role: string; permissions: string[] }) {
  return runTenantAction(agencySlug, "roles.update_failed", (ctx, meta) => {
    const data = parseInput(rolePolicySchema, input);
    return updateRolePermissions(ctx, data.role, data.permissions, meta);
  });
}

export async function resetRolePermissionsAction(agencySlug: string, role: string) {
  return runTenantAction(agencySlug, "roles.reset_failed", (ctx, meta) => {
    const data = parseInput(rolePolicySchema.pick({ role: true }), { role });
    return resetRolePermissions(ctx, data.role, meta);
  });
}
