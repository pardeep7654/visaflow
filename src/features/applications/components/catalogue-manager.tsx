"use client";

import { useState } from "react";
import { ExternalLink, Pencil, Plus } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { useAction } from "@/hooks/use-action";
import { DESTINATION_COUNTRIES, EDUCATION_LEVEL_LABELS, EDUCATION_LEVELS } from "@/lib/leads/constants";
import { cn } from "@/lib/utils";
import { saveCourseAction, saveUniversityAction, setCourseActiveAction, setUniversityActiveAction } from "@/features/applications/actions";
import type { EducationLevel } from "@/generated/prisma/enums";
import type { UniversityInput } from "@/lib/validations/applications";

type Course = { id: string; name: string; level: EducationLevel | null; durationMonths: number | null; tuitionFee: string | null; currency: string | null; intakeMonths: number[]; isActive: boolean };
export type CatalogueUniversity = { id: string; name: string; country: string; city: string | null; website: string | null; notes: string | null; isActive: boolean; applicationCount: number; courses: Course[] };

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const NONE = "__none__";

function Field({ id, label, optional, children }: { id: string; label: string; optional?: boolean; children: React.ReactNode }) {
  return (
    <div className="grid gap-1.5">
      <Label htmlFor={id}>
        {label} {optional ? <span className="font-normal text-muted-foreground">(optional)</span> : null}
      </Label>
      {children}
    </div>
  );
}

function UniversityDialog({ agencySlug, uni, open, onOpenChange }: { agencySlug: string; uni: CatalogueUniversity | null; open: boolean; onOpenChange: (o: boolean) => void }) {
  const { run, pending } = useAction();
  const [v, setV] = useState({ name: uni?.name ?? "", country: uni?.country ?? "Canada", city: uni?.city ?? "", website: uni?.website ?? "", notes: uni?.notes ?? "" });
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{uni ? "Edit university" : "Add a university"}</DialogTitle>
          <DialogDescription>Only your agency sees its catalogue.</DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-4"
          onSubmit={async (e) => {
            e.preventDefault();
            if (await run(() => saveUniversityAction(agencySlug, { universityId: uni?.id ?? null, ...v, country: v.country as UniversityInput["country"] }), uni ? "University updated" : "University added")) onOpenChange(false);
          }}
        >
          <Field id="uni-name" label="Name">
            <Input id="uni-name" className="h-9" value={v.name} maxLength={150} onChange={(e) => setV({ ...v, name: e.target.value })} />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field id="uni-country" label="Country">
              <Select value={v.country} onValueChange={(country) => setV({ ...v, country })}>
                <SelectTrigger id="uni-country" className="h-9! w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {DESTINATION_COUNTRIES.map((c) => (
                    <SelectItem key={c} value={c}>
                      {c}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field id="uni-city" label="City" optional>
              <Input id="uni-city" className="h-9" value={v.city} maxLength={80} onChange={(e) => setV({ ...v, city: e.target.value })} />
            </Field>
          </div>
          <Field id="uni-website" label="Website" optional>
            <Input id="uni-website" className="h-9" value={v.website} placeholder="https://" onChange={(e) => setV({ ...v, website: e.target.value })} />
          </Field>
          <Field id="uni-notes" label="Notes" optional>
            <Textarea id="uni-notes" rows={2} value={v.notes} maxLength={1000} onChange={(e) => setV({ ...v, notes: e.target.value })} />
          </Field>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={pending}>
              Cancel
            </Button>
            <Button type="submit" disabled={pending || v.name.trim().length < 2}>
              {uni ? "Save" : "Add university"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function CourseDialog({ agencySlug, universityId, course, open, onOpenChange }: { agencySlug: string; universityId: string; course: Course | null; open: boolean; onOpenChange: (o: boolean) => void }) {
  const { run, pending } = useAction();
  const [v, setV] = useState({
    name: course?.name ?? "",
    level: course?.level ?? "",
    durationMonths: course?.durationMonths ? String(course.durationMonths) : "",
    tuitionFee: course?.tuitionFee ?? "",
    currency: course?.currency ?? "",
    intakeMonths: course?.intakeMonths ?? [],
  });
  const toggleMonth = (m: number) => setV({ ...v, intakeMonths: v.intakeMonths.includes(m) ? v.intakeMonths.filter((x) => x !== m) : [...v.intakeMonths, m] });
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{course ? "Edit course" : "Add a course"}</DialogTitle>
          <DialogDescription>Fees are informational; invoicing arrives with Finance.</DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-4"
          onSubmit={async (e) => {
            e.preventDefault();
            if (await run(() => saveCourseAction(agencySlug, { courseId: course?.id ?? null, universityId, ...v, level: v.level as EducationLevel | "" }), course ? "Course updated" : "Course added")) onOpenChange(false);
          }}
        >
          <Field id="course-name" label="Course name">
            <Input id="course-name" className="h-9" value={v.name} maxLength={200} onChange={(e) => setV({ ...v, name: e.target.value })} />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field id="course-level" label="Level" optional>
              <Select value={v.level || NONE} onValueChange={(level) => setV({ ...v, level: level === NONE ? "" : (level as EducationLevel) })}>
                <SelectTrigger id="course-level" className="h-9! w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NONE}>Not specified</SelectItem>
                  {EDUCATION_LEVELS.map((l) => (
                    <SelectItem key={l} value={l}>
                      {EDUCATION_LEVEL_LABELS[l]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field id="course-duration" label="Duration (months)" optional>
              <Input id="course-duration" type="number" min={1} max={120} className="h-9" value={v.durationMonths} onChange={(e) => setV({ ...v, durationMonths: e.target.value })} />
            </Field>
            <Field id="course-fee" label="Tuition fee per year" optional>
              <Input id="course-fee" inputMode="decimal" className="h-9" value={v.tuitionFee} onChange={(e) => setV({ ...v, tuitionFee: e.target.value })} />
            </Field>
            <Field id="course-currency" label="Currency" optional>
              <Input id="course-currency" className="h-9 uppercase" maxLength={3} placeholder="CAD" value={v.currency} onChange={(e) => setV({ ...v, currency: e.target.value })} />
            </Field>
          </div>
          <fieldset className="grid gap-2">
            <legend className="text-sm font-medium">Intake months</legend>
            <div className="flex flex-wrap gap-1.5">
              {MONTHS.map((m, i) => (
                <Button key={m} type="button" size="xs" variant={v.intakeMonths.includes(i + 1) ? "default" : "outline"} aria-pressed={v.intakeMonths.includes(i + 1)} onClick={() => toggleMonth(i + 1)}>
                  {m}
                </Button>
              ))}
            </div>
          </fieldset>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={pending}>
              Cancel
            </Button>
            <Button type="submit" disabled={pending || v.name.trim().length < 2}>
              {course ? "Save" : "Add course"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function UniversitiesManager({ agencySlug, universities }: { agencySlug: string; universities: CatalogueUniversity[] }) {
  const { run, pending } = useAction();
  const [uniDialog, setUniDialog] = useState<{ uni: CatalogueUniversity | null } | null>(null);
  const [courseDialog, setCourseDialog] = useState<{ universityId: string; course: Course | null } | null>(null);

  return (
    <div className="grid gap-4">
      <div className="flex justify-end">
        <Button onClick={() => setUniDialog({ uni: null })}>
          <Plus /> Add university
        </Button>
      </div>
      {universities.length === 0 ? (
        <p className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">No universities yet. Add the institutions your agency works with — they appear in the application form.</p>
      ) : (
        <ul className="grid gap-3">
          {universities.map((u) => (
            <li key={u.id} className={cn("rounded-xl border bg-card p-4 shadow-xs", !u.isActive && "opacity-70")}>
              <div className="flex flex-wrap items-start gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold">{u.name}</span>
                    {!u.isActive ? <Badge variant="outline">Inactive</Badge> : null}
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {[u.city, u.country].filter(Boolean).join(", ")} · {u.applicationCount} application{u.applicationCount === 1 ? "" : "s"}
                    {u.website ? (
                      <>
                        {" · "}
                        <a href={u.website} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-0.5 text-primary hover:underline">
                          Website <ExternalLink className="size-3" />
                        </a>
                      </>
                    ) : null}
                  </p>
                </div>
                <label className="flex items-center gap-2 text-sm">
                  <Switch checked={u.isActive} disabled={pending} onCheckedChange={(isActive) => run(() => setUniversityActiveAction(agencySlug, { id: u.id, isActive }), isActive ? "University activated" : "University deactivated")} aria-label={`${u.name} active`} />
                  Active
                </label>
                <Button size="sm" variant="outline" onClick={() => setUniDialog({ uni: u })}>
                  <Pencil /> Edit
                </Button>
              </div>
              <div className="mt-3 grid gap-1 border-t pt-3">
                {u.courses.map((c) => (
                  <div key={c.id} className={cn("flex flex-wrap items-center gap-2 text-sm", !c.isActive && "text-muted-foreground")}>
                    <span className="min-w-0 flex-1">
                      {c.name}
                      <span className="text-xs text-muted-foreground">
                        {c.level ? ` · ${EDUCATION_LEVEL_LABELS[c.level]}` : ""}
                        {c.durationMonths ? ` · ${c.durationMonths} months` : ""}
                        {c.tuitionFee ? ` · ${c.currency ?? ""} ${Number(c.tuitionFee).toLocaleString("en-IN")}/yr` : ""}
                        {c.intakeMonths.length ? ` · Intakes ${c.intakeMonths.map((m) => MONTHS[m - 1]).join(", ")}` : ""}
                      </span>
                    </span>
                    <Switch checked={c.isActive} disabled={pending} onCheckedChange={(isActive) => run(() => setCourseActiveAction(agencySlug, { id: c.id, isActive }), isActive ? "Course activated" : "Course deactivated")} aria-label={`${c.name} active`} />
                    <Button size="icon-sm" variant="ghost" aria-label={`Edit ${c.name}`} onClick={() => setCourseDialog({ universityId: u.id, course: c })}>
                      <Pencil />
                    </Button>
                  </div>
                ))}
                <Button size="xs" variant="ghost" className="w-fit" onClick={() => setCourseDialog({ universityId: u.id, course: null })}>
                  <Plus /> Add course
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {uniDialog ? <UniversityDialog key={uniDialog.uni?.id ?? "new"} agencySlug={agencySlug} uni={uniDialog.uni} open onOpenChange={(o) => !o && setUniDialog(null)} /> : null}
      {courseDialog ? (
        <CourseDialog key={courseDialog.course?.id ?? `new-${courseDialog.universityId}`} agencySlug={agencySlug} universityId={courseDialog.universityId} course={courseDialog.course} open onOpenChange={(o) => !o && setCourseDialog(null)} />
      ) : null}
    </div>
  );
}
