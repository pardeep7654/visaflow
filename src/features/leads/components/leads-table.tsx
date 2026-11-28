import Link from "next/link";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { LeadStatusBadge, PriorityLabel } from "@/components/shared/badges";
import { requestNow } from "@/lib/time";
import { cn } from "@/lib/utils";
import type { LeadListRow } from "@/server/services/lead.service";

const dateFmt = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" });
const dateTimeFmt = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });

export function LeadsTable({ agencySlug, rows }: { agencySlug: string; rows: LeadListRow[] }) {
  const now = requestNow();
  return (
    <div className="overflow-hidden rounded-xl border bg-card shadow-xs">
      <Table>
        <TableHeader>
          <TableRow className="bg-muted/40 hover:bg-muted/40">
            <TableHead className="pl-4">Lead</TableHead>
            <TableHead>Status</TableHead>
            <TableHead className="hidden md:table-cell">Interest</TableHead>
            <TableHead className="hidden lg:table-cell">Source</TableHead>
            <TableHead className="hidden md:table-cell">Counsellor</TableHead>
            <TableHead className="hidden sm:table-cell">Next follow-up</TableHead>
            <TableHead className="hidden xl:table-cell pr-4">Created</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((l) => {
            const overdue = l.nextFollowUpAt && l.nextFollowUpAt.getTime() < now;
            return (
              <TableRow key={l.id} className={cn(l.archivedAt && "opacity-60")}>
                <TableCell className="pl-4">
                  <Link href={`/${agencySlug}/leads/${l.id}`} className="font-medium text-foreground hover:text-primary hover:underline">
                    {l.fullName}
                  </Link>
                  <p className="text-xs text-muted-foreground">
                    {l.phone}
                    {l.email ? ` · ${l.email}` : ""}
                  </p>
                </TableCell>
                <TableCell>
                  <div className="grid gap-1">
                    <LeadStatusBadge status={l.status} />
                    <PriorityLabel priority={l.priority} />
                  </div>
                </TableCell>
                <TableCell className="hidden md:table-cell">
                  <p className="text-sm">{l.countryOfInterest ?? "—"}</p>
                  <p className="max-w-48 truncate text-xs text-muted-foreground">{[l.interestedCourse, l.intake].filter(Boolean).join(" · ")}</p>
                </TableCell>
                <TableCell className="hidden lg:table-cell text-sm">{l.source?.name ?? "—"}</TableCell>
                <TableCell className="hidden md:table-cell text-sm">
                  {l.assignee?.user.name ?? <span className="text-muted-foreground">Unassigned</span>}
                  <p className="text-xs text-muted-foreground">{l.branch.name}</p>
                </TableCell>
                <TableCell className={cn("hidden sm:table-cell text-sm", overdue && "font-medium text-destructive")}>
                  {l.nextFollowUpAt ? `${overdue ? "Overdue · " : ""}${dateTimeFmt.format(l.nextFollowUpAt)}` : "—"}
                </TableCell>
                <TableCell className="hidden xl:table-cell pr-4 text-sm text-muted-foreground">{dateFmt.format(l.createdAt)}</TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );
}
