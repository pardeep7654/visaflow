import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { PageHeader } from "@/components/shared/page-header";
import { UniversitiesManager } from "@/features/applications/components/catalogue-manager";
import { requirePagePermission, requireTenant } from "@/lib/tenant";
import { listUniversities } from "@/server/services/catalogue.service";

export const metadata: Metadata = { title: "Universities & courses" };

export default async function CataloguePage({ params }: PageProps<"/[agencySlug]/applications/catalogue">) {
  const { agencySlug } = await params;
  const ctx = await requireTenant(agencySlug);
  requirePagePermission(ctx, "catalogue:manage");
  const universities = await listUniversities(ctx, { includeInactive: true });
  return (
    <div className="grid gap-6">
      <Link href={`/${ctx.agencySlug}/applications`} className="flex w-fit items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" /> Applications
      </Link>
      <PageHeader title="Universities & courses" description="Your agency's catalogue. Deactivated entries stay on existing applications but can't be chosen for new ones." />
      <UniversitiesManager
        agencySlug={ctx.agencySlug}
        universities={universities.map((u) => ({
          id: u.id,
          name: u.name,
          country: u.country,
          city: u.city,
          website: u.website,
          notes: u.notes,
          isActive: u.isActive,
          applicationCount: u._count.applications,
          courses: u.courses.map((c) => ({ ...c, tuitionFee: c.tuitionFee?.toString() ?? null })),
        }))}
      />
    </div>
  );
}
