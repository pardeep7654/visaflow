import type { Metadata } from "next";
import Link from "next/link";
import { FileStack } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DocumentStatusBadge } from "@/components/shared/badges";
import { LinkTabs } from "@/components/shared/link-tabs";
import { EmptyState, PageHeader } from "@/components/shared/page-header";
import { Pagination } from "@/components/shared/pagination";
import { DocumentList } from "@/features/documents/components/document-list";
import { toDocumentItem } from "@/features/documents/serialize";
import { APPLICATION_STATUS_LABELS, DOCUMENT_TYPE_LABELS, EXPIRY_WINDOWS } from "@/lib/applications/constants";
import { PAGE_SIZE } from "@/lib/leads/constants";
import { can, requirePagePermission, requireTenant } from "@/lib/tenant";
import { requestNow } from "@/lib/time";
import { documentFiltersSchema } from "@/lib/validations/applications";
import { getDocumentStats, getStorageUsage, listDocumentsHub, listMissingChecklistItems } from "@/server/services/document.service";

export const metadata: Metadata = { title: "Documents" };

const gb = (bytes: number) => (bytes / 1024 ** 3).toFixed(bytes >= 1024 ** 3 ? 1 : 2);

export default async function DocumentsPage({ params, searchParams }: PageProps<"/[agencySlug]/documents">) {
  const { agencySlug } = await params;
  const ctx = await requireTenant(agencySlug);
  requirePagePermission(ctx, "documents:read");
  const raw = Object.fromEntries(Object.entries(await searchParams).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v])) as Record<string, string | undefined>;
  const filters = documentFiltersSchema.parse(raw);
  const tab = filters.tab ?? "review";
  const now = new Date(requestNow());
  const [stats, usage] = [await getDocumentStats(ctx, now), await getStorageUsage(ctx)];
  const base = `/${ctx.agencySlug}/documents`;
  const perms = { upload: can(ctx, "documents:upload"), verify: can(ctx, "documents:verify"), delete: can(ctx, "documents:delete"), pii: can(ctx, "students:pii") };
  const canSeeMissing = can(ctx, "applications:read");
  const days = filters.days ?? 30;

  const emptyText: Record<typeof tab, string> = {
    review: "Nothing is waiting for verification.",
    rejected: "No rejected documents.",
    expiring: `No documents expire in the next ${days} days.`,
    missing: "No required documents are missing on open applications.",
    all: "No documents yet. Upload them from a student's profile or an application checklist.",
  };

  return (
    <div className="grid gap-6">
      <PageHeader
        title="Documents"
        description={
          <>
            Verification queue, rejected and expiring documents across the students you can access.{" "}
            {usage.limitBytes ? `Storage: ${gb(usage.usedBytes)} of ${gb(usage.limitBytes)} GB used.` : null}
          </>
        }
      />
      <LinkTabs
        active={tab}
        tabs={[
          { key: "review", label: "Awaiting verification", href: base, count: stats?.awaitingReview },
          { key: "rejected", label: "Rejected", href: `${base}?tab=rejected`, count: stats?.rejected },
          { key: "expiring", label: "Expiring soon", href: `${base}?tab=expiring`, count: stats?.expiringSoon },
          ...(canSeeMissing ? [{ key: "missing", label: "Missing on applications", href: `${base}?tab=missing` }] : []),
          { key: "all", label: "All documents", href: `${base}?tab=all` },
        ]}
      />
      {tab === "expiring" ? (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="text-muted-foreground">Expiring within</span>
          {EXPIRY_WINDOWS.map((d) => (
            <Button key={d} asChild size="xs" variant={d === days ? "default" : "outline"}>
              <Link href={`${base}?tab=expiring&days=${d}`}>{d} days</Link>
            </Button>
          ))}
          <span className="text-xs text-muted-foreground">(includes already-expired documents)</span>
        </div>
      ) : null}

      {tab === "missing" && canSeeMissing ? (
        await (async () => {
          const { rows, total, page, pageCount } = await listMissingChecklistItems(ctx, filters);
          if (!rows.length) return <EmptyState icon={FileStack} title={emptyText.missing} />;
          return (
            <div className="grid gap-3">
              <ul className="divide-y rounded-xl border bg-card shadow-xs">
                {rows.map((r) => (
                  <li key={r.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                    <div className="min-w-0 flex-1">
                      <p className="font-medium">
                        {r.label} <span className="text-xs font-normal text-muted-foreground">· {DOCUMENT_TYPE_LABELS[r.documentType]}</span>
                      </p>
                      <p className="text-xs text-muted-foreground">
                        <Link href={`/${ctx.agencySlug}/students/${r.application.student.id}`} className="text-primary hover:underline">
                          {r.application.student.fullName}
                        </Link>{" "}
                        · {r.application.referenceNo} ({r.application.country}, {APPLICATION_STATUS_LABELS[r.application.status]})
                      </p>
                    </div>
                    <DocumentStatusBadge status={r.document?.status === "REJECTED" ? "REJECTED" : "MISSING"} />
                    <Button asChild size="sm" variant="outline">
                      <Link href={`/${ctx.agencySlug}/applications/${r.application.id}?tab=checklist`}>Open checklist</Link>
                    </Button>
                  </li>
                ))}
              </ul>
              <Pagination basePath={base} query={raw} page={page} pageCount={pageCount} total={total} pageSize={PAGE_SIZE} />
            </div>
          );
        })()
      ) : (
        await (async () => {
          const { rows, total, page, pageCount } = await listDocumentsHub(ctx, filters, now);
          if (!rows.length) return <EmptyState icon={FileStack} title={emptyText[tab]} />;
          return (
            <div className="grid gap-3">
              <DocumentList agencySlug={ctx.agencySlug} now={now.toISOString()} perms={perms} showStudent documents={rows.map(toDocumentItem)} />
              <Pagination basePath={base} query={raw} page={page} pageCount={pageCount} total={total} pageSize={PAGE_SIZE} />
            </div>
          );
        })()
      )}
      {!perms.pii ? <p className="text-xs text-muted-foreground">Passport scans are hidden because your role doesn&apos;t include passport access.</p> : null}
    </div>
  );
}
