"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";

const NONE = "__none__";

/**
 * Assign / reassign dialog. Counsellor options are computed on the server for
 * the record's branch; the server re-validates eligibility on submit.
 */
export function AssignDialog({
  open,
  onOpenChange,
  title,
  current,
  counsellors,
  branches,
  currentBranchId,
  onSubmit,
  pending,
  withReason = true,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  title: string;
  current: string | null;
  counsellors: { id: string; name: string }[];
  /** Branch options (agency-wide users only). */
  branches?: { id: string; name: string }[];
  currentBranchId?: string;
  onSubmit: (v: { membershipId: string; branchId: string; reason: string }) => void;
  pending: boolean;
  withReason?: boolean;
}) {
  const [membershipId, setMembershipId] = useState(current ?? NONE);
  const [branchId, setBranchId] = useState(currentBranchId ?? "");
  const [reason, setReason] = useState("");
  const branchChanged = !!branches && !!currentBranchId && branchId !== currentBranchId;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>Only active team members who work in the record&apos;s branch can be assigned.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4">
          {branches && branches.length > 1 ? (
            <div className="grid gap-1.5">
              <Label htmlFor="assign-branch">Branch</Label>
              <Select value={branchId} onValueChange={setBranchId}>
                <SelectTrigger id="assign-branch" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {branches.map((b) => (
                    <SelectItem key={b.id} value={b.id}>
                      {b.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {branchChanged ? (
                <p className="text-xs text-muted-foreground">Moving branch keeps the counsellor only if they also work there. Pending follow-ups move too.</p>
              ) : null}
            </div>
          ) : null}
          <div className="grid gap-1.5">
            <Label htmlFor="assign-counsellor">Counsellor</Label>
            <Select value={membershipId} onValueChange={setMembershipId} disabled={branchChanged}>
              <SelectTrigger id="assign-counsellor" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NONE}>Unassigned</SelectItem>
                {counsellors.map((c) => (
                  <SelectItem key={c.id} value={c.id}>
                    {c.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {branchChanged ? <p className="text-xs text-muted-foreground">Save the branch move first, then choose a counsellor there.</p> : null}
          </div>
          {withReason ? (
            <div className="grid gap-1.5">
              <Label htmlFor="assign-reason">
                Reason <span className="font-normal text-muted-foreground">(optional)</span>
              </Label>
              <Textarea id="assign-reason" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} />
            </div>
          ) : null}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={pending}>
            Cancel
          </Button>
          <Button
            disabled={pending}
            onClick={() => onSubmit({ membershipId: branchChanged ? "" : membershipId === NONE ? "" : membershipId, branchId: branchChanged ? branchId : "", reason })}
          >
            {pending ? "Saving…" : "Save"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
