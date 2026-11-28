"use client";

import { useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { BookOpen, Languages, Pencil, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { useRouter } from "next/navigation";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { FormAlert } from "@/components/shared/form-alert";
import { FormField } from "@/components/shared/form-field";
import { SelectField } from "@/components/shared/select-field";
import { useAction } from "@/hooks/use-action";
import { useServerForm } from "@/hooks/use-server-form";
import {
  EDUCATION_LEVEL_LABELS,
  EDUCATION_LEVELS,
  TEST_SCORE_STATUS_LABELS,
  TEST_SCORE_STATUSES,
  TEST_TYPE_LABELS,
  TEST_TYPES,
} from "@/lib/leads/constants";
import { educationSchema, testScoreSchema, TEST_SCORE_RANGES, type EducationInput, type TestScoreInput } from "@/lib/validations/leads";
import { deleteEducationAction, deleteTestScoreAction, saveEducationAction, saveTestScoreAction } from "@/features/students/actions";
import type { EducationLevel, TestScoreStatus, TestType } from "@/generated/prisma/enums";

const dateFmt = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

// -----------------------------------------------------------------------------
// Education
// -----------------------------------------------------------------------------

export type EducationRow = {
  id: string;
  level: EducationLevel;
  institution: string;
  boardOrUniversity: string | null;
  fieldOfStudy: string | null;
  country: string | null;
  startYear: number | null;
  endYear: number | null;
  result: string | null;
  backlogs: number | null;
};

function EducationDialog({ agencySlug, studentId, row, onClose }: { agencySlug: string; studentId: string; row: EducationRow | null; onClose: () => void }) {
  const router = useRouter();
  const form = useForm({
    resolver: zodResolver(educationSchema),
    defaultValues: {
      studentId,
      educationId: row?.id ?? "",
      level: row?.level,
      institution: row?.institution ?? "",
      boardOrUniversity: row?.boardOrUniversity ?? "",
      fieldOfStudy: row?.fieldOfStudy ?? "",
      country: row?.country ?? "",
      startYear: row?.startYear ? String(row.startYear) : "",
      endYear: row?.endYear ? String(row.endYear) : "",
      result: row?.result ?? "",
      backlogs: row?.backlogs !== null && row?.backlogs !== undefined ? String(row.backlogs) : "",
    } as EducationInput,
  });
  const { errors } = form.formState;
  const { onSubmit, pending, formError } = useServerForm(form, (v) => saveEducationAction(agencySlug, v as EducationInput), {
    onSuccess: () => {
      toast.success("Education saved");
      onClose();
      router.refresh();
    },
  });
  const field = (name: keyof EducationInput, label: string, props: React.ComponentProps<typeof Input> = {}, optional = true) => (
    <FormField id={`ed-${name}`} label={label} optional={optional} error={errors[name]?.message as string | undefined}>
      <Input id={`ed-${name}`} className="h-9" aria-invalid={!!errors[name]} {...props} {...form.register(name)} />
    </FormField>
  );
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{row ? "Edit qualification" : "Add qualification"}</DialogTitle>
        </DialogHeader>
        <form onSubmit={onSubmit} noValidate className="grid gap-4">
          {formError ? <FormAlert>{formError.message}</FormAlert> : null}
          <div className="grid gap-4 sm:grid-cols-2">
            <SelectField control={form.control} name="level" label="Level" options={EDUCATION_LEVELS.map((l) => ({ value: l, label: EDUCATION_LEVEL_LABELS[l] }))} error={errors.level?.message} className="sm:col-span-2" />
            {field("institution", "Institution", { placeholder: "Govt. College, Ludhiana" }, false)}
            {field("boardOrUniversity", "Board / university", { placeholder: "PSEB / Panjab University" })}
            {field("fieldOfStudy", "Field of study", { placeholder: "Non-medical / B.Com" })}
            {field("country", "Country", { placeholder: "India" })}
            {field("startYear", "Start year", { inputMode: "numeric" })}
            {field("endYear", "Passing year", { inputMode: "numeric" })}
            {field("result", "Result", { placeholder: "78% / 8.2 CGPA" })}
            {field("backlogs", "Backlogs", { inputMode: "numeric" })}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
              Cancel
            </Button>
            <Button type="submit" disabled={pending}>
              {pending ? "Saving…" : "Save"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function EducationSection({ agencySlug, studentId, rows, canEdit }: { agencySlug: string; studentId: string; rows: EducationRow[]; canEdit: boolean }) {
  const { run, pending } = useAction();
  const [editing, setEditing] = useState<EducationRow | null | "new">(null);
  const [deleting, setDeleting] = useState<EducationRow | null>(null);
  return (
    <section className="grid gap-3" aria-labelledby="education-heading">
      <div className="flex items-center justify-between">
        <h2 id="education-heading" className="flex items-center gap-2 font-semibold">
          <BookOpen className="size-4 text-muted-foreground" aria-hidden="true" /> Education
        </h2>
        {canEdit ? (
          <Button size="sm" variant="outline" onClick={() => setEditing("new")}>
            <Plus /> Add
          </Button>
        ) : null}
      </div>
      {rows.length === 0 ? (
        <p className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">No qualifications recorded.</p>
      ) : (
        <ul className="divide-y rounded-xl border bg-card shadow-xs">
          {rows.map((r) => (
            <li key={r.id} className="flex flex-wrap items-start gap-3 px-4 py-3 text-sm">
              <div className="min-w-0 flex-1">
                <p className="font-medium">
                  {EDUCATION_LEVEL_LABELS[r.level]} · {r.institution}
                </p>
                <p className="text-xs text-muted-foreground">
                  {[r.boardOrUniversity, r.fieldOfStudy, r.country, [r.startYear, r.endYear].filter(Boolean).join("–")].filter(Boolean).join(" · ")}
                </p>
              </div>
              {r.result ? <Badge variant="secondary">{r.result}</Badge> : null}
              {r.backlogs ? <Badge variant="outline">{r.backlogs} backlog{r.backlogs === 1 ? "" : "s"}</Badge> : null}
              {canEdit ? (
                <div className="flex gap-1">
                  <Button size="icon-sm" variant="ghost" onClick={() => setEditing(r)} aria-label="Edit qualification">
                    <Pencil />
                  </Button>
                  <Button size="icon-sm" variant="ghost" onClick={() => setDeleting(r)} aria-label="Delete qualification">
                    <Trash2 />
                  </Button>
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {editing ? <EducationDialog agencySlug={agencySlug} studentId={studentId} row={editing === "new" ? null : editing} onClose={() => setEditing(null)} /> : null}
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(o) => !o && setDeleting(null)}
        title="Delete this qualification?"
        description="The removal is recorded in the student's timeline."
        confirmLabel="Delete"
        destructive
        pending={pending}
        onConfirm={async () => {
          if (deleting && (await run(() => deleteEducationAction(agencySlug, studentId, deleting.id), "Qualification removed"))) setDeleting(null);
        }}
      />
    </section>
  );
}

// -----------------------------------------------------------------------------
// Test scores
// -----------------------------------------------------------------------------

export type TestScoreRow = {
  id: string;
  testType: TestType;
  status: TestScoreStatus;
  testDate: string | null;
  overall: string | null;
  listening: string | null;
  reading: string | null;
  writing: string | null;
  speaking: string | null;
  expiryDate: string | null;
};

function TestScoreDialog({ agencySlug, studentId, row, onClose }: { agencySlug: string; studentId: string; row: TestScoreRow | null; onClose: () => void }) {
  const router = useRouter();
  const form = useForm({
    resolver: zodResolver(testScoreSchema),
    defaultValues: {
      studentId,
      testScoreId: row?.id ?? "",
      testType: row?.testType ?? "IELTS_ACADEMIC",
      status: row?.status ?? "TAKEN",
      testDate: row?.testDate?.slice(0, 10) ?? "",
      overall: row?.overall ?? "",
      listening: row?.listening ?? "",
      reading: row?.reading ?? "",
      writing: row?.writing ?? "",
      speaking: row?.speaking ?? "",
      expiryDate: row?.expiryDate?.slice(0, 10) ?? "",
    } as TestScoreInput,
  });
  const { errors } = form.formState;
  const testType = useWatch({ control: form.control, name: "testType" }) as TestType;
  const range = TEST_SCORE_RANGES[testType];
  const { onSubmit, pending, formError } = useServerForm(form, (v) => saveTestScoreAction(agencySlug, v as TestScoreInput), {
    onSuccess: () => {
      toast.success("Test score saved");
      onClose();
      router.refresh();
    },
  });
  const score = (name: "overall" | "listening" | "reading" | "writing" | "speaking", label: string) => (
    <FormField id={`ts-${name}`} label={label} optional={name !== "overall"} error={errors[name]?.message as string | undefined}>
      <Input id={`ts-${name}`} className="h-9" inputMode="decimal" step={range.step} aria-invalid={!!errors[name]} {...form.register(name)} />
    </FormField>
  );
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{row ? "Edit test score" : "Add test score"}</DialogTitle>
        </DialogHeader>
        <form onSubmit={onSubmit} noValidate className="grid gap-4">
          {formError ? <FormAlert>{formError.message}</FormAlert> : null}
          <div className="grid gap-4 sm:grid-cols-2">
            <SelectField control={form.control} name="testType" label="Test" options={TEST_TYPES.map((t) => ({ value: t, label: TEST_TYPE_LABELS[t] }))} />
            <SelectField control={form.control} name="status" label="Status" options={TEST_SCORE_STATUSES.map((t) => ({ value: t, label: TEST_SCORE_STATUS_LABELS[t] }))} />
            <FormField id="ts-testDate" label="Test date" optional error={errors.testDate?.message as string | undefined}>
              <Input id="ts-testDate" type="date" className="h-9" {...form.register("testDate")} />
            </FormField>
            <FormField id="ts-expiryDate" label="Valid until" optional hint="Defaults to 2 years after the test date" error={errors.expiryDate?.message as string | undefined}>
              <Input id="ts-expiryDate" type="date" className="h-9" {...form.register("expiryDate")} />
            </FormField>
          </div>
          <p className="text-xs text-muted-foreground">
            {TEST_TYPE_LABELS[testType]} overall range {range.min}–{range.max}
            {range.sectionMax ? `, sections 0–${range.sectionMax}` : ""}.
          </p>
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-5">
            {score("overall", "Overall")}
            {score("listening", "Listening")}
            {score("reading", "Reading")}
            {score("writing", "Writing")}
            {score("speaking", "Speaking")}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
              Cancel
            </Button>
            <Button type="submit" disabled={pending}>
              {pending ? "Saving…" : "Save"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function TestScoresSection({ agencySlug, studentId, rows, canEdit, now }: { agencySlug: string; studentId: string; rows: TestScoreRow[]; canEdit: boolean; now: number }) {
  const { run, pending } = useAction();
  const [editing, setEditing] = useState<TestScoreRow | null | "new">(null);
  const [deleting, setDeleting] = useState<TestScoreRow | null>(null);
  return (
    <section className="grid gap-3" aria-labelledby="tests-heading">
      <div className="flex items-center justify-between">
        <h2 id="tests-heading" className="flex items-center gap-2 font-semibold">
          <Languages className="size-4 text-muted-foreground" aria-hidden="true" /> English tests
        </h2>
        {canEdit ? (
          <Button size="sm" variant="outline" onClick={() => setEditing("new")}>
            <Plus /> Add
          </Button>
        ) : null}
      </div>
      {rows.length === 0 ? (
        <p className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">No IELTS / PTE / TOEFL results recorded.</p>
      ) : (
        <ul className="divide-y rounded-xl border bg-card shadow-xs">
          {rows.map((r) => {
            const expired = r.expiryDate && new Date(r.expiryDate).getTime() < now;
            return (
              <li key={r.id} className="flex flex-wrap items-center gap-3 px-4 py-3 text-sm">
                <div className="min-w-0 flex-1">
                  <p className="font-medium">
                    {TEST_TYPE_LABELS[r.testType]} {r.overall ? <span className="ml-1 text-lg font-bold text-primary">{r.overall}</span> : null}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {[
                      r.listening && `L ${r.listening}`,
                      r.reading && `R ${r.reading}`,
                      r.writing && `W ${r.writing}`,
                      r.speaking && `S ${r.speaking}`,
                      r.testDate && `Taken ${dateFmt.format(new Date(r.testDate))}`,
                      r.expiryDate && `${expired ? "Expired" : "Valid until"} ${dateFmt.format(new Date(r.expiryDate))}`,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                </div>
                <Badge variant={r.status === "TAKEN" ? (expired ? "destructive" : "secondary") : "outline"}>{expired ? "Expired" : TEST_SCORE_STATUS_LABELS[r.status]}</Badge>
                {canEdit ? (
                  <div className="flex gap-1">
                    <Button size="icon-sm" variant="ghost" onClick={() => setEditing(r)} aria-label="Edit test score">
                      <Pencil />
                    </Button>
                    <Button size="icon-sm" variant="ghost" onClick={() => setDeleting(r)} aria-label="Delete test score">
                      <Trash2 />
                    </Button>
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
      {editing ? <TestScoreDialog agencySlug={agencySlug} studentId={studentId} row={editing === "new" ? null : editing} onClose={() => setEditing(null)} /> : null}
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(o) => !o && setDeleting(null)}
        title="Delete this test score?"
        description="The removal is recorded in the student's timeline."
        confirmLabel="Delete"
        destructive
        pending={pending}
        onConfirm={async () => {
          if (deleting && (await run(() => deleteTestScoreAction(agencySlug, studentId, deleting.id), "Test score removed"))) setDeleting(null);
        }}
      />
    </section>
  );
}
