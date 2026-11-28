import type { Metadata } from "next";
import { PermissionMatrix } from "@/features/agencies/components/permission-matrix";
import { can, requirePagePermission, requireTenant } from "@/lib/tenant";
import { getRolePermissionMatrix } from "@/server/services/role-policy.service";

export const metadata: Metadata = { title: "Roles & permissions" };

export default async function PermissionsPage({ params }: PageProps<"/[agencySlug]/settings/permissions">) {
  const { agencySlug } = await params;
  const ctx = await requireTenant(agencySlug);
  requirePagePermission(ctx, "agency:settings");
  const matrix = await getRolePermissionMatrix(ctx);

  return (
    <div className="grid gap-4">
      <div>
        <h2 className="font-semibold">Roles & permissions</h2>
        <p className="text-sm text-muted-foreground">
          What each role can do in this agency. Changes apply to every member with that role on their next page load.
          Members without <span className="font-mono text-xs">branches:all</span> only see data for their own branch.
        </p>
      </div>
      {/* key: remount with fresh defaults after saves refresh server data */}
      <PermissionMatrix
        key={matrix.map((r) => r.permissions.join(",")).join("|")}
        agencySlug={ctx.agencySlug}
        matrix={matrix}
        canEdit={can(ctx, "roles:manage")}
      />
    </div>
  );
}
