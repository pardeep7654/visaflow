"use client";

import Link from "next/link";
import { EyeOff, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { DuplicateMatch } from "@/server/services/lead.service";

/** Possible-duplicate warning with an intentional override. Out-of-scope matches show no details. */
export function DuplicateDialog({
  agencySlug,
  matches,
  open,
  onOpenChange,
  onConfirm,
  pending,
}: {
  agencySlug: string;
  matches: DuplicateMatch[];
  open: boolean;
  onOpenChange: (o: boolean) => void;
  onConfirm: () => void;
  pending: boolean;
}) {
  const hidden = matches.filter((m) => !m.visible);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <TriangleAlert className="size-5 text-warning" /> Possible duplicate
          </DialogTitle>
          <DialogDescription>
            Records with the same phone number or email already exist. Check them before continuing — families often share a phone.
          </DialogDescription>
        </DialogHeader>
        <ul className="grid gap-2">
          {matches.map((m, i) =>
            m.visible ? (
              <li key={m.id} className="flex items-center justify-between gap-3 rounded-lg border p-3 text-sm">
                <div className="min-w-0">
                  <p className="truncate font-medium">{m.name}</p>
                  <p className="text-xs text-muted-foreground">
                    {m.kind === "lead" ? "Lead" : "Student"} · {m.status} · {m.branch} · same {m.matchedOn.join(" & ")}
                  </p>
                </div>
                <Button asChild size="sm" variant="outline">
                  <Link href={`/${agencySlug}/${m.kind === "lead" ? "leads" : "students"}/${m.id}`} target="_blank">
                    Open
                  </Link>
                </Button>
              </li>
            ) : (
              i === matches.findIndex((x) => !x.visible) && (
                <li key="hidden" className="flex items-center gap-2 rounded-lg border border-dashed p-3 text-sm text-muted-foreground">
                  <EyeOff className="size-4 shrink-0" />
                  {hidden.length} matching record{hidden.length === 1 ? "" : "s"} outside your access (another branch or counsellor). Ask your manager if unsure.
                </li>
              )
            ),
          )}
        </ul>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={pending}>
            Go back
          </Button>
          <Button onClick={onConfirm} disabled={pending}>
            {pending ? "Saving…" : "Save anyway"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
