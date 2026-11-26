"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Controller, useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Loader2, MailPlus } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { FormAlert } from "@/components/shared/form-alert";
import { FormField, describedBy } from "@/components/shared/form-field";
import { useServerForm } from "@/hooks/use-server-form";
import { ROLE_DESCRIPTIONS, ROLE_LABELS } from "@/lib/permissions";
import { inviteSchema, type InviteInput } from "@/lib/validations/team";
import { inviteMemberAction } from "@/features/team/actions";
import type { MembershipRole } from "@/generated/prisma/enums";

export type BranchOption = { id: string; name: string; code: string };

const NO_BRANCH = "__none__";

export function InviteDialog({
  agencySlug,
  roles,
  branches,
  rolesNeedingBranch,
  seatsFull,
}: {
  agencySlug: string;
  /** Roles the current user may assign (computed server-side). */
  roles: MembershipRole[];
  branches: BranchOption[];
  rolesNeedingBranch: MembershipRole[];
  seatsFull: boolean;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const defaults: InviteInput = { email: "", role: (roles.includes("COUNSELLOR") ? "COUNSELLOR" : roles[0]) ?? "COUNSELLOR", branchId: "" };
  const form = useForm({ resolver: zodResolver(inviteSchema), defaultValues: defaults });
  const { errors } = form.formState;
  const role = useWatch({ control: form.control, name: "role" });
  const branchRequired = rolesNeedingBranch.includes(role as MembershipRole);

  const { onSubmit, pending, formError, setFormError } = useServerForm(form, (v) => inviteMemberAction(agencySlug, v as InviteInput), {
    onSuccess: (data) => {
      toast.success(data.emailed ? "Invitation sent" : "Invitation created, but the email could not be sent. Use “Resend” to try again.");
      setOpen(false);
      form.reset(defaults);
      router.refresh();
    },
  });

  if (roles.length === 0) return null;

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) setFormError(null);
      }}
    >
      <DialogTrigger asChild>
        <Button disabled={seatsFull} title={seatsFull ? "All seats on your plan are in use" : undefined}>
          <MailPlus /> Invite employee
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Invite an employee</DialogTitle>
          <DialogDescription>They&apos;ll get an email with a secure link that expires in 7 days and works once.</DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} noValidate className="grid gap-4">
          {formError ? <FormAlert>{formError.message}</FormAlert> : null}
          <FormField id="invite-email" label="Work email" error={errors.email?.message}>
            <Input
              id="invite-email"
              type="email"
              inputMode="email"
              autoComplete="off"
              placeholder="colleague@agency.in"
              className="h-9"
              aria-invalid={!!errors.email}
              aria-describedby={describedBy("invite-email", errors.email?.message)}
              {...form.register("email")}
            />
          </FormField>
          <FormField id="invite-role" label="Role" error={errors.role?.message} hint={ROLE_DESCRIPTIONS[role as MembershipRole]}>
            <Controller
              control={form.control}
              name="role"
              render={({ field }) => (
                <Select value={field.value} onValueChange={field.onChange}>
                  <SelectTrigger id="invite-role" className="w-full" aria-describedby="invite-role-hint">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {roles.map((r) => (
                      <SelectItem key={r} value={r}>
                        {ROLE_LABELS[r]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            />
          </FormField>
          <FormField
            id="invite-branch"
            label="Branch"
            optional={!branchRequired}
            error={errors.branchId?.message}
            hint={branchRequired ? "This role works within one branch." : "Leave empty for agency-wide access."}
          >
            <Controller
              control={form.control}
              name="branchId"
              render={({ field }) => (
                <Select value={field.value || NO_BRANCH} onValueChange={(v) => field.onChange(v === NO_BRANCH ? "" : v)}>
                  <SelectTrigger id="invite-branch" className="w-full" aria-invalid={!!errors.branchId}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {!branchRequired ? <SelectItem value={NO_BRANCH}>No branch (agency-wide)</SelectItem> : <SelectItem value={NO_BRANCH} disabled>Select a branch</SelectItem>}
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
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setOpen(false)} disabled={pending}>
              Cancel
            </Button>
            <Button type="submit" disabled={pending}>
              {pending ? <Loader2 className="animate-spin" /> : null}
              Send invitation
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
