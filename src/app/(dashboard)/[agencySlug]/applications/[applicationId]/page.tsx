import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, ExternalLink } from "lucide-react";
import { ApplicationStatusBadge } from "@/components/shared/badges";
import { LinkTabs } from "@/components/shared/link-tabs";
import { ApplicationActions } from "@/features/applications/components/application-actions";
import { ApplicationNotes } from "@/features/applications/components/application-notes";
import { ChecklistPanel } from "@/features/applications/components/checklist-panel";
import { DocumentList } from "@/features/documents/components/document-list";
import { UploadDialog } from "@/features/documents/components/upload-dialog";
import { toDocumentItem } from "@/features/documents/serialize";
import { Timeline } from "@/features/leads/components/timeline";
import { RecordTasks } from "@/features/tasks/components/record-tasks";
import { APPLICATION_STATUS_LABELS } from "@/lib/applications/constants";
import { AppError } from "@/lib/errors";
import { EDUCATION_LEVEL_LABELS, VISA_TYPE_LABELS } from "@/lib/leads/constants";
import { can, requirePagePermission, requireTenant } from "@/lib/tenant";
import { requestNow } from "@/lib/time";
import { getApplicationDetail, getApplicationTimeline, listApplicationNotes } from "@/server/services/application.service";
import { listStudentDocuments } from "@/server/services/document.service";
import { getMembershipNames } from "@/server/services/lead.service";
import { z } from "zod";

export const metadata: Metadata = { title: "Application" };

const TABS = ["overview", "checklist", "documents", "tasks", "notes", "timeline"] as const;
const dateFmt = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });
const dateTimeFmt = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });

function Detail({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="text-sm">{children || "—"}</dd>
    </div>
  );
}

export default async function ApplicationPage({ params, searchParams }: PageProps<"/[agencySlug]/applications/[applicationId]">) {
  const { agencySlug, applicationId } = await params;
  const sp = await searchParams;
  const ctx = await requireTenant(agencySlug);
  requirePagePermission(ctx, "applications:read");
  if (!z.uuid().safeParse(applicationId).success) notFound();

  const detail = await getApplicationDetail(ctx, applicationId).catch((e: unknown) => {
    if (e instanceof AppError && e.code === "NOT_FOUND") notFound();
    throw e;
  });
  const { application: a, checklist, readiness, nextStatuses, assignees } = detail;
  const tab = (TABS as readonly string[]).includes(String(sp.tab)) ? (sp.tab as (typeof TABS)[number]) : "overview";
  const base = `/${ctx.agencySlug}/applications/${a.id}`;
  const perms = {
    manage: can(ctx, "applications:manage"),
    assign: can(ctx, "leads:assign"),
    upload: can(ctx, "documents:upload"),
    verify: can(ctx, "documents:verify"),
    delete: can(ctx, "documents:delete"),
    pii: can(ctx, "students:pii"),
  };
  const closed = a.status === "CLOSED";
  const documents = can(ctx, "documents:read") ? await listStudentDocuments(ctx, a.studentId) : [];
  const appDocuments = documents.filter((d) => d.applicationId === a.id);

  return (
    <div className="grid gap-6">
      <Link href={`/${ctx.agencySlug}/applications`} className="flex w-fit items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" /> Applications
      </Link>

      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-bold tracking-tight">{a.student.fullName}</h1>
            <ApplicationStatusBadge status={a.status} />
            <span className="rounded-md bg-muted px-2 py-0.5 font-mono text-xs">{a.referenceNo}</span>
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            {VISA_TYPE_LABELS[a.visaType]} · {a.country}
            {a.university ? ` · ${a.university.name}` : ""}
            {a.course ? ` · ${a.course.name}` : ""}
            {a.intake ? ` · Intake ${a.intake}` : ""}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            <Link href={`/${ctx.agencySlug}/students/${a.student.id}`} className="text-primary hover:underline">
              {a.student.referenceNo}
            </Link>{" "}
            · {a.student.branch.name} · {a.assignee ? `Counsellor: ${a.assignee.user.name}` : "Unassigned"}
          </p>
        </div>
        <ApplicationActions
          agencySlug={ctx.agencySlug}
          application={{ id: a.id, referenceNo: a.referenceNo, status: a.status, version: a.version, assignedMembershipId: a.assignedMembershipId }}
          nextStatuses={nextStatuses}
          ready={readiness.ready}
          perms={{ manage: perms.manage, assign: perms.assign && perms.manage }}
          assignees={assignees.map((m) => ({ id: m.id, name: m.name }))}
        />
      </header>

      <LinkTabs
        active={tab}
        tabs={[
          { key: "overview", label: "Overview", href: base },
          { key: "checklist", label: "Checklist", href: `${base}?tab=checklist`, count: checklist.length },
          { key: "documents", label: "Documents", href: `${base}?tab=documents`, count: appDocuments.length },
          ...(can(ctx, "tasks:manage") ? [{ key: "tasks", label: "Tasks", href: `${base}?tab=tasks` }] : []),
          { key: "notes", label: "Notes", href: `${base}?tab=notes` },
          { key: "timeline", label: "Timeline", href: `${base}?tab=timeline` },
        ]}
      />

      {tab === "overview" ? (
        <div className="grid gap-6 lg:grid-cols-[1fr_20rem]">
          <div className="grid gap-6">
            <section className="rounded-xl border bg-card p-5 shadow-xs">
              <h2 className="mb-3 font-semibold">Details</h2>
              <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                <Detail label="Visa type">{VISA_TYPE_LABELS[a.visaType]}</Detail>
                <Detail label="Destination">{a.country}</Detail>
                <Detail label="Intake">{a.intake}</Detail>
                <Detail label="University">
                  {a.university ? (
                    <>
                      {a.university.name}
                      {a.university.website ? (
                        <a href={a.university.website} target="_blank" rel="noopener noreferrer" className="ml-1 inline-flex text-primary" aria-label="University website">
                          <ExternalLink className="size-3" />
                        </a>
                      ) : null}
                    </>
                  ) : null}
                </Detail>
                <Detail label="Course">
                  {a.course ? `${a.course.name}${a.course.level ? ` (${EDUCATION_LEVEL_LABELS[a.course.level]})` : ""}` : null}
                </Detail>
                <Detail label="Application number">{a.externalRef}</Detail>
                <Detail label="Submission deadline">{a.deadline ? new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(a.deadline) : null}</Detail>
                <Detail label="Submitted">{a.submittedAt ? dateFmt.format(a.submittedAt) : null}</Detail>
                <Detail label="Decision">{a.decidedAt ? dateFmt.format(a.decidedAt) : null}</Detail>
                <Detail label="Created">{`${dateFmt.format(a.createdAt)} by ${a.createdBy.name}`}</Detail>
              </dl>
            </section>
            <section className="rounded-xl border bg-card p-5 shadow-xs">
              <h2 className="mb-1 font-semibold">Checklist</h2>
              <p className="text-sm text-muted-foreground">
                {readiness.required === 0
                  ? "No required documents."
                  : `${readiness.satisfied} of ${readiness.required} required documents verified or waived${readiness.ready ? " — ready to submit." : "."}`}{" "}
                <Link href={`${base}?tab=checklist`} className="text-primary hover:underline">
                  Open checklist
                </Link>
              </p>
            </section>
          </div>
          <section className="rounded-xl border bg-card p-5 shadow-xs" aria-label="Status history">
            <h2 className="mb-3 font-semibold">Status history</h2>
            <ol className="grid gap-3">
              {a.stages.map((s) => (
                <li key={s.id} className="text-sm">
                  <p>
                    <span className="font-medium">{APPLICATION_STATUS_LABELS[s.toStatus]}</span>
                    {s.fromStatus ? <span className="text-muted-foreground"> from {APPLICATION_STATUS_LABELS[s.fromStatus]}</span> : null}
                  </p>
                  {s.reason ? <p className="text-xs">“{s.reason}”</p> : null}
                  <p className="text-xs text-muted-foreground">
                    {s.changedBy.name} · {dateTimeFmt.format(s.createdAt)}
                  </p>
                </li>
              ))}
            </ol>
          </section>
        </div>
      ) : null}

      {tab === "checklist" ? (
        <ChecklistPanel
          agencySlug={ctx.agencySlug}
          applicationId={a.id}
          studentId={a.studentId}
          closed={closed}
          readiness={readiness}
          items={checklist.map((c) => ({
            id: c.id,
            label: c.label,
            documentType: c.documentType,
            required: c.required,
            state: c.state,
            waiverReason: c.waiverReason,
            waivedBy: c.waivedBy,
            document: c.document ? { id: c.document.id, restricted: c.document.restricted, title: c.document.title } : null,
          }))}
          studentDocuments={documents.map((d) => ({ id: d.id, title: d.title, type: d.type }))}
          perms={{ manage: perms.manage, upload: perms.upload, verify: perms.verify, pii: perms.pii }}
        />
      ) : null}

      {tab === "documents" ? (
        <div className="grid gap-3">
          {perms.upload && !closed ? (
            <div className="flex justify-end">
              <UploadDialog agencySlug={ctx.agencySlug} studentId={a.studentId} applicationId={a.id} canPii={perms.pii} />
            </div>
          ) : null}
          <DocumentList agencySlug={ctx.agencySlug} now={new Date(requestNow()).toISOString()} perms={perms} documents={appDocuments.map(toDocumentItem)} empty="No documents uploaded for this application yet." />
          <p className="text-xs text-muted-foreground">
            The student&apos;s other documents are on their{" "}
            <Link href={`/${ctx.agencySlug}/students/${a.studentId}?tab=documents`} className="text-primary hover:underline">
              profile
            </Link>{" "}
            and can be linked to checklist items.
          </p>
        </div>
      ) : null}

      {tab === "tasks" ? <RecordTasks ctx={ctx} target={{ studentId: a.studentId, applicationId: a.id, name: `${a.student.fullName} · ${a.referenceNo}` }} branchId={a.student.branchId} /> : null}

      {tab === "notes" ? (
        <ApplicationNotes
          agencySlug={ctx.agencySlug}
          applicationId={a.id}
          canWrite={perms.manage}
          notes={(await listApplicationNotes(ctx, a.id)).map((n) => ({ id: n.id, body: n.body, createdAt: n.createdAt.toISOString(), author: n.author.name }))}
        />
      ) : null}

      {tab === "timeline" ? <Timeline entries={await getApplicationTimeline(ctx, a.id)} memberNames={await getMembershipNames(ctx)} /> : null}
    </div>
  );
}
