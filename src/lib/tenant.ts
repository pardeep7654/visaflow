import "server-only";
import { cache } from "react";
import { notFound, redirect } from "next/navigation";
import { ForbiddenError } from "@/lib/errors";
import { getCurrentUser, requireUser } from "@/server/auth/session";
import { loadTenantContext, type TenantContext, type TenantLookup } from "@/server/services/tenant-resolver";

export type { TenantContext } from "@/server/services/tenant-resolver";

type Resolution = TenantLookup | { status: "unauthenticated" };

/**
 * Resolves the tenant for a slug and the current session (memoised per
 * request). Never throws for authorization outcomes; callers decide.
 */
export const resolveTenant = cache(async (agencySlug: string): Promise<Resolution> => {
  const user = await getCurrentUser();
  if (!user) return { status: "unauthenticated" };
  return loadTenantContext(user.id, agencySlug);
});

/**
 * For pages/layouts. Non-members get 404 (not 403) so agency existence is
 * not disclosed; anonymous users go to /login.
 */
export async function requireTenant(agencySlug: string): Promise<TenantContext> {
  const result = await resolveTenant(agencySlug);
  switch (result.status) {
    case "ok":
      return result.ctx;
    case "unauthenticated":
      await requireUser(`/${agencySlug.toLowerCase()}/dashboard`);
      notFound();
    case "agency_unavailable":
      redirect("/workspaces?notice=agency_unavailable");
    default:
      notFound();
  }
}

/** For Server Actions and Route Handlers: throws instead of redirecting. */
export async function tenantForAction(agencySlug: string): Promise<TenantContext> {
  const result = await resolveTenant(agencySlug);
  if (result.status !== "ok") throw new ForbiddenError("You do not have access to this agency.");
  return result.ctx;
}

export { branchScopeWhere, can, inBranchScope, requirePagePermission, requirePermission } from "@/lib/tenant-guards";
