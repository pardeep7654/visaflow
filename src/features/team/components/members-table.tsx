"use client";

import { useState } from "react";
import { MoreHorizontal, Power, ShieldCheck, UserMinus } from "lucide-react";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { useAction } from "@/hooks/use-action";
import { ROLE_LABELS } from "@/lib/permissions";
import { cn } from "@/lib/utils";
import { removeMemberAction, setMemberActiveAction } from "@/features/team/actions";
import type { MembershipRole } from "@/generated/prisma/enums";
import type { BranchOption } from "./invite-dialog";
import { MemberAccessDialog } from "./member-access-dialog";

export type MemberRow = {
  id: string;
  name: string;
  email: string;
  role: MembershipRole;
  status: "ACTIVE" | "SUSPENDED" | "INVITED" | "REMOVED";
  branchId: string | null;
  branchName: string | null;
  managesBranch: string | null;
  joinedAt: string | null;
  isSelf: boolean;
  canManage: boolean;
};

function initials(name: string) {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]!.toUpperCase())
    .join("");
}

const dateFmt = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeZone: "Asia/Kolkata" });

export function MembersTable({
  agencySlug,
  members,
  roles,
  branches,
  rolesNeedingBranch,
}: {
  agencySlug: string;
  members: MemberRow[];
  roles: MembershipRole[];
  branches: BranchOption[];
  rolesNeedingBranch: MembershipRole[];
}) {
  const { run, pending } = useAction();
  const [accessFor, setAccessFor] = useState<MemberRow | null>(null);
  const [confirm, setConfirm] = useState<{ kind: "deactivate" | "reactivate" | "remove"; member: MemberRow } | null>(null);

  return (
    <div className="overflow-hidden rounded-xl border bg-card shadow-xs">
      <Table>
        <TableHeader>
          <TableRow className="bg-muted/40 hover:bg-muted/40">
            <TableHead className="pl-4">Member</TableHead>
            <TableHead>Role</TableHead>
            <TableHead className="hidden md:table-cell">Branch</TableHead>
            <TableHead className="hidden sm:table-cell">Status</TableHead>
            <TableHead className="hidden lg:table-cell">Joined</TableHead>
            <TableHead className="w-12 pr-4">
              <span className="sr-only">Actions</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {members.map((m) => (
            <TableRow key={m.id} className={cn(m.status !== "ACTIVE" && "text-muted-foreground")}>
              <TableCell className="pl-4">
                <div className="flex items-center gap-3">
                  <Avatar className="size-8">
                    <AvatarFallback className={cn("text-[0.68rem] font-semibold", m.status === "ACTIVE" ? "bg-primary/10 text-primary" : "bg-muted")}>
                      {initials(m.name)}
                    </AvatarFallback>
                  </Avatar>
                  <div className="min-w-0">
                    <p className="truncate font-medium text-foreground">
                      {m.name} {m.isSelf ? <span className="text-xs font-normal text-muted-foreground">(you)</span> : null}
                    </p>
                    <p className="truncate text-xs text-muted-foreground">{m.email}</p>
                  </div>
                </div>
              </TableCell>
              <TableCell>
                <Badge variant={m.role === "OWNER" ? "default" : "secondary"}>{ROLE_LABELS[m.role]}</Badge>
                {m.managesBranch ? <p className="mt-1 text-xs text-muted-foreground">Manages {m.managesBranch}</p> : null}
              </TableCell>
              <TableCell className="hidden md:table-cell">{m.branchName ?? <span className="text-muted-foreground">Agency-wide</span>}</TableCell>
              <TableCell className="hidden sm:table-cell">
                {m.status === "ACTIVE" ? (
                  <Badge variant="outline" className="border-success/40 text-success">
                    Active
                  </Badge>
                ) : (
                  <Badge variant="outline">Deactivated</Badge>
                )}
              </TableCell>
              <TableCell className="hidden lg:table-cell">{m.joinedAt ? dateFmt.format(new Date(m.joinedAt)) : "—"}</TableCell>
              <TableCell className="pr-4 text-right">
                {m.canManage ? (
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button variant="ghost" size="icon-sm" aria-label={`Actions for ${m.name}`} disabled={pending}>
                        <MoreHorizontal />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="w-52">
                      <DropdownMenuItem disabled={m.status !== "ACTIVE"} onSelect={() => setAccessFor(m)}>
                        <ShieldCheck /> Change role & branch
                      </DropdownMenuItem>
                      {m.status === "ACTIVE" ? (
                        <DropdownMenuItem onSelect={() => setConfirm({ kind: "deactivate", member: m })}>
                          <Power /> Deactivate
                        </DropdownMenuItem>
                      ) : (
                        <DropdownMenuItem onSelect={() => setConfirm({ kind: "reactivate", member: m })}>
                          <Power /> Reactivate
                        </DropdownMenuItem>
                      )}
                      <DropdownMenuSeparator />
                      <DropdownMenuItem variant="destructive" onSelect={() => setConfirm({ kind: "remove", member: m })}>
                        <UserMinus /> Remove from agency
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                ) : null}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>

      {accessFor ? (
        <MemberAccessDialog
          key={accessFor.id}
          agencySlug={agencySlug}
          member={{ id: accessFor.id, name: accessFor.name, role: accessFor.role, branchId: accessFor.branchId, managesBranch: accessFor.managesBranch }}
          roles={roles}
          branches={branches}
          rolesNeedingBranch={rolesNeedingBranch}
          open
          onOpenChange={(o) => !o && setAccessFor(null)}
        />
      ) : null}

      <ConfirmDialog
        open={confirm !== null}
        onOpenChange={(o) => !o && setConfirm(null)}
        title={
          confirm?.kind === "remove"
            ? `Remove ${confirm.member.name} from the agency?`
            : confirm?.kind === "deactivate"
              ? `Deactivate ${confirm?.member.name}?`
              : `Reactivate ${confirm?.member.name}?`
        }
        description={
          confirm?.kind === "remove"
            ? "They lose access immediately and free up a seat. Their account, history and any records they created are kept. You can invite them again later."
            : confirm?.kind === "deactivate"
              ? "They lose access on their next page load and free up a seat. You can reactivate them at any time."
              : "They regain access with their previous role and branch. This uses a seat on your plan."
        }
        confirmLabel={confirm?.kind === "remove" ? "Remove member" : confirm?.kind === "deactivate" ? "Deactivate" : "Reactivate"}
        destructive={confirm?.kind !== "reactivate"}
        pending={pending}
        onConfirm={async () => {
          if (!confirm) return;
          const { kind, member } = confirm;
          const ok =
            kind === "remove"
              ? await run(() => removeMemberAction(agencySlug, member.id), `${member.name} removed`)
              : await run(() => setMemberActiveAction(agencySlug, member.id, kind === "reactivate"), kind === "reactivate" ? `${member.name} reactivated` : `${member.name} deactivated`);
          if (ok) setConfirm(null);
        }}
      />
    </div>
  );
}
