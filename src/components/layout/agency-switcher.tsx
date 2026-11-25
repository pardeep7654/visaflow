"use client";

import Link from "next/link";
import { Check, ChevronsUpDown, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

export type SwitcherWorkspace = { slug: string; name: string; city: string };

export function AgencySwitcher({ current, workspaces }: { current: string; workspaces: SwitcherWorkspace[] }) {
  const active = workspaces.find((w) => w.slug === current);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" className="h-9 max-w-[16rem] justify-between gap-2 px-2.5" aria-label="Switch agency">
          <span className="flex size-6 shrink-0 items-center justify-center rounded-md bg-brand-navy text-[0.62rem] font-bold text-white">
            {(active?.name ?? "?").slice(0, 2).toUpperCase()}
          </span>
          <span className="truncate text-sm font-semibold">{active?.name ?? "Select agency"}</span>
          <ChevronsUpDown className="size-3.5 text-muted-foreground" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-64">
        <DropdownMenuLabel className="text-xs text-muted-foreground">Your agencies</DropdownMenuLabel>
        {workspaces.map((w) => (
          <DropdownMenuItem key={w.slug} asChild>
            <Link href={`/${w.slug}/dashboard`} className="flex items-center gap-2">
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium">{w.name}</span>
                <span className="block truncate text-xs text-muted-foreground">{w.city}</span>
              </span>
              {w.slug === current ? <Check className="size-4 text-primary" /> : null}
            </Link>
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <Link href="/onboarding">
            <Plus className="size-4" /> Create new agency
          </Link>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
