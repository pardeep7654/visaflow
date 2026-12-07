"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRightLeft, ChevronDown, Pencil, Trash2, UserCog } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { useAction } from "@/hooks/use-action";
import { APPLICATION_STATUS_LABELS, CHECKLIST_GATED_STATUSES, REASON_REQUIRED_STATUSES } from "@/lib/applications/constants";
import { AssignDialog } from "@/features/leads/components/assign-dialog";
import { assignApplicationAction, changeApplicationStatusAction, deleteApplicationAction } from "@/features/applications/actions";
import type { ApplicationStatus } from "@/generated/prisma/enums";

function StatusReasonDialog({ to, onClose, onConfirm, pending }: { to: ApplicationStatus | null; onClose: () => void; onConfirm: (reason: string) => void; pending: boolean }) {
  const [reason, setReason] = useState("");
  const required = !!to && REASON_REQUIRED_STATUSES.includes(to);
  return (
    <Dialog open={!!to} onOpenChange={(o) => { if (!o) { onClose(); setReason(""); } }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Move to {to ? APPLICATION_STATUS_LABELS[to] : ""}</DialogTitle>
          <DialogDescription>{required ? "A reason is required and is kept in the status history." : "Optionally add a note for the status history."}</DialogDescription>
        </DialogHeader>
        <div className="grid gap-1.5">
          <Label htmlFor="status-reason">
            Reason {required ? null : <span className="font-normal text-muted-foreground">(optional)</span>}
          </Label>
          <Textarea id="status-reason" rows={3} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={pending}>
            Cancel
          </Button>
          <Button
            variant={to === "REFUSED" || to === "WITHDRAWN" ? "destructive" : "default"}
            disabled={pending || (required && reason.trim().length < 3)}
            onClick={() => {
              onConfirm(reason.trim());
              setReason("");
            }}
          >
            Move
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function ApplicationActions({
  agencySlug,
  application,
  nextStatuses,
  ready,
  perms,
  assignees,
}: {
  agencySlug: string;
  application: { id: string; referenceNo: string; status: ApplicationStatus; version: number; assignedMembershipId: string | null };
  nextStatuses: ApplicationStatus[];
  /** Checklist complete (required items verified or waived). */
  ready: boolean;
  perms: { manage: boolean; assign: boolean };
  assignees: { id: string; name: string }[];
}) {
  const router = useRouter();
  const { run, pending } = useAction();
  const [reasonFor, setReasonFor] = useState<ApplicationStatus | null>(null);
  const [assigning, setAssigning] = useState(false);
  const [deleting, setDeleting] = useState(false);
  if (!perms.manage) return null;

  const move = (status: ApplicationStatus, reason: string | null) =>
    run(
      () => changeApplicationStatusAction(agencySlug, { applicationId: application.id, status, expectedVersion: application.version, reason }),
      `Moved to ${APPLICATION_STATUS_LABELS[status]}`,
    );

  return (
    <div className="flex flex-wrap items-center gap-2">
      {nextStatuses.length ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button disabled={pending}>
              <ArrowRightLeft /> Move to <ChevronDown />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuLabel>Next status</DropdownMenuLabel>
            {nextStatuses.map((s) => {
              const blocked = CHECKLIST_GATED_STATUSES.includes(s) && !ready;
              return (
                <DropdownMenuItem
                  key={s}
                  disabled={blocked}
                  onSelect={() => (REASON_REQUIRED_STATUSES.includes(s) ? setReasonFor(s) : void move(s, null))}
                >
                  {APPLICATION_STATUS_LABELS[s]}
                  {blocked ? <span className="ml-auto pl-3 text-xs text-muted-foreground">checklist incomplete</span> : null}
                </DropdownMenuItem>
              );
            })}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline">
            More <ChevronDown />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {application.status !== "CLOSED" ? (
            <DropdownMenuItem asChild>
              <Link href={`/${agencySlug}/applications/${application.id}/edit`}>
                <Pencil /> Edit details
              </Link>
            </DropdownMenuItem>
          ) : null}
          {perms.assign ? (
            <DropdownMenuItem onSelect={() => setAssigning(true)}>
              <UserCog /> Change counsellor…
            </DropdownMenuItem>
          ) : null}
          {application.status === "DRAFT" ? (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onSelect={() => setDeleting(true)}>
                <Trash2 /> Delete draft…
              </DropdownMenuItem>
            </>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>

      <StatusReasonDialog
        to={reasonFor}
        pending={pending}
        onClose={() => setReasonFor(null)}
        onConfirm={async (reason) => {
          if (reasonFor && (await move(reasonFor, reason))) setReasonFor(null);
        }}
      />
      <AssignDialog
        open={assigning}
        onOpenChange={setAssigning}
        title="Responsible counsellor"
        current={application.assignedMembershipId}
        counsellors={assignees}
        withReason={false}
        pending={pending}
        onSubmit={async ({ membershipId }) => {
          if (await run(() => assignApplicationAction(agencySlug, { applicationId: application.id, membershipId: membershipId || null }), "Counsellor updated")) setAssigning(false);
        }}
      />
      <ConfirmDialog
        open={deleting}
        onOpenChange={setDeleting}
        title={`Delete draft ${application.referenceNo}?`}
        description="Drafts can be deleted; its documents stay on the student's file. Applications that have progressed must be withdrawn or closed instead."
        confirmLabel="Delete draft"
        destructive
        pending={pending}
        onConfirm={async () => {
          if (await run(() => deleteApplicationAction(agencySlug, application.id), "Draft deleted")) router.push(`/${agencySlug}/applications`);
        }}
      />
    </div>
  );
}
