"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Eye, EyeOff, Lock, Pencil, Plus } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { revealPassportAction, savePassportAction } from "@/features/students/actions";

export type PassportSummary = {
  masked: string;
  issuingCountry: string | null;
  issueDate: string | null;
  expiryDate: string | null;
  placeOfIssue: string | null;
  updatedAt: string;
} | null;

const dateFmt = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const REVEAL_SECONDS = 30;

/**
 * Passport details. The number is masked by default; members with
 * `students:pii` may reveal it on demand (each reveal is audited server-side)
 * — it is kept only in component state and hidden again after 30 seconds.
 */
export function PassportCard({ agencySlug, studentId, passport, canPii, now }: { agencySlug: string; studentId: string; passport: PassportSummary; canPii: boolean; now: number }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [revealed, setRevealed] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState({ number: "", issuingCountry: "", issueDate: "", expiryDate: "", placeOfIssue: "" });
  const [errors, setErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!revealed) return;
    const t = setTimeout(() => setRevealed(null), REVEAL_SECONDS * 1000);
    return () => clearTimeout(t);
  }, [revealed]);

  const expiresSoon = passport?.expiryDate ? new Date(passport.expiryDate).getTime() - now < 180 * 86_400_000 : false;

  async function reveal() {
    try {
      const result = await revealPassportAction(agencySlug, studentId);
      if (result.ok) setRevealed(result.data);
      else toast.error(result.error);
    } catch {
      toast.error("Network error.");
    }
  }

  function openEdit() {
    // The stored number is NOT pre-filled; re-enter it to change it.
    setForm({
      number: "",
      issuingCountry: passport?.issuingCountry ?? "",
      issueDate: passport?.issueDate?.slice(0, 10) ?? "",
      expiryDate: passport?.expiryDate?.slice(0, 10) ?? "",
      placeOfIssue: passport?.placeOfIssue ?? "",
    });
    setErrors({});
    setEditing(true);
  }

  return (
    <section className="rounded-xl border bg-card p-5 shadow-xs" aria-labelledby="passport-heading">
      <div className="mb-4 flex items-center justify-between gap-3">
        <h2 id="passport-heading" className="flex items-center gap-2 font-semibold">
          <Lock className="size-4 text-muted-foreground" aria-hidden="true" /> Passport
        </h2>
        {canPii ? (
          <Button size="sm" variant="outline" onClick={openEdit}>
            {passport ? <Pencil /> : <Plus />} {passport ? "Update" : "Add passport"}
          </Button>
        ) : null}
      </div>
      {passport ? (
        <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <div>
            <dt className="text-xs text-muted-foreground">Passport number</dt>
            <dd className="mt-0.5 flex items-center gap-2 font-mono text-sm">
              <span data-testid="passport-number">{revealed ?? passport.masked}</span>
              {canPii ? (
                revealed ? (
                  <Button size="icon-xs" variant="ghost" onClick={() => setRevealed(null)} aria-label="Hide passport number">
                    <EyeOff />
                  </Button>
                ) : (
                  <Button size="icon-xs" variant="ghost" onClick={() => void reveal()} aria-label="Reveal passport number">
                    <Eye />
                  </Button>
                )
              ) : null}
            </dd>
            {revealed ? <p className="mt-0.5 text-[0.7rem] text-muted-foreground">Viewing is logged. Hides in {REVEAL_SECONDS}s.</p> : null}
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Issuing country</dt>
            <dd className="mt-0.5 text-sm">{passport.issuingCountry ?? "—"}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Place of issue</dt>
            <dd className="mt-0.5 text-sm">{passport.placeOfIssue ?? "—"}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Issued</dt>
            <dd className="mt-0.5 text-sm">{passport.issueDate ? dateFmt.format(new Date(passport.issueDate)) : "—"}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Expires</dt>
            <dd className={`mt-0.5 text-sm ${expiresSoon ? "font-medium text-destructive" : ""}`}>
              {passport.expiryDate ? dateFmt.format(new Date(passport.expiryDate)) : "—"}
              {expiresSoon ? " · renew soon" : ""}
            </dd>
          </div>
        </dl>
      ) : (
        <p className="text-sm text-muted-foreground">{canPii ? "No passport details recorded yet." : "No passport details recorded, or you don't have access to them."}</p>
      )}
      {!canPii && passport ? <p className="mt-3 text-xs text-muted-foreground">Full passport numbers are visible only to staff with passport access.</p> : null}

      <Dialog open={editing} onOpenChange={setEditing}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{passport ? "Update passport" : "Add passport"}</DialogTitle>
            <DialogDescription>The number is encrypted before it is stored and is never shown in full without permission.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-3">
            {(
              [
                ["number", "Passport number", "text", "Z1234567"],
                ["issuingCountry", "Issuing country", "text", "India"],
                ["placeOfIssue", "Place of issue", "text", "Chandigarh"],
                ["issueDate", "Issue date", "date", ""],
                ["expiryDate", "Expiry date", "date", ""],
              ] as const
            ).map(([key, label, type, ph]) => (
              <div key={key} className="grid gap-1.5">
                <Label htmlFor={`pp-${key}`}>{label}</Label>
                <Input
                  id={`pp-${key}`}
                  type={type}
                  placeholder={ph}
                  autoComplete="off"
                  className={key === "number" ? "font-mono uppercase" : undefined}
                  value={form[key]}
                  onChange={(e) => setForm((f) => ({ ...f, [key]: e.target.value }))}
                  aria-invalid={!!errors[key]}
                />
                {errors[key] ? <p className="text-xs font-medium text-destructive">{errors[key]}</p> : null}
              </div>
            ))}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditing(false)} disabled={pending}>
              Cancel
            </Button>
            <Button
              disabled={pending || !form.number.trim()}
              onClick={async () => {
                setErrors({});
                setPending(true);
                const result = await savePassportAction(agencySlug, { studentId, ...form }).finally(() => setPending(false));
                if (result.ok) {
                  toast.success("Passport saved");
                  setEditing(false);
                  setRevealed(null);
                  router.refresh();
                } else {
                  setErrors(result.fieldErrors ?? {});
                  toast.error(result.error);
                }
              }}
            >
              {pending ? "Saving…" : "Save passport"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
