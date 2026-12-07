"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useAction } from "@/hooks/use-action";
import { addApplicationNoteAction } from "@/features/applications/actions";

const fmt = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });

/** Internal notes on one application (they also appear on the student's notes). */
export function ApplicationNotes({ agencySlug, applicationId, notes, canWrite }: { agencySlug: string; applicationId: string; notes: { id: string; body: string; createdAt: string; author: string }[]; canWrite: boolean }) {
  const { run, pending } = useAction();
  const [body, setBody] = useState("");
  return (
    <div className="grid gap-4">
      {canWrite ? (
        <form
          className="grid gap-2 rounded-xl border bg-card p-4 shadow-xs"
          onSubmit={async (e) => {
            e.preventDefault();
            if (body.trim() && (await run(() => addApplicationNoteAction(agencySlug, { applicationId, body }), "Note added"))) setBody("");
          }}
        >
          <Label htmlFor="app-note">Add an application note</Label>
          <Textarea id="app-note" rows={3} value={body} onChange={(e) => setBody(e.target.value)} maxLength={5000} placeholder="Calls with the university, embassy updates… Internal only." />
          <div className="flex justify-end">
            <Button type="submit" size="sm" disabled={pending || !body.trim()}>
              {pending ? "Saving…" : "Add note"}
            </Button>
          </div>
        </form>
      ) : null}
      {notes.length === 0 ? (
        <p className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">No notes yet.</p>
      ) : (
        <ul className="grid gap-2">
          {notes.map((n) => (
            <li key={n.id} className="rounded-xl border bg-card p-4 shadow-xs">
              <p className="mb-1.5 text-xs text-muted-foreground">
                <span className="font-medium text-foreground">{n.author}</span> · {fmt.format(new Date(n.createdAt))}
              </p>
              <p className="text-sm whitespace-pre-wrap">{n.body}</p>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
