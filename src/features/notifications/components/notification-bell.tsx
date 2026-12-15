"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Bell, CheckCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { markReadAction } from "@/features/notifications/actions";

type Item = { id: string; title: string; body: string; link: string | null; readAt: string | null; createdAt: string };

const POLL_MS = 30_000;
const rel = new Intl.RelativeTimeFormat("en-IN", { numeric: "auto" });
function ago(iso: string, now: number) {
  const s = Math.round((Date.parse(iso) - now) / 1000);
  if (Math.abs(s) < 60) return rel.format(s, "second");
  if (Math.abs(s) < 3600) return rel.format(Math.round(s / 60), "minute");
  if (Math.abs(s) < 86_400) return rel.format(Math.round(s / 3600), "hour");
  return rel.format(Math.round(s / 86_400), "day");
}

/**
 * Notification bell: unread badge + latest items. Polls every 30 s and when
 * the tab regains focus (there is no websocket infrastructure; polling keeps
 * it simple and works everywhere).
 */
export function NotificationBell({ agencySlug }: { agencySlug: string }) {
  const router = useRouter();
  const [data, setData] = useState<{ unread: number; items: Item[]; at: number } | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/agencies/${agencySlug}/notifications`, { cache: "no-store" });
      if (res.ok) setData({ ...((await res.json()) as { unread: number; items: Item[] }), at: Date.now() });
    } catch {
      // Offline or signed out: keep the last state.
    }
  }, [agencySlug]);

  useEffect(() => {
    // The first poll is scheduled (not synchronous) so effects don't set state during render.
    const first = setTimeout(load, 0);
    const timer = setInterval(load, POLL_MS);
    const onFocus = () => void load();
    window.addEventListener("focus", onFocus);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
      window.removeEventListener("focus", onFocus);
    };
  }, [load]);

  const open = async (item: Item) => {
    if (!item.readAt) await markReadAction(agencySlug, { ids: [item.id] }).catch(() => undefined);
    void load();
    if (item.link) router.push(`/${agencySlug}${item.link}`);
  };

  const unread = data?.unread ?? 0;
  return (
    <DropdownMenu onOpenChange={(o) => o && void load()}>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" className="relative" aria-label={unread ? `Notifications, ${unread} unread` : "Notifications"}>
          <Bell />
          {unread ? (
            <span className="absolute -top-0.5 -right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-destructive px-1 text-[0.65rem] font-semibold text-white tabular-nums" data-testid="unread-count">
              {unread > 99 ? "99+" : unread}
            </span>
          ) : null}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-80 p-0">
        <div className="flex items-center justify-between px-3 py-2">
          <DropdownMenuLabel className="p-0">Notifications</DropdownMenuLabel>
          {unread ? (
            <Button
              size="xs"
              variant="ghost"
              onClick={async () => {
                await markReadAction(agencySlug, { all: true }).catch(() => undefined);
                void load();
              }}
            >
              <CheckCheck /> Mark all read
            </Button>
          ) : null}
        </div>
        <DropdownMenuSeparator className="m-0" />
        {!data ? (
          <p className="px-3 py-6 text-center text-sm text-muted-foreground">Loading…</p>
        ) : data.items.length === 0 ? (
          <p className="px-3 py-6 text-center text-sm text-muted-foreground">You&apos;re all caught up.</p>
        ) : (
          <ul className="max-h-96 overflow-y-auto" aria-label="Latest notifications">
            {data.items.map((n) => (
              <li key={n.id}>
                <button type="button" onClick={() => void open(n)} className={cn("flex w-full gap-2 px-3 py-2.5 text-left text-sm hover:bg-muted", !n.readAt && "bg-primary/5")}>
                  <span className={cn("mt-1.5 size-2 shrink-0 rounded-full", n.readAt ? "bg-transparent" : "bg-primary")} aria-hidden="true" />
                  <span className="min-w-0">
                    <span className={cn("block truncate", !n.readAt && "font-medium")}>{n.title}</span>
                    <span className="line-clamp-2 block text-xs text-muted-foreground">{n.body}</span>
                    <span className="block text-[0.7rem] text-muted-foreground">{ago(n.createdAt, data.at)}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
        <DropdownMenuSeparator className="m-0" />
        <div className="flex justify-between px-3 py-2 text-sm">
          <Link href={`/${agencySlug}/notifications`} className="font-medium text-primary hover:underline">
            View all
          </Link>
          <Link href={`/${agencySlug}/notifications/preferences`} className="text-muted-foreground hover:text-foreground">
            Preferences
          </Link>
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
