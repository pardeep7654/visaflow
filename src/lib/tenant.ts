import "server-only";
import { cache } from "react";
import { notFound, redirect } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { ForbiddenError } from "@/lib/errors";
import { hasPermission, type Permission } from "@/lib/permissions";
import { SLUG_PATTERN } from "@/lib/validations/agency";
import { requireUser } from "@/server/auth/session";
import type { MembershipRole } from "@/generated/prisma/enums";

/**
 * The resolved tenant for the current request. Built ONLY from the
 * authenticated session + a verified ACTIVE membership — never from an
 * agencyId sent by the client. All tenant-owned queries must be scoped with
 * `ctx.agencyId`.
 */
export type TenantContext = {
  userId: string;
  agencyId: string;
  agencySlug: string;
  agencyName: string;
  membershipId: string;
  role: MembershipRole;
  branchId: string | null;
};

/**
 * Resolves the tenant from the URL slug. Responds 404 (not 403) when the user
 * has no active membership so agency existence is not disclosed.
 */
export const requireTenant = cache(async (agencySlug: string): Promise<TenantContext> => {
  const slug = agencySlug.toLowerCase();
  if (!SLUG_PATTERN.test(slug)) notFound();

  const user = await requireUser(`/${slug}/dashboard`);

  const membership = await prisma.membership.findFirst({
    where: {
      userId: user.id,
      status: "ACTIVE",
      agency: { slug, deletedAt: null },
    },
    select: {
      id: true,
      role: true,
      branchId: true,
      agency: { select: { id: true, slug: true, name: true, status: true } },
    },
  });

  if (!membership) notFound();
  if (membership.agency.status !== "ACTIVE") redirect("/workspaces?notice=agency_unavailable");

  return {
    userId: user.id,
    agencyId: membership.agency.id,
    agencySlug: membership.agency.slug,
    agencyName: membership.agency.name,
    membershipId: membership.id,
    role: membership.role,
    branchId: membership.branchId,
  };
});

export function can(ctx: TenantContext, permission: Permission): boolean {
  return hasPermission(ctx.role, permission);
}

/** Throws ForbiddenError when the member lacks the permission. */
export function requirePermission(ctx: TenantContext, permission: Permission): void {
  if (!hasPermission(ctx.role, permission)) throw new ForbiddenError();
}
