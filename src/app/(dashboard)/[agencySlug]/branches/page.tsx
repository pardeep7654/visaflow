import type { Metadata } from "next";
import { Building, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState, PageHeader } from "@/components/shared/page-header";
import { BranchCard } from "@/features/branches/components/branch-card";
import { BranchFormDialog } from "@/features/branches/components/branch-form-dialog";
import { can, requirePagePermission, requireTenant } from "@/lib/tenant";
import { listBranches, listManagerCandidates } from "@/server/services/branch.service";
import { withTenant } from "@/server/db/scoped";
import { lockPlanLimits } from "@/server/services/plan-limits.service";

export const metadata: Metadata = { title: "Branches" };

export default async function BranchesPage({ params }: PageProps<"/[agencySlug]/branches">) {
  const { agencySlug } = await params;
  const ctx = await requireTenant(agencySlug);
  requirePagePermission(ctx, "branches:read");

  const canManage = can(ctx, "branches:manage");
  const canManageAll = canManage && can(ctx, "branches:all");
  const [branches, candidates, limits] = await Promise.all([
    listBranches(ctx),
    canManageAll ? listManagerCandidates(ctx) : Promise.resolve([]),
    canManageAll ? withTenant(ctx.agencyId, (tx) => lockPlanLimits(tx, ctx.agencyId)) : Promise.resolve(null),
  ]);
  const active = branches.filter((b) => b.isActive).length;
  const atLimit = limits ? active >= limits.maxBranches : false;

  return (
    <div className="grid gap-6">
      <PageHeader
        title="Branches"
        description={
          limits
            ? `${active} of ${limits.maxBranches} active branch${limits.maxBranches === 1 ? "" : "es"} on your ${limits.planName} plan.`
            : "Offices of your agency."
        }
        actions={
          canManageAll ? (
            atLimit ? (
              <p className="max-w-xs text-right text-xs text-muted-foreground">
                Branch limit reached. Deactivate a branch or upgrade to Pro for multiple branches.
              </p>
            ) : (
              <BranchFormDialog
                agencySlug={ctx.agencySlug}
                trigger={
                  <Button>
                    <Plus /> New branch
                  </Button>
                }
              />
            )
          ) : null
        }
      />

      {branches.length === 0 ? (
        <EmptyState icon={Building} title="No branches to show" description="You are not assigned to a branch yet. Ask your agency admin." />
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {branches.map((b) => (
            <BranchCard
              key={b.id}
              agencySlug={ctx.agencySlug}
              canManage={canManage}
              canManageAll={canManageAll}
              candidates={candidates.map((c) => ({ id: c.id, name: c.user.name, email: c.user.email, managesBranch: c.managedBranch?.name ?? null }))}
              branch={{
                id: b.id,
                name: b.name,
                code: b.code,
                phone: b.phone,
                email: b.email,
                addressLine1: b.addressLine1,
                addressLine2: b.addressLine2,
                city: b.city,
                state: b.state,
                postalCode: b.postalCode,
                isHeadOffice: b.isHeadOffice,
                isActive: b.isActive,
                manager: b.manager ? { id: b.manager.id, name: b.manager.user.name } : null,
                staffCount: b._count.memberships,
              }}
            />
          ))}
        </div>
      )}
    </div>
  );
}
