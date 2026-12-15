"use client";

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
import { DESTINATION_COUNTRIES, VISA_TYPE_LABELS, VISA_TYPES } from "@/lib/leads/constants";
import { applicationCreateSchema, type ApplicationCreateInput } from "@/lib/validations/applications";
import { createApplicationAction, updateApplicationAction } from "@/features/applications/actions";

export type CatalogueOption = { id: string; name: string; country: string; courses: { id: string; name: string; intakeMonths: number[] }[] };

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function ApplicationForm({
  agencySlug,
  studentId,
  applicationId,
  universities,
  assignees,
  canAssign,
  defaults,
}: {
  agencySlug: string;
  studentId: string;
  /** Present when editing. */
  applicationId?: string;
  universities: CatalogueOption[];
  /** Create only: who can be responsible for the application. */
  assignees?: { id: string; name: string }[];
  canAssign?: boolean;
  defaults?: Partial<ApplicationCreateInput>;
}) {
  const router = useRouter();
  const editing = !!applicationId;
  const form = useForm({
    resolver: zodResolver(applicationCreateSchema),
    defaultValues: {
      studentId,
      visaType: "STUDY",
      country: "Canada",
      universityId: "",
      courseId: "",
      intake: "",
      externalRef: "",
      deadline: "",
      assignedMembershipId: "",
      ...defaults,
    } as ApplicationCreateInput,
  });
  const { errors } = form.formState;
  const [country, universityId, courseId, visaType] = useWatch({ control: form.control, name: ["country", "universityId", "courseId", "visaType"] });

  const { onSubmit, pending, formError } = useServerForm(
    form,
    (parsed): Promise<ActionResult<unknown>> => {
      // A course left over from a previously chosen university is dropped.
      const courseFits = universities.find((u) => u.id === parsed.universityId)?.courses.some((c) => c.id === parsed.courseId);
      const values = { ...parsed, courseId: courseFits ? parsed.courseId : null };
      if (editing) {
        const { visaType, country, universityId, courseId, intake, externalRef, deadline } = values;
        return updateApplicationAction(agencySlug, { applicationId, visaType, country, universityId, courseId, intake, externalRef, deadline });
      }
      return createApplicationAction(agencySlug, values);
    },
    {
      onSuccess: (data) => {
        if (editing) {
          toast.success("Application updated");
          router.push(`/${agencySlug}/applications/${applicationId}`);
          router.refresh();
          return;
        }
        const created = data as { applicationId: string; referenceNo: string };
        toast.success(`Application ${created.referenceNo} created`);
        router.push(`/${agencySlug}/applications/${created.applicationId}`);
      },
    },
  );

  const countryUnis = universities.filter((u) => u.country === country);
  const uni = universities.find((u) => u.id === universityId);
  const courses = uni?.courses ?? [];
  const selectedCourse = courses.find((c) => c.id === courseId);

  return (
    <form onSubmit={onSubmit} noValidate className="grid gap-6">
      {formError ? <FormAlert>{formError.message}</FormAlert> : null}
      <div className="grid gap-4 sm:grid-cols-2">
        <SelectField control={form.control} name="visaType" label="Visa type" error={errors.visaType?.message} options={VISA_TYPES.map((v) => ({ value: v, label: VISA_TYPE_LABELS[v] }))} />
        <FormField id="app-country" label="Destination country" error={errors.country?.message}>
          <select
            id="app-country"
            className="h-9 w-full rounded-md border bg-transparent px-3 text-sm shadow-xs"
            aria-invalid={!!errors.country}
            {...form.register("country", {
              onChange: () => {
                form.setValue("universityId", "");
                form.setValue("courseId", "");
              },
            })}
          >
            {DESTINATION_COUNTRIES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </FormField>
        <SelectField
          control={form.control}
          name="universityId"
          label={visaType === "STUDY" ? "University" : "University / institution"}
          optional
          noneLabel="Not chosen yet"
          error={errors.universityId?.message}
          hint={countryUnis.length ? undefined : universities.length ? `No universities for ${country} in your catalogue.` : "Your catalogue is empty — ask an admin to add universities."}
          options={countryUnis.map((u) => ({ value: u.id, label: u.name }))}
          disabled={!countryUnis.length}
        />
        <SelectField
          control={form.control}
          name="courseId"
          label="Course"
          optional
          noneLabel={universityId ? "Not chosen yet" : "Choose a university first"}
          error={errors.courseId?.message}
          options={courses.map((c) => ({ value: c.id, label: c.name }))}
          disabled={!universityId || !courses.length}
          hint={selectedCourse?.intakeMonths.length ? `Intakes: ${selectedCourse.intakeMonths.map((m) => MONTHS[m - 1]).join(", ")}` : undefined}
        />
        <FormField id="app-intake" label="Intake" optional error={errors.intake?.message} hint="Month and year the programme starts">
          <Input id="app-intake" type="month" className="h-9" aria-invalid={!!errors.intake} aria-describedby={describedBy("app-intake", errors.intake?.message, true)} {...form.register("intake")} />
        </FormField>
        <FormField id="app-ref" label="Application number" optional error={errors.externalRef?.message} hint="University, portal or embassy reference">
          <Input id="app-ref" className="h-9" maxLength={80} aria-invalid={!!errors.externalRef} aria-describedby={describedBy("app-ref", errors.externalRef?.message, true)} {...form.register("externalRef")} />
        </FormField>
        <FormField id="app-deadline" label="Submission deadline" optional error={errors.deadline?.message} hint="Reminders go to the team before this date">
          <Input id="app-deadline" type="date" className="h-9" aria-invalid={!!errors.deadline} aria-describedby={describedBy("app-deadline", errors.deadline?.message, true)} {...form.register("deadline")} />
        </FormField>
        {!editing && canAssign && assignees?.length ? (
          <SelectField
            control={form.control}
            name="assignedMembershipId"
            label="Responsible counsellor"
            optional
            noneLabel="Student's counsellor (default)"
            error={errors.assignedMembershipId?.message}
            options={assignees.map((a) => ({ value: a.id, label: a.name }))}
          />
        ) : null}
      </div>
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" onClick={() => router.back()} disabled={pending}>
          Cancel
        </Button>
        <Button type="submit" disabled={pending}>
          {pending ? <Loader2 className="animate-spin" /> : null}
          {editing ? "Save changes" : "Create application"}
        </Button>
      </div>
    </form>
  );
}
