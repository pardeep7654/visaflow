import {
  ArrowRightLeft,
  Archive,
  CalendarCheck,
  CalendarPlus,
  CalendarX,
  CircleDot,
  FilePen,
  GraduationCap,
  NotebookPen,
  Plus,
  ShieldCheck,
  ShieldOff,
  UserCog,
} from "lucide-react";
import {
  CONSENT_TYPE_LABELS,
  FOLLOW_UP_OUTCOME_LABELS,
  FOLLOW_UP_TYPE_LABELS,
  LEAD_STATUS_LABELS,
  STUDENT_STATUS_LABELS,
  TEST_TYPE_LABELS,
} from "@/lib/leads/constants";
import type { TimelineEntry } from "@/server/services/activity.service";
import type { ActivityType } from "@/generated/prisma/enums";

const fmt = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });

type D = Record<string, unknown>;
const s = (v: unknown) => (typeof v === "string" ? v : "");

function describe(type: ActivityType, data: D, names: Map<string, string>): string {
  const who = (id: unknown) => (typeof id === "string" ? (names.get(id) ?? "a team member") : "nobody");
  switch (type) {
    case "LEAD_CREATED":
      return data.duplicatesAcknowledged ? "created the lead (possible duplicate acknowledged)" : "created the lead";
    case "LEAD_UPDATED":
      return `updated ${Array.isArray(data.fields) ? data.fields.join(", ") : "details"}`;
    case "LEAD_STATUS_CHANGED":
      return `moved the lead from ${LEAD_STATUS_LABELS[s(data.from) as keyof typeof LEAD_STATUS_LABELS] ?? s(data.from)} to ${LEAD_STATUS_LABELS[s(data.to) as keyof typeof LEAD_STATUS_LABELS] ?? s(data.to)}${data.reason ? ` — “${s(data.reason)}”` : ""}`;
    case "LEAD_ASSIGNED":
      return data.toMembershipId ? `assigned the lead to ${who(data.toMembershipId)}` : "unassigned the lead";
    case "LEAD_ARCHIVED":
      return "archived the lead";
    case "LEAD_RESTORED":
      return "restored the lead";
    case "LEAD_CONVERTED":
      return `converted the lead into student ${s(data.referenceNo)}`;
    case "FOLLOW_UP_SCHEDULED":
      return `scheduled a ${FOLLOW_UP_TYPE_LABELS[s(data.type) as keyof typeof FOLLOW_UP_TYPE_LABELS]?.toLowerCase() ?? "follow-up"} for ${data.scheduledAt ? fmt.format(new Date(s(data.scheduledAt))) : "later"}`;
    case "FOLLOW_UP_COMPLETED":
      return `completed a ${FOLLOW_UP_TYPE_LABELS[s(data.type) as keyof typeof FOLLOW_UP_TYPE_LABELS]?.toLowerCase() ?? "follow-up"} — ${FOLLOW_UP_OUTCOME_LABELS[s(data.outcome) as keyof typeof FOLLOW_UP_OUTCOME_LABELS] ?? ""}`;
    case "FOLLOW_UP_CANCELLED":
      return "cancelled a follow-up";
    case "NOTE_ADDED":
      return "added a note";
    case "CONSENT_GRANTED":
      return `recorded consent: ${CONSENT_TYPE_LABELS[s(data.consentType) as keyof typeof CONSENT_TYPE_LABELS] ?? ""}`;
    case "CONSENT_WITHDRAWN":
      return `recorded withdrawal of consent: ${CONSENT_TYPE_LABELS[s(data.consentType) as keyof typeof CONSENT_TYPE_LABELS] ?? ""}`;
    case "STUDENT_UPDATED":
      return `updated ${Array.isArray(data.fields) ? data.fields.join(", ") : "the profile"}`;
    case "STUDENT_STATUS_CHANGED":
      return `changed the student status to ${STUDENT_STATUS_LABELS[s(data.to) as keyof typeof STUDENT_STATUS_LABELS] ?? s(data.to)}`;
    case "STUDENT_ASSIGNED":
      return data.toMembershipId ? `assigned the student to ${who(data.toMembershipId)}` : "unassigned the student";
    case "PASSPORT_UPDATED":
      return "updated passport details";
    case "EDUCATION_UPDATED":
      return `${s(data.action) || "updated"} an education record`;
    case "TEST_SCORE_UPDATED":
      return `${s(data.action) || "updated"} a test score${data.testType ? ` (${TEST_TYPE_LABELS[s(data.testType) as keyof typeof TEST_TYPE_LABELS]})` : ""}`;
    default:
      return "made a change";
  }
}

const ICON: Partial<Record<ActivityType, typeof Plus>> = {
  LEAD_CREATED: Plus,
  LEAD_UPDATED: FilePen,
  LEAD_STATUS_CHANGED: ArrowRightLeft,
  LEAD_ASSIGNED: UserCog,
  STUDENT_ASSIGNED: UserCog,
  LEAD_ARCHIVED: Archive,
  LEAD_CONVERTED: GraduationCap,
  FOLLOW_UP_SCHEDULED: CalendarPlus,
  FOLLOW_UP_COMPLETED: CalendarCheck,
  FOLLOW_UP_CANCELLED: CalendarX,
  NOTE_ADDED: NotebookPen,
  CONSENT_GRANTED: ShieldCheck,
  CONSENT_WITHDRAWN: ShieldOff,
};

/** Read-only activity timeline (actor + timestamp for every event). */
export function Timeline({ entries, memberNames }: { entries: TimelineEntry[]; memberNames: Map<string, string> }) {
  if (entries.length === 0) return <p className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">No activity yet.</p>;
  return (
    <ol className="relative grid gap-4 border-l pl-6">
      {entries.map((e) => {
        const Icon = ICON[e.type] ?? CircleDot;
        return (
          <li key={e.id} className="relative">
            <span className="absolute top-0.5 -left-[2.1rem] flex size-6 items-center justify-center rounded-full border bg-card text-primary">
              <Icon className="size-3.5" aria-hidden="true" />
            </span>
            <p className="text-sm">
              <span className="font-medium">{e.actor?.name ?? "System"}</span> {describe(e.type, (e.data ?? {}) as D, memberNames)}
            </p>
            <time className="text-xs text-muted-foreground" dateTime={e.createdAt.toISOString()}>
              {fmt.format(e.createdAt)}
            </time>
          </li>
        );
      })}
    </ol>
  );
}
