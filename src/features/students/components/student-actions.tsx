"use client";

import { useState } from "react";
import { CalendarPlus, ChevronDown, UserCog } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { useAction } from "@/hooks/use-action";
import { STUDENT_STATUS_LABELS, STUDENT_STATUSES } from "@/lib/leads/constants";
import { AssignDialog } from "@/features/leads/components/assign-dialog";
import { ScheduleFollowUpDialog } from "@/features/follow-ups/components/follow-up-dialogs";
import { assignStudentAction, changeStudentStatusAction } from "@/features/students/actions";
import type { StudentStatus } from "@/generated/prisma/enums";

export function StudentActions({
  agencySlug,
  student,
  perms,
  counsellors,
}: {
  agencySlug: string;
  student: { id: string; name: string; status: StudentStatus; assignedMembershipId: string | null };
  perms: { update: boolean; assign: boolean; followUps: boolean };
  counsellors: { id: string; name: string }[];
}) {
  const { run, pending } = useAction();
  const [dialog, setDialog] = useState<"assign" | "followup" | null>(null);
  const [nextStatus, setNextStatus] = useState<StudentStatus | null>(null);

  return (
    <div className="flex flex-wrap gap-2">
      {perms.update ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" disabled={pending}>
              Status: {STUDENT_STATUS_LABELS[student.status]} <ChevronDown />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuLabel className="text-xs text-muted-foreground">Change status</DropdownMenuLabel>
            {STUDENT_STATUSES.filter((s) => s !== student.status).map((s) => (
              <DropdownMenuItem key={s} onSelect={() => setNextStatus(s)}>
                {STUDENT_STATUS_LABELS[s]}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
      {perms.followUps ? (
        <Button variant="outline" onClick={() => setDialog("followup")}>
          <CalendarPlus /> Follow-up
        </Button>
      ) : null}
      {perms.assign ? (
        <Button variant="outline" onClick={() => setDialog("assign")}>
          <UserCog /> Assign
        </Button>
      ) : null}

      <ConfirmDialog
        open={nextStatus !== null}
        onOpenChange={(o) => !o && setNextStatus(null)}
        title={nextStatus ? `Mark as ${STUDENT_STATUS_LABELS[nextStatus]}?` : ""}
        description={
          nextStatus === "ACTIVE"
            ? "Active students count towards your plan's active-client limit."
            : "Only Active students count towards your plan's active-client limit, so this frees capacity."
        }
        confirmLabel="Change status"
        pending={pending}
        onConfirm={async () => {
          if (nextStatus && (await run(() => changeStudentStatusAction(agencySlug, { studentId: student.id, status: nextStatus }), `Status changed to ${STUDENT_STATUS_LABELS[nextStatus]}`)))
            setNextStatus(null);
        }}
      />
      <AssignDialog
        key={`assign-${dialog === "assign"}`}
        open={dialog === "assign"}
        onOpenChange={(o) => !o && setDialog(null)}
        title={`Assign ${student.name}`}
        current={student.assignedMembershipId}
        counsellors={counsellors}
        withReason={false}
        pending={pending}
        onSubmit={async (v) => {
          if (await run(() => assignStudentAction(agencySlug, { studentId: student.id, membershipId: v.membershipId }), "Counsellor updated")) setDialog(null);
        }}
      />
      {dialog === "followup" ? (
        <ScheduleFollowUpDialog
          agencySlug={agencySlug}
          target={{ studentId: student.id, name: student.name }}
          open
          onOpenChange={(o) => !o && setDialog(null)}
          counsellors={perms.assign ? counsellors : undefined}
        />
      ) : null}
    </div>
  );
}
