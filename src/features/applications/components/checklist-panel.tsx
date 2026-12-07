"use client";

import { useState } from "react";
import { Link2, Lock, MoreHorizontal, Plus, ShieldCheck, Trash2, Undo2, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { DocumentStatusBadge } from "@/components/shared/badges";
import { useAction } from "@/hooks/use-action";
import { DOCUMENT_TYPE_LABELS, DOCUMENT_TYPES } from "@/lib/applications/constants";
import type { ChecklistItemState, Readiness } from "@/lib/applications/readiness";
import { cn } from "@/lib/utils";
import {
  addApplicationChecklistItemAction,
  linkChecklistDocumentAction,
  removeApplicationChecklistItemAction,
  removeChecklistWaiverAction,
  waiveChecklistItemAction,
} from "@/features/applications/actions";
import { UploadDialog } from "@/features/documents/components/upload-dialog";
import type { DocumentType } from "@/generated/prisma/enums";

export type ChecklistRow = {
  id: string;
  label: string;
  documentType: DocumentType;
  required: boolean;
  state: ChecklistItemState;
  waiverReason: string | null;
  waivedBy: string | null;
  document: { id: string | null; restricted: boolean; title: string | null } | null;
};

const NONE = "__none__";

function WaiveDialog({ item, onClose, onConfirm, pending }: { item: ChecklistRow | null; onClose: () => void; onConfirm: (reason: string) => void; pending: boolean }) {
  const [reason, setReason] = useState("");
  return (
    <Dialog open={!!item} onOpenChange={(o) => { if (!o) { onClose(); setReason(""); } }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Waive “{item?.label}”</DialogTitle>
          <DialogDescription>The item stops blocking submission. The reason and your name are recorded in the timeline and audit log.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-1.5">
          <Label htmlFor="waive-reason">Reason</Label>
          <Textarea id="waive-reason" rows={3} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} placeholder="e.g. Not required for this intake per university email" />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={pending}>
            Cancel
          </Button>
          <Button disabled={pending || reason.trim().length < 3} onClick={() => onConfirm(reason.trim())}>
            Waive item
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function LinkDialog({ item, documents, onClose, onConfirm, pending }: { item: ChecklistRow | null; documents: { id: string; title: string; type: DocumentType }[]; onClose: () => void; onConfirm: (documentId: string | null) => void; pending: boolean }) {
  const [documentId, setDocumentId] = useState(NONE);
  return (
    <Dialog open={!!item} onOpenChange={(o) => { if (!o) { onClose(); setDocumentId(NONE); } }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Use an existing document</DialogTitle>
          <DialogDescription>Link one of the student&apos;s documents to “{item?.label}”.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-1.5">
          <Label htmlFor="link-doc">Document</Label>
          <Select value={documentId} onValueChange={setDocumentId}>
            <SelectTrigger id="link-doc" className="h-9! w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NONE}>{item?.document ? "Unlink the current document" : "Choose a document"}</SelectItem>
              {documents.map((d) => (
                <SelectItem key={d.id} value={d.id}>
                  {d.title} · {DOCUMENT_TYPE_LABELS[d.type]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={pending}>
            Cancel
          </Button>
          <Button disabled={pending || (documentId === NONE && !item?.document)} onClick={() => onConfirm(documentId === NONE ? null : documentId)}>
            {documentId === NONE ? "Unlink" : "Link document"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function ChecklistPanel({
  agencySlug,
  applicationId,
  studentId,
  items,
  readiness,
  studentDocuments,
  perms,
  closed,
}: {
  agencySlug: string;
  applicationId: string;
  studentId: string;
  items: ChecklistRow[];
  readiness: Readiness;
  studentDocuments: { id: string; title: string; type: DocumentType }[];
  perms: { manage: boolean; upload: boolean; verify: boolean; pii: boolean };
  closed: boolean;
}) {
  const { run, pending } = useAction();
  const [waiving, setWaiving] = useState<ChecklistRow | null>(null);
  const [linking, setLinking] = useState<ChecklistRow | null>(null);
  const [label, setLabel] = useState("");
  const [docType, setDocType] = useState<DocumentType>("OTHER");
  const [required, setRequired] = useState(true);
  const editable = !closed;

  return (
    <div className="grid gap-4">
      <div className={cn("rounded-xl border p-4 text-sm", readiness.ready ? "border-success/40 bg-success/5" : "border-amber-500/40 bg-amber-500/5")} role="status" data-testid="checklist-readiness">
        {readiness.required === 0 ? (
          <p>No required documents on this checklist — nothing blocks submission.</p>
        ) : readiness.ready ? (
          <p className="font-medium">All {readiness.required} required documents are verified or waived. Ready to submit.</p>
        ) : (
          <p>
            <span className="font-medium">
              {readiness.satisfied} of {readiness.required} required documents ready.
            </span>{" "}
            Still needed before “Ready to submit”: {readiness.blocking.join(", ")}.
          </p>
        )}
      </div>

      {items.length === 0 ? (
        <p className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">
          No checklist items. {perms.manage && editable ? "Add the documents this application needs below." : ""}
        </p>
      ) : (
        <ul className="divide-y rounded-xl border bg-card shadow-xs" aria-label="Document checklist">
          {items.map((item) => (
            <li key={item.id} className="flex flex-wrap items-center gap-3 px-4 py-3" data-testid="checklist-item">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{item.label}</span>
                  {item.required ? null : <span className="text-xs text-muted-foreground">optional</span>}
                  <DocumentStatusBadge status={item.state} />
                </div>
                <p className="text-xs text-muted-foreground">
                  {DOCUMENT_TYPE_LABELS[item.documentType]}
                  {item.document?.restricted ? (
                    <span className="inline-flex items-center gap-1">
                      {" · "}
                      <Lock className="size-3" aria-hidden="true" /> Passport scan — restricted
                    </span>
                  ) : item.document?.title ? (
                    ` · ${item.document.title}`
                  ) : null}
                </p>
                {item.state === "WAIVED" ? <p className="text-xs text-sky-700 dark:text-sky-300">Waived by {item.waivedBy ?? "a team member"}: {item.waiverReason}</p> : null}
              </div>
              {editable ? (
                <div className="flex items-center gap-1">
                  {perms.upload && item.state !== "WAIVED" && item.state !== "VERIFIED" ? (
                    <UploadDialog
                      agencySlug={agencySlug}
                      studentId={studentId}
                      applicationId={applicationId}
                      checklistItem={{ id: item.id, label: item.label, documentType: item.documentType }}
                      canPii={perms.pii}
                      trigger={
                        <Button size="sm" variant="outline" aria-label={`Upload ${item.label}`}>
                          <Upload /> Upload
                        </Button>
                      }
                    />
                  ) : null}
                  {perms.upload || perms.verify || perms.manage ? (
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button size="icon-sm" variant="ghost" aria-label={`More actions for ${item.label}`}>
                          <MoreHorizontal />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        {perms.upload && !item.document?.restricted ? (
                          <DropdownMenuItem onSelect={() => setLinking(item)}>
                            <Link2 /> {item.document ? "Change linked document…" : "Use an existing document…"}
                          </DropdownMenuItem>
                        ) : null}
                        {perms.verify && item.state !== "WAIVED" ? (
                          <DropdownMenuItem onSelect={() => setWaiving(item)}>
                            <ShieldCheck /> Waive…
                          </DropdownMenuItem>
                        ) : null}
                        {perms.verify && item.state === "WAIVED" ? (
                          <DropdownMenuItem onSelect={() => run(() => removeChecklistWaiverAction(agencySlug, item.id), "Waiver removed")}>
                            <Undo2 /> Remove waiver
                          </DropdownMenuItem>
                        ) : null}
                        {perms.manage && (!item.required || perms.verify) ? (
                          <>
                            <DropdownMenuSeparator />
                            <DropdownMenuItem variant="destructive" onSelect={() => run(() => removeApplicationChecklistItemAction(agencySlug, item.id), "Item removed")}>
                              <Trash2 /> Remove item
                            </DropdownMenuItem>
                          </>
                        ) : null}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  ) : null}
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      )}

      {perms.manage && editable ? (
        <form
          className="flex flex-wrap items-end gap-2 rounded-xl border bg-card p-4 shadow-xs"
          onSubmit={async (e) => {
            e.preventDefault();
            if (await run(() => addApplicationChecklistItemAction(agencySlug, { applicationId, label, documentType: docType, required }), "Item added")) setLabel("");
          }}
        >
          <div className="grid min-w-52 flex-1 gap-1.5">
            <Label htmlFor="new-item">Add a checklist item</Label>
            <Input id="new-item" className="h-9" value={label} onChange={(e) => setLabel(e.target.value)} maxLength={150} placeholder="e.g. GIC certificate" />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="new-item-type">Type</Label>
            <Select value={docType} onValueChange={(v) => setDocType(v as DocumentType)}>
              <SelectTrigger id="new-item-type" className="h-9! w-48">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {DOCUMENT_TYPES.map((t) => (
                  <SelectItem key={t} value={t}>
                    {DOCUMENT_TYPE_LABELS[t]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <label className="flex h-9 items-center gap-2 text-sm">
            <Checkbox checked={required} onCheckedChange={(v) => setRequired(v === true)} /> Required
          </label>
          <Button type="submit" disabled={pending || label.trim().length < 2}>
            <Plus /> Add
          </Button>
        </form>
      ) : null}

      <WaiveDialog
        item={waiving}
        pending={pending}
        onClose={() => setWaiving(null)}
        onConfirm={async (reason) => {
          if (waiving && (await run(() => waiveChecklistItemAction(agencySlug, { itemId: waiving.id, reason }), "Item waived"))) setWaiving(null);
        }}
      />
      <LinkDialog
        item={linking}
        documents={studentDocuments}
        pending={pending}
        onClose={() => setLinking(null)}
        onConfirm={async (documentId) => {
          if (linking && (await run(() => linkChecklistDocumentAction(agencySlug, { itemId: linking.id, documentId }), documentId ? "Document linked" : "Document unlinked"))) setLinking(null);
        }}
      />
    </div>
  );
}
