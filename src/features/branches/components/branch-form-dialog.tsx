"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Controller, useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { FormAlert } from "@/components/shared/form-alert";
import { FormField, describedBy } from "@/components/shared/form-field";
import { useServerForm } from "@/hooks/use-server-form";
import type { ActionResult } from "@/lib/action-result";
import { INDIAN_STATES } from "@/lib/constants/regions";
import { branchSchema, type BranchInput } from "@/lib/validations/team";
import { createBranchAction, updateBranchAction } from "@/features/branches/actions";

const EMPTY: BranchInput = { name: "", code: "", phone: "", email: "", addressLine1: "", addressLine2: "", city: "", state: undefined as unknown as "Punjab", postalCode: "" };

export function BranchFormDialog({
  agencySlug,
  branch,
  trigger,
  open: controlledOpen,
  onOpenChange,
}: {
  agencySlug: string;
  /** Present when editing. */
  branch?: { id: string } & BranchInput;
  trigger?: React.ReactNode;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const router = useRouter();
  const [uncontrolledOpen, setUncontrolledOpen] = useState(false);
  const open = controlledOpen ?? uncontrolledOpen;
  const setOpen = onOpenChange ?? setUncontrolledOpen;
  const editing = !!branch;

  const form = useForm({ resolver: zodResolver(branchSchema), defaultValues: branch ?? EMPTY });
  const { errors } = form.formState;
  const { onSubmit, pending, formError, setFormError } = useServerForm(
    form,
    (values): Promise<ActionResult<unknown>> =>
      editing ? updateBranchAction(agencySlug, branch.id, values as BranchInput) : createBranchAction(agencySlug, values as BranchInput),
    {
      onSuccess: () => {
        toast.success(editing ? "Branch updated" : "Branch created");
        setOpen(false);
        if (!editing) form.reset(EMPTY);
        router.refresh();
      },
    },
  );

  const field = (name: keyof BranchInput, label: string, props: React.ComponentProps<typeof Input> = {}, opts: { optional?: boolean; span?: boolean; hint?: string } = {}) => (
    <FormField id={`branch-${name}`} label={label} optional={opts.optional} hint={opts.hint} error={errors[name]?.message} className={opts.span ? "sm:col-span-2" : undefined}>
      <Input
        id={`branch-${name}`}
        className="h-9"
        aria-invalid={!!errors[name]}
        aria-describedby={describedBy(`branch-${name}`, errors[name]?.message, !!opts.hint)}
        {...props}
        {...form.register(name)}
      />
    </FormField>
  );

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) setFormError(null);
      }}
    >
      {trigger ? <DialogTrigger asChild>{trigger}</DialogTrigger> : null}
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{editing ? "Edit branch" : "New branch"}</DialogTitle>
          <DialogDescription>Branch details appear on client documents and staff assignments.</DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} noValidate className="grid gap-4">
          {formError ? <FormAlert>{formError.message}</FormAlert> : null}
          <div className="grid gap-4 sm:grid-cols-2">
            {field("name", "Branch name", { placeholder: "Mohali" })}
            {field("code", "Branch code", { placeholder: "MOH", className: "h-9 uppercase" }, { hint: "Short unique code, e.g. MOH" })}
            {field("phone", "Phone", { type: "tel", inputMode: "tel" }, { optional: true })}
            {field("email", "Email", { type: "email", inputMode: "email" }, { optional: true })}
            {field("addressLine1", "Address line 1", {}, { optional: true, span: true })}
            {field("addressLine2", "Address line 2", {}, { optional: true, span: true })}
            {field("city", "City")}
            <FormField id="branch-state" label="State / UT" error={errors.state?.message}>
              <Controller
                control={form.control}
                name="state"
                render={({ field: f }) => (
                  <Select value={f.value ?? ""} onValueChange={f.onChange}>
                    <SelectTrigger id="branch-state" className="h-9! w-full" aria-invalid={!!errors.state} onBlur={f.onBlur}>
                      <SelectValue placeholder="Select state" />
                    </SelectTrigger>
                    <SelectContent>
                      {INDIAN_STATES.map((s) => (
                        <SelectItem key={s} value={s}>
                          {s}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              />
            </FormField>
            {field("postalCode", "PIN code", { inputMode: "numeric" }, { optional: true })}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setOpen(false)} disabled={pending}>
              Cancel
            </Button>
            <Button type="submit" disabled={pending}>
              {pending ? <Loader2 className="animate-spin" /> : null}
              {editing ? "Save branch" : "Create branch"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
