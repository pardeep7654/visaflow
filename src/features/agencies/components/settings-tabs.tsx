"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";

export function SettingsTabs({ agencySlug }: { agencySlug: string }) {
  const pathname = usePathname();
  const tabs = [
    { href: `/${agencySlug}/settings`, label: "Agency profile" },
    { href: `/${agencySlug}/settings/permissions`, label: "Roles & permissions" },
    { href: `/${agencySlug}/settings/lead-sources`, label: "Lead sources" },
    { href: `/${agencySlug}/settings/finance`, label: "Finance" },
    { href: `/${agencySlug}/settings/notifications`, label: "Notifications" },
    { href: `/${agencySlug}/settings/whatsapp`, label: "WhatsApp" },
    { href: `/${agencySlug}/settings/notification-logs`, label: "Delivery log" },
    { href: `/${agencySlug}/settings/ai`, label: "AI assistant" },
    { href: `/${agencySlug}/settings/automation`, label: "Automation" },
  ];
  return (
    <nav aria-label="Settings sections" className="-mb-2 flex gap-1 overflow-x-auto border-b">
      {tabs.map((t) => {
        const active = pathname === t.href;
        return (
          <Link
            key={t.href}
            href={t.href}
            aria-current={active ? "page" : undefined}
            className={cn(
              "-mb-px border-b-2 px-3 py-2.5 text-sm font-medium whitespace-nowrap transition-colors",
              active ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground",
            )}
          >
            {t.label}
          </Link>
        );
      })}
    </nav>
  );
}
