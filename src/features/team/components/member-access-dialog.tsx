"use client";

import { useRouter } from "next/navigation";
import { Controller, useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { FormAlert } from "@/components/shared/form-alert";
import { FormField } from "@/components/shared/form-field";
import { useServerForm } from "@/hooks/use-server-form";
import { ROLE_DESCRIPTIONS, ROLE_LABELS } from "@/lib/permissions";
import { updateMemberAccessSchema, type UpdateMemberAccessInput } from "@/lib/validations/team";
import { updateMemberAccessAction } from "@/features/team/actions";
import type { MembershipRole } from "@/generated/prisma/enums";
import type { BranchOption } from "./invite-dialog";

const NO_BRANCH = "__none__";

/** Role assignment dialog: change a member's role and branch. */
export function MemberAccessDialog({
  agencySlug,
  member,
  roles,
  branches,
  rolesNeedingBranch,
  open,
  onOpenChange,
}: {
  agencySlug: string;
  member: { id: string; name: string; role: MembershipRole; branchId: string | null; managesBranch: string | null };
  roles: MembershipRole[];
  branches: BranchOption[];
  rolesNeedingBranch: MembershipRole[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const router = useRouter();
  const defaults: UpdateMemberAccessInput = { membershipId: member.id, role: member.role, branchId: member.branchId ?? "" };
  const form = useForm({ resolver: zodResolver(updateMemberAccessSchema), defaultValues: defaults });
  const role = useWatch({ control: form.control, name: "role" }) as MembershipRole;
  const branchId = useWatch({ control: form.control, name: "branchId" });
  const branchRequired = rolesNeedingBranch.includes(role);
  const { errors } = form.formState;

  const { onSubmit, pending, formError, setFormError } = useServerForm(form, (v) => updateMemberAccessAction(agencySlug, v as UpdateMemberAccessInput), {
    onSuccess: () => {
      toast.success(`Access updated for ${member.name}`);
      onOpenChange(false);
      router.refresh();
    },
  });

  // The member's current role stays selectable even if the actor couldn't assign it anew.
  const roleOptions = roles.includes(member.role) ? roles : [member.role, ...roles];
  const losesManagement = member.managesBranch && (role !== "BRANCH_MANAGER" || (branchId || null) !== member.branchId);

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        onOpenChange(o);
        if (!o) {
          setFormError(null);
          form.reset(defaults);
        }
      }}
    >
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Change access — {member.name}</DialogTitle>
          <DialogDescription>Changes apply on the member&apos;s next page load.</DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} noValidate className="grid gap-4">
          {formError ? <FormAlert>{formError.message}</FormAlert> : null}
          <FormField id="access-role" label="Role" error={errors.role?.message} hint={ROLE_DESCRIPTIONS[role]}>
            <Controller
              control={form.control}
              name="role"
              render={({ field }) => (
                <Select value={field.value} onValueChange={field.onChange}>
                  <SelectTrigger id="access-role" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {roleOptions.map((r) => (
                      <SelectItem key={r} value={r} disabled={!roles.includes(r)}>
                        {ROLE_LABELS[r]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            />
          </FormField>
          <FormField id="access-branch" label="Branch" optional={!branchRequired} error={errors.branchId?.message}>
            <Controller
              control={form.control}
              name="branchId"
              render={({ field }) => (
                <Select value={field.value || NO_BRANCH} onValueChange={(v) => field.onChange(v === NO_BRANCH ? "" : v)}>
                  <SelectTrigger id="access-branch" className="w-full" aria-invalid={!!errors.branchId}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NO_BRANCH} disabled={branchRequired}>
                      {branchRequired ? "Select a branch" : "No branch (agency-wide)"}
                    </SelectItem>
                    {branches.map((b) => (
                      <SelectItem key={b.id} value={b.id}>
                        {b.name} ({b.code})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            />
          </FormField>
          {losesManagement ? (
            <FormAlert tone="info">They will stop managing the {member.managesBranch} branch.</FormAlert>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={pending}>
              Cancel
            </Button>
            <Button type="submit" disabled={pending}>
              {pending ? <Loader2 className="animate-spin" /> : null}
              Save access
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
