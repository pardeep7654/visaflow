"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Columns3, List, Loader2, Search, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { LEAD_PRIORITIES, LEAD_PRIORITY_LABELS, LEAD_STATUS_LABELS, LEAD_STATUSES } from "@/lib/leads/constants";
import { cn } from "@/lib/utils";

const ALL = "__all__";

type Option = { value: string; label: string };

/** URL-driven filters: every change updates the query string (shareable, server-filtered). */
export function LeadFilters({
  view,
  sources,
  branches,
  counsellors,
  canSeeArchived,
  canFilterByCounsellor,
}: {
  view: "list" | "board";
  sources: Option[];
  branches: Option[];
  counsellors: Option[];
  canSeeArchived: boolean;
  canFilterByCounsellor: boolean;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [pending, start] = useTransition();
  const [q, setQ] = useState(params.get("q") ?? "");

  const update = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(params.toString());
    for (const [k, v] of Object.entries(patch)) {
      if (v === null || v === "" || v === ALL) next.delete(k);
      else next.set(k, v);
    }
    next.delete("page");
    start(() => router.replace(`${pathname}?${next.toString()}`, { scroll: false }));
  };

  const select = (key: string, label: string, options: Option[], width = "w-40") => (
    <Select value={params.get(key) ?? ALL} onValueChange={(v) => update({ [key]: v })}>
      <SelectTrigger className={cn("h-9!", width)} aria-label={label}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={ALL}>{label}: all</SelectItem>
        {options.map((o) => (
          <SelectItem key={o.value} value={o.value}>
            {o.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );

  const viewHref = (v: "list" | "board") => {
    const next = new URLSearchParams(params.toString());
    if (v === "board") next.set("view", "board");
    else next.delete("view");
    next.delete("page");
    return `${pathname}?${next.toString()}`;
  };

  const hasFilters = [...params.keys()].some((k) => k !== "view");

  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <form
          className="relative min-w-56 flex-1"
          role="search"
          onSubmit={(e) => {
            e.preventDefault();
            update({ q: q.trim() || null });
          }}
        >
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search name, phone or email…"
            className="h-9 pl-8"
            aria-label="Search leads"
          />
        </form>
        <div className="flex rounded-lg border p-0.5" role="group" aria-label="View">
          <Link
            href={viewHref("list")}
            aria-current={view === "list" ? "page" : undefined}
            className={cn("flex items-center gap-1.5 rounded-md px-2.5 py-1 text-sm", view === "list" ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground")}
          >
            <List className="size-4" /> List
          </Link>
          <Link
            href={viewHref("board")}
            aria-current={view === "board" ? "page" : undefined}
            className={cn("flex items-center gap-1.5 rounded-md px-2.5 py-1 text-sm", view === "board" ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground")}
          >
            <Columns3 className="size-4" /> Pipeline
          </Link>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {view === "list" ? select("status", "Status", LEAD_STATUSES.map((s) => ({ value: s, label: LEAD_STATUS_LABELS[s] }))) : null}
        {select("priority", "Priority", LEAD_PRIORITIES.map((p) => ({ value: p, label: LEAD_PRIORITY_LABELS[p] })), "w-36")}
        {sources.length ? select("sourceId", "Source", sources) : null}
        {branches.length > 1 ? select("branchId", "Branch", branches) : null}
        {canFilterByCounsellor ? select("assignee", "Counsellor", [{ value: "me", label: "Me" }, { value: "unassigned", label: "Unassigned" }, ...counsellors], "w-44") : null}
        <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
          From
          <Input type="date" className="h-9 w-36" value={params.get("from") ?? ""} onChange={(e) => update({ from: e.target.value || null })} aria-label="Created from" />
        </label>
        <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
          To
          <Input type="date" className="h-9 w-36" value={params.get("to") ?? ""} onChange={(e) => update({ to: e.target.value || null })} aria-label="Created to" />
        </label>
        {canSeeArchived && view === "list" ? (
          <Button variant={params.get("archived") ? "secondary" : "ghost"} size="sm" onClick={() => update({ archived: params.get("archived") ? null : "1" })}>
            {params.get("archived") ? "Showing archived" : "Show archived"}
          </Button>
        ) : null}
        {hasFilters ? (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setQ("");
              start(() => router.replace(view === "board" ? `${pathname}?view=board` : pathname, { scroll: false }));
            }}
          >
            <X /> Clear
          </Button>
        ) : null}
        {pending ? <Loader2 className="size-4 animate-spin text-muted-foreground" aria-label="Loading" /> : null}
      </div>
    </div>
  );
}
