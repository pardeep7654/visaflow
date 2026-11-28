"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Archive, ArchiveRestore, CalendarPlus, ChevronDown, GraduationCap, Pencil, UserCog } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { useAction } from "@/hooks/use-action";
import { LEAD_STATUS_LABELS, LEAD_TRANSITIONS } from "@/lib/leads/constants";
import { assignLeadAction, changeLeadStatusAction, setLeadArchivedAction } from "@/features/leads/actions";
import { ScheduleFollowUpDialog } from "@/features/follow-ups/components/follow-up-dialogs";
import type { LeadStatus } from "@/generated/prisma/enums";
import { AssignDialog } from "./assign-dialog";
import { ConvertDialog } from "./convert-dialog";
import { LostReasonDialog } from "./lost-reason-dialog";

export type LeadActionPerms = {
  update: boolean;
  assign: boolean;
  convert: boolean;
  archive: boolean;
  followUps: boolean;
  moveBranch: boolean;
};

export function LeadActions({
  agencySlug,
  lead,
  perms,
  counsellors,
  branches,
  openConvert,
}: {
  agencySlug: string;
  lead: { id: string; name: string; status: LeadStatus; archived: boolean; assignedMembershipId: string | null; branchId: string; studentId: string | null };
  perms: LeadActionPerms;
  counsellors: { id: string; name: string }[];
  branches: { id: string; name: string }[];
  openConvert: boolean;
}) {
  const router = useRouter();
  const { run, pending } = useAction();
  const [dialog, setDialog] = useState<"assign" | "convert" | "lost" | "archive" | "followup" | null>(
    openConvert && perms.convert && lead.status === "INTERESTED" ? "convert" : null,
  );
  const close = () => setDialog(null);
  const targets = LEAD_TRANSITIONS[lead.status];
  const active = !lead.archived && lead.status !== "CONVERTED";

  return (
    <div className="flex flex-wrap gap-2">
      {lead.studentId ? (
        <Button asChild>
          <Link href={`/${agencySlug}/students/${lead.studentId}`}>
            <GraduationCap /> View student
          </Link>
        </Button>
      ) : null}
      {active && perms.convert && lead.status === "INTERESTED" ? (
        <Button onClick={() => setDialog("convert")}>
          <GraduationCap /> Convert to student
        </Button>
      ) : null}
      {active && perms.update && targets.length ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" disabled={pending}>
              Move to <ChevronDown />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {targets.map((t) => (
              <DropdownMenuItem
                key={t}
                onSelect={() =>
                  t === "LOST" ? setDialog("lost") : void run(() => changeLeadStatusAction(agencySlug, { leadId: lead.id, toStatus: t }), `Moved to ${LEAD_STATUS_LABELS[t]}`)
                }
              >
                {LEAD_STATUS_LABELS[t]}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
      {active && perms.followUps ? (
        <Button variant="outline" onClick={() => setDialog("followup")}>
          <CalendarPlus /> Follow-up
        </Button>
      ) : null}
      {active && perms.assign ? (
        <Button variant="outline" onClick={() => setDialog("assign")}>
          <UserCog /> Assign
        </Button>
      ) : null}
      {active && perms.update ? (
        <Button asChild variant="outline">
          <Link href={`/${agencySlug}/leads/${lead.id}/edit`}>
            <Pencil /> Edit
          </Link>
        </Button>
      ) : null}
      {perms.archive ? (
        <Button variant="ghost" onClick={() => setDialog("archive")} disabled={pending}>
          {lead.archived ? <ArchiveRestore /> : <Archive />} {lead.archived ? "Restore" : "Archive"}
        </Button>
      ) : null}

      <AssignDialog
        key={`assign-${dialog === "assign"}`}
        open={dialog === "assign"}
        onOpenChange={(o) => !o && close()}
        title={`Assign ${lead.name}`}
        current={lead.assignedMembershipId}
        counsellors={counsellors}
        branches={perms.moveBranch ? branches : undefined}
        currentBranchId={lead.branchId}
        pending={pending}
        onSubmit={async (v) => {
          if (await run(() => assignLeadAction(agencySlug, { leadId: lead.id, membershipId: v.membershipId, branchId: v.branchId, reason: v.reason }), "Assignment saved")) close();
        }}
      />
      {dialog === "convert" ? (
        <ConvertDialog
          agencySlug={agencySlug}
          lead={{ id: lead.id, name: lead.name, assignedMembershipId: lead.assignedMembershipId }}
          counsellors={counsellors}
          open
          onOpenChange={(o) => {
            if (!o) {
              close();
              if (openConvert) router.replace(`/${agencySlug}/leads/${lead.id}`, { scroll: false });
            }
          }}
        />
      ) : null}
      <LostReasonDialog
        open={dialog === "lost"}
        onOpenChange={(o) => !o && close()}
        pending={pending}
        onConfirm={async (reason) => {
          if (await run(() => changeLeadStatusAction(agencySlug, { leadId: lead.id, toStatus: "LOST", reason }), "Lead marked as lost")) close();
        }}
      />
      <ConfirmDialog
        open={dialog === "archive"}
        onOpenChange={(o) => !o && close()}
        title={lead.archived ? `Restore ${lead.name}?` : `Archive ${lead.name}?`}
        description={
          lead.archived
            ? "The lead returns to lists and the pipeline."
            : "The lead is hidden from lists and the pipeline. Nothing is deleted — history, notes and follow-ups are kept and it can be restored."
        }
        confirmLabel={lead.archived ? "Restore lead" : "Archive lead"}
        destructive={!lead.archived}
        pending={pending}
        onConfirm={async () => {
          if (await run(() => setLeadArchivedAction(agencySlug, lead.id, !lead.archived), lead.archived ? "Lead restored" : "Lead archived")) close();
        }}
      />
      {dialog === "followup" ? (
        <ScheduleFollowUpDialog
          agencySlug={agencySlug}
          target={{ leadId: lead.id, name: lead.name }}
          open
          onOpenChange={(o) => !o && close()}
          counsellors={perms.assign ? counsellors : undefined}
          defaultAssignee={null}
        />
      ) : null}
    </div>
  );
}
