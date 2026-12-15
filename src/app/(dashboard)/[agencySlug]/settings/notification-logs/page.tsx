import type { Metadata } from "next";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { LinkTabs } from "@/components/shared/link-tabs";
import { Pagination } from "@/components/shared/pagination";
import { DeliveryActions } from "@/features/notifications/components/delivery-actions";
import { CHANNEL_LABELS, DELIVERY_STATUS_LABELS } from "@/lib/notifications/constants";
import { requirePagePermission, requireTenant } from "@/lib/tenant";
import { cn } from "@/lib/utils";
import { deliveryFiltersSchema } from "@/lib/validations/notifications";
import { listDeliveries, listMessagingConsents } from "@/server/notifications/service";
import type { DeliveryStatus } from "@/generated/prisma/enums";

export const metadata: Metadata = { title: "Notification delivery log" };

const dt = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });
const TONE: Partial<Record<DeliveryStatus, string>> = { SENT: "text-success", DELIVERED: "text-success", READ: "text-success", FAILED: "text-destructive", SKIPPED: "text-muted-foreground", CANCELLED: "text-muted-foreground" };

export default async function NotificationLogsPage({ params, searchParams }: PageProps<"/[agencySlug]/settings/notification-logs">) {
  const { agencySlug } = await params;
  const ctx = await requireTenant(agencySlug);
  requirePagePermission(ctx, "agency:settings");
  const raw = Object.fromEntries(Object.entries(await searchParams).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v])) as Record<string, string | undefined>;
  const f = deliveryFiltersSchema.parse(raw);
  const tab = f.tab ?? "log";
  const base = `/${ctx.agencySlug}/settings/notification-logs`;
  const href = (patch: Record<string, string | undefined>) => {
    const qs = new URLSearchParams((Object.entries({ tab: tab === "log" ? undefined : tab, status: f.status, channel: f.channel, ...patch }) as [string, string | undefined][]).filter((e): e is [string, string] => !!e[1]));
    return qs.size ? `${base}?${qs}` : base;
  };

  return (
    <div className="grid gap-4">
      <div>
        <h2 className="font-semibold">Delivery log</h2>
        <p className="text-sm text-muted-foreground">Every notification and message, its attempts and outcome. Addresses are masked; message contents and credentials are never logged.</p>
      </div>
      <LinkTabs
        active={tab}
        tabs={[
          { key: "log", label: "All deliveries", href: href({ tab: undefined, status: undefined }) },
          { key: "failed", label: "Failed & retrying", href: href({ tab: "failed", status: undefined }) },
          { key: "consents", label: "Consent & opt-outs", href: href({ tab: "consents", status: undefined, channel: undefined }) },
        ]}
      />
      {tab === "consents"
        ? await (async () => {
            const { rows, total, page, pageCount } = await listMessagingConsents(ctx, f.page);
            if (!rows.length) return <p className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">No email or WhatsApp consent records yet. Record them on a lead&apos;s or student&apos;s Consent tab.</p>;
            return (
              <div className="grid gap-3">
                <ul className="divide-y rounded-xl border bg-card shadow-xs">
                  {rows.map((c) => (
                    <li key={c.id} className="flex flex-wrap items-center gap-3 px-4 py-3 text-sm">
                      <div className="min-w-0 flex-1">
                        <p className="font-medium">
                          {c.student ? (
                            <Link href={`/${ctx.agencySlug}/students/${c.student.id}?tab=consent`} className="hover:underline">{c.student.fullName}</Link>
                          ) : c.lead ? (
                            <Link href={`/${ctx.agencySlug}/leads/${c.lead.id}?tab=consent`} className="hover:underline">{c.lead.fullName}</Link>
                          ) : null}{" "}
                          · {c.type === "WHATSAPP" ? "WhatsApp" : "Email"}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          Granted {dt.format(c.grantedAt)}
                          {c.withdrawnAt ? ` · withdrawn ${dt.format(c.withdrawnAt)}` : ""}
                          {c.notes?.includes("opted out by WhatsApp reply") ? " · opted out by replying STOP" : ""}
                        </p>
                      </div>
                      <Badge variant={c.status === "GRANTED" ? "default" : "outline"}>{c.status === "GRANTED" ? "Active" : "Withdrawn"}</Badge>
                    </li>
                  ))}
                </ul>
                <Pagination basePath={base} query={raw} page={page} pageCount={pageCount} total={total} pageSize={25} />
              </div>
            );
          })()
        : await (async () => {
            const { rows, total, page, pageCount, counts } = await listDeliveries(ctx, { status: tab === "failed" ? "PROBLEMS" : f.status, channel: f.channel, page: f.page });
            return (
              <div className="grid gap-3">
                <div className="flex flex-wrap items-center gap-1.5 text-sm">
                  {(["IN_APP", "EMAIL", "WHATSAPP"] as const).map((c) => (
                    <Button key={c} asChild size="xs" variant={f.channel === c ? "default" : "outline"}>
                      <Link href={href({ channel: f.channel === c ? undefined : c })}>{CHANNEL_LABELS[c]}</Link>
                    </Button>
                  ))}
                  <span className="ml-auto text-xs text-muted-foreground">
                    {Object.entries(counts).map(([s, n]) => `${DELIVERY_STATUS_LABELS[s as DeliveryStatus]} ${n}`).join(" · ")}
                  </span>
                </div>
                {rows.length === 0 ? (
                  <p className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">Nothing here.</p>
                ) : (
                  <ul className="divide-y rounded-xl border bg-card shadow-xs" aria-label="Deliveries">
                    {rows.map((d) => (
                      <li key={d.id} className="flex flex-wrap items-start gap-3 px-4 py-3 text-sm" data-testid="delivery-row">
                        <div className="min-w-0 flex-1">
                          <p>
                            <span className="font-medium">{d.type}</span> · {CHANNEL_LABELS[d.channel]} · to {d.membership?.user.name ?? d.student?.fullName ?? d.lead?.fullName ?? "—"}
                            {d.sentTo ? ` (${d.sentTo})` : ""}
                          </p>
                          <p className="text-xs text-muted-foreground">
                            Created {dt.format(d.createdAt)} · attempts {d.attempts}/{d.maxAttempts}
                            {d.status === "QUEUED" && d.attempts > 0 ? ` · next try ${dt.format(d.nextAttemptAt)}` : ""}
                            {d.sentAt ? ` · sent ${dt.format(d.sentAt)}` : ""}
                            {d.deliveredAt ? ` · delivered ${dt.format(d.deliveredAt)}` : ""}
                            {d.readAt ? ` · read ${dt.format(d.readAt)}` : ""}
                          </p>
                          {d.lastError ? <p className="text-xs text-destructive">{d.lastErrorCode}: {d.lastError}</p> : null}
                        </div>
                        <span className={cn("text-xs font-semibold", TONE[d.status])}>{DELIVERY_STATUS_LABELS[d.status]}</span>
                        <DeliveryActions agencySlug={ctx.agencySlug} id={d.id} status={d.status} />
                      </li>
                    ))}
                  </ul>
                )}
                <Pagination basePath={base} query={raw} page={page} pageCount={pageCount} total={total} pageSize={25} />
              </div>
            );
          })()}
    </div>
  );
}
