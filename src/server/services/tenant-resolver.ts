import "server-only";
import { resolvePermissions, type Permission } from "@/lib/permissions";
import { SLUG_PATTERN } from "@/lib/validations/agency";
import { withSystem } from "@/server/db/scoped";
import type { MembershipRole } from "@/generated/prisma/enums";

/**
 * The resolved tenant for the current request. Built ONLY from the
 * authenticated user id + a verified ACTIVE membership — never from an
 * agencyId, branchId, role or permission sent by the client.
 */
export type TenantContext = {
  userId: string;
  agencyId: string;
  agencySlug: string;
  agencyName: string;
  membershipId: string;
  role: MembershipRole;
  /** The member's own branch (may be null). */
  branchId: string | null;
  /** Effective permissions (role defaults + agency customisation). */
  permissions: ReadonlySet<Permission>;
  /**
   * Branch-level restriction: `all` when the member holds `branches:all`,
   * otherwise only `branchId` (null = member has no branch → sees no branch data).
   */
  branchScope: { all: true } | { all: false; branchId: string | null };
};

export type TenantLookup = { status: "ok"; ctx: TenantContext } | { status: "not_member" } | { status: "agency_unavailable" };

/** Resolves an authenticated user's ACTIVE membership in the agency with `slug`. */
export async function loadTenantContext(userId: string, agencySlug: string): Promise<TenantLookup> {
  const slug = agencySlug.toLowerCase();
  if (!SLUG_PATTERN.test(slug)) return { status: "not_member" };

  // System mode: the membership is looked up before the tenant is known.
  const membership = await withSystem(async (tx) => {
    const m = await tx.membership.findFirst({
      where: { userId, status: "ACTIVE", agency: { slug, deletedAt: null } },
      select: {
        id: true,
        role: true,
        branchId: true,
        agency: { select: { id: true, slug: true, name: true, status: true } },
      },
    });
    if (!m) return null;
    const policy =
      m.role === "OWNER"
        ? null
        : await tx.agencyRolePolicy.findUnique({
            where: { agencyId_role: { agencyId: m.agency.id, role: m.role } },
            select: { permissions: true },
          });
    return { ...m, override: policy?.permissions ?? null };
  });

  if (!membership) return { status: "not_member" };
  if (membership.agency.status !== "ACTIVE") return { status: "agency_unavailable" };

  const permissions = resolvePermissions(membership.role, membership.override);
  return {
    status: "ok",
    ctx: {
      userId,
      agencyId: membership.agency.id,
      agencySlug: membership.agency.slug,
      agencyName: membership.agency.name,
      membershipId: membership.id,
      role: membership.role,
      branchId: membership.branchId,
      permissions,
      branchScope: permissions.has("branches:all") ? { all: true } : { all: false, branchId: membership.branchId },
    },
  };
}
