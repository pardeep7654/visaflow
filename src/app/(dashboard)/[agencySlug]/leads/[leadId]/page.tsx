import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Mail, MapPin, Phone } from "lucide-react";
import { LeadStatusBadge, PriorityLabel } from "@/components/shared/badges";
import { FormAlert } from "@/components/shared/form-alert";
import { LinkTabs } from "@/components/shared/link-tabs";
import { FollowUpList, ScheduleButton } from "@/features/follow-ups/components/follow-up-list";
import { RecordTasks } from "@/features/tasks/components/record-tasks";
import { LeadActions } from "@/features/leads/components/lead-actions";
import { ConsentPanel, NotesPanel } from "@/features/leads/components/record-panels";
import { Timeline } from "@/features/leads/components/timeline";
import { AppError } from "@/lib/errors";
import { WhatsAppHistory } from "@/features/notifications/components/whatsapp-history";
import { AiAssistantPanel } from "@/features/ai/components/ai-assistant-panel";
import { getAiPanel } from "@/server/ai/service";
import { listClientWhatsAppMessages } from "@/server/notifications/service";
import { EDUCATION_LEVEL_LABELS, LEAD_STATUS_LABELS, VISA_TYPE_LABELS } from "@/lib/leads/constants";
import { can, requirePagePermission, requireTenant } from "@/lib/tenant";
import { requestNow } from "@/lib/time";
import { leadIdSchema } from "@/lib/validations/leads";
import { listFollowUpsFor } from "@/server/services/follow-up.service";
import { getLeadDetail, getLeadFormOptions, getLeadHistory, getMembershipNames } from "@/server/services/lead.service";
import { getTimeline, listConsents, listNotes } from "@/server/services/note-consent.service";

export const metadata: Metadata = { title: "Lead" };

const TABS = ["overview", "follow-ups", "notes", "timeline", "consent", "whatsapp", "ai"] as const;
const dateFmt = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });
const money = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 });

function Field({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 text-sm">{value || <span className="text-muted-foreground">—</span>}</dd>
    </div>
  );
}

export default async function LeadPage({ params, searchParams }: PageProps<"/[agencySlug]/leads/[leadId]">) {
  const { agencySlug, leadId } = await params;
  const sp = await searchParams;
  const ctx = await requireTenant(agencySlug);
  requirePagePermission(ctx, "leads:read");
  if (!leadIdSchema.safeParse(leadId).success) notFound();

  const detail = await getLeadDetail(ctx, leadId).catch((e: unknown) => {
    if (e instanceof AppError && e.code === "NOT_FOUND") notFound();
    throw e;
  });
  const { lead, assignable } = detail;
  const tab = (TABS as readonly string[]).includes(String(sp.tab)) ? (sp.tab as (typeof TABS)[number]) : "overview";
  const base = `/${ctx.agencySlug}/leads/${lead.id}`;
  const options = can(ctx, "leads:assign") ? await getLeadFormOptions(ctx) : null;
  const canUpdate = can(ctx, "leads:update") && !lead.archivedAt && lead.status !== "CONVERTED";

  return (
    <div className="grid gap-6">
      <Link href={`/${ctx.agencySlug}/leads`} className="flex w-fit items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" /> Leads
      </Link>

      {sp.created === "1" ? <FormAlert tone="success">Lead created.</FormAlert> : null}
      {lead.archivedAt ? <FormAlert tone="info">This lead is archived. Restore it to work on it again.</FormAlert> : null}

      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-bold tracking-tight">{lead.fullName}</h1>
            <LeadStatusBadge status={lead.status} />
            <PriorityLabel priority={lead.priority} />
          </div>
          <p className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground">
            <a href={`tel:${lead.phoneE164 ?? lead.phone}`} className="flex items-center gap-1 hover:text-foreground">
              <Phone className="size-3.5" /> {lead.phone}
            </a>
            {lead.email ? (
              <a href={`mailto:${lead.email}`} className="flex items-center gap-1 hover:text-foreground">
                <Mail className="size-3.5" /> {lead.email}
              </a>
            ) : null}
            {lead.city ? (
              <span className="flex items-center gap-1">
                <MapPin className="size-3.5" /> {[lead.city, lead.state].filter(Boolean).join(", ")}
              </span>
            ) : null}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            {lead.branch.name} · {lead.assignee ? `Counsellor: ${lead.assignee.user.name}` : "Unassigned"} · Created by {lead.createdBy.name} on {dateFmt.format(lead.createdAt)}
          </p>
          {lead.status === "LOST" && lead.lostReason ? <p className="mt-1 text-sm">Lost: {lead.lostReason}</p> : null}
        </div>
        <LeadActions
          agencySlug={ctx.agencySlug}
          lead={{
            id: lead.id,
            name: lead.fullName,
            status: lead.status,
            archived: !!lead.archivedAt,
            assignedMembershipId: lead.assignedMembershipId,
            branchId: lead.branchId,
            studentId: lead.student?.id ?? null,
          }}
          perms={{
            update: can(ctx, "leads:update"),
            assign: can(ctx, "leads:assign"),
            convert: can(ctx, "leads:convert"),
            archive: can(ctx, "leads:delete"),
            followUps: can(ctx, "tasks:manage"),
            moveBranch: ctx.branchScope.all,
          }}
          counsellors={assignable.map((m) => ({ id: m.id, name: m.name }))}
          branches={options?.branches ?? []}
          openConvert={sp.convert === "1"}
        />
      </header>

      <LinkTabs
        active={tab}
        tabs={[
          { key: "overview", label: "Overview", href: base },
          { key: "follow-ups", label: "Follow-ups & tasks", href: `${base}?tab=follow-ups` },
          { key: "notes", label: "Notes", href: `${base}?tab=notes` },
          { key: "timeline", label: "Timeline", href: `${base}?tab=timeline` },
          { key: "consent", label: "Consent", href: `${base}?tab=consent` },
          ...(can(ctx, "whatsapp:use") ? [{ key: "whatsapp", label: "WhatsApp", href: `${base}?tab=whatsapp` }] : []),
          ...(can(ctx, "ai:use") ? [{ key: "ai", label: "AI assistant", href: `${base}?tab=ai` }] : []),
        ]}
      />

      {tab === "overview" ? (
        <div className="grid gap-6 lg:grid-cols-[2fr_1fr]">
          <section className="rounded-xl border bg-card p-5 shadow-xs" aria-label="Lead details">
            <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <Field label="Country of interest" value={lead.countryOfInterest} />
              <Field label="Preferred city / institution" value={lead.preferredDestination} />
              <Field label="Visa type" value={lead.visaType ? VISA_TYPE_LABELS[lead.visaType] : null} />
              <Field label="Interested course" value={lead.interestedCourse} />
              <Field label="Highest education" value={lead.educationLevel ? EDUCATION_LEVEL_LABELS[lead.educationLevel] : null} />
              <Field label="Target intake" value={lead.intake} />
              <Field label="Budget" value={lead.budget ? money.format(Number(lead.budget)) : null} />
              <Field label="Source" value={lead.source?.name} />
              <Field label="Alternate phone" value={lead.altPhone} />
              <Field label="Next follow-up" value={lead.nextFollowUpAt ? dateFmt.format(lead.nextFollowUpAt) : null} />
              {lead.student ? (
                <Field
                  label="Student"
                  value={
                    <Link href={`/${ctx.agencySlug}/students/${lead.student.id}`} className="text-primary hover:underline">
                      {lead.student.referenceNo}
                    </Link>
                  }
                />
              ) : null}
            </dl>
          </section>
          <LeadHistory ctxSlug={ctx.agencySlug} tenant={ctx} leadId={lead.id} />
        </div>
      ) : null}

      {tab === "follow-ups" ? (
        <div className="grid gap-3">
          {can(ctx, "tasks:manage") && canUpdate ? (
            <div className="flex justify-end">
              <ScheduleButton agencySlug={ctx.agencySlug} target={{ leadId: lead.id, name: lead.fullName }} counsellors={can(ctx, "leads:assign") ? assignable : undefined} />
            </div>
          ) : null}
          <FollowUpList
            agencySlug={ctx.agencySlug}
            now={requestNow()}
            canManage={can(ctx, "tasks:manage")}
            target={canUpdate ? { leadId: lead.id, name: lead.fullName } : undefined}
            items={(await listFollowUpsFor(ctx, { leadId: lead.id })).map((f) => ({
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
          <RecordTasks ctx={ctx} target={{ leadId: lead.id, name: lead.fullName }} branchId={lead.branchId} />
        </div>
      ) : null}

      {tab === "notes" ? (
        <NotesPanel
          agencySlug={ctx.agencySlug}
          target={{ leadId: lead.id }}
          canWrite={canUpdate}
          notes={(await listNotes(ctx, { leadId: lead.id })).map((n) => ({
            id: n.id,
            body: n.body,
            pinned: n.pinned,
            createdAt: n.createdAt.toISOString(),
            author: n.author.name,
            fromLead: false,
          }))}
        />
      ) : null}

      {tab === "timeline" ? <Timeline entries={await getTimeline(ctx, { leadId: lead.id })} memberNames={await getMembershipNames(ctx)} /> : null}

      {tab === "whatsapp" && can(ctx, "whatsapp:use") ? <WhatsAppHistory messages={(await listClientWhatsAppMessages(ctx, { leadId: lead.id })) ?? []} /> : null}

      {tab === "ai" && can(ctx, "ai:use") ? (
        <AiAssistantPanel
          agencySlug={ctx.agencySlug}
          target={{ leadId: lead.id }}
          {...await getAiPanel(ctx, { leadId: lead.id })}
          canScore={!lead.archivedAt && lead.status !== "CONVERTED" && lead.status !== "LOST"}
          perms={{ updateLead: canUpdate, pii: can(ctx, "students:pii"), updateStudent: can(ctx, "students:update") }}
        />
      ) : null}

      {tab === "consent" ? (
        <ConsentPanel
          agencySlug={ctx.agencySlug}
          target={{ leadId: lead.id }}
          canWrite={canUpdate}
          consents={(await listConsents(ctx, { leadId: lead.id })).map((c) => ({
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

async function LeadHistory({ tenant, leadId }: { ctxSlug: string; tenant: Awaited<ReturnType<typeof requireTenant>>; leadId: string }) {
  const { statusChanges, assignments } = await getLeadHistory(tenant, leadId);
  return (
    <div className="grid content-start gap-4">
      <section className="rounded-xl border bg-card p-5 shadow-xs" aria-labelledby="status-history">
        <h2 id="status-history" className="mb-3 text-sm font-semibold">
          Status history
        </h2>
        <ol className="grid gap-2.5 text-sm">
          {statusChanges.map((c) => (
            <li key={c.id}>
              <p>
                {c.fromStatus ? `${LEAD_STATUS_LABELS[c.fromStatus]} → ` : ""}
                <span className="font-medium">{LEAD_STATUS_LABELS[c.toStatus]}</span>
              </p>
              <p className="text-xs text-muted-foreground">
                {c.changedBy.name} · {dateFmt.format(c.createdAt)}
                {c.reason ? ` · ${c.reason}` : ""}
              </p>
            </li>
          ))}
        </ol>
      </section>
      <section className="rounded-xl border bg-card p-5 shadow-xs" aria-labelledby="assignment-history">
        <h2 id="assignment-history" className="mb-3 text-sm font-semibold">
          Assignment history
        </h2>
        {assignments.length === 0 ? (
          <p className="text-sm text-muted-foreground">Never assigned.</p>
        ) : (
          <ol className="grid gap-2.5 text-sm">
            {assignments.map((a) => (
              <li key={a.id}>
                <p>
                  {a.fromMembership?.user.name ?? "Unassigned"} → <span className="font-medium">{a.toMembership?.user.name ?? "Unassigned"}</span>
                  {a.fromBranch && a.fromBranch.name !== a.toBranch.name ? (
                    <span className="text-muted-foreground">
                      {" "}
                      ({a.fromBranch.name} → {a.toBranch.name})
                    </span>
                  ) : null}
                </p>
                <p className="text-xs text-muted-foreground">
                  by {a.assignedBy.name} · {dateFmt.format(a.createdAt)}
                  {a.reason ? ` · ${a.reason}` : ""}
                </p>
              </li>
            ))}
          </ol>
        )}
      </section>
    </div>
  );
}
