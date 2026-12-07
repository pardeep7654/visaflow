"use client";

import { useState } from "react";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { useAction } from "@/hooks/use-action";
import { DOCUMENT_TYPE_LABELS, DOCUMENT_TYPES } from "@/lib/applications/constants";
import { DESTINATION_COUNTRIES, VISA_TYPE_LABELS, VISA_TYPES } from "@/lib/leads/constants";
import { cn } from "@/lib/utils";
import { deleteChecklistItemAction, saveChecklistAction, saveChecklistItemAction, setChecklistActiveAction } from "@/features/applications/actions";
import type { DocumentType, VisaType } from "@/generated/prisma/enums";
import type { ChecklistInput } from "@/lib/validations/applications";

export type ChecklistTemplate = {
  id: string;
  name: string;
  country: string;
  visaType: VisaType;
  isActive: boolean;
  items: { id: string; label: string; documentType: DocumentType; required: boolean }[];
};

function TemplateDialog({ agencySlug, template, open, onOpenChange }: { agencySlug: string; template: ChecklistTemplate | null; open: boolean; onOpenChange: (o: boolean) => void }) {
  const { run, pending } = useAction();
  const [name, setName] = useState(template?.name ?? "");
  const [country, setCountry] = useState(template?.country ?? "Canada");
  const [visaType, setVisaType] = useState<VisaType>(template?.visaType ?? "STUDY");
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{template ? "Edit checklist" : "New checklist"}</DialogTitle>
          <DialogDescription>One checklist per destination and visa type. New applications copy it; existing applications keep their own copy.</DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-4"
          onSubmit={async (e) => {
            e.preventDefault();
            if (await run(() => saveChecklistAction(agencySlug, { checklistId: template?.id ?? null, name, country: country as ChecklistInput["country"], visaType }), template ? "Checklist updated" : "Checklist created")) onOpenChange(false);
          }}
        >
          <div className="grid gap-1.5">
            <Label htmlFor="cl-name">Name</Label>
            <Input id="cl-name" className="h-9" value={name} maxLength={120} placeholder="e.g. Canada study permit (SDS)" onChange={(e) => setName(e.target.value)} />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="grid gap-1.5">
              <Label htmlFor="cl-country">Country</Label>
              <Select value={country} onValueChange={setCountry}>
                <SelectTrigger id="cl-country" className="h-9! w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {DESTINATION_COUNTRIES.map((c) => (
                    <SelectItem key={c} value={c}>
                      {c}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="cl-visa">Visa type</Label>
              <Select value={visaType} onValueChange={(v) => setVisaType(v as VisaType)}>
                <SelectTrigger id="cl-visa" className="h-9! w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {VISA_TYPES.map((v) => (
                    <SelectItem key={v} value={v}>
                      {VISA_TYPE_LABELS[v]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={pending}>
              Cancel
            </Button>
            <Button type="submit" disabled={pending || name.trim().length < 2}>
              {template ? "Save" : "Create checklist"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function AddItemForm({ agencySlug, checklistId }: { agencySlug: string; checklistId: string }) {
  const { run, pending } = useAction();
  const [label, setLabel] = useState("");
  const [documentType, setDocumentType] = useState<DocumentType>("OTHER");
  const [required, setRequired] = useState(true);
  return (
    <form
      className="flex flex-wrap items-end gap-2"
      onSubmit={async (e) => {
        e.preventDefault();
        if (await run(() => saveChecklistItemAction(agencySlug, { checklistId, itemId: null, label, documentType, required }), "Item added")) setLabel("");
      }}
    >
      <div className="grid min-w-48 flex-1 gap-1">
        <Label htmlFor={`item-label-${checklistId}`} className="text-xs">
          Document
        </Label>
        <Input id={`item-label-${checklistId}`} className="h-8" value={label} maxLength={150} placeholder="e.g. Bank statement (last 6 months)" onChange={(e) => setLabel(e.target.value)} />
      </div>
      <Select value={documentType} onValueChange={(v) => setDocumentType(v as DocumentType)}>
        <SelectTrigger className="h-8! w-44" aria-label="Document type">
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
      <label className="flex h-8 items-center gap-2 text-sm">
        <Checkbox checked={required} onCheckedChange={(v) => setRequired(v === true)} /> Required
      </label>
      <Button type="submit" size="sm" disabled={pending || label.trim().length < 2}>
        <Plus /> Add
      </Button>
    </form>
  );
}

export function ChecklistsManager({ agencySlug, templates }: { agencySlug: string; templates: ChecklistTemplate[] }) {
  const { run, pending } = useAction();
  const [dialog, setDialog] = useState<{ template: ChecklistTemplate | null } | null>(null);
  return (
    <div className="grid gap-4">
      <div className="flex justify-end">
        <Button onClick={() => setDialog({ template: null })}>
          <Plus /> New checklist
        </Button>
      </div>
      {templates.length === 0 ? (
        <p className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">
          No checklists yet. Create one per destination and visa type (for example “Canada · Study”) and list the documents you collect. New applications get a copy automatically.
        </p>
      ) : (
        <ul className="grid gap-3">
          {templates.map((t) => (
            <li key={t.id} className={cn("rounded-xl border bg-card p-4 shadow-xs", !t.isActive && "opacity-70")}>
              <div className="flex flex-wrap items-start gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold">{t.name}</span>
                    <Badge variant="outline">
                      {t.country} · {VISA_TYPE_LABELS[t.visaType]}
                    </Badge>
                    {!t.isActive ? <Badge variant="outline">Inactive</Badge> : null}
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {t.items.length} item{t.items.length === 1 ? "" : "s"} · {t.items.filter((i) => i.required).length} required
                  </p>
                </div>
                <label className="flex items-center gap-2 text-sm">
                  <Switch checked={t.isActive} disabled={pending} onCheckedChange={(isActive) => run(() => setChecklistActiveAction(agencySlug, { id: t.id, isActive }), isActive ? "Checklist activated" : "Checklist deactivated")} aria-label={`${t.name} active`} />
                  Active
                </label>
                <Button size="sm" variant="outline" onClick={() => setDialog({ template: t })}>
                  <Pencil /> Edit
                </Button>
              </div>
              <ul className="mt-3 grid gap-1 border-t pt-3">
                {t.items.map((i) => (
                  <li key={i.id} className="flex items-center gap-2 text-sm">
                    <span className="min-w-0 flex-1">
                      {i.label}
                      <span className="text-xs text-muted-foreground">
                        {" "}
                        · {DOCUMENT_TYPE_LABELS[i.documentType]}
                        {i.required ? "" : " · optional"}
                      </span>
                    </span>
                    <Button size="icon-sm" variant="ghost" aria-label={`Remove ${i.label}`} disabled={pending} onClick={() => run(() => deleteChecklistItemAction(agencySlug, { checklistId: t.id, itemId: i.id }), "Item removed")}>
                      <Trash2 />
                    </Button>
                  </li>
                ))}
              </ul>
              <div className="mt-3">
                <AddItemForm agencySlug={agencySlug} checklistId={t.id} />
              </div>
            </li>
          ))}
        </ul>
      )}
      {dialog ? <TemplateDialog key={dialog.template?.id ?? "new"} agencySlug={agencySlug} template={dialog.template} open onOpenChange={(o) => !o && setDialog(null)} /> : null}
    </div>
  );
}
