"use client";

import { useState } from "react";
import { Building2, Crown, Mail, MapPin, MoreHorizontal, Pencil, Phone, Power, UserCog, Users } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { useAction } from "@/hooks/use-action";
import type { IndianState } from "@/lib/constants/regions";
import { cn } from "@/lib/utils";
import { assignBranchManagerAction, setBranchActiveAction, setHeadOfficeAction } from "@/features/branches/actions";
import { BranchFormDialog } from "./branch-form-dialog";

export type BranchCardData = {
  id: string;
  name: string;
  code: string;
  phone: string | null;
  email: string | null;
  addressLine1: string | null;
  addressLine2: string | null;
  city: string;
  state: string;
  postalCode: string | null;
  isHeadOffice: boolean;
  isActive: boolean;
  manager: { id: string; name: string } | null;
  staffCount: number;
};

export type ManagerCandidate = { id: string; name: string; email: string; managesBranch: string | null };

const NO_MANAGER = "__none__";

export function BranchCard({
  agencySlug,
  branch,
  canManage,
  canManageAll,
  candidates,
}: {
  agencySlug: string;
  branch: BranchCardData;
  /** branches:manage */
  canManage: boolean;
  /** branches:manage + branches:all (agency-wide actions) */
  canManageAll: boolean;
  candidates: ManagerCandidate[];
}) {
  const { run, pending } = useAction();
  const [editOpen, setEditOpen] = useState(false);
  const [confirm, setConfirm] = useState<"head" | "toggle" | null>(null);
  const [managerOpen, setManagerOpen] = useState(false);
  const [managerId, setManagerId] = useState(branch.manager?.id ?? NO_MANAGER);

  const address = [branch.addressLine1, branch.addressLine2, branch.city, branch.state, branch.postalCode].filter(Boolean).join(", ");

  return (
    <article
      className={cn("flex flex-col rounded-xl border bg-card p-5 shadow-xs", !branch.isActive && "opacity-70")}
      aria-label={`Branch ${branch.name}`}
    >
      <header className="flex items-start gap-3">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
          <Building2 className="size-5" aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="truncate font-semibold">{branch.name}</h2>
          <div className="mt-1 flex flex-wrap gap-1.5">
            <Badge variant="outline" className="font-mono">
              {branch.code}
            </Badge>
            {branch.isHeadOffice ? (
              <Badge className="bg-brand-gold/15 text-[oklch(0.45_0.1_72)] dark:text-brand-gold">
                <Crown /> Head office
              </Badge>
            ) : null}
            {!branch.isActive ? <Badge variant="destructive">Inactive</Badge> : null}
          </div>
        </div>
        {canManage ? (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon-sm" aria-label={`Actions for ${branch.name}`} disabled={pending}>
                <MoreHorizontal />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-52">
              <DropdownMenuItem onSelect={() => setEditOpen(true)}>
                <Pencil /> Edit details
              </DropdownMenuItem>
              {canManageAll ? (
                <>
                  <DropdownMenuItem disabled={!branch.isActive} onSelect={() => setManagerOpen(true)}>
                    <UserCog /> Assign manager
                  </DropdownMenuItem>
                  <DropdownMenuItem disabled={branch.isHeadOffice || !branch.isActive} onSelect={() => setConfirm("head")}>
                    <Crown /> Set as head office
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    variant={branch.isActive ? "destructive" : "default"}
                    disabled={branch.isHeadOffice}
                    onSelect={() => setConfirm("toggle")}
                  >
                    <Power /> {branch.isActive ? "Deactivate" : "Activate"}
                  </DropdownMenuItem>
                </>
              ) : null}
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
      </header>

      <dl className="mt-4 grid gap-2 text-sm">
        <div className="flex gap-2">
          <dt className="sr-only">Address</dt>
          <MapPin className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <dd className="text-muted-foreground">{address}</dd>
        </div>
        {branch.phone ? (
          <div className="flex gap-2">
            <dt className="sr-only">Phone</dt>
            <Phone className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            <dd>
              <a href={`tel:${branch.phone}`} className="hover:underline">
                {branch.phone}
              </a>
            </dd>
          </div>
        ) : null}
        {branch.email ? (
          <div className="flex gap-2">
            <dt className="sr-only">Email</dt>
            <Mail className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            <dd className="truncate">
              <a href={`mailto:${branch.email}`} className="hover:underline">
                {branch.email}
              </a>
            </dd>
          </div>
        ) : null}
      </dl>

      <footer className="mt-auto flex items-center justify-between gap-3 border-t pt-4 mt-5 text-sm">
        <span className="min-w-0">
          <span className="block text-xs text-muted-foreground">Manager</span>
          <span className="block truncate font-medium">{branch.manager?.name ?? "Not assigned"}</span>
        </span>
        <span className="flex items-center gap-1.5 text-muted-foreground" title="Active staff">
          <Users className="size-4" aria-hidden="true" />
          <span className="font-medium text-foreground tabular-nums">{branch.staffCount}</span> staff
        </span>
      </footer>

      {canManage ? (
        <BranchFormDialog
          agencySlug={agencySlug}
          open={editOpen}
          onOpenChange={setEditOpen}
          branch={{
            id: branch.id,
            name: branch.name,
            code: branch.code,
            phone: branch.phone ?? "",
            email: branch.email ?? "",
            addressLine1: branch.addressLine1 ?? "",
            addressLine2: branch.addressLine2 ?? "",
            city: branch.city,
            state: branch.state as IndianState,
            postalCode: branch.postalCode ?? "",
          }}
        />
      ) : null}

      <ConfirmDialog
        open={confirm === "head"}
        onOpenChange={(o) => !o && setConfirm(null)}
        title={`Make ${branch.name} the head office?`}
        description="The current head office becomes a regular branch. There is always exactly one head office."
        confirmLabel="Set as head office"
        pending={pending}
        onConfirm={async () => {
          if (await run(() => setHeadOfficeAction(agencySlug, branch.id), `${branch.name} is now the head office`)) setConfirm(null);
        }}
      />
      <ConfirmDialog
        open={confirm === "toggle"}
        onOpenChange={(o) => !o && setConfirm(null)}
        title={branch.isActive ? `Deactivate ${branch.name}?` : `Activate ${branch.name}?`}
        description={
          branch.isActive
            ? "Staff must be moved to another branch first. Open invitations for this branch will be cancelled. You can reactivate it later."
            : "The branch becomes available for staff and clients again (counts towards your plan's branch limit)."
        }
        confirmLabel={branch.isActive ? "Deactivate branch" : "Activate branch"}
        destructive={branch.isActive}
        pending={pending}
        onConfirm={async () => {
          if (await run(() => setBranchActiveAction(agencySlug, branch.id, !branch.isActive), branch.isActive ? "Branch deactivated" : "Branch activated"))
            setConfirm(null);
        }}
      />

      <Dialog open={managerOpen} onOpenChange={setManagerOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Branch manager — {branch.name}</DialogTitle>
            <DialogDescription>
              Only members with the Branch Manager role can be assigned. They are moved to this branch.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-1.5">
            <Label htmlFor={`manager-${branch.id}`}>Manager</Label>
            <Select value={managerId} onValueChange={setManagerId}>
              <SelectTrigger id={`manager-${branch.id}`} className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NO_MANAGER}>No manager</SelectItem>
                {candidates.map((c) => (
                  <SelectItem key={c.id} value={c.id}>
                    {c.name}
                    {c.managesBranch && c.managesBranch !== branch.name ? ` (manages ${c.managesBranch})` : ""}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {candidates.length === 0 ? (
              <p className="text-xs text-muted-foreground">No active Branch Managers yet — invite one from the Team page.</p>
            ) : null}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setManagerOpen(false)} disabled={pending}>
              Cancel
            </Button>
            <Button
              disabled={pending}
              onClick={async () => {
                const ok = await run(
                  () => assignBranchManagerAction(agencySlug, { branchId: branch.id, membershipId: managerId === NO_MANAGER ? "" : managerId }),
                  "Branch manager updated",
                );
                if (ok) setManagerOpen(false);
              }}
            >
              Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </article>
  );
}
