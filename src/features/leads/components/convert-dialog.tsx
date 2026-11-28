"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { GraduationCap } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { FormAlert } from "@/components/shared/form-alert";
import { convertLeadAction } from "@/features/leads/actions";

export function ConvertDialog({
  agencySlug,
  lead,
  counsellors,
  open,
  onOpenChange,
}: {
  agencySlug: string;
  lead: { id: string; name: string; assignedMembershipId: string | null };
  counsellors: { id: string; name: string }[];
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  const router = useRouter();
  const [counsellor, setCounsellor] = useState(lead.assignedMembershipId ?? counsellors[0]?.id ?? "");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function convert() {
    setPending(true);
    setError(null);
    try {
      const result = await convertLeadAction(agencySlug, { leadId: lead.id, assignedMembershipId: counsellor });
      if (result.ok) {
        toast.success(`${lead.name} is now student ${result.data.referenceNo}`);
        router.push(`/${agencySlug}/students/${result.data.studentId}?converted=1`);
      } else setError(result.error);
    } catch {
      setError("Network error. The lead was not converted.");
    } finally {
      setPending(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <GraduationCap className="size-5 text-primary" /> Convert to student
          </DialogTitle>
          <DialogDescription>
            Creates a student profile for {lead.name}. The lead and its full history are kept and linked; granted consents are copied.
          </DialogDescription>
        </DialogHeader>
        {error ? <FormAlert>{error}</FormAlert> : null}
        <div className="grid gap-1.5">
          <Label htmlFor="convert-counsellor">Responsible counsellor</Label>
          <Select value={counsellor} onValueChange={setCounsellor}>
            <SelectTrigger id="convert-counsellor" className="w-full">
              <SelectValue placeholder="Select counsellor" />
            </SelectTrigger>
            <SelectContent>
              {counsellors.map((c) => (
                <SelectItem key={c.id} value={c.id}>
                  {c.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <p className="text-xs text-muted-foreground">Counts towards your plan&apos;s active-client limit.</p>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={pending}>
            Cancel
          </Button>
          <Button onClick={() => void convert()} disabled={pending || !counsellor}>
            {pending ? "Converting…" : "Convert to student"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
