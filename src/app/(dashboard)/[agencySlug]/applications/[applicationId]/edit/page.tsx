import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { PageHeader } from "@/components/shared/page-header";
import { ApplicationForm } from "@/features/applications/components/application-form";
import { AppError } from "@/lib/errors";
import { requirePagePermission, requireTenant } from "@/lib/tenant";
import { getApplicationDetail } from "@/server/services/application.service";
import { listUniversities } from "@/server/services/catalogue.service";
import { z } from "zod";

export const metadata: Metadata = { title: "Edit application" };

export default async function EditApplicationPage({ params }: PageProps<"/[agencySlug]/applications/[applicationId]/edit">) {
  const { agencySlug, applicationId } = await params;
  const ctx = await requireTenant(agencySlug);
  requirePagePermission(ctx, "applications:manage");
  if (!z.uuid().safeParse(applicationId).success) notFound();
  const { application: a } = await getApplicationDetail(ctx, applicationId).catch((e: unknown) => {
    if (e instanceof AppError && e.code === "NOT_FOUND") notFound();
    throw e;
  });
  if (a.status === "CLOSED") notFound();
  // Active catalogue, plus the application's current (possibly inactive) choice.
  const universities = (await listUniversities(ctx, { includeInactive: true }))
    .filter((u) => u.isActive || u.id === a.universityId)
    .map((u) => ({ id: u.id, name: u.name, country: u.country, courses: u.courses.filter((c) => c.isActive || c.id === a.courseId).map((c) => ({ id: c.id, name: c.name, intakeMonths: c.intakeMonths })) }));

  return (
    <div className="grid max-w-3xl gap-6">
      <Link href={`/${ctx.agencySlug}/applications/${a.id}`} className="flex w-fit items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" /> {a.referenceNo}
      </Link>
      <PageHeader title="Edit application" description={`${a.student.fullName} · ${a.referenceNo}`} />
      <div className="rounded-xl border bg-card p-5 shadow-xs sm:p-6">
        <ApplicationForm
          agencySlug={ctx.agencySlug}
          studentId={a.studentId}
          applicationId={a.id}
          universities={universities}
          defaults={{ visaType: a.visaType, country: a.country as never, universityId: a.universityId ?? "", courseId: a.courseId ?? "", intake: a.intake ?? "", externalRef: a.externalRef ?? "", deadline: a.deadline ? a.deadline.toISOString().slice(0, 10) : "" }}
        />
      </div>
    </div>
  );
}
