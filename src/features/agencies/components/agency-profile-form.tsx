"use client";

import { useRouter } from "next/navigation";
import { Controller, useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { FormAlert } from "@/components/shared/form-alert";
import { FormField, describedBy } from "@/components/shared/form-field";
import { useServerForm } from "@/hooks/use-server-form";
import { INDIAN_STATES } from "@/lib/constants/regions";
import { agencyProfileSchema, type AgencyProfileInput } from "@/lib/validations/team";
import { updateAgencyProfileAction } from "@/features/agencies/settings-actions";

function Section({ title, description, children }: { title: string; description: string; children: React.ReactNode }) {
  return (
    <section className="grid gap-5 border-b pb-6 last:border-0 last:pb-0 lg:grid-cols-[14rem_1fr] lg:gap-8">
      <div>
        <h2 className="text-sm font-semibold">{title}</h2>
        <p className="mt-1 text-xs text-muted-foreground">{description}</p>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">{children}</div>
    </section>
  );
}

export function AgencyProfileForm({ agencySlug, defaults }: { agencySlug: string; defaults: AgencyProfileInput }) {
  const router = useRouter();
  const form = useForm({ resolver: zodResolver(agencyProfileSchema), defaultValues: defaults });
  const { errors, isDirty } = form.formState;
  const { onSubmit, pending, formError } = useServerForm(
    form,
    (values) => updateAgencyProfileAction(agencySlug, values as AgencyProfileInput),
    {
      onSuccess: () => {
        toast.success("Agency profile saved");
        form.reset(form.getValues());
        router.refresh();
      },
    },
  );

  const text = (name: keyof AgencyProfileInput, label: string, props: React.ComponentProps<typeof Input> = {}, opts: { optional?: boolean; span?: boolean } = {}) => (
    <FormField id={name} label={label} optional={opts.optional} error={errors[name]?.message} className={opts.span ? "sm:col-span-2" : undefined}>
      <Input
        id={name}
        className="h-9"
        aria-invalid={!!errors[name]}
        aria-describedby={describedBy(name, errors[name]?.message)}
        {...props}
        {...form.register(name)}
      />
    </FormField>
  );

  return (
    <form onSubmit={onSubmit} noValidate className="grid gap-6">
      {formError ? <FormAlert>{formError.message}</FormAlert> : null}

      <Section title="Business details" description="Shown on invoices, receipts and client communication.">
        {text("name", "Agency name", { autoComplete: "organization" })}
        {text("legalName", "Registered business name", {}, { optional: true })}
        {text("gstin", "GSTIN", { className: "h-9 uppercase", placeholder: "03ABCDE1234F1Z5" }, { optional: true })}
        {text("registrationNumber", "Registration / licence no.", {}, { optional: true })}
        {text("establishedYear", "Established", { inputMode: "numeric", placeholder: "2015" }, { optional: true })}
        {text("website", "Website", { type: "url", placeholder: "https://" }, { optional: true })}
        <FormField id="about" label="About the agency" optional error={errors.about?.message} className="sm:col-span-2">
          <Textarea
            id="about"
            rows={3}
            placeholder="Study visas, PR and visitor visas for Canada, Australia and the UK."
            aria-invalid={!!errors.about}
            {...form.register("about")}
          />
        </FormField>
      </Section>

      <Section title="Contact" description="Primary contact details for the agency.">
        {text("email", "Email", { type: "email", inputMode: "email" })}
        {text("phone", "Phone", { type: "tel", inputMode: "tel" })}
      </Section>

      <Section title="Address" description="Registered office address.">
        {text("addressLine1", "Address line 1", {}, { optional: true, span: true })}
        {text("addressLine2", "Address line 2", {}, { optional: true, span: true })}
        {text("city", "City")}
        <FormField id="state" label="State / UT" error={errors.state?.message}>
          <Controller
            control={form.control}
            name="state"
            render={({ field }) => (
              <Select value={field.value ?? ""} onValueChange={field.onChange}>
                <SelectTrigger id="state" className="h-9! w-full" aria-invalid={!!errors.state} onBlur={field.onBlur}>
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
        {text("postalCode", "PIN code", { inputMode: "numeric", placeholder: "141001" }, { optional: true })}
      </Section>

      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" disabled={!isDirty || pending} onClick={() => form.reset()}>
          Discard changes
        </Button>
        <Button type="submit" disabled={!isDirty || pending}>
          {pending ? <Loader2 className="animate-spin" /> : null}
          {pending ? "Saving…" : "Save changes"}
        </Button>
      </div>
    </form>
  );
}
