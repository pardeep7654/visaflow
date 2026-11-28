"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { FormAlert } from "@/components/shared/form-alert";
import { FormField, describedBy } from "@/components/shared/form-field";
import { SelectField } from "@/components/shared/select-field";
import { useServerForm } from "@/hooks/use-server-form";
import type { ActionResult } from "@/lib/action-result";
import {
  DESTINATION_COUNTRIES,
  EDUCATION_LEVEL_LABELS,
  EDUCATION_LEVELS,
  LEAD_PRIORITIES,
  LEAD_PRIORITY_LABELS,
  VISA_TYPE_LABELS,
  VISA_TYPES,
} from "@/lib/leads/constants";
import { PHONE_COUNTRIES } from "@/lib/phone";
import { leadSchema, type LeadInput } from "@/lib/validations/leads";
import type { DuplicateMatch } from "@/server/services/lead.service";
import { createLeadAction, updateLeadAction } from "@/features/leads/actions";
import { DuplicateDialog } from "./duplicate-dialog";

export type LeadFormOptions = {
  branches: { id: string; name: string }[];
  sources: { id: string; name: string }[];
  counsellors: { id: string; name: string; branchIds: string[] | "all" }[];
  canAssign: boolean;
  canChooseBranch: boolean;
};

type Result = { status: "created"; leadId: string } | { status: "updated" } | { status: "duplicates"; matches: DuplicateMatch[] };

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <fieldset className="grid gap-4 border-b pb-6 last:border-0 last:pb-0">
      <legend className="mb-1 text-sm font-semibold">{title}</legend>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{children}</div>
    </fieldset>
  );
}

export function LeadForm({
  agencySlug,
  options,
  leadId,
  defaults,
}: {
  agencySlug: string;
  options: LeadFormOptions;
  /** Present when editing. */
  leadId?: string;
  defaults?: LeadInput;
}) {
  const router = useRouter();
  const editing = !!leadId;
  const [duplicates, setDuplicates] = useState<DuplicateMatch[] | null>(null);
  const form = useForm({
    resolver: zodResolver(leadSchema),
    defaultValues: defaults ?? {
      fullName: "",
      phone: "",
      phoneCountry: "IN",
      email: "",
      altPhone: "",
      priority: "MEDIUM",
      branchId: options.branches.length === 1 ? options.branches[0]!.id : "",
      acknowledgeDuplicates: false,
    },
  });
  const { errors } = form.formState;
  const branchId = useWatch({ control: form.control, name: "branchId" });

  const { onSubmit, pending, formError } = useServerForm(
    form,
    (values): Promise<ActionResult<Result>> =>
      (editing ? updateLeadAction(agencySlug, leadId, values as LeadInput) : createLeadAction(agencySlug, values as LeadInput)) as Promise<ActionResult<Result>>,
    {
      onSuccess: (data) => {
        if (data.status === "duplicates") {
          setDuplicates(data.matches);
          return;
        }
        toast.success(editing ? "Lead updated" : "Lead created");
        router.push(`/${agencySlug}/leads/${data.status === "created" ? data.leadId : leadId}`);
      },
    },
  );

  const confirmDuplicates = () => {
    form.setValue("acknowledgeDuplicates", true);
    setDuplicates(null);
    void onSubmit();
  };

  const counsellors = options.counsellors.filter((c) => !branchId || c.branchIds === "all" || c.branchIds.includes(branchId));

  const text = (name: keyof LeadInput, label: string, props: React.ComponentProps<typeof Input> = {}, opts: { optional?: boolean; hint?: string } = {}) => (
    <FormField id={`lead-${name}`} label={label} optional={opts.optional} hint={opts.hint} error={errors[name]?.message as string | undefined}>
      <Input
        id={`lead-${name}`}
        className="h-9"
        aria-invalid={!!errors[name]}
        aria-describedby={describedBy(`lead-${name}`, errors[name]?.message as string | undefined, !!opts.hint)}
        {...props}
        {...form.register(name)}
      />
    </FormField>
  );

  return (
    <form onSubmit={onSubmit} noValidate className="grid gap-6">
      {formError ? <FormAlert>{formError.message}</FormAlert> : null}

      <Section title="Contact">
        {text("fullName", "Full name", { autoComplete: "off", placeholder: "Harpreet Kaur" })}
        <SelectField
          control={form.control}
          name="phoneCountry"
          label="Phone country"
          options={PHONE_COUNTRIES.map((c) => ({ value: c.code, label: c.label }))}
          hint="Numbers with a + code ignore this"
        />
        {text("phone", "Phone", { type: "tel", inputMode: "tel", placeholder: "98140 12345" })}
        {text("altPhone", "Alternate phone", { type: "tel", inputMode: "tel" }, { optional: true })}
        {text("email", "Email", { type: "email", inputMode: "email" }, { optional: true })}
        {text("city", "City", {}, { optional: true })}
        {text("state", "State", {}, { optional: true })}
      </Section>

      <Section title="Interest">
        <SelectField
          control={form.control}
          name="countryOfInterest"
          label="Country of interest"
          optional
          noneLabel="Not decided"
          options={DESTINATION_COUNTRIES.map((c) => ({ value: c, label: c }))}
          error={errors.countryOfInterest?.message}
        />
        {text("preferredDestination", "Preferred city / institution", { placeholder: "Toronto, Seneca College" }, { optional: true })}
        <SelectField
          control={form.control}
          name="visaType"
          label="Visa type"
          optional
          noneLabel="Not specified"
          options={VISA_TYPES.map((v) => ({ value: v, label: VISA_TYPE_LABELS[v] }))}
          error={errors.visaType?.message}
        />
        {text("interestedCourse", "Interested course", { placeholder: "PG Diploma, Business" }, { optional: true })}
        <SelectField
          control={form.control}
          name="educationLevel"
          label="Highest education"
          optional
          noneLabel="Not specified"
          options={EDUCATION_LEVELS.map((v) => ({ value: v, label: EDUCATION_LEVEL_LABELS[v] }))}
          error={errors.educationLevel?.message}
        />
        {text("intake", "Target intake", { type: "month" }, { optional: true })}
        {text("budget", "Budget (₹)", { inputMode: "decimal", placeholder: "1500000" }, { optional: true })}
      </Section>

      <Section title="Tracking">
        <SelectField
          control={form.control}
          name="sourceId"
          label="Lead source"
          optional
          noneLabel="Unknown"
          options={options.sources.map((s) => ({ value: s.id, label: s.name }))}
          error={errors.sourceId?.message}
        />
        <SelectField
          control={form.control}
          name="priority"
          label="Priority"
          options={LEAD_PRIORITIES.map((p) => ({ value: p, label: LEAD_PRIORITY_LABELS[p] }))}
        />
        {!editing && options.canChooseBranch && options.branches.length > 1 ? (
          <SelectField
            control={form.control}
            name="branchId"
            label="Branch"
            options={options.branches.map((b) => ({ value: b.id, label: b.name }))}
            error={errors.branchId?.message}
          />
        ) : null}
        {!editing && options.canAssign ? (
          <SelectField
            control={form.control}
            name="assignedMembershipId"
            label="Counsellor"
            optional
            noneLabel="Unassigned"
            options={counsellors.map((c) => ({ value: c.id, label: c.name }))}
            error={errors.assignedMembershipId?.message}
          />
        ) : null}
      </Section>

      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" onClick={() => router.back()} disabled={pending}>
          Cancel
        </Button>
        <Button type="submit" disabled={pending}>
          {pending ? <Loader2 className="animate-spin" /> : null}
          {editing ? "Save lead" : "Create lead"}
        </Button>
      </div>

      <DuplicateDialog
        agencySlug={agencySlug}
        matches={duplicates ?? []}
        open={duplicates !== null}
        onOpenChange={(o) => !o && setDuplicates(null)}
        onConfirm={confirmDuplicates}
        pending={pending}
      />
    </form>
  );
}
