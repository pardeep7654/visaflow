"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { useAction } from "@/hooks/use-action";
import { saveAgencyNotificationSettingsAction } from "@/features/notifications/actions";

type Settings = {
  inAppEnabled: boolean;
  emailEnabled: boolean;
  whatsappEnabled: boolean;
  clientEmailEnabled: boolean;
  clientWhatsappEnabled: boolean;
  emailFromName: string;
  emailReplyTo: string;
  taskDueLeadMinutes: number;
  followUpLeadMinutes: number;
  documentExpiryDays: string;
  applicationDeadlineDays: string;
  missingDocumentIntervalDays: number;
};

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

function Num({ id, label, hint, value, onChange }: { id: string; label: string; hint: string; value: string | number; onChange: (v: string) => void }) {
  return (
    <div className="grid gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Input id={id} className="h-9" value={value} onChange={(e) => onChange(e.target.value)} />
      <p className="text-xs text-muted-foreground">{hint}</p>
    </div>
  );
}

export function AgencyNotificationSettingsForm({ agencySlug, initial, whatsappConnected }: { agencySlug: string; initial: Settings; whatsappConnected: boolean }) {
  const { run, pending } = useAction();
  const [v, setV] = useState(initial);
  const set = (patch: Partial<Settings>) => setV((s) => ({ ...s, ...patch }));

  return (
    <form
      className="grid gap-6"
      onSubmit={(e) => {
        e.preventDefault();
        void run(
          () =>
            saveAgencyNotificationSettingsAction(agencySlug, {
              ...v,
              taskDueLeadMinutes: Number(v.taskDueLeadMinutes),
              followUpLeadMinutes: Number(v.followUpLeadMinutes),
              missingDocumentIntervalDays: Number(v.missingDocumentIntervalDays),
            }),
          "Notification settings saved",
        );
      }}
    >
      <section className="rounded-xl border bg-card px-5 py-2 shadow-xs">
        <h2 className="pt-3 font-semibold">Team channels</h2>
        <div className="divide-y">
          <Toggle id="ns-inapp" label="In-app notifications" hint="The bell and the notifications page." checked={v.inAppEnabled} onChange={(x) => set({ inAppEnabled: x })} />
          <Toggle id="ns-email" label="Email notifications" hint="Members can still turn categories off for themselves." checked={v.emailEnabled} onChange={(x) => set({ emailEnabled: x })} />
          <Toggle id="ns-wa" label="WhatsApp" hint={whatsappConnected ? "Uses your connected WhatsApp Business number and approved templates." : "Connect WhatsApp Business first (Settings → WhatsApp)."} checked={v.whatsappEnabled} onChange={(x) => set({ whatsappEnabled: x })} />
        </div>
      </section>

      <section className="rounded-xl border bg-card px-5 py-2 shadow-xs">
        <h2 className="pt-3 font-semibold">Messages to clients</h2>
        <p className="text-xs text-muted-foreground">Only sent to clients with an active consent record for that channel (Consent tab on the lead or student). WhatsApp messages always use your approved templates.</p>
        <div className="divide-y">
          <Toggle id="ns-cemail" label="Email clients" hint="Status updates, reminders, invoices and receipts." checked={v.clientEmailEnabled} onChange={(x) => set({ clientEmailEnabled: x })} />
          <Toggle id="ns-cwa" label="WhatsApp clients" hint="Needs WhatsApp enabled above and mapped templates." checked={v.clientWhatsappEnabled} onChange={(x) => set({ clientWhatsappEnabled: x })} disabled={!v.whatsappEnabled} />
        </div>
      </section>

      <section className="grid gap-4 rounded-xl border bg-card p-5 shadow-xs sm:grid-cols-2">
        <h2 className="font-semibold sm:col-span-2">Reminder timing (India time)</h2>
        <Num id="ns-task" label="Task reminder (minutes before due)" hint="0–10080" value={v.taskDueLeadMinutes} onChange={(x) => set({ taskDueLeadMinutes: x as never })} />
        <Num id="ns-fu" label="Follow-up reminder (minutes before)" hint="0–10080" value={v.followUpLeadMinutes} onChange={(x) => set({ followUpLeadMinutes: x as never })} />
        <Num id="ns-exp" label="Document expiry reminders (days before)" hint="Comma-separated, e.g. 30, 7" value={v.documentExpiryDays} onChange={(x) => set({ documentExpiryDays: x })} />
        <Num id="ns-dl" label="Application deadline reminders (days before)" hint="Comma-separated, e.g. 14, 3" value={v.applicationDeadlineDays} onChange={(x) => set({ applicationDeadlineDays: x })} />
        <Num id="ns-miss" label="Missing-document reminders to clients (every N days)" hint="1–90" value={v.missingDocumentIntervalDays} onChange={(x) => set({ missingDocumentIntervalDays: x as never })} />
      </section>

      <section className="grid gap-4 rounded-xl border bg-card p-5 shadow-xs sm:grid-cols-2">
        <h2 className="font-semibold sm:col-span-2">Email sender</h2>
        <div className="grid gap-1.5">
          <Label htmlFor="ns-from">Sender name</Label>
          <Input id="ns-from" className="h-9" value={v.emailFromName} maxLength={80} placeholder="Your agency name" onChange={(e) => set({ emailFromName: e.target.value })} />
          <p className="text-xs text-muted-foreground">The sending address is set by your VisaFlow server (verified domain).</p>
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="ns-reply">Reply-to address</Label>
          <Input id="ns-reply" className="h-9" type="email" value={v.emailReplyTo} placeholder="office@youragency.in" onChange={(e) => set({ emailReplyTo: e.target.value })} />
        </div>
      </section>

      <div className="flex justify-end">
        <Button type="submit" disabled={pending}>
          Save notification settings
        </Button>
      </div>
    </form>
  );
}
