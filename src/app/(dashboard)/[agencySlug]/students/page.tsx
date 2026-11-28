import type { Metadata } from "next";
import Link from "next/link";
import { GraduationCap } from "lucide-react";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { StudentStatusBadge } from "@/components/shared/badges";
import { EmptyState, PageHeader } from "@/components/shared/page-header";
import { Pagination } from "@/components/shared/pagination";
import { StudentFilters } from "@/features/students/components/student-filters";
import { PAGE_SIZE, VISA_TYPE_LABELS } from "@/lib/leads/constants";
import { can, requirePagePermission, requireTenant } from "@/lib/tenant";
import { studentFiltersSchema } from "@/lib/validations/leads";
import { getLeadFormOptions } from "@/server/services/lead.service";
import { getActiveClientUsage, listStudents } from "@/server/services/student.service";

export const metadata: Metadata = { title: "Students" };

export default async function StudentsPage({ params, searchParams }: PageProps<"/[agencySlug]/students">) {
  const { agencySlug } = await params;
  const ctx = await requireTenant(agencySlug);
  requirePagePermission(ctx, "students:read");
  const raw = Object.fromEntries(Object.entries(await searchParams).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v])) as Record<string, string | undefined>;
  const filters = studentFiltersSchema.parse(raw);
  const readAll = can(ctx, "students:read_all");
  const [{ rows, total, page, pageCount }, usage, options] = await Promise.all([
    listStudents(ctx, filters),
    getActiveClientUsage(ctx),
    can(ctx, "leads:read") ? getLeadFormOptions(ctx) : Promise.resolve({ branches: [], counsellors: [], sources: [] }),
  ]);

  return (
    <div className="grid gap-6">
      <PageHeader
        title="Students"
        description={
          usage.limit !== null
            ? `${usage.active} of ${usage.limit} active clients on your ${usage.planName} plan.`
            : `${usage.active} active client${usage.active === 1 ? "" : "s"} · unlimited on your ${usage.planName} plan.`
        }
      />
      <StudentFilters
        branches={options.branches.map((b) => ({ value: b.id, label: b.name }))}
        counsellors={options.counsellors.map((c) => ({ value: c.id, label: c.name }))}
        canFilterByCounsellor={readAll}
      />
      {rows.length === 0 ? (
        Object.keys(raw).length ? (
          <EmptyState icon={GraduationCap} title="No students match these filters" />
        ) : (
          <EmptyState icon={GraduationCap} title="No students yet" description="Students are created by converting an Interested lead." />
        )
      ) : (
        <div className="grid gap-3">
          <div className="overflow-hidden rounded-xl border bg-card shadow-xs">
            <Table>
              <TableHeader>
                <TableRow className="bg-muted/40 hover:bg-muted/40">
                  <TableHead className="pl-4">Student</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="hidden md:table-cell">Destination</TableHead>
                  <TableHead className="hidden md:table-cell">Counsellor</TableHead>
                  <TableHead className="hidden lg:table-cell pr-4">Intake</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((s) => (
                  <TableRow key={s.id}>
                    <TableCell className="pl-4">
                      <Link href={`/${ctx.agencySlug}/students/${s.id}`} className="font-medium hover:text-primary hover:underline">
                        {s.fullName}
                      </Link>
                      <p className="text-xs text-muted-foreground">
                        {s.referenceNo} · {s.phone}
                      </p>
                    </TableCell>
                    <TableCell>
                      <StudentStatusBadge status={s.status} />
                    </TableCell>
                    <TableCell className="hidden md:table-cell text-sm">
                      {s.preferredCountries.join(", ") || "—"}
                      {s.visaType ? <p className="text-xs text-muted-foreground">{VISA_TYPE_LABELS[s.visaType]}</p> : null}
                    </TableCell>
                    <TableCell className="hidden md:table-cell text-sm">
                      {s.assignee?.user.name ?? <span className="text-muted-foreground">Unassigned</span>}
                      <p className="text-xs text-muted-foreground">{s.branch.name}</p>
                    </TableCell>
                    <TableCell className="hidden lg:table-cell pr-4 text-sm">{s.intake ?? "—"}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <Pagination basePath={`/${ctx.agencySlug}/students`} query={raw} page={page} pageCount={pageCount} total={total} pageSize={PAGE_SIZE} />
        </div>
      )}
    </div>
  );
}
