import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Mail, Phone } from "lucide-react";
import { StudentStatusBadge } from "@/components/shared/badges";
import { FormAlert } from "@/components/shared/form-alert";
import { LinkTabs } from "@/components/shared/link-tabs";
import { FollowUpList, ScheduleButton } from "@/features/follow-ups/components/follow-up-list";
import { ConsentPanel, NotesPanel } from "@/features/leads/components/record-panels";
import { Timeline } from "@/features/leads/components/timeline";
import { EducationSection, TestScoresSection } from "@/features/students/components/academic-sections";
import { PassportCard } from "@/features/students/components/passport-card";
import { StudentActions } from "@/features/students/components/student-actions";
import { StudentProfileForm } from "@/features/students/components/student-profile-form";
import { AppError } from "@/lib/errors";
import { can, requirePagePermission, requireTenant } from "@/lib/tenant";
import { requestNow } from "@/lib/time";
import { studentIdSchema } from "@/lib/validations/leads";
import { listFollowUpsFor } from "@/server/services/follow-up.service";
import { getMembershipNames } from "@/server/services/lead.service";
import { getTimeline, listConsents, listNotes } from "@/server/services/note-consent.service";
import { getStudentDetail } from "@/server/services/student.service";

export const metadata: Metadata = { title: "Student" };

const TABS = ["profile", "academics", "passport", "follow-ups", "notes", "timeline", "consent"] as const;
const dateFmt = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });
const day = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : "");

export default async function StudentPage({ params, searchParams }: PageProps<"/[agencySlug]/students/[studentId]">) {
  const { agencySlug, studentId } = await params;
  const sp = await searchParams;
  const ctx = await requireTenant(agencySlug);
  requirePagePermission(ctx, "students:read");
  if (!studentIdSchema.safeParse(studentId).success) notFound();

  const { student, passport, assignable } = await getStudentDetail(ctx, studentId).catch((e: unknown) => {
    if (e instanceof AppError && e.code === "NOT_FOUND") notFound();
    throw e;
  });
  const tab = (TABS as readonly string[]).includes(String(sp.tab)) ? (sp.tab as (typeof TABS)[number]) : "profile";
  const base = `/${ctx.agencySlug}/students/${student.id}`;
  const canUpdate = can(ctx, "students:update");

  return (
    <div className="grid gap-6">
      <Link href={`/${ctx.agencySlug}/students`} className="flex w-fit items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" /> Students
      </Link>
      {sp.converted === "1" ? (
        <FormAlert tone="success">
          Lead converted. The original lead, its notes, follow-ups and timeline are preserved and linked to this student.
        </FormAlert>
      ) : null}

      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-bold tracking-tight">{student.fullName}</h1>
            <StudentStatusBadge status={student.status} />
            <span className="rounded-md bg-muted px-2 py-0.5 font-mono text-xs">{student.referenceNo}</span>
          </div>
          <p className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground">
            <a href={`tel:${student.phoneE164 ?? student.phone}`} className="flex items-center gap-1 hover:text-foreground">
              <Phone className="size-3.5" /> {student.phone}
            </a>
            {student.email ? (
              <a href={`mailto:${student.email}`} className="flex items-center gap-1 hover:text-foreground">
                <Mail className="size-3.5" /> {student.email}
              </a>
            ) : null}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            {student.branch.name} · {student.assignee ? `Counsellor: ${student.assignee.user.name}` : "Unassigned"}
            {student.convertedAt ? ` · Converted ${dateFmt.format(student.convertedAt)}${student.convertedBy ? ` by ${student.convertedBy.name}` : ""}` : ""}
            {student.lead ? (
              <>
                {" · "}
                {can(ctx, "leads:read") ? (
                  <Link href={`/${ctx.agencySlug}/leads/${student.lead.id}`} className="text-primary hover:underline">
                    Original lead
                  </Link>
                ) : (
                  "From lead"
                )}
                {student.lead.source ? ` (${student.lead.source.name})` : ""}
              </>
            ) : null}
          </p>
        </div>
        <StudentActions
          agencySlug={ctx.agencySlug}
          student={{ id: student.id, name: student.fullName, status: student.status, assignedMembershipId: student.assignedMembershipId }}
          perms={{ update: canUpdate, assign: can(ctx, "leads:assign"), followUps: can(ctx, "tasks:manage") }}
          counsellors={assignable.map((m) => ({ id: m.id, name: m.name }))}
        />
      </header>

      <LinkTabs
        active={tab}
        tabs={[
          { key: "profile", label: "Profile", href: base },
          { key: "academics", label: "Education & tests", href: `${base}?tab=academics`, count: student.education.length + student.testScores.length },
          { key: "passport", label: "Passport", href: `${base}?tab=passport` },
          { key: "follow-ups", label: "Follow-ups", href: `${base}?tab=follow-ups` },
          { key: "notes", label: "Notes", href: `${base}?tab=notes` },
          { key: "timeline", label: "Timeline", href: `${base}?tab=timeline` },
          { key: "consent", label: "Consent", href: `${base}?tab=consent` },
        ]}
      />

      {tab === "profile" ? (
        <div className="rounded-xl border bg-card p-5 shadow-xs sm:p-6">
          <StudentProfileForm
            agencySlug={ctx.agencySlug}
            readOnly={!canUpdate}
            defaults={{
              studentId: student.id,
              fullName: student.fullName,
              dateOfBirth: day(student.dateOfBirth),
              gender: (student.gender ?? "") as "",
              maritalStatus: (student.maritalStatus ?? "") as "",
              nationality: student.nationality ?? "",
              email: student.email ?? "",
              phone: student.phone,
              phoneCountry: student.phoneCountry,
              altPhone: student.altPhone ?? "",
              addressLine1: student.addressLine1 ?? "",
              addressLine2: student.addressLine2 ?? "",
              city: student.city ?? "",
              state: student.state ?? "",
              postalCode: student.postalCode ?? "",
              preferredCountries: student.preferredCountries.join(", "),
              preferredCourses: student.preferredCourses ?? "",
              intake: student.intake ?? "",
              visaType: student.visaType ?? "",
            }}
          />
        </div>
      ) : null}

      {tab === "academics" ? (
        <div className="grid gap-8">
          <EducationSection
            agencySlug={ctx.agencySlug}
            studentId={student.id}
            canEdit={canUpdate}
            rows={student.education.map((e) => ({
              id: e.id,
              level: e.level,
              institution: e.institution,
              boardOrUniversity: e.boardOrUniversity,
              fieldOfStudy: e.fieldOfStudy,
              country: e.country,
              startYear: e.startYear,
              endYear: e.endYear,
              result: e.result,
              backlogs: e.backlogs,
            }))}
          />
          <TestScoresSection
            agencySlug={ctx.agencySlug}
            now={requestNow()}
            studentId={student.id}
            canEdit={canUpdate}
            rows={student.testScores.map((t) => ({
              id: t.id,
              testType: t.testType,
              status: t.status,
              testDate: t.testDate?.toISOString() ?? null,
              overall: t.overall?.toString() ?? null,
              listening: t.listening?.toString() ?? null,
              reading: t.reading?.toString() ?? null,
              writing: t.writing?.toString() ?? null,
              speaking: t.speaking?.toString() ?? null,
              expiryDate: t.expiryDate?.toISOString() ?? null,
            }))}
          />
        </div>
      ) : null}

      {tab === "passport" ? (
        <PassportCard
          agencySlug={ctx.agencySlug}
          now={requestNow()}
          studentId={student.id}
          canPii={can(ctx, "students:pii")}
          passport={
            passport
              ? {
                  masked: passport.masked,
                  issuingCountry: passport.issuingCountry,
                  issueDate: passport.issueDate?.toISOString() ?? null,
                  expiryDate: passport.expiryDate?.toISOString() ?? null,
                  placeOfIssue: passport.placeOfIssue,
                  updatedAt: passport.updatedAt.toISOString(),
                }
              : null
          }
        />
      ) : null}

      {tab === "follow-ups" ? (
        <div className="grid gap-3">
          {can(ctx, "tasks:manage") ? (
            <div className="flex justify-end">
              <ScheduleButton agencySlug={ctx.agencySlug} target={{ studentId: student.id, name: student.fullName }} counsellors={can(ctx, "leads:assign") ? assignable : undefined} />
            </div>
          ) : null}
          <FollowUpList
            agencySlug={ctx.agencySlug}
            now={requestNow()}
            canManage={can(ctx, "tasks:manage")}
            target={{ studentId: student.id, name: student.fullName }}
            items={(await listFollowUpsFor(ctx, { studentId: student.id })).map((f) => ({
              id: f.id,
              type: f.type,
              status: f.status,
              outcome: f.outcome,
              scheduledAt: f.scheduledAt.toISOString(),
              completedAt: f.completedAt?.toISOString() ?? null,
              notes: f.notes,
              assignee: f.assignee?.user.name ?? null,
              completedBy: f.completedBy?.name ?? null,
            }))}
          />
        </div>
      ) : null}

      {tab === "notes" ? (
        <NotesPanel
          agencySlug={ctx.agencySlug}
          target={{ studentId: student.id }}
          canWrite={canUpdate}
          notes={(await listNotes(ctx, { studentId: student.id, originLeadId: student.leadId })).map((n) => ({
            id: n.id,
            body: n.body,
            pinned: n.pinned,
            createdAt: n.createdAt.toISOString(),
            author: n.author.name,
            fromLead: !!n.leadId,
          }))}
        />
      ) : null}

      {tab === "timeline" ? <Timeline entries={await getTimeline(ctx, { studentId: student.id })} memberNames={await getMembershipNames(ctx)} /> : null}

      {tab === "consent" ? (
        <ConsentPanel
          agencySlug={ctx.agencySlug}
          target={{ studentId: student.id }}
          canWrite={canUpdate}
          consents={(await listConsents(ctx, { studentId: student.id })).map((c) => ({
            id: c.id,
            type: c.type,
            status: c.status,
            source: c.source,
            grantedAt: c.grantedAt.toISOString(),
            withdrawnAt: c.withdrawnAt?.toISOString() ?? null,
            notes: c.notes,
            recordedBy: c.recordedBy.name,
            withdrawnBy: c.withdrawnBy?.name ?? null,
            copied: !!c.copiedFromId,
          }))}
        />
      ) : null}
    </div>
  );
}
