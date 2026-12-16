"use client";

import { useState } from "react";
import { Copy, FileSearch, Gauge, MessageSquareText, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { FormAlert } from "@/components/shared/form-alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  applyPassportAction,
  applyPriorityAction,
  applyTestScoreAction,
  dismissSuggestionAction,
  draftMessageAction,
  extractDocumentAction,
  markDraftUsedAction,
  suggestPriorityAction,
  summariseAction,
} from "@/features/ai/actions";
import { useAction } from "@/hooks/use-action";
import { AI_FEATURE_LABELS, MESSAGE_LANGUAGE_LABELS, MESSAGE_LANGUAGES, MESSAGE_PURPOSE_LABELS, MESSAGE_PURPOSES, type MessagePurpose } from "@/lib/ai/constants";
import { TEST_TYPE_LABELS, TEST_TYPES } from "@/lib/leads/constants";
import type { AiFeature, AiSuggestionStatus, TestType } from "@/generated/prisma/enums";

export type AiAvailabilityView =
  | { available: true; summaries: boolean; scoring: boolean; extraction: boolean; remainingTokens: number }
  | { available: false; reason: string };

export type SuggestionView = {
  id: string;
  feature: AiFeature;
  output: unknown;
  status: AiSuggestionStatus;
  createdAt: string;
  createdBy: string;
  document: { title: string; type: string } | null;
};

type Summary = { summary: string; keyPoints: string[]; nextSteps: string[] };
type Score = { priority: string; score: number; reasons: string[]; nextAction: string };
type Draft = { subject: string | null; body: string };
type Passport = { kind: "PASSPORT"; fullName: string | null; nationality: string | null; dateOfBirth: string | null; issueDate: string | null; expiryDate: string | null; placeOfIssue: string | null; issuingCountry: string | null; confidenceNotes: string[] };
type TestResult = { kind: "ENGLISH_TEST"; testType: TestType | null; candidateName: string | null; testDate: string | null; overall: number | null; listening: number | null; reading: number | null; writing: number | null; speaking: number | null; confidenceNotes: string[] };

const when = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });
const selectCls = "h-9 w-full rounded-md border bg-transparent px-2 text-sm";

function List({ items }: { items: string[] }) {
  if (!items.length) return null;
  return (
    <ul className="ml-4 list-disc space-y-0.5 text-sm">
      {items.map((x, i) => (
        <li key={i}>{x}</li>
      ))}
    </ul>
  );
}

function Notes({ notes }: { notes: string[] }) {
  return notes.length ? <p className="text-xs text-muted-foreground">Notes from the AI: {notes.join(" ")}</p> : null;
}

function Field({ id, label, value, onChange, type = "text", hint }: { id: string; label: string; value: string; onChange: (v: string) => void; type?: string; hint?: string }) {
  return (
    <div className="grid gap-1">
      <Label htmlFor={id} className="text-xs">
        {label}
      </Label>
      <Input id={id} type={type} className="h-9" value={value} onChange={(e) => onChange(e.target.value)} />
      {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
    </div>
  );
}

function PassportConfirm({ agencySlug, s, out }: { agencySlug: string; s: SuggestionView; out: Passport }) {
  const { run, pending } = useAction();
  const [v, setV] = useState({ number: "", issuingCountry: out.issuingCountry ?? "", issueDate: out.issueDate ?? "", expiryDate: out.expiryDate ?? "", placeOfIssue: out.placeOfIssue ?? "" });
  const set = (k: keyof typeof v) => (x: string) => setV((p) => ({ ...p, [k]: x }));
  return (
    <div className="grid gap-3">
      <p className="text-xs text-muted-foreground">
        Read from the scan for comparison (not saved): name {out.fullName ?? "—"}, nationality {out.nationality ?? "—"}, date of birth {out.dateOfBirth ?? "—"}.
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field id={`pn-${s.id}`} label="Passport number (type it from the scan)" value={v.number} onChange={set("number")} hint="Never read by AI. Leave blank to keep the number already on file." />
        <Field id={`pc-${s.id}`} label="Issuing country" value={v.issuingCountry} onChange={set("issuingCountry")} />
        <Field id={`pi-${s.id}`} label="Issue date" type="date" value={v.issueDate} onChange={set("issueDate")} />
        <Field id={`pe-${s.id}`} label="Expiry date" type="date" value={v.expiryDate} onChange={set("expiryDate")} />
        <Field id={`pp-${s.id}`} label="Place of issue" value={v.placeOfIssue} onChange={set("placeOfIssue")} />
      </div>
      <Notes notes={out.confidenceNotes} />
      <div className="flex gap-2">
        <Button size="sm" disabled={pending} onClick={() => void run(() => applyPassportAction(agencySlug, { suggestionId: s.id, ...v }), "Passport details saved")}>
          Save to passport
        </Button>
        <DismissButton agencySlug={agencySlug} id={s.id} />
      </div>
    </div>
  );
}

function TestConfirm({ agencySlug, s, out }: { agencySlug: string; s: SuggestionView; out: TestResult }) {
  const { run, pending } = useAction();
  const str = (n: number | null) => (n === null ? "" : String(n));
  const [v, setV] = useState({ testType: out.testType ?? "", testDate: out.testDate ?? "", overall: str(out.overall), listening: str(out.listening), reading: str(out.reading), writing: str(out.writing), speaking: str(out.speaking) });
  const set = (k: keyof typeof v) => (x: string) => setV((p) => ({ ...p, [k]: x }));
  const num = (x: string) => (x.trim() === "" ? null : Number(x));
  return (
    <div className="grid gap-3">
      {out.candidateName ? <p className="text-xs text-muted-foreground">Candidate name on the result (for comparison): {out.candidateName}</p> : null}
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="grid gap-1">
          <Label htmlFor={`tt-${s.id}`} className="text-xs">
            Test
          </Label>
          <select id={`tt-${s.id}`} className={selectCls} value={v.testType} onChange={(e) => set("testType")(e.target.value)}>
            <option value="">Select…</option>
            {TEST_TYPES.map((t) => (
              <option key={t} value={t}>
                {TEST_TYPE_LABELS[t]}
              </option>
            ))}
          </select>
        </div>
        <Field id={`td-${s.id}`} label="Test date" type="date" value={v.testDate} onChange={set("testDate")} />
        <Field id={`to-${s.id}`} label="Overall" value={v.overall} onChange={set("overall")} />
        <Field id={`tl-${s.id}`} label="Listening" value={v.listening} onChange={set("listening")} />
        <Field id={`tr-${s.id}`} label="Reading" value={v.reading} onChange={set("reading")} />
        <Field id={`tw-${s.id}`} label="Writing" value={v.writing} onChange={set("writing")} />
        <Field id={`ts-${s.id}`} label="Speaking" value={v.speaking} onChange={set("speaking")} />
      </div>
      <Notes notes={out.confidenceNotes} />
      <div className="flex gap-2">
        <Button
          size="sm"
          disabled={pending}
          onClick={() =>
            void run(
              () =>
                applyTestScoreAction(agencySlug, s.id, {
                  testType: v.testType,
                  status: "TAKEN",
                  testDate: v.testDate || null,
                  overall: num(v.overall),
                  listening: num(v.listening),
                  reading: num(v.reading),
                  writing: num(v.writing),
                  speaking: num(v.speaking),
                  expiryDate: null,
                }),
              "Test score added",
            )
          }
        >
          Add test score
        </Button>
        <DismissButton agencySlug={agencySlug} id={s.id} />
      </div>
    </div>
  );
}

function DismissButton({ agencySlug, id, label = "Dismiss" }: { agencySlug: string; id: string; label?: string }) {
  const { run, pending } = useAction();
  return (
    <Button size="sm" variant="ghost" disabled={pending} onClick={() => void run(() => dismissSuggestionAction(agencySlug, id), "Dismissed")}>
      {label}
    </Button>
  );
}

function DraftCard({ agencySlug, s, out }: { agencySlug: string; s: SuggestionView; out: Draft }) {
  const { run } = useAction();
  const [body, setBody] = useState(out.body);
  const pendingReview = s.status === "PENDING";
  return (
    <div className="grid gap-2">
      {out.subject ? (
        <p className="text-sm">
          <span className="text-muted-foreground">Subject:</span> {out.subject}
        </p>
      ) : null}
      <Textarea aria-label="Draft message" rows={6} value={body} onChange={(e) => setBody(e.target.value)} />
      <p className="text-xs text-muted-foreground">Replace any [placeholders] before sending. Nothing is sent automatically.</p>
      <div className="flex gap-2">
        <Button
          size="sm"
          variant="outline"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(out.subject ? `${out.subject}\n\n${body}` : body);
              toast.success("Copied");
            } catch {
              toast.error("Couldn't copy. Select the text and copy it instead.");
            }
            if (pendingReview) void run(() => markDraftUsedAction(agencySlug, s.id), "Marked as used");
          }}
        >
          <Copy className="size-4" /> Copy
        </Button>
        {pendingReview ? <DismissButton agencySlug={agencySlug} id={s.id} /> : null}
      </div>
    </div>
  );
}

function SuggestionCard({ agencySlug, s, perms }: { agencySlug: string; s: SuggestionView; perms: Perms }) {
  const { run, pending } = useAction();
  const open = s.status === "PENDING";
  let body: React.ReactNode = null;
  if (s.feature === "LEAD_SUMMARY" || s.feature === "STUDENT_SUMMARY") {
    const o = s.output as Summary;
    body = (
      <div className="grid gap-2 text-sm">
        <p className="whitespace-pre-line">{o.summary}</p>
        {o.keyPoints.length ? <p className="font-medium">Key points</p> : null}
        <List items={o.keyPoints} />
        {o.nextSteps.length ? <p className="font-medium">Suggested next steps</p> : null}
        <List items={o.nextSteps} />
        {open ? (
          <div>
            <DismissButton agencySlug={agencySlug} id={s.id} label="Mark as read" />
          </div>
        ) : null}
      </div>
    );
  } else if (s.feature === "LEAD_SCORE") {
    const o = s.output as Score;
    body = (
      <div className="grid gap-2 text-sm">
        <p>
          Suggested priority: <strong>{o.priority}</strong> (score {o.score}/100)
        </p>
        <List items={o.reasons} />
        <p>
          <span className="text-muted-foreground">Next action:</span> {o.nextAction}
        </p>
        <p className="text-xs text-muted-foreground">About follow-up urgency only — not visa chances.</p>
        {open ? (
          <div className="flex gap-2">
            {perms.updateLead ? (
              <Button size="sm" disabled={pending} onClick={() => void run(() => applyPriorityAction(agencySlug, s.id), "Priority updated")}>
                Apply priority
              </Button>
            ) : null}
            <DismissButton agencySlug={agencySlug} id={s.id} />
          </div>
        ) : null}
      </div>
    );
  } else if (s.feature === "MESSAGE_DRAFT") {
    body = <DraftCard agencySlug={agencySlug} s={s} out={s.output as Draft} />;
  } else if (s.feature === "DOCUMENT_EXTRACTION") {
    const o = s.output as Passport | TestResult;
    if (!open) body = <p className="text-sm text-muted-foreground">Details from {s.document?.title ?? "a document"}.</p>;
    else if (o.kind === "PASSPORT") body = perms.pii ? <PassportConfirm agencySlug={agencySlug} s={s} out={o} /> : <p className="text-sm text-muted-foreground">Only staff with passport access can save these details.</p>;
    else body = perms.updateStudent ? <TestConfirm agencySlug={agencySlug} s={s} out={o} /> : <p className="text-sm text-muted-foreground">You can&apos;t edit this student&apos;s test scores.</p>;
  }
  return (
    <article data-testid="ai-suggestion" className="grid gap-3 rounded-xl border bg-card p-4 shadow-xs">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Sparkles className="size-4 text-primary" aria-hidden="true" />
          <span className="font-medium">{AI_FEATURE_LABELS[s.feature]}</span>
          {s.document ? <span className="text-sm text-muted-foreground">· {s.document.title}</span> : null}
        </div>
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <Badge variant={open ? "secondary" : "outline"}>{open ? "AI draft — review" : s.status === "APPLIED" ? "Used" : "Dismissed"}</Badge>
          {s.createdBy} · {when.format(new Date(s.createdAt))}
        </div>
      </header>
      {body}
    </article>
  );
}

type Perms = { updateLead: boolean; pii: boolean; updateStudent: boolean };

export function AiAssistantPanel({
  agencySlug,
  target,
  availability,
  suggestions,
  documents = [],
  canScore = false,
  perms,
}: {
  agencySlug: string;
  target: { leadId: string } | { studentId: string };
  availability: AiAvailabilityView;
  suggestions: SuggestionView[];
  documents?: { id: string; title: string; type: string }[];
  canScore?: boolean;
  perms: Perms;
}) {
  const { run, pending } = useAction();
  const [draft, setDraft] = useState<{ purpose: MessagePurpose; channel: "EMAIL" | "WHATSAPP"; language: "en" | "hi" | "pa"; instructions: string } | null>(null);
  const leadId = "leadId" in target ? target.leadId : null;
  const studentId = "studentId" in target ? target.studentId : null;

  return (
    <div className="grid gap-4">
      <FormAlert tone="info">
        AI suggestions are drafts for you to check. Contact details and ID numbers are never sent to the AI, and it never assesses visa eligibility.
      </FormAlert>
      {!availability.available ? (
        <FormAlert tone="info">{availability.reason}</FormAlert>
      ) : (
        <section className="grid gap-3 rounded-xl border bg-card p-4 shadow-xs">
          <div className="flex flex-wrap gap-2">
            {availability.summaries ? (
              <Button size="sm" disabled={pending} onClick={() => void run(() => summariseAction(agencySlug, { leadId, studentId }), "Summary ready")}>
                <Sparkles className="size-4" /> Summarise
              </Button>
            ) : null}
            {availability.scoring && canScore && leadId ? (
              <Button size="sm" variant="outline" disabled={pending} onClick={() => void run(() => suggestPriorityAction(agencySlug, leadId), "Priority suggestion ready")}>
                <Gauge className="size-4" /> Suggest priority
              </Button>
            ) : null}
            {availability.summaries ? (
              <Button size="sm" variant="outline" disabled={pending} onClick={() => setDraft((d) => (d ? null : { purpose: "FOLLOW_UP", channel: "WHATSAPP", language: "en", instructions: "" }))}>
                <MessageSquareText className="size-4" /> Draft a message
              </Button>
            ) : null}
          </div>
          {draft ? (
            <form
              className="grid gap-3 sm:grid-cols-3"
              onSubmit={(e) => {
                e.preventDefault();
                void run(() => draftMessageAction(agencySlug, { leadId, studentId, ...draft, instructions: draft.instructions || null }), "Draft ready", () => setDraft(null));
              }}
            >
              <div className="grid gap-1">
                <Label htmlFor="ai-purpose" className="text-xs">
                  Purpose
                </Label>
                <select id="ai-purpose" className={selectCls} value={draft.purpose} onChange={(e) => setDraft({ ...draft, purpose: e.target.value as MessagePurpose })}>
                  {MESSAGE_PURPOSES.map((p) => (
                    <option key={p} value={p}>
                      {MESSAGE_PURPOSE_LABELS[p]}
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid gap-1">
                <Label htmlFor="ai-channel" className="text-xs">
                  Channel
                </Label>
                <select id="ai-channel" className={selectCls} value={draft.channel} onChange={(e) => setDraft({ ...draft, channel: e.target.value as "EMAIL" | "WHATSAPP" })}>
                  <option value="WHATSAPP">WhatsApp</option>
                  <option value="EMAIL">Email</option>
                </select>
              </div>
              <div className="grid gap-1">
                <Label htmlFor="ai-language" className="text-xs">
                  Language
                </Label>
                <select id="ai-language" className={selectCls} value={draft.language} onChange={(e) => setDraft({ ...draft, language: e.target.value as "en" | "hi" | "pa" })}>
                  {MESSAGE_LANGUAGES.map((l) => (
                    <option key={l} value={l}>
                      {MESSAGE_LANGUAGE_LABELS[l]}
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid gap-1 sm:col-span-3">
                <Label htmlFor="ai-instructions" className="text-xs">
                  Instructions {draft.purpose === "CUSTOM" ? "" : "(optional)"}
                </Label>
                <Textarea id="ai-instructions" rows={2} maxLength={500} value={draft.instructions} onChange={(e) => setDraft({ ...draft, instructions: e.target.value })} placeholder="e.g. Mention the IELTS booking we discussed" />
              </div>
              <div className="sm:col-span-3">
                <Button type="submit" size="sm" disabled={pending}>
                  {pending ? "Writing…" : "Write draft"}
                </Button>
              </div>
            </form>
          ) : null}
          {availability.extraction && documents.length ? (
            <div className="grid gap-2">
              <p className="text-sm font-medium">Read details from a document</p>
              <div className="flex flex-wrap gap-2">
                {documents.map((d) => (
                  <Button key={d.id} size="sm" variant="outline" disabled={pending} onClick={() => void run(() => extractDocumentAction(agencySlug, d.id), "Details read — check them below")}>
                    <FileSearch className="size-4" /> {d.title}
                  </Button>
                ))}
              </div>
            </div>
          ) : null}
          {pending ? <p className="text-sm text-muted-foreground">Working… this can take up to a minute.</p> : null}
        </section>
      )}

      {suggestions.length ? (
        suggestions.map((s) => <SuggestionCard key={s.id} agencySlug={agencySlug} s={s} perms={perms} />)
      ) : (
        <p className="text-sm text-muted-foreground">No AI suggestions yet.</p>
      )}
    </div>
  );
}
