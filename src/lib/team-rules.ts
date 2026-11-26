import type { MembershipRole } from "@/generated/prisma/enums";

/**
 * Role hierarchy used for staff management, independent of permissions:
 * `team:manage` says WHETHER you can manage staff; rank says WHOM.
 *
 *   OWNER (0) > ADMIN (1) > BRANCH_MANAGER (2) > COUNSELLOR / ACCOUNTANT / DOCUMENT_EXECUTIVE (3)
 */
export const ROLE_RANK: Record<MembershipRole, number> = {
  OWNER: 0,
  ADMIN: 1,
  BRANCH_MANAGER: 2,
  COUNSELLOR: 3,
  ACCOUNTANT: 3,
  DOCUMENT_EXECUTIVE: 3,
};

/** Owners may assign any role; everyone else only roles strictly below their own. */
export function canAssignRole(actorRole: MembershipRole, role: MembershipRole): boolean {
  if (actorRole === "OWNER") return true;
  return ROLE_RANK[role] > ROLE_RANK[actorRole];
}

/** Owners may manage anyone (including other owners); others only lower-ranked members. */
export function canManageMember(actorRole: MembershipRole, targetRole: MembershipRole): boolean {
  if (actorRole === "OWNER") return true;
  return ROLE_RANK[targetRole] > ROLE_RANK[actorRole];
}

/** Roles the actor may hand out, in display order. */
export function assignableRoles(actorRole: MembershipRole, all: readonly MembershipRole[]): MembershipRole[] {
  return all.filter((r) => canAssignRole(actorRole, r));
}
