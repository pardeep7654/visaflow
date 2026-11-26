import type { Metadata } from "next";
import { MailOpen, UserCheck, UserX, Users, Armchair } from "lucide-react";
import { PageHeader } from "@/components/shared/page-header";
import { StatCard } from "@/components/shared/stat-card";
import { InviteDialog } from "@/features/team/components/invite-dialog";
import { InvitationsList } from "@/features/team/components/invitations-list";
import { MembersTable } from "@/features/team/components/members-table";
import { ROLE_LABELS, ROLES } from "@/lib/permissions";
import { assignableRoles } from "@/lib/team-rules";
import { can, requirePagePermission, requireTenant } from "@/lib/tenant";
import { listBranchOptions } from "@/server/services/branch.service";
import { getTeamOverview, listMembers, listOpenInvitations, rolesRequiringBranch } from "@/server/services/team.service";

export const metadata: Metadata = { title: "Team" };

function Breakdown({ title, rows }: { title: string; rows: { label: string; count: number; muted?: boolean }[] }) {
  const max = Math.max(1, ...rows.map((r) => r.count));
  return (
    <section className="rounded-xl border bg-card p-5 shadow-xs" aria-label={title}>
      <h2 className="mb-4 text-sm font-semibold">{title}</h2>
      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">No data yet.</p>
      ) : (
        <ul className="grid gap-3">
          {rows.map((r) => (
            <li key={r.label} className="grid grid-cols-[minmax(0,9rem)_1fr_2rem] items-center gap-3 text-sm">
              <span className={r.muted ? "truncate text-muted-foreground" : "truncate"}>{r.label}</span>
              <span className="h-2 overflow-hidden rounded-full bg-muted" aria-hidden="true">
                <span className="block h-full rounded-full bg-primary" style={{ width: `${(r.count / max) * 100}%` }} />
              </span>
              <span className="text-right font-medium tabular-nums">{r.count}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export default async function TeamPage({ params }: PageProps<"/[agencySlug]/team">) {
  const { agencySlug } = await params;
  const ctx = await requireTenant(agencySlug);
  requirePagePermission(ctx, "team:read");

  const canManage = can(ctx, "team:manage");
  const [overview, members, invitations, branchOptions, needBranch] = await Promise.all([
    getTeamOverview(ctx),
    listMembers(ctx),
    listOpenInvitations(ctx),
    listBranchOptions(ctx),
    rolesRequiringBranch(ctx),
  ]);
  const roles = canManage ? assignableRoles(ctx.role, ROLES) : [];
  const seatsFull = overview.seats ? overview.seats.used >= overview.seats.limit : false;

  return (
    <div className="grid gap-8">
      <PageHeader
        title="Team"
        description={ctx.branchScope.all ? "Everyone working in your agency." : "Team members in your branch."}
        actions={
          canManage ? (
            <InviteDialog agencySlug={ctx.agencySlug} roles={roles} branches={branchOptions} rolesNeedingBranch={needBranch} seatsFull={seatsFull} />
          ) : null
        }
      />

      <section aria-label="Team summary" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Total employees" value={overview.total} icon={Users} sub="Active and deactivated" />
        <StatCard label="Active employees" value={overview.active} icon={UserCheck} />
        <StatCard label="Deactivated" value={overview.deactivated} icon={UserX} />
        {overview.seats ? (
          <StatCard
            label="Seats used"
            value={`${overview.seats.used} / ${overview.seats.limit}`}
            icon={Armchair}
            sub={seatsFull ? "All seats in use — extra users ₹399/month" : `${overview.pendingInvitations} pending invitation${overview.pendingInvitations === 1 ? "" : "s"}`}
          />
        ) : (
          <StatCard label="Pending invitations" value={overview.pendingInvitations} icon={MailOpen} />
        )}
      </section>

      <div className="grid gap-4 lg:grid-cols-2">
        <Breakdown
          title="Employees by branch"
          rows={overview.byBranch.map((b) => ({ label: b.isActive ? b.name : `${b.name} (inactive)`, count: b.count, muted: !b.isActive || b.branchId === null }))}
        />
        <Breakdown title="Employees by role" rows={overview.byRole.filter((r) => r.count > 0).map((r) => ({ label: ROLE_LABELS[r.role], count: r.count }))} />
      </div>

      <section className="grid gap-3" aria-labelledby="members-heading">
        <h2 id="members-heading" className="font-semibold">
          Members <span className="font-normal text-muted-foreground">({members.length})</span>
        </h2>
        <MembersTable
          agencySlug={ctx.agencySlug}
          roles={roles}
          branches={branchOptions}
          rolesNeedingBranch={needBranch}
          members={members.map((m) => ({
            id: m.id,
            name: m.user.name,
            email: m.user.email,
            role: m.role,
            status: m.status,
            branchId: m.branch?.id ?? null,
            branchName: m.branch?.name ?? null,
            managesBranch: m.managedBranch?.name ?? null,
            joinedAt: m.joinedAt?.toISOString() ?? null,
            isSelf: m.isSelf,
            canManage: m.canManage,
          }))}
        />
      </section>

      {invitations.length > 0 ? (
        <section className="grid gap-3" aria-labelledby="invites-heading">
          <h2 id="invites-heading" className="font-semibold">
            Pending invitations <span className="font-normal text-muted-foreground">({invitations.length})</span>
          </h2>
          <InvitationsList
            agencySlug={ctx.agencySlug}
            invitations={invitations.map((i) => ({
              id: i.id,
              email: i.email,
              role: i.role,
              branchName: i.branch?.name ?? null,
              invitedBy: i.invitedBy.name,
              expiresAt: i.expiresAt.toISOString(),
              expired: i.expired,
              canManage: i.canManage,
            }))}
          />
        </section>
      ) : null}
    </div>
  );
}
