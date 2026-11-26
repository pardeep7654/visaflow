"use client";

import { Fragment, useMemo, useState } from "react";
import { Lock, RotateCcw, Save } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { useAction } from "@/hooks/use-action";
import { PERMISSION_GROUPS, ROLE_DESCRIPTIONS, ROLE_LABELS, ROLES } from "@/lib/permissions";
import { cn } from "@/lib/utils";
import { resetRolePermissionsAction, updateRolePermissionsAction } from "@/features/agencies/settings-actions";
import type { MembershipRole } from "@/generated/prisma/enums";

type RoleRow = { role: MembershipRole; permissions: string[]; customised: boolean; editable: boolean };

export function PermissionMatrix({ agencySlug, matrix, canEdit }: { agencySlug: string; matrix: RoleRow[]; canEdit: boolean }) {
  const initial = useMemo(() => Object.fromEntries(matrix.map((r) => [r.role, new Set(r.permissions)])) as Record<MembershipRole, Set<string>>, [matrix]);
  const [draft, setDraft] = useState(initial);
  const [resetRole, setResetRole] = useState<MembershipRole | null>(null);
  const { run, pending } = useAction();

  const dirtyRoles = ROLES.filter((r) => {
    const a = initial[r];
    const b = draft[r];
    return a.size !== b.size || [...a].some((p) => !b.has(p));
  });

  function toggle(role: MembershipRole, permission: string, on: boolean) {
    setDraft((d) => {
      const next = new Set(d[role]);
      if (on) next.add(permission);
      else next.delete(permission);
      return { ...d, [role]: next };
    });
  }

  async function save() {
    let ok = true;
    for (const role of dirtyRoles) {
      ok = (await run(() => updateRolePermissionsAction(agencySlug, { role, permissions: [...draft[role]] }), `${ROLE_LABELS[role]} permissions saved`)) && ok;
    }
    return ok;
  }

  const byRole = Object.fromEntries(matrix.map((r) => [r.role, r])) as Record<MembershipRole, RoleRow>;

  return (
    <div className="grid gap-4">
      {!canEdit ? (
        <p className="flex items-center gap-2 rounded-lg border bg-muted/50 px-3 py-2 text-sm text-muted-foreground">
          <Lock className="size-4" /> Only agency owners can change role permissions. You can view them here.
        </p>
      ) : null}

      <div className="overflow-x-auto rounded-xl border bg-card shadow-xs">
        <table className="w-full min-w-[56rem] border-collapse text-sm">
          <thead>
            <tr className="border-b bg-muted/40">
              <th scope="col" className="sticky left-0 z-10 w-72 bg-muted/40 px-4 py-3 text-left font-semibold backdrop-blur">
                Permission
              </th>
              {ROLES.map((role) => (
                <th key={role} scope="col" className="px-2 py-3 text-center align-bottom font-semibold">
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <span className="cursor-help underline decoration-dotted underline-offset-4">{ROLE_LABELS[role]}</span>
                    </TooltipTrigger>
                    <TooltipContent className="max-w-56">{ROLE_DESCRIPTIONS[role]}</TooltipContent>
                  </Tooltip>
                  <div className="mt-1 h-5">
                    {byRole[role]?.customised ? (
                      <Badge variant="secondary" className="text-[0.65rem]">
                        Customised
                      </Badge>
                    ) : null}
                  </div>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {PERMISSION_GROUPS.map((group) => (
              <Fragment key={group.key}>
                <tr className="border-b bg-muted/20">
                  <th colSpan={ROLES.length + 1} scope="colgroup" className="sticky left-0 px-4 py-2 text-left text-xs font-semibold tracking-wider text-muted-foreground uppercase">
                    {group.label}
                  </th>
                </tr>
                {group.permissions.map((perm) => {
                  const ownerOnly = "ownerOnly" in perm && perm.ownerOnly;
                  return (
                    <tr key={perm.key} className="border-b last:border-0 hover:bg-accent/30">
                      <th scope="row" className="sticky left-0 z-10 bg-card px-4 py-2.5 text-left font-normal">
                        <span className="block">{perm.label}</span>
                        <span className="font-mono text-[0.7rem] text-muted-foreground">{perm.key}</span>
                        {ownerOnly ? (
                          <span className="ml-2 inline-flex items-center gap-1 text-[0.7rem] text-brand-gold">
                            <Lock className="size-3" /> owner only
                          </span>
                        ) : null}
                      </th>
                      {ROLES.map((role) => {
                        const locked = !canEdit || role === "OWNER" || ownerOnly;
                        const checked = draft[role].has(perm.key);
                        return (
                          <td key={role} className={cn("px-2 py-2.5 text-center", role === "OWNER" && "bg-primary/[0.03]")}>
                            <Checkbox
                              checked={checked}
                              disabled={locked || pending}
                              onCheckedChange={(v) => toggle(role, perm.key, v === true)}
                              aria-label={`${ROLE_LABELS[role]}: ${perm.label}`}
                            />
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
              </Fragment>
            ))}
          </tbody>
          {canEdit ? (
            <tfoot>
              <tr className="border-t bg-muted/30">
                <td className="sticky left-0 bg-muted/30 px-4 py-3 text-xs text-muted-foreground">Reset a role to VisaFlow defaults</td>
                {ROLES.map((role) => (
                  <td key={role} className="px-2 py-3 text-center">
                    {role !== "OWNER" && byRole[role]?.customised ? (
                      <Button size="xs" variant="ghost" disabled={pending} onClick={() => setResetRole(role)}>
                        <RotateCcw /> Reset
                      </Button>
                    ) : null}
                  </td>
                ))}
              </tr>
            </tfoot>
          ) : null}
        </table>
      </div>

      {canEdit ? (
        <div className="flex flex-wrap items-center justify-end gap-2">
          {dirtyRoles.length ? (
            <span className="text-sm text-muted-foreground">
              Unsaved changes: {dirtyRoles.map((r) => ROLE_LABELS[r]).join(", ")}
            </span>
          ) : null}
          <Button variant="outline" disabled={!dirtyRoles.length || pending} onClick={() => setDraft(initial)}>
            Discard
          </Button>
          <Button disabled={!dirtyRoles.length || pending} onClick={() => void save()}>
            <Save /> {pending ? "Saving…" : "Save permissions"}
          </Button>
        </div>
      ) : null}

      <ConfirmDialog
        open={resetRole !== null}
        onOpenChange={(o) => !o && setResetRole(null)}
        title={resetRole ? `Reset ${ROLE_LABELS[resetRole]} to defaults?` : ""}
        description="Members with this role get the standard VisaFlow permissions on their next page load."
        confirmLabel="Reset to defaults"
        pending={pending}
        onConfirm={async () => {
          if (resetRole && (await run(() => resetRolePermissionsAction(agencySlug, resetRole), "Role reset to defaults"))) setResetRole(null);
        }}
      />
    </div>
  );
}
