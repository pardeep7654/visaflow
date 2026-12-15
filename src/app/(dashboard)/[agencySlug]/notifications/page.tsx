import type { Metadata } from "next";
import Link from "next/link";
import { Bell, Settings2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState, PageHeader } from "@/components/shared/page-header";
import { Pagination } from "@/components/shared/pagination";
import { MarkAllReadButton, NotificationList } from "@/features/notifications/components/notification-list";
import { NOTIFICATION_CATEGORIES, NOTIFICATION_CATEGORY_LABELS } from "@/lib/notifications/constants";
import { requireTenant } from "@/lib/tenant";
import { notificationFiltersSchema } from "@/lib/validations/notifications";
import { getUnreadCount, listMyNotifications } from "@/server/notifications/service";

export const metadata: Metadata = { title: "Notifications" };

export default async function NotificationsPage({ params, searchParams }: PageProps<"/[agencySlug]/notifications">) {
  const { agencySlug } = await params;
  const ctx = await requireTenant(agencySlug);
  const raw = Object.fromEntries(Object.entries(await searchParams).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v])) as Record<string, string | undefined>;
  const f = notificationFiltersSchema.parse(raw);
  const [{ rows, total, page, pageCount }, unread] = [await listMyNotifications(ctx, { category: f.category, unread: !!f.unread, page: f.page }), await getUnreadCount(ctx)];
  const base = `/${ctx.agencySlug}/notifications`;
  const href = (patch: Record<string, string | undefined>) => {
    const qs = new URLSearchParams((Object.entries({ category: f.category, unread: f.unread, ...patch }) as [string, string | undefined][]).filter((e): e is [string, string] => !!e[1]));
    return qs.size ? `${base}?${qs}` : base;
  };
  const chip = (label: string, to: string, active: boolean) => (
    <Button key={label} asChild size="xs" variant={active ? "default" : "outline"}>
      <Link href={to}>{label}</Link>
    </Button>
  );

  return (
    <div className="grid gap-6">
      <PageHeader
        title="Notifications"
        description={unread ? `${unread} unread` : "You're all caught up."}
        actions={
          <>
            <MarkAllReadButton agencySlug={ctx.agencySlug} disabled={!unread} />
            <Button asChild size="sm" variant="outline">
              <Link href={`${base}/preferences`}>
                <Settings2 /> Preferences
              </Link>
            </Button>
          </>
        }
      />
      <div className="flex flex-wrap items-center gap-1.5 text-sm">
        {chip("All", href({ category: undefined }), !f.category)}
        {NOTIFICATION_CATEGORIES.map((c) => chip(NOTIFICATION_CATEGORY_LABELS[c], href({ category: c }), f.category === c))}
        <span className="ml-3" />
        {chip(f.unread ? "Unread only" : "Show unread only", href({ unread: f.unread ? undefined : "1" }), !!f.unread)}
      </div>
      {rows.length === 0 ? (
        <EmptyState icon={Bell} title={f.category || f.unread ? "Nothing here" : "No notifications yet"} description="Task assignments, reminders and updates about your records appear here." />
      ) : (
        <div className="grid gap-3">
          <NotificationList agencySlug={ctx.agencySlug} items={rows.map((r) => ({ ...r, createdAt: r.createdAt.toISOString(), readAt: r.readAt?.toISOString() ?? null }))} />
          <Pagination basePath={base} query={raw} page={page} pageCount={pageCount} total={total} pageSize={25} />
        </div>
      )}
    </div>
  );
}
