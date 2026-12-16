"use client";

import { useState } from "react";
import { FormAlert } from "@/components/shared/form-alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { saveAiSettingsAction } from "@/features/ai/actions";
import { useAction } from "@/hooks/use-action";
import { AI_DATA_NOTICE } from "@/lib/ai/constants";

type Settings = { enabled: boolean; summariesEnabled: boolean; scoringEnabled: boolean; extractionEnabled: boolean };

function Toggle({ id, label, hint, checked, onChange, disabled }: { id: string; label: string; hint: string; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <div className="flex items-start justify-between gap-4 py-3">
      <div>
        <Label htmlFor={id}>{label}</Label>
        <p className="text-xs text-muted-foreground">{hint}</p>
      </div>
      <Switch id={id} checked={checked} onCheckedChange={onChange} disabled={disabled} />
    </div>
  );
}

export function AiSettingsForm({
  agencySlug,
  initial,
  noticeCurrent,
  acceptedAt,
  canEnable,
  planIncluded,
}: {
  agencySlug: string;
  initial: Settings;
  noticeCurrent: boolean;
  acceptedAt: string | null;
  canEnable: boolean;
  planIncluded: boolean;
}) {
  const { run, pending } = useAction();
  const [v, setV] = useState(initial);
  const [accept, setAccept] = useState(false);
  const set = (patch: Partial<Settings>) => setV((s) => ({ ...s, ...patch }));
  const turningOn = v.enabled && !(initial.enabled && noticeCurrent);
  const needsOwner = (turningOn || (v.extractionEnabled && !initial.extractionEnabled)) && !canEnable;

  return (
    <form
      className="grid gap-6"
      onSubmit={(e) => {
        e.preventDefault();
        void run(() => saveAiSettingsAction(agencySlug, { ...v, acceptNotice: accept }), "AI settings saved", () => setAccept(false));
      }}
    >
      <section className="grid gap-3 rounded-xl border bg-card p-5 shadow-xs">
        <h2 className="font-semibold">How the AI assistant uses your data</h2>
        <div className="grid gap-2 text-sm">
          {AI_DATA_NOTICE.map((p, i) => (
            <p key={i}>{p}</p>
          ))}
        </div>
        {initial.enabled && noticeCurrent && acceptedAt ? <p className="text-xs text-muted-foreground">Accepted on {acceptedAt}.</p> : null}
        {initial.enabled && !noticeCurrent ? <FormAlert tone="info">This notice has changed since it was accepted. The owner must accept it again for the assistant to keep working.</FormAlert> : null}
      </section>

      <section className="rounded-xl border bg-card px-5 py-2 shadow-xs">
        <Toggle
          id="ai-enabled"
          label="Turn on the AI assistant"
          hint={planIncluded ? "Off by default. Only the agency owner can turn it on." : "Included in the Growth and Pro plans."}
          checked={v.enabled}
          onChange={(x) => set({ enabled: x })}
          disabled={!planIncluded && !v.enabled}
        />
        {turningOn ? (
          <div className="flex items-start gap-2 pb-3">
            <Checkbox id="ai-accept" checked={accept} onCheckedChange={(x) => setAccept(x === true)} disabled={!canEnable} />
            <Label htmlFor="ai-accept" className="text-sm leading-snug font-normal">
              I have read the notice above and agree to send this data to the AI provider on behalf of the agency.
            </Label>
          </div>
        ) : null}
        <div className="divide-y border-t">
          <Toggle id="ai-summaries" label="Summaries and message drafts" hint="Summarise a lead or student, and draft follow-up messages." checked={v.summariesEnabled} onChange={(x) => set({ summariesEnabled: x })} disabled={!v.enabled} />
          <Toggle id="ai-scoring" label="Priority suggestions" hint="Suggest a follow-up priority for open leads. Staff decide whether to apply it." checked={v.scoringEnabled} onChange={(x) => set({ scoringEnabled: x })} disabled={!v.enabled} />
          <Toggle
            id="ai-extraction"
            label="Read details from documents"
            hint="Sends the selected passport or English test scan to the AI to pre-fill details. Passport numbers are never filled in automatically."
            checked={v.extractionEnabled}
            onChange={(x) => set({ extractionEnabled: x })}
            disabled={!v.enabled}
          />
        </div>
      </section>

      {needsOwner ? <FormAlert tone="info">Only the agency owner can turn on features that send data to the AI provider.</FormAlert> : null}
      <div>
        <Button type="submit" disabled={pending || needsOwner || (turningOn && !accept)}>
          Save
        </Button>
      </div>
    </form>
  );
}
