import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, FolderKanban, Mail, Phone, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ApplicationStatusBadge, InvoiceStatusBadge, StudentStatusBadge } from "@/components/shared/badges";
import { formatInr, toPaise } from "@/lib/finance/money";
import { listStudentInvoices } from "@/server/services/invoice.service";
import { DocumentList } from "@/features/documents/components/document-list";
import { UploadDialog } from "@/features/documents/components/upload-dialog";
import { toDocumentItem } from "@/features/documents/serialize";
import { FormAlert } from "@/components/shared/form-alert";
import { LinkTabs } from "@/components/shared/link-tabs";
import { FollowUpList, ScheduleButton } from "@/features/follow-ups/components/follow-up-list";
import { RecordTasks } from "@/features/tasks/components/record-tasks";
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
import { listStudentApplications } from "@/server/services/application.service";
import { listStudentDocuments } from "@/server/services/document.service";
import { VISA_TYPE_LABELS } from "@/lib/leads/constants";
import { WhatsAppHistory } from "@/features/notifications/components/whatsapp-history";
import { AiAssistantPanel } from "@/features/ai/components/ai-assistant-panel";
import { getAiPanel, listExtractableDocuments } from "@/server/ai/service";
import { listClientWhatsAppMessages } from "@/server/notifications/service";

export const metadata: Metadata = { title: "Student" };

const TABS = ["profile", "academics", "passport", "applications", "documents", "fees", "follow-ups", "notes", "timeline", "consent", "whatsapp", "ai"] as const;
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
  const canApps = can(ctx, "applications:read");
  const canDocs = can(ctx, "documents:read");
  const docPerms = { upload: can(ctx, "documents:upload"), verify: can(ctx, "documents:verify"), delete: can(ctx, "documents:delete"), pii: can(ctx, "students:pii") };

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
          ...(canApps ? [{ key: "applications", label: "Applications", href: `${base}?tab=applications` }] : []),
          ...(canDocs || docPerms.upload ? [{ key: "documents", label: "Documents", href: `${base}?tab=documents` }] : []),
          ...(can(ctx, "payments:read") ? [{ key: "fees", label: "Fees", href: `${base}?tab=fees` }] : []),
          { key: "follow-ups", label: "Follow-ups & tasks", href: `${base}?tab=follow-ups` },
          { key: "notes", label: "Notes", href: `${base}?tab=notes` },
          { key: "timeline", label: "Timeline", href: `${base}?tab=timeline` },
          { key: "consent", label: "Consent", href: `${base}?tab=consent` },
          ...(can(ctx, "whatsapp:use") ? [{ key: "whatsapp", label: "WhatsApp", href: `${base}?tab=whatsapp` }] : []),
          ...(can(ctx, "ai:use") ? [{ key: "ai", label: "AI assistant", href: `${base}?tab=ai` }] : []),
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

      {tab === "applications" && canApps ? (
        await (async () => {
          const apps = await listStudentApplications(ctx, student.id);
          return (
            <div className="grid gap-3">
              {can(ctx, "applications:manage") ? (
                <div className="flex justify-end">
                  <Button asChild size="sm">
                    <Link href={`/${ctx.agencySlug}/applications/new?studentId=${student.id}`}>
                      <Plus /> New application
                    </Link>
                  </Button>
                </div>
              ) : null}
              {apps.length === 0 ? (
                <p className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">No applications yet. A student can have several — one per university, course or visa.</p>
              ) : (
                <ul className="divide-y rounded-xl border bg-card shadow-xs">
                  {apps.map((a) => (
                    <li key={a.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                      <FolderKanban className="size-4 text-primary" aria-hidden="true" />
                      <div className="min-w-0 flex-1">
                        <Link href={`/${ctx.agencySlug}/applications/${a.id}`} className="font-medium hover:text-primary hover:underline">
                          {a.referenceNo} · {VISA_TYPE_LABELS[a.visaType]} · {a.country}
                        </Link>
                        <p className="text-xs text-muted-foreground">
                          {[a.university?.name, a.course?.name, a.intake ? `Intake ${a.intake}` : null].filter(Boolean).join(" · ") || "University not chosen yet"}
                        </p>
                      </div>
                      <ApplicationStatusBadge status={a.status} />
                    </li>
                  ))}
                </ul>
              )}
            </div>
          );
        })()
      ) : null}

      {tab === "documents" ? (
        <div className="grid gap-3">
          {docPerms.upload ? (
            <div className="flex justify-end">
              <UploadDialog agencySlug={ctx.agencySlug} studentId={student.id} canPii={docPerms.pii} />
            </div>
          ) : null}
          <DocumentList
            agencySlug={ctx.agencySlug}
            now={new Date(requestNow()).toISOString()}
            perms={docPerms}
            documents={(await listStudentDocuments(ctx, student.id)).map(toDocumentItem)}
            empty={docPerms.pii ? "No documents yet." : "No documents yet. (Passport scans are only visible with passport access.)"}
          />
        </div>
      ) : null}

      {tab === "fees" && can(ctx, "payments:read") ? (
        await (async () => {
          const rows = (await listStudentInvoices(ctx, student.id)) ?? [];
          const live = rows.filter((r) => r.status !== "VOID" && r.status !== "DRAFT");
          const billed = live.reduce((s, r) => s + toPaise(r.total), 0);
          const received = live.reduce((s, r) => s + toPaise(r.amountPaid) - toPaise(r.amountRefunded), 0);
          return (
            <div className="grid gap-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm text-muted-foreground">
                  Billed <span className="font-semibold text-foreground">{formatInr(billed)}</span> · received <span className="font-semibold text-foreground">{formatInr(received)}</span> · outstanding{" "}
                  <span className="font-semibold text-foreground">{formatInr(billed - received)}</span>
                </p>
                {can(ctx, "payments:manage") ? (
                  <Button asChild size="sm">
                    <Link href={`/${ctx.agencySlug}/finance/invoices/new?studentId=${student.id}`}>
                      <Plus /> New invoice
                    </Link>
                  </Button>
                ) : null}
              </div>
              {rows.length === 0 ? (
                <p className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">No invoices for this student yet.</p>
              ) : (
                <ul className="divide-y rounded-xl border bg-card shadow-xs">
                  {rows.map((r) => (
                    <li key={r.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                      <div className="min-w-0 flex-1">
                        <Link href={`/${ctx.agencySlug}/finance/invoices/${r.id}`} className="font-medium hover:text-primary hover:underline">
                          {r.number ?? "Draft invoice"}
                        </Link>
                        <p className="text-xs text-muted-foreground">
                          {formatInr(toPaise(r.total))}
                          {r.application ? ` · ${r.application.referenceNo}` : ""}
                          {r.status !== "VOID" && r.status !== "DRAFT" ? ` · balance ${formatInr(toPaise(r.total) - toPaise(r.amountPaid) + toPaise(r.amountRefunded))}` : ""}
                        </p>
                      </div>
                      <InvoiceStatusBadge status={r.status} />
                    </li>
                  ))}
                </ul>
              )}
            </div>
          );
        })()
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
          <RecordTasks ctx={ctx} target={{ studentId: student.id, name: student.fullName }} branchId={student.branchId} />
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

      {tab === "whatsapp" && can(ctx, "whatsapp:use") ? <WhatsAppHistory messages={(await listClientWhatsAppMessages(ctx, { studentId: student.id })) ?? []} /> : null}

      {tab === "ai" && can(ctx, "ai:use") ? (
        <AiAssistantPanel
          agencySlug={ctx.agencySlug}
          target={{ studentId: student.id }}
          {...await getAiPanel(ctx, { studentId: student.id })}
          documents={await listExtractableDocuments(ctx, student.id)}
          perms={{ updateLead: false, pii: can(ctx, "students:pii"), updateStudent: can(ctx, "students:update") }}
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
