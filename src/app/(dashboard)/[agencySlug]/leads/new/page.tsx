import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { PageHeader } from "@/components/shared/page-header";
import { LeadForm } from "@/features/leads/components/lead-form";
import { can, requirePagePermission, requireTenant } from "@/lib/tenant";
import { getLeadFormOptions } from "@/server/services/lead.service";

export const metadata: Metadata = { title: "New lead" };

export default async function NewLeadPage({ params }: PageProps<"/[agencySlug]/leads/new">) {
  const { agencySlug } = await params;
  const ctx = await requireTenant(agencySlug);
  requirePagePermission(ctx, "leads:create");
  const options = await getLeadFormOptions(ctx);

  return (
    <div className="grid gap-6">
      <Link href={`/${ctx.agencySlug}/leads`} className="flex w-fit items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" /> Leads
      </Link>
      <PageHeader title="New lead" description="Record an enquiry. You'll be warned about possible duplicates before saving." />
      <div className="rounded-xl border bg-card p-5 shadow-xs sm:p-6">
        <LeadForm
          agencySlug={ctx.agencySlug}
          options={{ ...options, canAssign: can(ctx, "leads:assign"), canChooseBranch: ctx.branchScope.all }}
        />
      </div>
    </div>
  );
}
