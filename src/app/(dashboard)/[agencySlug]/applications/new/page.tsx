import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { PageHeader } from "@/components/shared/page-header";
import { ApplicationForm } from "@/features/applications/components/application-form";
import { AppError } from "@/lib/errors";
import { DESTINATION_COUNTRIES } from "@/lib/leads/constants";
import { can, requirePagePermission, requireTenant } from "@/lib/tenant";
import { getApplicationFormOptions } from "@/server/services/application.service";
import { z } from "zod";

export const metadata: Metadata = { title: "New application" };

export default async function NewApplicationPage({ params, searchParams }: PageProps<"/[agencySlug]/applications/new">) {
  const { agencySlug } = await params;
  const { studentId } = await searchParams;
  const ctx = await requireTenant(agencySlug);
  requirePagePermission(ctx, "applications:manage");
  const id = z.uuid().safeParse(Array.isArray(studentId) ? studentId[0] : studentId);
  if (!id.success) notFound();

  const options = await getApplicationFormOptions(ctx, id.data).catch((e: unknown) => {
    if (e instanceof AppError && e.code === "NOT_FOUND") notFound();
    throw e;
  });
  const preferred = options.student.preferredCountries.find((c) => (DESTINATION_COUNTRIES as readonly string[]).includes(c));

  return (
    <div className="grid max-w-3xl gap-6">
      <Link href={`/${ctx.agencySlug}/students/${options.student.id}?tab=applications`} className="flex w-fit items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" /> {options.student.fullName}
      </Link>
      <PageHeader title="New application" description={`For ${options.student.fullName} (${options.student.referenceNo}). The document checklist is copied from your template for the destination and visa type.`} />
      <div className="rounded-xl border bg-card p-5 shadow-xs sm:p-6">
        <ApplicationForm
          agencySlug={ctx.agencySlug}
          studentId={options.student.id}
          universities={options.universities}
          assignees={options.assignees}
          canAssign={can(ctx, "leads:assign")}
          defaults={{
            visaType: options.student.visaType ?? "STUDY",
            country: (preferred ?? "Canada") as never,
            intake: options.student.intake ?? "",
          }}
        />
      </div>
    </div>
  );
}
