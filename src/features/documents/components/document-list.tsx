"use client";

import { useState } from "react";
import Link from "next/link";
import { CheckCircle2, ChevronDown, Download, Eye, FileText, History, MoreHorizontal, Pencil, Trash2, Upload, XCircle } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { DocumentStatusBadge } from "@/components/shared/badges";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { useAction } from "@/hooks/use-action";
import { DOCUMENT_FILE_TYPES, DOCUMENT_TYPE_LABELS, DOCUMENT_TYPES, type DocumentMime } from "@/lib/applications/constants";
import { cn } from "@/lib/utils";
import { deleteDocumentAction, getDocumentUrlAction, reviewDocumentAction, updateDocumentAction } from "@/features/documents/actions";
import { UploadDialog } from "./upload-dialog";
import type { DocumentStatus, DocumentType } from "@/generated/prisma/enums";

export type DocumentItem = {
  id: string;
  type: DocumentType;
  title: string;
  status: DocumentStatus;
  currentVersion: number;
  expiryDate: string | null;
  rejectionReason: string | null;
  reviewedBy: string | null;
  reviewedAt: string | null;
  student: { id: string; fullName: string; referenceNo: string };
  application: { id: string; referenceNo: string } | null;
  versions: { versionNumber: number; mimeType: string; sizeBytes: number; originalFileName: string; completedAt: string; uploadedBy: string }[];
};

export type DocumentPerms = { upload: boolean; verify: boolean; delete: boolean; pii: boolean };

const dateFmt = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });
const dateTimeFmt = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });
const sizeLabel = (bytes: number) => (bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);

/** Expiry state relative to `now` (ISO). */
export function expiryInfo(expiryDate: string | null, now: string): { label: string; tone: "expired" | "soon" | "ok" } | null {
  if (!expiryDate) return null;
  const days = Math.floor((Date.parse(expiryDate) - Date.parse(now.slice(0, 10))) / 86_400_000);
  const when = dateFmt.format(new Date(expiryDate));
  if (days < 0) return { label: `Expired ${when}`, tone: "expired" };
  if (days <= 90) return { label: `Expires ${when} (${days} day${days === 1 ? "" : "s"})`, tone: "soon" };
  return { label: `Expires ${when}`, tone: "ok" };
}

/**
 * Opens a document through a 60-second signed URL. The tab is opened
 * synchronously (so popup blockers allow it) and pointed at the URL once the
 * server has checked access.
 */
function useOpenDocument(agencySlug: string) {
  const [preview, setPreview] = useState<{ url: string; title: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const open = async (doc: { id: string; title: string }, opts: { versionNumber?: number; mode: "view" | "download"; mime: string }) => {
    const kind = DOCUMENT_FILE_TYPES[opts.mime as DocumentMime]?.preview ?? null;
    const tab = opts.mode === "view" && kind === "pdf" ? window.open("about:blank", "_blank") : null;
    setBusy(true);
    try {
      const res = await getDocumentUrlAction(agencySlug, { documentId: doc.id, versionNumber: opts.versionNumber ?? null, disposition: opts.mode === "view" && kind ? "inline" : "attachment" });
      if (!res.ok) {
        tab?.close();
        toast.error(res.error);
        return;
      }
      if (opts.mode === "view" && kind === "image") return setPreview({ url: res.data.url, title: doc.title });
      if (tab) {
        tab.opener = null;
        tab.location.replace(res.data.url);
        return;
      }
      const a = document.createElement("a");
      a.href = res.data.url;
      a.rel = "noopener";
      a.download = res.data.fileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
    } catch {
      tab?.close();
      toast.error("Network error. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  };
  const dialog = (
    <Dialog open={!!preview} onOpenChange={(o) => !o && setPreview(null)}>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{preview?.title}</DialogTitle>
          <DialogDescription>Preview link valid for one minute.</DialogDescription>
        </DialogHeader>
        {preview ? (
          // eslint-disable-next-line @next/next/no-img-element -- short-lived signed URL from private storage; must not be cached or optimised
          <img src={preview.url} alt={preview.title} className="max-h-[70vh] w-full rounded-md border object-contain" referrerPolicy="no-referrer" />
        ) : null}
      </DialogContent>
    </Dialog>
  );
  return { open, busy, dialog };
}

function RejectDialog({ open, onOpenChange, onConfirm, pending }: { open: boolean; onOpenChange: (o: boolean) => void; onConfirm: (reason: string) => void; pending: boolean }) {
  const [reason, setReason] = useState("");
  const quick = ["Blurry or unreadable", "Incomplete — pages missing", "Expired", "Wrong document", "Name mismatch"];
  return (
    <Dialog open={open} onOpenChange={(o) => { onOpenChange(o); if (!o) setReason(""); }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Reject document</DialogTitle>
          <DialogDescription>Tell the team what needs fixing. A new upload will be reviewed again.</DialogDescription>
        </DialogHeader>
        <div className="flex flex-wrap gap-1.5">
          {quick.map((q) => (
            <Button key={q} type="button" size="xs" variant={reason === q ? "default" : "outline"} onClick={() => setReason(q)}>
              {q}
            </Button>
          ))}
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="reject-reason">Reason</Label>
          <Textarea id="reject-reason" rows={3} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={pending}>
            Cancel
          </Button>
          <Button variant="destructive" disabled={pending || reason.trim().length < 3} onClick={() => onConfirm(reason.trim())}>
            Reject
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function EditDialog({ doc, open, onOpenChange, onSave, pending, canPii }: { doc: DocumentItem; open: boolean; onOpenChange: (o: boolean) => void; onSave: (v: { title: string; type: DocumentType; expiryDate: string }) => void; pending: boolean; canPii: boolean }) {
  const [title, setTitle] = useState(doc.title);
  const [type, setType] = useState<DocumentType>(doc.type);
  const [expiry, setExpiry] = useState(doc.expiryDate?.slice(0, 10) ?? "");
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Edit document details</DialogTitle>
          <DialogDescription>Change the title, type or expiry date. To replace the file, upload a new version.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4">
          <div className="grid gap-1.5">
            <Label htmlFor={`edit-title-${doc.id}`}>Title</Label>
            <Input id={`edit-title-${doc.id}`} className="h-9" value={title} maxLength={150} onChange={(e) => setTitle(e.target.value)} />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor={`edit-type-${doc.id}`}>Type</Label>
            <Select value={type} onValueChange={(v) => setType(v as DocumentType)}>
              <SelectTrigger id={`edit-type-${doc.id}`} className="h-9! w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {DOCUMENT_TYPES.filter((t) => canPii || t !== "PASSPORT").map((t) => (
                  <SelectItem key={t} value={t}>
                    {DOCUMENT_TYPE_LABELS[t]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor={`edit-expiry-${doc.id}`}>
              Expiry date <span className="font-normal text-muted-foreground">(optional)</span>
            </Label>
            <Input id={`edit-expiry-${doc.id}`} type="date" className="h-9" value={expiry} onChange={(e) => setExpiry(e.target.value)} />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={pending}>
            Cancel
          </Button>
          <Button disabled={pending || title.trim().length < 2} onClick={() => onSave({ title: title.trim(), type, expiryDate: expiry })}>
            Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function DocumentRow({ agencySlug, doc, perms, now, showStudent, opener }: { agencySlug: string; doc: DocumentItem; perms: DocumentPerms; now: string; showStudent: boolean; opener: ReturnType<typeof useOpenDocument> }) {
  const { run, pending } = useAction();
  const [historyOpen, setHistoryOpen] = useState(false);
  const [rejecting, setRejecting] = useState(false);
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const current = doc.versions[0];
  const preview = current ? DOCUMENT_FILE_TYPES[current.mimeType as DocumentMime]?.preview : null;
  const expiry = expiryInfo(doc.expiryDate, now);

  return (
    <li className="px-4 py-3" data-testid="document-row">
      <div className="flex flex-wrap items-start gap-3">
        <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
          <FileText className="size-4" aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium">{doc.title}</span>
            <DocumentStatusBadge status={doc.status} />
            {doc.currentVersion > 1 ? <span className="text-xs text-muted-foreground">v{doc.currentVersion}</span> : null}
          </div>
          <p className="text-xs text-muted-foreground">
            {DOCUMENT_TYPE_LABELS[doc.type]}
            {current ? ` · ${DOCUMENT_FILE_TYPES[current.mimeType as DocumentMime]?.label ?? "File"} · ${sizeLabel(current.sizeBytes)} · ${current.uploadedBy}, ${dateFmt.format(new Date(current.completedAt))}` : ""}
          </p>
          {showStudent ? (
            <p className="text-xs">
              <Link href={`/${agencySlug}/students/${doc.student.id}?tab=documents`} className="text-primary hover:underline">
                {doc.student.fullName}
              </Link>{" "}
              <span className="text-muted-foreground">({doc.student.referenceNo})</span>
              {doc.application ? (
                <>
                  {" · "}
                  <Link href={`/${agencySlug}/applications/${doc.application.id}`} className="text-primary hover:underline">
                    {doc.application.referenceNo}
                  </Link>
                </>
              ) : null}
            </p>
          ) : doc.application ? (
            <p className="text-xs text-muted-foreground">
              For application{" "}
              <Link href={`/${agencySlug}/applications/${doc.application.id}`} className="text-primary hover:underline">
                {doc.application.referenceNo}
              </Link>
            </p>
          ) : null}
          {expiry ? (
            <p className={cn("text-xs", expiry.tone === "expired" && "font-medium text-destructive", expiry.tone === "soon" && "font-medium text-amber-700 dark:text-amber-300", expiry.tone === "ok" && "text-muted-foreground")}>
              {expiry.label}
            </p>
          ) : null}
          {doc.status === "REJECTED" && doc.rejectionReason ? <p className="text-xs text-destructive">Rejected{doc.reviewedBy ? ` by ${doc.reviewedBy}` : ""}: {doc.rejectionReason}</p> : null}
          {doc.status === "VERIFIED" && doc.reviewedBy ? <p className="text-xs text-success">Verified by {doc.reviewedBy}{doc.reviewedAt ? `, ${dateFmt.format(new Date(doc.reviewedAt))}` : ""}</p> : null}
        </div>
        <div className="flex items-center gap-1">
          {preview ? (
            <Button size="sm" variant="outline" disabled={opener.busy} onClick={() => opener.open(doc, { mode: "view", mime: current!.mimeType })}>
              <Eye /> View
            </Button>
          ) : null}
          <Button size="sm" variant="outline" disabled={opener.busy} onClick={() => opener.open(doc, { mode: "download", mime: current?.mimeType ?? "" })} aria-label={`Download ${doc.title}`}>
            <Download /> <span className="sr-only sm:not-sr-only">Download</span>
          </Button>
          {perms.verify && doc.status !== "VERIFIED" ? (
            <Button size="sm" disabled={pending} onClick={() => run(() => reviewDocumentAction(agencySlug, { documentId: doc.id, expectedVersion: doc.currentVersion, decision: "VERIFIED" }), "Document verified")}>
              <CheckCircle2 /> Verify
            </Button>
          ) : null}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="icon-sm" variant="ghost" aria-label={`More actions for ${doc.title}`}>
                <MoreHorizontal />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={() => setHistoryOpen((o) => !o)}>
                <History /> {historyOpen ? "Hide" : "Show"} version history ({doc.versions.length})
              </DropdownMenuItem>
              {perms.verify && doc.status !== "REJECTED" ? (
                <DropdownMenuItem onSelect={() => setRejecting(true)}>
                  <XCircle /> Reject…
                </DropdownMenuItem>
              ) : null}
              {perms.upload ? (
                <DropdownMenuItem onSelect={() => setEditing(true)}>
                  <Pencil /> Edit details…
                </DropdownMenuItem>
              ) : null}
              {perms.delete ? (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem variant="destructive" onSelect={() => setDeleting(true)}>
                    <Trash2 /> Delete…
                  </DropdownMenuItem>
                </>
              ) : null}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
      {perms.upload ? (
        <div className="mt-2 pl-11">
          <UploadDialog
            agencySlug={agencySlug}
            studentId={doc.student.id}
            existing={{ id: doc.id, title: doc.title, type: doc.type }}
            canPii={perms.pii}
            trigger={
              <Button size="xs" variant="ghost">
                <Upload /> Upload new version
              </Button>
            }
          />
        </div>
      ) : null}
      {historyOpen ? (
        <ol className="mt-2 grid gap-1 pl-11 text-xs" aria-label={`Version history of ${doc.title}`}>
          {doc.versions.map((ver) => (
            <li key={ver.versionNumber} className="flex flex-wrap items-center gap-2">
              <ChevronDown className="size-3 -rotate-90 text-muted-foreground" aria-hidden="true" />
              <span className="font-medium">v{ver.versionNumber}</span>
              <span className="text-muted-foreground">
                {ver.originalFileName} · {sizeLabel(ver.sizeBytes)} · {ver.uploadedBy}, {dateTimeFmt.format(new Date(ver.completedAt))}
              </span>
              <Button size="xs" variant="link" className="h-auto p-0" disabled={opener.busy} onClick={() => opener.open(doc, { versionNumber: ver.versionNumber, mode: "download", mime: ver.mimeType })}>
                Download
              </Button>
            </li>
          ))}
        </ol>
      ) : null}
      <RejectDialog
        open={rejecting}
        onOpenChange={setRejecting}
        pending={pending}
        onConfirm={async (reason) => {
          if (await run(() => reviewDocumentAction(agencySlug, { documentId: doc.id, expectedVersion: doc.currentVersion, decision: "REJECTED", reason }), "Document rejected")) setRejecting(false);
        }}
      />
      {editing ? (
        <EditDialog
          doc={doc}
          open={editing}
          onOpenChange={setEditing}
          pending={pending}
          canPii={perms.pii}
          onSave={async (v) => {
            if (await run(() => updateDocumentAction(agencySlug, { documentId: doc.id, ...v }), "Document updated")) setEditing(false);
          }}
        />
      ) : null}
      <ConfirmDialog
        open={deleting}
        onOpenChange={setDeleting}
        title={`Delete “${doc.title}”?`}
        description="It disappears from the student's file and any checklist it satisfies. The audit trail keeps a record of the deletion."
        confirmLabel="Delete document"
        destructive
        pending={pending}
        onConfirm={async () => {
          if (await run(() => deleteDocumentAction(agencySlug, doc.id), "Document deleted")) setDeleting(false);
        }}
      />
    </li>
  );
}

export function DocumentList({ agencySlug, documents, perms, now, showStudent = false, empty = "No documents yet." }: { agencySlug: string; documents: DocumentItem[]; perms: DocumentPerms; now: string; showStudent?: boolean; empty?: string }) {
  const opener = useOpenDocument(agencySlug);
  if (documents.length === 0) return <p className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">{empty}</p>;
  return (
    <>
      <ul className="divide-y rounded-xl border bg-card shadow-xs">
        {documents.map((d) => (
          <DocumentRow key={d.id} agencySlug={agencySlug} doc={d} perms={perms} now={now} showStudent={showStudent} opener={opener} />
        ))}
      </ul>
      {opener.dialog}
    </>
  );
}
