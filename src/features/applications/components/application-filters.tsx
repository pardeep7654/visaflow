"use client";

import { useState, useTransition } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Columns3, List, Loader2, Search, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { APPLICATION_STATUS_LABELS, APPLICATION_STATUSES } from "@/lib/applications/constants";
import { DESTINATION_COUNTRIES, VISA_TYPE_LABELS, VISA_TYPES } from "@/lib/leads/constants";

const ALL = "__all__";
type Option = { value: string; label: string };

export function ApplicationFilters({ branches, counsellors, canFilterByCounsellor, view }: { branches: Option[]; counsellors: Option[]; canFilterByCounsellor: boolean; view: "list" | "board" }) {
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
      <SelectTrigger className={`h-9! ${width}`} aria-label={label}>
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

  const filterKeys = [...params.keys()].filter((k) => k !== "view");

  return (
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
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search student, APP- number, university…" className="h-9 pl-8" aria-label="Search applications" />
      </form>
      {view === "list" ? select("status", "Status", APPLICATION_STATUSES.map((s) => ({ value: s, label: APPLICATION_STATUS_LABELS[s] })), "w-44") : null}
      {select("country", "Country", DESTINATION_COUNTRIES.map((c) => ({ value: c, label: c })))}
      {select("visaType", "Visa", VISA_TYPES.map((v) => ({ value: v, label: VISA_TYPE_LABELS[v] })))}
      {branches.length > 1 ? select("branchId", "Branch", branches) : null}
      {canFilterByCounsellor ? select("assignee", "Counsellor", [{ value: "me", label: "Me" }, { value: "unassigned", label: "Unassigned" }, ...counsellors]) : null}
      {filterKeys.length ? (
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
      <div className="ml-auto flex rounded-md border p-0.5" role="group" aria-label="View">
        <Button size="sm" variant={view === "list" ? "secondary" : "ghost"} aria-pressed={view === "list"} onClick={() => update({ view: null })}>
          <List /> List
        </Button>
        <Button size="sm" variant={view === "board" ? "secondary" : "ghost"} aria-pressed={view === "board"} onClick={() => update({ view: "board", status: null })}>
          <Columns3 /> Board
        </Button>
      </div>
    </div>
  );
}
