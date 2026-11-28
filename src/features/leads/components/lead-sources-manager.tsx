"use client";

import { useState } from "react";
import { Check, Pencil, Plus, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { useAction } from "@/hooks/use-action";
import { createLeadSourceAction, updateLeadSourceAction } from "@/features/leads/actions";

type Source = { id: string; name: string; isActive: boolean; leadCount: number };

export function LeadSourcesManager({ agencySlug, sources }: { agencySlug: string; sources: Source[] }) {
  const { run, pending } = useAction();
  const [name, setName] = useState("");
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null);

  return (
    <div className="grid gap-4">
      <form
        className="flex flex-wrap items-end gap-2 rounded-xl border bg-card p-4 shadow-xs"
        onSubmit={async (e) => {
          e.preventDefault();
          if (await run(() => createLeadSourceAction(agencySlug, { name }), "Lead source added")) setName("");
        }}
      >
        <div className="grid min-w-56 flex-1 gap-1.5">
          <label htmlFor="new-source" className="text-sm font-medium">
            New source
          </label>
          <Input id="new-source" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} placeholder="e.g. YouTube, Partner agent, IELTS centre" className="h-9" />
        </div>
        <Button type="submit" disabled={pending || name.trim().length < 2}>
          <Plus /> Add source
        </Button>
      </form>
      <ul className="divide-y rounded-xl border bg-card shadow-xs">
        {sources.map((s) => (
          <li key={s.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
            {editing?.id === s.id ? (
              <form
                className="flex flex-1 items-center gap-2"
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (await run(() => updateLeadSourceAction(agencySlug, s.id, { name: editing.name }), "Source renamed")) setEditing(null);
                }}
              >
                <Input value={editing.name} onChange={(e) => setEditing({ id: s.id, name: e.target.value })} className="h-8 max-w-64" maxLength={60} aria-label="Source name" autoFocus />
                <Button size="icon-sm" type="submit" disabled={pending} aria-label="Save name">
                  <Check />
                </Button>
                <Button size="icon-sm" variant="ghost" type="button" onClick={() => setEditing(null)} aria-label="Cancel rename">
                  <X />
                </Button>
              </form>
            ) : (
              <>
                <span className={`flex-1 text-sm font-medium ${s.isActive ? "" : "text-muted-foreground line-through"}`}>{s.name}</span>
                <Badge variant="secondary">
                  {s.leadCount} lead{s.leadCount === 1 ? "" : "s"}
                </Badge>
                <Button size="icon-sm" variant="ghost" onClick={() => setEditing({ id: s.id, name: s.name })} aria-label={`Rename ${s.name}`}>
                  <Pencil />
                </Button>
              </>
            )}
            <label className="flex items-center gap-2 text-xs text-muted-foreground">
              <Switch
                checked={s.isActive}
                disabled={pending}
                onCheckedChange={(v) => void run(() => updateLeadSourceAction(agencySlug, s.id, { isActive: v }), v ? "Source enabled" : "Source disabled")}
                aria-label={`${s.name} active`}
              />
              {s.isActive ? "Active" : "Hidden"}
            </label>
          </li>
        ))}
      </ul>
      <p className="text-xs text-muted-foreground">Hidden sources stay on existing leads (and in reports) but can&apos;t be chosen for new ones.</p>
    </div>
  );
}
