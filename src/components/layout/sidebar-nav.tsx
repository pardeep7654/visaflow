"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { AVAILABLE_PHASE, NAV_GROUPS } from "./nav-config";

/**
 * Sidebar navigation. Modules not yet built are rendered as non-interactive
 * items labelled "Soon" (with the roadmap phase in a tooltip) — never as
 * links to empty pages.
 */
export function SidebarNav({
  agencySlug,
  permissions,
  onNavigate,
}: {
  agencySlug: string;
  permissions: readonly string[];
  onNavigate?: () => void;
}) {
  const pathname = usePathname();
  const allowed = new Set(permissions);
  const groups = NAV_GROUPS.map((g) => ({
    ...g,
    items: g.items.filter((i) => !i.permission || allowed.has(i.permission)),
  })).filter((g) => g.items.length > 0);

  return (
    <nav aria-label="Main" className="grid gap-6">
      {groups.map((group) => (
        <div key={group.label}>
          <p className="mb-1.5 px-3 text-[0.68rem] font-semibold tracking-[0.14em] text-sidebar-muted uppercase">
            {group.label}
          </p>
          <ul className="grid gap-0.5">
            {group.items.map(({ label, segment, icon: Icon, phase, later }) => {
              const href = `/${agencySlug}/${segment}`;
              const available = phase <= AVAILABLE_PHASE && !later;
              const active = pathname === href || pathname.startsWith(`${href}/`);

              if (!available) {
                return (
                  <li key={segment}>
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <span
                          tabIndex={0}
                          aria-disabled="true"
                          className="flex h-9 cursor-default items-center gap-3 rounded-lg px-3 text-sm text-sidebar-foreground/45 outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring"
                        >
                          <Icon className="size-4 shrink-0" aria-hidden="true" />
                          <span className="flex-1 truncate">{label}</span>
                          <span className="rounded-md bg-white/6 px-1.5 py-0.5 text-[0.62rem] font-semibold tracking-wide text-sidebar-muted uppercase">
                            Soon
                          </span>
                        </span>
                      </TooltipTrigger>
                      <TooltipContent side="right">{later ? "Planned for a later release" : `Arrives in roadmap phase ${phase}`}</TooltipContent>
                    </Tooltip>
                  </li>
                );
              }

              return (
                <li key={segment}>
                  <Link
                    href={href}
                    onClick={onNavigate}
                    aria-current={active ? "page" : undefined}
                    className={cn(
                      "relative flex h-9 items-center gap-3 rounded-lg px-3 text-sm font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring",
                      active
                        ? "bg-sidebar-accent text-sidebar-accent-foreground before:absolute before:inset-y-2 before:left-0 before:w-[3px] before:rounded-full before:bg-brand-gold"
                        : "text-sidebar-foreground/85 hover:bg-sidebar-accent/60 hover:text-sidebar-accent-foreground",
                    )}
                  >
                    <Icon className={cn("size-4 shrink-0", active && "text-sidebar-primary")} aria-hidden="true" />
                    <span className="truncate">{label}</span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );
}
