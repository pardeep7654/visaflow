"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Plus, Trash2 } from "lucide-react";
import { FormAlert } from "@/components/shared/form-alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { saveAutomationRuleAction } from "@/features/automation/actions";
import type { AutomationRuleInput } from "@/lib/validations/automation";
import { useAction } from "@/hooks/use-action";
import { APPLICATION_STATUS_LABELS, APPLICATION_STATUSES } from "@/lib/applications/constants";
import { AUTOMATION_ACTION_LABELS, AUTOMATION_ACTION_TYPES, AUTOMATION_TRIGGER_LABELS, AUTOMATION_TRIGGERS, LEAD_ONLY_ACTIONS, LEAD_TRIGGERS, type AutomationActionType } from "@/lib/automation/constants";
import { TASK_PRIORITIES, TASK_PRIORITY_LABELS } from "@/lib/finance/constants";
import { DESTINATION_COUNTRIES, LEAD_PRIORITIES, LEAD_STATUS_LABELS, LEAD_STATUSES, VISA_TYPE_LABELS, VISA_TYPES } from "@/lib/leads/constants";
import type { AutomationTrigger } from "@/generated/prisma/enums";

type Option = { id: string; name: string };
type Action = {
  type: AutomationActionType;
  strategy?: "LEAST_LOADED" | "MEMBER";
  membershipId?: string | null;
  title?: string;
  dueInDays?: number | string;
  priority?: string;
  assignTo?: "RECORD_ASSIGNEE" | "MEMBER";
  target?: "RECORD_ASSIGNEE" | "MEMBER";
  message?: string;
};
export type RuleFormValue = {
  ruleId: string | null;
  name: string;
  trigger: AutomationTrigger;
  isActive: boolean;
  conditions: { statusTo: string[]; branchIds: string[]; sourceIds: string[]; visaTypes: string[]; countries: string[] };
  actions: Action[];
};

const selectCls = "h-9 w-full rounded-md border bg-transparent px-2 text-sm";

function defaultAction(type: AutomationActionType): Action {
  switch (type) {
    case "ASSIGN_LEAD":
      return { type, strategy: "LEAST_LOADED", membershipId: null };
    case "CREATE_TASK":
      return { type, title: "", dueInDays: 1, priority: "MEDIUM", assignTo: "RECORD_ASSIGNEE", membershipId: null };
    case "NOTIFY":
      return { type, target: "RECORD_ASSIGNEE", membershipId: null, message: "" };
    case "SET_LEAD_PRIORITY":
      return { type, priority: "HIGH" };
  }
}

function Checks({ legend, options, value, onChange }: { legend: string; options: { value: string; label: string }[]; value: string[]; onChange: (v: string[]) => void }) {
  if (!options.length) return null;
  return (
    <fieldset className="grid gap-1.5">
      <legend className="text-sm font-medium">{legend}</legend>
      <div className="flex flex-wrap gap-x-4 gap-y-1">
        {options.map((o) => (
          <label key={o.value} className="flex items-center gap-1.5 text-sm">
            <input type="checkbox" checked={value.includes(o.value)} onChange={(e) => onChange(e.target.checked ? [...value, o.value] : value.filter((x) => x !== o.value))} />
            {o.label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function MemberSelect({ id, value, onChange, members }: { id: string; value: string | null | undefined; onChange: (v: string) => void; members: Option[] }) {
  return (
    <select id={id} aria-label="Team member" className={selectCls} value={value ?? ""} onChange={(e) => onChange(e.target.value)}>
      <option value="">Choose a team member…</option>
      {members.map((m) => (
        <option key={m.id} value={m.id}>
          {m.name}
        </option>
      ))}
    </select>
  );
}

export function RuleForm({ agencySlug, initial, branches, sources, members }: { agencySlug: string; initial: RuleFormValue; branches: Option[]; sources: Option[]; members: Option[] }) {
  const router = useRouter();
  const { run, pending } = useAction();
  const [v, setV] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const leadTrigger = LEAD_TRIGGERS.includes(v.trigger);
  const setCond = (patch: Partial<RuleFormValue["conditions"]>) => setV((s) => ({ ...s, conditions: { ...s.conditions, ...patch } }));
  const setAction = (i: number, patch: Partial<Action>) => setV((s) => ({ ...s, actions: s.actions.map((a, j) => (j === i ? { ...a, ...patch } : a)) }));
  const statusOptions =
    v.trigger === "LEAD_STATUS_CHANGED"
      ? LEAD_STATUSES.filter((s) => s !== "NEW" && s !== "CONVERTED").map((s) => ({ value: s, label: LEAD_STATUS_LABELS[s] }))
      : v.trigger === "APPLICATION_STATUS_CHANGED"
        ? APPLICATION_STATUSES.map((s) => ({ value: s, label: APPLICATION_STATUS_LABELS[s] }))
        : [];
  const availableTypes = AUTOMATION_ACTION_TYPES.filter((t) => leadTrigger || !LEAD_ONLY_ACTIONS.includes(t));

  return (
    <form
      className="grid gap-5 rounded-xl border bg-card p-5 shadow-xs"
      onSubmit={(e) => {
        e.preventDefault();
        setError(null);
        void run(
          async () => {
            const r = await saveAutomationRuleAction(agencySlug, {
              ...v,
              actions: v.actions.map((a) => ({ ...a, dueInDays: a.dueInDays === undefined ? undefined : Number(a.dueInDays), membershipId: a.membershipId || null })),
            } as unknown as AutomationRuleInput);
            if (!r.ok) setError(r.fieldErrors ? Object.values(r.fieldErrors).join(" ") : r.error);
            return r;
          },
          "Rule saved",
          () => router.push(`/${agencySlug}/settings/automation`),
        );
      }}
    >
      {error ? <FormAlert>{error}</FormAlert> : null}
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="grid gap-1.5">
          <Label htmlFor="rule-name">Rule name</Label>
          <Input id="rule-name" maxLength={80} value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} placeholder="e.g. Assign new Canada leads" />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="rule-trigger">When</Label>
          <select
            id="rule-trigger"
            className={selectCls}
            value={v.trigger}
            onChange={(e) => {
              const trigger = e.target.value as AutomationTrigger;
              const lead = LEAD_TRIGGERS.includes(trigger);
              setV({
                ...v,
                trigger,
                conditions: { ...v.conditions, statusTo: [], sourceIds: lead ? v.conditions.sourceIds : [] },
                actions: v.actions.filter((a) => lead || !LEAD_ONLY_ACTIONS.includes(a.type)),
              });
            }}
          >
            {AUTOMATION_TRIGGERS.map((t) => (
              <option key={t} value={t}>
                {AUTOMATION_TRIGGER_LABELS[t]}
              </option>
            ))}
          </select>
        </div>
      </div>

      <section className="grid gap-3">
        <h3 className="font-medium">Only if… <span className="text-sm font-normal text-muted-foreground">(leave a group empty to match anything)</span></h3>
        <Checks legend="New status is" options={statusOptions} value={v.conditions.statusTo} onChange={(x) => setCond({ statusTo: x })} />
        <Checks legend="Branch" options={branches.map((b) => ({ value: b.id, label: b.name }))} value={v.conditions.branchIds} onChange={(x) => setCond({ branchIds: x })} />
        {leadTrigger ? <Checks legend="Lead source" options={sources.map((s) => ({ value: s.id, label: s.name }))} value={v.conditions.sourceIds} onChange={(x) => setCond({ sourceIds: x })} /> : null}
        {v.trigger !== "DOCUMENT_REJECTED" ? (
          <>
            <Checks legend="Visa type" options={VISA_TYPES.map((t) => ({ value: t, label: VISA_TYPE_LABELS[t] }))} value={v.conditions.visaTypes} onChange={(x) => setCond({ visaTypes: x })} />
            <Checks legend="Country" options={DESTINATION_COUNTRIES.map((c) => ({ value: c, label: c }))} value={v.conditions.countries} onChange={(x) => setCond({ countries: x })} />
          </>
        ) : null}
      </section>

      <section className="grid gap-3">
        <h3 className="font-medium">Then</h3>
        {v.actions.map((a, i) => (
          <div key={i} data-testid="rule-action" className="grid gap-3 rounded-lg border p-3">
            <div className="flex items-center gap-2">
              <select aria-label={`Action ${i + 1}`} className={selectCls} value={a.type} onChange={(e) => setV({ ...v, actions: v.actions.map((x, j) => (j === i ? defaultAction(e.target.value as AutomationActionType) : x)) })}>
                {availableTypes.map((t) => (
                  <option key={t} value={t}>
                    {AUTOMATION_ACTION_LABELS[t]}
                  </option>
                ))}
              </select>
              <Button type="button" size="icon" variant="ghost" aria-label="Remove action" onClick={() => setV({ ...v, actions: v.actions.filter((_, j) => j !== i) })}>
                <Trash2 className="size-4" />
              </Button>
            </div>
            {a.type === "ASSIGN_LEAD" ? (
              <div className="grid gap-2 sm:grid-cols-2">
                <select aria-label="Assign to" className={selectCls} value={a.strategy} onChange={(e) => setAction(i, { strategy: e.target.value as "LEAST_LOADED" | "MEMBER" })}>
                  <option value="LEAST_LOADED">Counsellor with the fewest open leads (in the lead&apos;s branch)</option>
                  <option value="MEMBER">A specific team member</option>
                </select>
                {a.strategy === "MEMBER" ? <MemberSelect id={`a${i}-m`} value={a.membershipId} onChange={(x) => setAction(i, { membershipId: x })} members={members} /> : null}
                <p className="text-xs text-muted-foreground sm:col-span-2">Only unassigned leads are assigned; existing assignments are never changed.</p>
              </div>
            ) : null}
            {a.type === "CREATE_TASK" ? (
              <div className="grid gap-2 sm:grid-cols-2">
                <Input aria-label="Task title" maxLength={120} value={a.title} onChange={(e) => setAction(i, { title: e.target.value })} placeholder="Task title" className="sm:col-span-2" />
                <label className="grid gap-1 text-xs">
                  Due in (days)
                  <Input type="number" min={0} max={90} value={a.dueInDays} onChange={(e) => setAction(i, { dueInDays: e.target.value })} />
                </label>
                <label className="grid gap-1 text-xs">
                  Priority
                  <select className={selectCls} value={a.priority} onChange={(e) => setAction(i, { priority: e.target.value })}>
                    {TASK_PRIORITIES.map((p) => (
                      <option key={p} value={p}>
                        {TASK_PRIORITY_LABELS[p]}
                      </option>
                    ))}
                  </select>
                </label>
                <select aria-label="Task assignee" className={selectCls} value={a.assignTo} onChange={(e) => setAction(i, { assignTo: e.target.value as "RECORD_ASSIGNEE" | "MEMBER" })}>
                  <option value="RECORD_ASSIGNEE">The record&apos;s counsellor</option>
                  <option value="MEMBER">A specific team member</option>
                </select>
                {a.assignTo === "MEMBER" ? <MemberSelect id={`a${i}-tm`} value={a.membershipId} onChange={(x) => setAction(i, { membershipId: x })} members={members} /> : null}
              </div>
            ) : null}
            {a.type === "NOTIFY" ? (
              <div className="grid gap-2 sm:grid-cols-2">
                <select aria-label="Notify" className={selectCls} value={a.target} onChange={(e) => setAction(i, { target: e.target.value as "RECORD_ASSIGNEE" | "MEMBER" })}>
                  <option value="RECORD_ASSIGNEE">The record&apos;s counsellor</option>
                  <option value="MEMBER">A specific team member</option>
                </select>
                {a.target === "MEMBER" ? <MemberSelect id={`a${i}-nm`} value={a.membershipId} onChange={(x) => setAction(i, { membershipId: x })} members={members} /> : null}
                <Textarea aria-label="Message" rows={2} maxLength={300} value={a.message} onChange={(e) => setAction(i, { message: e.target.value })} placeholder="What should they do?" className="sm:col-span-2" />
              </div>
            ) : null}
            {a.type === "SET_LEAD_PRIORITY" ? (
              <select aria-label="Priority" className={selectCls} value={a.priority} onChange={(e) => setAction(i, { priority: e.target.value })}>
                {LEAD_PRIORITIES.map((p) => (
                  <option key={p} value={p}>
                    {p.charAt(0) + p.slice(1).toLowerCase()}
                  </option>
                ))}
              </select>
            ) : null}
          </div>
        ))}
        {v.actions.length < 5 ? (
          <Button type="button" variant="outline" size="sm" className="w-fit" onClick={() => setV({ ...v, actions: [...v.actions, defaultAction(availableTypes.includes("CREATE_TASK") ? "CREATE_TASK" : availableTypes[0]!)] })}>
            <Plus className="size-4" /> Add action
          </Button>
        ) : null}
      </section>

      <div className="flex items-center justify-between gap-4 border-t pt-4">
        <label className="flex items-center gap-2 text-sm">
          <Switch checked={v.isActive} onCheckedChange={(x) => setV({ ...v, isActive: x })} aria-label="Rule is on" /> Rule is on
        </label>
        <div className="flex gap-2">
          <Button type="button" variant="ghost" onClick={() => router.push(`/${agencySlug}/settings/automation`)}>
            Cancel
          </Button>
          <Button type="submit" disabled={pending}>
            Save rule
          </Button>
        </div>
      </div>
    </form>
  );
}
