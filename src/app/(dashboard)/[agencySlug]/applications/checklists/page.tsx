import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { PageHeader } from "@/components/shared/page-header";
import { ChecklistsManager } from "@/features/applications/components/checklists-manager";
import { requirePagePermission, requireTenant } from "@/lib/tenant";
import { listChecklists } from "@/server/services/catalogue.service";

export const metadata: Metadata = { title: "Document checklists" };

export default async function ChecklistsPage({ params }: PageProps<"/[agencySlug]/applications/checklists">) {
  const { agencySlug } = await params;
  const ctx = await requireTenant(agencySlug);
  requirePagePermission(ctx, "catalogue:manage");
  const templates = await listChecklists(ctx);
  return (
    <div className="grid gap-6">
      <Link href={`/${ctx.agencySlug}/applications`} className="flex w-fit items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" /> Applications
      </Link>
      <PageHeader
        title="Document checklists"
        description="What to collect for each destination and visa type. Requirements change — review your checklists against current embassy and university guidance."
      />
      <ChecklistsManager agencySlug={ctx.agencySlug} templates={templates} />
    </div>
  );
}
