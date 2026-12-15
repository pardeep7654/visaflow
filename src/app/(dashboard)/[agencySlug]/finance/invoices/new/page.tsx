import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { FormAlert } from "@/components/shared/form-alert";
import { PageHeader } from "@/components/shared/page-header";
import { InvoiceEditor } from "@/features/finance/components/invoice-editor";
import { loadInvoiceEditorOptions } from "@/features/finance/editor-options";
import { can, requirePagePermission, requireTenant } from "@/lib/tenant";
import { z } from "zod";

export const metadata: Metadata = { title: "New invoice" };

export default async function NewInvoicePage({ params, searchParams }: PageProps<"/[agencySlug]/finance/invoices/new">) {
  const { agencySlug } = await params;
  const sp = await searchParams;
  const ctx = await requireTenant(agencySlug);
  requirePagePermission(ctx, "payments:manage");
  const studentId = z.uuid().safeParse(sp.studentId);
  if (!studentId.success) notFound();
  const appId = z.uuid().safeParse(sp.applicationId);
  const options = await loadInvoiceEditorOptions(ctx, studentId.data);
  if (!options) notFound();
  const { setup } = options;

  return (
    <div className="grid max-w-4xl gap-6">
      <Link href={`/${ctx.agencySlug}/students/${options.student.id}?tab=fees`} className="flex w-fit items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" /> {options.student.name}
      </Link>
      <PageHeader title="New invoice" description={`For ${options.student.name}. Saved as a draft — nothing is numbered until you issue it.`} />
      {!setup.plan.features.invoicesAndInstalments ? (
        <FormAlert tone="info">Invoices are part of the Growth and Pro plans.</FormAlert>
      ) : !setup.settings ? (
        <FormAlert tone="info">
          Set up finance first (GST registration status, invoice heading, services){" "}
          {can(ctx, "agency:settings") ? (
            <Link href={`/${ctx.agencySlug}/settings/finance`} className="font-medium underline">
              in Settings → Finance
            </Link>
          ) : (
            "— ask an admin"
          )}
          .
        </FormAlert>
      ) : (
        <div className="rounded-xl border bg-card p-5 shadow-xs sm:p-6">
          <InvoiceEditor
            agencySlug={ctx.agencySlug}
            student={options.student}
            applicationId={appId.success ? appId.data : null}
            applications={options.applications}
            taxMode={setup.settings.taxMode}
            agencyState={setup.agency.state}
            services={options.services}
          />
        </div>
      )}
    </div>
  );
}
