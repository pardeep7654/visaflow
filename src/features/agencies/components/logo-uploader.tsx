"use client";

import { useRef, useState } from "react";
import { ImageUp, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { AgencyAvatar } from "@/components/shared/agency-avatar";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { useAction } from "@/hooks/use-action";
import { removeAgencyLogoAction, uploadAgencyLogoAction } from "@/features/agencies/settings-actions";

const MAX_BYTES = 512 * 1024;
const ACCEPT = "image/png,image/jpeg,image/webp";

export function LogoUploader({ agencySlug, agencyName, logoUrl }: { agencySlug: string; agencyName: string; logoUrl: string | null }) {
  const input = useRef<HTMLInputElement>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const { run, pending } = useAction();

  function onFile(file: File | undefined) {
    if (!file) return;
    // Client-side checks are a courtesy; the server validates the bytes.
    if (file.size > MAX_BYTES) {
      toast.error("The logo must be 512 KB or smaller.");
      return;
    }
    const fd = new FormData();
    fd.set("logo", file);
    void run(() => uploadAgencyLogoAction(agencySlug, fd), "Logo updated");
    if (input.current) input.current.value = "";
  }

  return (
    <div className="flex flex-wrap items-center gap-5 rounded-xl border bg-card p-5 shadow-xs">
      <AgencyAvatar name={agencyName} logoUrl={logoUrl} className="size-16 rounded-xl text-base" />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold">Agency logo</p>
        <p className="text-xs text-muted-foreground">PNG, JPEG or WebP, up to 512 KB. Square images look best.</p>
      </div>
      <div className="flex gap-2">
        <input
          ref={input}
          type="file"
          accept={ACCEPT}
          className="sr-only"
          id="logo-file"
          onChange={(e) => onFile(e.target.files?.[0])}
          disabled={pending}
        />
        <Button type="button" variant="outline" disabled={pending} onClick={() => input.current?.click()}>
          <ImageUp /> {logoUrl ? "Replace" : "Upload logo"}
        </Button>
        {logoUrl ? (
          <Button type="button" variant="ghost" disabled={pending} onClick={() => setConfirmOpen(true)} aria-label="Remove logo">
            <Trash2 />
          </Button>
        ) : null}
      </div>
      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title="Remove the logo?"
        description="Your workspace will show the agency initials instead."
        confirmLabel="Remove logo"
        destructive
        pending={pending}
        onConfirm={async () => {
          if (await run(() => removeAgencyLogoAction(agencySlug), "Logo removed")) setConfirmOpen(false);
        }}
      />
    </div>
  );
}
