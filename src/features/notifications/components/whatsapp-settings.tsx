"use client";

import { useState } from "react";
import { CheckCircle2, Copy, Pencil, Plus, Trash2, TriangleAlert } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { FormAlert } from "@/components/shared/form-alert";
import { useAction } from "@/hooks/use-action";
import { WHATSAPP_PURPOSE_LABELS, WHATSAPP_PURPOSES, WHATSAPP_VARIABLES } from "@/lib/notifications/constants";
import { deleteWhatsAppTemplateAction, saveWhatsAppConfigAction, saveWhatsAppTemplateAction } from "@/features/notifications/actions";
import type { WhatsAppPurpose, WhatsAppTemplateCategory } from "@/generated/prisma/enums";

type Config = {
  phoneNumberId: string;
  businessAccountId: string;
  displayPhoneNumber: string | null;
  accessTokenLast4: string;
  defaultLanguage: string;
  isEnabled: boolean;
  webhookUrl: string;
  lastWebhookAt: string | null;
  webhookVerifiedAt: string | null;
};
type Template = { id: string; purpose: WhatsAppPurpose; templateName: string; language: string; category: WhatsAppTemplateCategory; parameters: string[]; isActive: boolean };

const dt = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" });

function Field({ id, label, hint, children }: { id: string; label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="grid gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children}
      {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
    </div>
  );
}

function copy(text: string) {
  void navigator.clipboard?.writeText(text).then(() => toast.success("Copied"));
}

export function WhatsAppConnectionForm({ agencySlug, config, sendingEnabledOnServer }: { agencySlug: string; config: Config | null; sendingEnabledOnServer: boolean }) {
  const { run, pending } = useAction();
  const [v, setV] = useState({
    phoneNumberId: config?.phoneNumberId ?? "",
    businessAccountId: config?.businessAccountId ?? "",
    displayPhoneNumber: config?.displayPhoneNumber ?? "",
    accessToken: "",
    appSecret: "",
    defaultLanguage: config?.defaultLanguage ?? "en",
    isEnabled: config?.isEnabled ?? false,
    regenerateVerifyToken: false,
  });
  const [verifyToken, setVerifyToken] = useState<string | null>(null);

  return (
    <div className="grid gap-4">
      {!sendingEnabledOnServer ? (
        <FormAlert tone="info">
          Sending is switched off on this server (<code>WHATSAPP_SEND_ENABLED</code>). You can connect and test the webhook; no messages are sent until your administrator enables it.
        </FormAlert>
      ) : null}
      {verifyToken ? (
        <div className="rounded-xl border border-amber-500/40 bg-amber-500/5 p-4 text-sm" role="status">
          <p className="font-semibold">Webhook verify token — copy it now, it won&apos;t be shown again</p>
          <div className="mt-2 flex items-center gap-2">
            <code className="rounded bg-muted px-2 py-1 font-mono text-xs break-all" data-testid="verify-token">
              {verifyToken}
            </code>
            <Button size="icon-sm" variant="ghost" aria-label="Copy verify token" onClick={() => copy(verifyToken)}>
              <Copy />
            </Button>
          </div>
        </div>
      ) : null}
      {config ? (
        <div className="grid gap-2 rounded-xl border bg-card p-4 text-sm shadow-xs">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium">Webhook URL</span>
            <code className="rounded bg-muted px-2 py-1 font-mono text-xs break-all">{config.webhookUrl}</code>
            <Button size="icon-sm" variant="ghost" aria-label="Copy webhook URL" onClick={() => copy(config.webhookUrl)}>
              <Copy />
            </Button>
          </div>
          <p className="flex items-center gap-1.5 text-xs">
            {config.webhookVerifiedAt ? (
              <>
                <CheckCircle2 className="size-3.5 text-success" /> Verified by Meta {dt.format(new Date(config.webhookVerifiedAt))}
              </>
            ) : (
              <>
                <TriangleAlert className="size-3.5 text-amber-600" /> Not verified yet — add the URL and verify token in your Meta app&apos;s WhatsApp webhook settings.
              </>
            )}
            {config.lastWebhookAt ? ` · last event ${dt.format(new Date(config.lastWebhookAt))}` : ""}
          </p>
          <p className="text-xs text-muted-foreground">Access token: ••••{config.accessTokenLast4} · App secret: set (stored encrypted, never shown)</p>
        </div>
      ) : null}
      <form
        className="grid gap-4 rounded-xl border bg-card p-5 shadow-xs sm:grid-cols-2"
        onSubmit={(e) => {
          e.preventDefault();
          void run(
            () => saveWhatsAppConfigAction(agencySlug, v),
            config ? "WhatsApp settings saved" : "WhatsApp connected",
            (data) => {
              if (data.verifyToken) setVerifyToken(data.verifyToken);
              setV((s) => ({ ...s, accessToken: "", appSecret: "", regenerateVerifyToken: false }));
            },
          );
        }}
      >
        <Field id="wa-phone-id" label="Phone number ID" hint="WhatsApp Manager → Phone numbers (a number, not the phone itself).">
          <Input id="wa-phone-id" className="h-9" inputMode="numeric" value={v.phoneNumberId} onChange={(e) => setV({ ...v, phoneNumberId: e.target.value })} />
        </Field>
        <Field id="wa-waba" label="WhatsApp Business Account ID">
          <Input id="wa-waba" className="h-9" inputMode="numeric" value={v.businessAccountId} onChange={(e) => setV({ ...v, businessAccountId: e.target.value })} />
        </Field>
        <Field id="wa-display" label="Display phone number (optional)">
          <Input id="wa-display" className="h-9" value={v.displayPhoneNumber} maxLength={30} placeholder="+91 98140 00000" onChange={(e) => setV({ ...v, displayPhoneNumber: e.target.value })} />
        </Field>
        <Field id="wa-lang" label="Default template language" hint="e.g. en, en_US, hi, pa">
          <Input id="wa-lang" className="h-9" value={v.defaultLanguage} maxLength={6} onChange={(e) => setV({ ...v, defaultLanguage: e.target.value })} />
        </Field>
        <Field id="wa-token" label={config ? "Access token (leave blank to keep)" : "Access token"} hint="A permanent System User token with whatsapp_business_messaging. Stored encrypted.">
          <Input id="wa-token" className="h-9" type="password" autoComplete="off" value={v.accessToken} onChange={(e) => setV({ ...v, accessToken: e.target.value })} />
        </Field>
        <Field id="wa-secret" label={config ? "App secret (leave blank to keep)" : "App secret"} hint="Meta app → Settings → Basic. Used to verify webhook signatures.">
          <Input id="wa-secret" className="h-9" type="password" autoComplete="off" value={v.appSecret} onChange={(e) => setV({ ...v, appSecret: e.target.value })} />
        </Field>
        <label className="flex items-center gap-2 text-sm sm:col-span-2">
          <Switch checked={v.isEnabled} onCheckedChange={(x) => setV({ ...v, isEnabled: x })} aria-label="Enable WhatsApp" /> Enabled
        </label>
        {config ? (
          <label className="flex items-center gap-2 text-sm sm:col-span-2">
            <Checkbox checked={v.regenerateVerifyToken} onCheckedChange={(x) => setV({ ...v, regenerateVerifyToken: x === true })} /> Generate a new webhook verify token (you must update it in Meta)
          </label>
        ) : null}
        <div className="flex justify-end sm:col-span-2">
          <Button type="submit" disabled={pending}>
            {config ? "Save WhatsApp settings" : "Connect WhatsApp"}
          </Button>
        </div>
      </form>
    </div>
  );
}

function TemplateDialog({ agencySlug, template, onClose }: { agencySlug: string; template: Template | null; onClose: () => void }) {
  const { run, pending } = useAction();
  const [v, setV] = useState({
    purpose: template?.purpose ?? ("APPLICATION_STATUS" as WhatsAppPurpose),
    templateName: template?.templateName ?? "",
    language: template?.language ?? "en",
    category: template?.category ?? ("UTILITY" as WhatsAppTemplateCategory),
    parameters: template?.parameters.join(", ") ?? "",
    isActive: template?.isActive ?? true,
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{template ? "Edit template mapping" : "Map an approved template"}</DialogTitle>
          <DialogDescription>Create and get the template approved in WhatsApp Manager first; then enter its exact name, language and the variables for {"{{1}}, {{2}}, …"} in order.</DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-4"
          onSubmit={async (e) => {
            e.preventDefault();
            if (await run(() => saveWhatsAppTemplateAction(agencySlug, { templateId: template?.id ?? null, ...v }), "Template mapping saved")) onClose();
          }}
        >
          <Field id="tpl-purpose" label="Used for">
            <Select value={v.purpose} onValueChange={(x) => setV({ ...v, purpose: x as WhatsAppPurpose })}>
              <SelectTrigger id="tpl-purpose" className="h-9! w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {WHATSAPP_PURPOSES.map((p) => (
                  <SelectItem key={p} value={p}>
                    {WHATSAPP_PURPOSE_LABELS[p]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <div className="grid gap-4 sm:grid-cols-3">
            <Field id="tpl-name" label="Template name">
              <Input id="tpl-name" className="h-9" value={v.templateName} placeholder="application_update" onChange={(e) => setV({ ...v, templateName: e.target.value })} />
            </Field>
            <Field id="tpl-lang" label="Language">
              <Input id="tpl-lang" className="h-9" value={v.language} maxLength={6} onChange={(e) => setV({ ...v, language: e.target.value })} />
            </Field>
            <Field id="tpl-cat" label="Category">
              <Select value={v.category} onValueChange={(x) => setV({ ...v, category: x as WhatsAppTemplateCategory })}>
                <SelectTrigger id="tpl-cat" className="h-9! w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="UTILITY">Utility</SelectItem>
                  <SelectItem value="MARKETING">Marketing</SelectItem>
                </SelectContent>
              </Select>
            </Field>
          </div>
          <Field id="tpl-params" label="Variables in order" hint={`Available: ${WHATSAPP_VARIABLES[v.purpose].join(", ")}`}>
            <Input id="tpl-params" className="h-9" value={v.parameters} placeholder={WHATSAPP_VARIABLES[v.purpose].slice(0, 3).join(", ")} onChange={(e) => setV({ ...v, parameters: e.target.value })} />
          </Field>
          <label className="flex items-center gap-2 text-sm">
            <Switch checked={v.isActive} onCheckedChange={(x) => setV({ ...v, isActive: x })} aria-label="Template active" /> Active
          </label>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
              Cancel
            </Button>
            <Button type="submit" disabled={pending || !v.templateName.trim()}>
              Save mapping
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function WhatsAppTemplates({ agencySlug, templates }: { agencySlug: string; templates: Template[] }) {
  const { run, pending } = useAction();
  const [dialog, setDialog] = useState<{ template: Template | null } | null>(null);
  return (
    <div className="grid gap-3">
      <div className="flex items-center justify-between">
        <h2 className="font-semibold">Template mapping</h2>
        <Button size="sm" onClick={() => setDialog({ template: null })}>
          <Plus /> Map a template
        </Button>
      </div>
      {templates.length === 0 ? (
        <p className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">No templates mapped. Business-initiated WhatsApp messages can only use Meta-approved templates, so nothing is sent until you map them here.</p>
      ) : (
        <ul className="divide-y rounded-xl border bg-card shadow-xs">
          {templates.map((t) => (
            <li key={t.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
              <div className="min-w-0 flex-1">
                <p className="font-medium">
                  {WHATSAPP_PURPOSE_LABELS[t.purpose]} {!t.isActive ? <Badge variant="outline">Inactive</Badge> : null}
                </p>
                <p className="text-xs text-muted-foreground">
                  <code>{t.templateName}</code> · {t.language} · {t.category.toLowerCase()} · variables: {t.parameters.join(", ") || "none"}
                </p>
              </div>
              <Button size="icon-sm" variant="ghost" aria-label={`Edit ${t.templateName}`} onClick={() => setDialog({ template: t })}>
                <Pencil />
              </Button>
              <Button size="icon-sm" variant="ghost" aria-label={`Remove ${t.templateName}`} disabled={pending} onClick={() => run(() => deleteWhatsAppTemplateAction(agencySlug, t.id), "Mapping removed")}>
                <Trash2 />
              </Button>
            </li>
          ))}
        </ul>
      )}
      {dialog ? <TemplateDialog key={dialog.template?.id ?? "new"} agencySlug={agencySlug} template={dialog.template} onClose={() => setDialog(null)} /> : null}
    </div>
  );
}
