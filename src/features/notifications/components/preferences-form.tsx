"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { useAction } from "@/hooks/use-action";
import { NOTIFICATION_CATEGORY_LABELS } from "@/lib/notifications/constants";
import { savePreferencesAction } from "@/features/notifications/actions";
import type { NotificationCategory, ReminderFrequency } from "@/generated/prisma/enums";

type Row = { category: NotificationCategory; inApp: boolean; email: boolean; whatsapp: boolean; reminderFrequency: ReminderFrequency };

/** The signed-in member's own preferences (the server ignores any other member id). */
export function PreferencesForm({ agencySlug, initial, agency, hasPhone }: { agencySlug: string; initial: Row[]; agency: { inApp: boolean; email: boolean; whatsapp: boolean }; hasPhone: boolean }) {
  const { run, pending } = useAction();
  const [rows, setRows] = useState(initial);
  const set = (category: NotificationCategory, patch: Partial<Row>) => setRows((rs) => rs.map((r) => (r.category === category ? { ...r, ...patch } : r)));
  const col = (key: "inApp" | "email" | "whatsapp", label: string, available: boolean) => ({ key, label, available });
  const cols = [col("inApp", "In-app", agency.inApp), col("email", "Email", agency.email), col("whatsapp", "WhatsApp", agency.whatsapp && hasPhone)];

  return (
    <form
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        void run(() => savePreferencesAction(agencySlug, { categories: rows }), "Preferences saved");
      }}
    >
      <div className="overflow-x-auto rounded-xl border bg-card shadow-xs">
        <table className="w-full text-sm">
          <thead className="bg-muted/40 text-left text-xs text-muted-foreground">
            <tr>
              <th className="px-4 py-2 font-medium">Category</th>
              {cols.map((c) => (
                <th key={c.key} className="px-3 py-2 text-center font-medium">
                  {c.label}
                  {!c.available ? <span className="block font-normal">off</span> : null}
                </th>
              ))}
              <th className="px-3 py-2 font-medium">Overdue reminders</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {rows.map((r) => (
              <tr key={r.category}>
                <td className="px-4 py-2.5 font-medium">{NOTIFICATION_CATEGORY_LABELS[r.category]}</td>
                {cols.map((c) => (
                  <td key={c.key} className="px-3 py-2.5 text-center">
                    <Checkbox
                      checked={r[c.key]}
                      disabled={!c.available}
                      onCheckedChange={(v) => set(r.category, { [c.key]: v === true })}
                      aria-label={`${NOTIFICATION_CATEGORY_LABELS[r.category]} by ${c.label}`}
                    />
                  </td>
                ))}
                <td className="px-3 py-2.5">
                  {r.category === "TASKS" ? (
                    <select
                      aria-label="Overdue task reminders"
                      className="h-8 rounded-md border bg-transparent px-2 text-sm"
                      value={r.reminderFrequency}
                      onChange={(e) => set(r.category, { reminderFrequency: e.target.value as ReminderFrequency })}
                    >
                      <option value="ONCE">Once</option>
                      <option value="DAILY">Every day until done</option>
                    </select>
                  ) : (
                    <span className="text-xs text-muted-foreground">—</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-muted-foreground">
        Channels marked “off” are turned off by your agency{!hasPhone ? " (WhatsApp also needs a phone number on your account)" : ""}. These settings only apply to you.
      </p>
      <div className="flex justify-end">
        <Button type="submit" disabled={pending}>
          Save preferences
        </Button>
      </div>
    </form>
  );
}
