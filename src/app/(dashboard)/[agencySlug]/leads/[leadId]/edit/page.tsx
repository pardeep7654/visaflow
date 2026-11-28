import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { PageHeader } from "@/components/shared/page-header";
import { LeadForm } from "@/features/leads/components/lead-form";
import { AppError } from "@/lib/errors";
import { can, requirePagePermission, requireTenant } from "@/lib/tenant";
import { leadIdSchema } from "@/lib/validations/leads";
import { getLeadDetail, getLeadFormOptions } from "@/server/services/lead.service";

export const metadata: Metadata = { title: "Edit lead" };

export default async function EditLeadPage({ params }: PageProps<"/[agencySlug]/leads/[leadId]/edit">) {
  const { agencySlug, leadId } = await params;
  const ctx = await requireTenant(agencySlug);
  requirePagePermission(ctx, "leads:update");
  if (!leadIdSchema.safeParse(leadId).success) notFound();
  const { lead } = await getLeadDetail(ctx, leadId).catch((e: unknown) => {
    if (e instanceof AppError && e.code === "NOT_FOUND") notFound();
    throw e;
  });
  if (lead.status === "CONVERTED" || lead.archivedAt) notFound();
  const options = await getLeadFormOptions(ctx);

  return (
    <div className="grid gap-6">
      <Link href={`/${ctx.agencySlug}/leads/${lead.id}`} className="flex w-fit items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" /> {lead.fullName}
      </Link>
      <PageHeader title="Edit lead" description="Status, branch and counsellor are changed from the lead page." />
      <div className="rounded-xl border bg-card p-5 shadow-xs sm:p-6">
        <LeadForm
          agencySlug={ctx.agencySlug}
          leadId={lead.id}
          options={{ ...options, canAssign: can(ctx, "leads:assign"), canChooseBranch: false }}
          defaults={{
            fullName: lead.fullName,
            email: lead.email ?? "",
            phone: lead.phone,
            phoneCountry: lead.phoneCountry,
            altPhone: lead.altPhone ?? "",
            city: lead.city ?? "",
            state: lead.state ?? "",
            countryOfInterest: lead.countryOfInterest ?? "",
            preferredDestination: lead.preferredDestination ?? "",
            visaType: lead.visaType ?? "",
            interestedCourse: lead.interestedCourse ?? "",
            educationLevel: lead.educationLevel ?? "",
            sourceId: lead.sourceId ?? "",
            priority: lead.priority,
            budget: lead.budget ? String(lead.budget) : "",
            intake: lead.intake ?? "",
            acknowledgeDuplicates: false,
          }}
        />
      </div>
    </div>
  );
}
