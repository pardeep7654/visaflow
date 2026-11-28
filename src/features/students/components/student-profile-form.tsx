"use client";

import { useRouter } from "next/navigation";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { FormAlert } from "@/components/shared/form-alert";
import { FormField, describedBy } from "@/components/shared/form-field";
import { SelectField } from "@/components/shared/select-field";
import { useServerForm } from "@/hooks/use-server-form";
import { VISA_TYPE_LABELS, VISA_TYPES } from "@/lib/leads/constants";
import { PHONE_COUNTRIES } from "@/lib/phone";
import { GENDERS, MARITAL_STATUSES, studentProfileSchema, type StudentProfileInput } from "@/lib/validations/leads";
import { updateStudentProfileAction } from "@/features/students/actions";

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <fieldset className="grid gap-4 border-b pb-6 last:border-0 last:pb-0">
      <legend className="mb-1 text-sm font-semibold">{title}</legend>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{children}</div>
    </fieldset>
  );
}

export function StudentProfileForm({ agencySlug, defaults, readOnly }: { agencySlug: string; defaults: StudentProfileInput; readOnly: boolean }) {
  const router = useRouter();
  const form = useForm({ resolver: zodResolver(studentProfileSchema), defaultValues: defaults });
  const { errors, isDirty } = form.formState;
  const { onSubmit, pending, formError } = useServerForm(form, (v) => updateStudentProfileAction(agencySlug, v as StudentProfileInput), {
    onSuccess: () => {
      toast.success("Profile saved");
      form.reset(form.getValues());
      router.refresh();
    },
  });

  const text = (name: keyof StudentProfileInput, label: string, props: React.ComponentProps<typeof Input> = {}, optional = true) => (
    <FormField id={`st-${name}`} label={label} optional={optional} error={errors[name]?.message as string | undefined}>
      <Input
        id={`st-${name}`}
        className="h-9"
        disabled={readOnly}
        aria-invalid={!!errors[name]}
        aria-describedby={describedBy(`st-${name}`, errors[name]?.message as string | undefined)}
        {...props}
        {...form.register(name)}
      />
    </FormField>
  );

  return (
    <form onSubmit={onSubmit} noValidate className="grid gap-6">
      {formError ? <FormAlert>{formError.message}</FormAlert> : null}
      <Section title="Personal details">
        {text("fullName", "Full name (as on passport)", {}, false)}
        {text("dateOfBirth", "Date of birth", { type: "date" })}
        <SelectField control={form.control} name="gender" label="Gender" optional noneLabel="Not specified" options={GENDERS.map((g) => ({ value: g, label: g }))} disabled={readOnly} />
        <SelectField control={form.control} name="maritalStatus" label="Marital status" optional noneLabel="Not specified" options={MARITAL_STATUSES.map((g) => ({ value: g, label: g }))} disabled={readOnly} />
        {text("nationality", "Nationality", { placeholder: "Indian" })}
      </Section>
      <Section title="Contact">
        <SelectField control={form.control} name="phoneCountry" label="Phone country" options={PHONE_COUNTRIES.map((c) => ({ value: c.code, label: c.label }))} disabled={readOnly} />
        {text("phone", "Phone", { type: "tel", inputMode: "tel" }, false)}
        {text("altPhone", "Alternate phone", { type: "tel", inputMode: "tel" })}
        {text("email", "Email", { type: "email", inputMode: "email" })}
        {text("addressLine1", "Address line 1")}
        {text("addressLine2", "Address line 2")}
        {text("city", "City")}
        {text("state", "State")}
        {text("postalCode", "PIN / postal code")}
      </Section>
      <Section title="Study plans">
        {text("preferredCountries", "Preferred countries", { placeholder: "Canada, Australia" })}
        <SelectField control={form.control} name="visaType" label="Visa type" optional noneLabel="Not specified" options={VISA_TYPES.map((v) => ({ value: v, label: VISA_TYPE_LABELS[v] }))} disabled={readOnly} />
        {text("intake", "Target intake", { type: "month" })}
        <FormField id="st-preferredCourses" label="Course preferences" optional error={errors.preferredCourses?.message} className="sm:col-span-2 lg:col-span-3">
          <Textarea id="st-preferredCourses" rows={2} disabled={readOnly} {...form.register("preferredCourses")} placeholder="PG Diploma in Business Analytics; Bachelor of IT" />
        </FormField>
      </Section>
      {!readOnly ? (
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" disabled={!isDirty || pending} onClick={() => form.reset()}>
            Discard changes
          </Button>
          <Button type="submit" disabled={!isDirty || pending}>
            {pending ? <Loader2 className="animate-spin" /> : null} Save profile
          </Button>
        </div>
      ) : null}
    </form>
  );
}
