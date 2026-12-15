"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { CheckCheck } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useAction } from "@/hooks/use-action";
import { NOTIFICATION_CATEGORY_LABELS } from "@/lib/notifications/constants";
import { cn } from "@/lib/utils";
import { markReadAction } from "@/features/notifications/actions";
import type { NotificationCategory } from "@/generated/prisma/enums";

export type NotificationItem = { id: string; category: NotificationCategory; title: string; body: string; link: string | null; readAt: string | null; createdAt: string };

const fmt = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });

export function MarkAllReadButton({ agencySlug, disabled }: { agencySlug: string; disabled: boolean }) {
  const { run, pending } = useAction();
  return (
    <Button size="sm" variant="outline" disabled={disabled || pending} onClick={() => run(() => markReadAction(agencySlug, { all: true }), "All notifications marked as read")}>
      <CheckCheck /> Mark all read
    </Button>
  );
}

export function NotificationList({ agencySlug, items }: { agencySlug: string; items: NotificationItem[] }) {
  const router = useRouter();
  const { run } = useAction();
  return (
    <ul className="divide-y rounded-xl border bg-card shadow-xs" aria-label="Notifications">
      {items.map((n) => (
        <li key={n.id} className={cn("flex flex-wrap items-start gap-3 px-4 py-3", !n.readAt && "bg-primary/5")} data-testid="notification-row">
          <span className={cn("mt-1.5 size-2 shrink-0 rounded-full", n.readAt ? "bg-muted" : "bg-primary")} aria-label={n.readAt ? "Read" : "Unread"} />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              {n.link ? (
                <Link
                  href={`/${agencySlug}${n.link}`}
                  onClick={() => {
                    if (!n.readAt) void markReadAction(agencySlug, { ids: [n.id] }).then(() => router.refresh());
                  }}
                  className={cn("hover:text-primary hover:underline", !n.readAt && "font-medium")}
                >
                  {n.title}
                </Link>
              ) : (
                <span className={cn(!n.readAt && "font-medium")}>{n.title}</span>
              )}
              <Badge variant="outline">{NOTIFICATION_CATEGORY_LABELS[n.category]}</Badge>
            </div>
            <p className="text-sm text-muted-foreground">{n.body}</p>
            <p className="text-xs text-muted-foreground">{fmt.format(new Date(n.createdAt))}</p>
          </div>
          {!n.readAt ? (
            <Button size="xs" variant="ghost" onClick={() => run(() => markReadAction(agencySlug, { ids: [n.id] }), "Marked as read")}>
              Mark read
            </Button>
          ) : null}
        </li>
      ))}
    </ul>
  );
}
