"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Upload } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { FormAlert } from "@/components/shared/form-alert";
import {
  DOCUMENT_ACCEPT,
  DOCUMENT_TYPE_LABELS,
  DOCUMENT_TYPES,
  isDocumentMime,
  MAX_DOCUMENT_BYTES,
} from "@/lib/applications/constants";
import { cancelDocumentUploadAction, completeDocumentUploadAction, requestDocumentUploadAction } from "@/features/documents/actions";
import type { DocumentType } from "@/generated/prisma/enums";

/** Browsers sometimes report an empty or generic type; fall back to the extension. */
function mimeFor(file: File): string {
  if (isDocumentMime(file.type)) return file.type;
  const ext = file.name.split(".").pop()?.toLowerCase();
  const byExt: Record<string, string> = {
    pdf: "application/pdf",
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    png: "image/png",
    webp: "image/webp",
    docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  };
  return (ext && byExt[ext]) || file.type || "application/octet-stream";
}

const sizeLabel = (bytes: number) => (bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);

/**
 * Uploads a document in three steps: the server checks permissions and quota
 * and returns a short-lived signed URL; the browser sends the file straight to
 * private storage; the server then verifies size and real file type before the
 * version becomes current. The file never passes through our app server.
 */
export function UploadDialog({
  agencySlug,
  studentId,
  applicationId = null,
  checklistItem = null,
  existing = null,
  canPii,
  trigger,
}: {
  agencySlug: string;
  studentId: string;
  applicationId?: string | null;
  /** Upload for a checklist item: type is preset and the result is linked. */
  checklistItem?: { id: string; label: string; documentType: DocumentType } | null;
  /** Upload a new VERSION of an existing document. */
  existing?: { id: string; title: string; type: DocumentType } | null;
  /** Without students:pii, passport scans can still be uploaded (not viewed afterwards). */
  canPii: boolean;
  trigger?: React.ReactNode;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pending, start] = useTransition();
  const [file, setFile] = useState<File | null>(null);
  const [type, setType] = useState<DocumentType | "">(checklistItem?.documentType ?? "");
  const [title, setTitle] = useState(checklistItem?.label ?? "");
  const [expiry, setExpiry] = useState("");
  const [error, setError] = useState<string | null>(null);

  const reset = () => {
    setFile(null);
    setType(checklistItem?.documentType ?? "");
    setTitle(checklistItem?.label ?? "");
    setExpiry("");
    setError(null);
  };

  const tooBig = !!file && file.size > MAX_DOCUMENT_BYTES;
  const canSubmit = !!file && !tooBig && (!!existing || !!type) && !pending;

  const submit = () => {
    if (!file) return;
    setError(null);
    start(async () => {
      try {
        const req = await requestDocumentUploadAction(agencySlug, {
          studentId,
          documentId: existing?.id ?? null,
          type: existing ? null : (type as DocumentType),
          title: existing ? null : title,
          applicationId,
          expiryDate: existing ? null : expiry,
          fileName: file.name,
          contentType: mimeFor(file) as never,
          sizeBytes: file.size,
        });
        if (!req.ok) return setError(req.error);
        const put = await fetch(req.data.upload.url, { method: "PUT", headers: req.data.upload.headers, body: file }).catch(() => null);
        if (!put?.ok) {
          await cancelDocumentUploadAction(agencySlug, req.data.versionId).catch(() => undefined);
          return setError("The upload didn't finish. Check your connection and try again.");
        }
        const done = await completeDocumentUploadAction(agencySlug, { versionId: req.data.versionId, checklistItemId: checklistItem?.id ?? null });
        if (!done.ok) return setError(done.error);
        toast.success(existing ? `Version ${done.data.versionNumber} uploaded` : "Document uploaded");
        setOpen(false);
        reset();
        router.refresh();
      } catch {
        setError("Network error. Check your connection and try again.");
      }
    });
  };

  const types = DOCUMENT_TYPES.filter((t) => canPii || t !== "PASSPORT" || checklistItem?.documentType === "PASSPORT");

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (pending) return;
        setOpen(o);
        if (!o) reset();
      }}
    >
      <DialogTrigger asChild>
        {trigger ?? (
          <Button size="sm">
            <Upload /> Upload document
          </Button>
        )}
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{existing ? `New version of “${existing.title}”` : checklistItem ? `Upload: ${checklistItem.label}` : "Upload a document"}</DialogTitle>
          <DialogDescription>PDF, JPG, PNG or WebP (previewable) or Word .docx, up to 10 MB. Files are stored privately and checked after upload.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4">
          {error ? <FormAlert>{error}</FormAlert> : null}
          <div className="grid gap-1.5">
            <Label htmlFor="upload-file">File</Label>
            <Input
              id="upload-file"
              type="file"
              accept={DOCUMENT_ACCEPT}
              className="h-auto py-1.5"
              onChange={(e) => setFile(e.target.files?.[0] ?? null)}
              aria-invalid={tooBig}
            />
            {file ? (
              <p className={tooBig ? "text-xs font-medium text-destructive" : "text-xs text-muted-foreground"}>
                {file.name} · {sizeLabel(file.size)}
                {tooBig ? " — files must be 10 MB or smaller" : ""}
              </p>
            ) : null}
          </div>
          {!existing ? (
            <>
              <div className="grid gap-1.5">
                <Label htmlFor="upload-type">Document type</Label>
                <Select value={type} onValueChange={(v) => setType(v as DocumentType)} disabled={!!checklistItem}>
                  <SelectTrigger id="upload-type" className="h-9! w-full">
                    <SelectValue placeholder="Select a type" />
                  </SelectTrigger>
                  <SelectContent>
                    {types.map((t) => (
                      <SelectItem key={t} value={t}>
                        {DOCUMENT_TYPE_LABELS[t]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {type === "PASSPORT" && !canPii ? (
                  <p className="text-xs text-muted-foreground">You can upload passport scans, but only colleagues with passport access can view them.</p>
                ) : null}
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="upload-title">
                  Title <span className="font-normal text-muted-foreground">(optional)</span>
                </Label>
                <Input id="upload-title" className="h-9" value={title} maxLength={150} onChange={(e) => setTitle(e.target.value)} placeholder={type ? DOCUMENT_TYPE_LABELS[type] : "e.g. 12th marksheet"} />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="upload-expiry">
                  Expiry date <span className="font-normal text-muted-foreground">(optional)</span>
                </Label>
                <Input id="upload-expiry" type="date" className="h-9" value={expiry} onChange={(e) => setExpiry(e.target.value)} />
                <p className="text-xs text-muted-foreground">For passports, visas, test results and similar — shown in “Expiring soon”.</p>
              </div>
            </>
          ) : (
            <p className="text-sm text-muted-foreground">The new version replaces the current one and will need to be verified again. Earlier versions stay in the history.</p>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)} disabled={pending}>
            Cancel
          </Button>
          <Button onClick={submit} disabled={!canSubmit}>
            {pending ? (
              <>
                <Loader2 className="animate-spin" /> Uploading…
              </>
            ) : (
              "Upload"
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
