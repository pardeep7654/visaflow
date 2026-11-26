"use client";

import { useState } from "react";
import { Clock, Mail, RotateCw, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { useAction } from "@/hooks/use-action";
import { ROLE_LABELS } from "@/lib/permissions";
import { resendInvitationAction, revokeInvitationAction } from "@/features/team/actions";
import type { MembershipRole } from "@/generated/prisma/enums";

export type InvitationRow = {
  id: string;
  email: string;
  role: MembershipRole;
  branchName: string | null;
  invitedBy: string;
  expiresAt: string;
  expired: boolean;
  canManage: boolean;
};

const dateFmt = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeZone: "Asia/Kolkata" });

export function InvitationsList({ agencySlug, invitations }: { agencySlug: string; invitations: InvitationRow[] }) {
  const { run, pending } = useAction();
  const [revoking, setRevoking] = useState<InvitationRow | null>(null);

  return (
    <ul className="divide-y rounded-xl border bg-card shadow-xs">
      {invitations.map((inv) => (
        <li key={inv.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
          <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground">
            <Mail className="size-4" aria-hidden="true" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium">{inv.email}</p>
            <p className="text-xs text-muted-foreground">
              {ROLE_LABELS[inv.role]}
              {inv.branchName ? ` · ${inv.branchName}` : " · Agency-wide"} · invited by {inv.invitedBy}
            </p>
          </div>
          {inv.expired ? (
            <Badge variant="destructive">Expired</Badge>
          ) : (
            <span className="flex items-center gap-1 text-xs text-muted-foreground">
              <Clock className="size-3.5" aria-hidden="true" /> Expires {dateFmt.format(new Date(inv.expiresAt))}
            </span>
          )}
          {inv.canManage ? (
            <div className="flex gap-1">
              <Button
                size="sm"
                variant="outline"
                disabled={pending}
                onClick={() => void run(() => resendInvitationAction(agencySlug, inv.id), `New invitation link sent to ${inv.email}`)}
              >
                <RotateCw /> Resend
              </Button>
              <Button size="sm" variant="ghost" disabled={pending} onClick={() => setRevoking(inv)} aria-label={`Revoke invitation for ${inv.email}`}>
                <X /> Revoke
              </Button>
            </div>
          ) : null}
        </li>
      ))}
      <ConfirmDialog
        open={revoking !== null}
        onOpenChange={(o) => !o && setRevoking(null)}
        title="Revoke this invitation?"
        description={`The link sent to ${revoking?.email ?? ""} will stop working and the seat is freed.`}
        confirmLabel="Revoke invitation"
        destructive
        pending={pending}
        onConfirm={async () => {
          if (revoking && (await run(() => revokeInvitationAction(agencySlug, revoking.id), "Invitation revoked"))) setRevoking(null);
        }}
      />
    </ul>
  );
}
