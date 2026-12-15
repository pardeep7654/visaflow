import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { PageHeader } from "@/components/shared/page-header";
import { InvoiceEditor } from "@/features/finance/components/invoice-editor";
import { loadInvoiceEditorOptions } from "@/features/finance/editor-options";
import { AppError } from "@/lib/errors";
import { requirePagePermission, requireTenant } from "@/lib/tenant";
import { getInvoiceDetail } from "@/server/services/invoice.service";
import { z } from "zod";

export const metadata: Metadata = { title: "Edit invoice" };

export default async function EditInvoicePage({ params }: PageProps<"/[agencySlug]/finance/invoices/[invoiceId]/edit">) {
  const { agencySlug, invoiceId } = await params;
  const ctx = await requireTenant(agencySlug);
  requirePagePermission(ctx, "payments:manage");
  if (!z.uuid().safeParse(invoiceId).success) notFound();
  const inv = await getInvoiceDetail(ctx, invoiceId).catch((e: unknown) => {
    if (e instanceof AppError && e.code === "NOT_FOUND") notFound();
    throw e;
  });
  if (inv.status !== "DRAFT") notFound();
  const options = await loadInvoiceEditorOptions(ctx, inv.studentId);
  if (!options?.setup.settings) notFound();
  return (
    <div className="grid max-w-4xl gap-6">
      <Link href={`/${ctx.agencySlug}/finance/invoices/${inv.id}`} className="flex w-fit items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" /> Draft invoice
      </Link>
      <PageHeader title="Edit draft invoice" description={`For ${options.student.name}.`} />
      <div className="rounded-xl border bg-card p-5 shadow-xs sm:p-6">
        <InvoiceEditor
          agencySlug={ctx.agencySlug}
          student={options.student}
          applicationId={inv.applicationId}
          applications={options.applications}
          taxMode={options.setup.settings.taxMode}
          agencyState={options.setup.agency.state}
          services={options.services}
          invoiceId={inv.id}
          version={inv.version}
          defaults={{
            placeOfSupply: inv.placeOfSupply ?? options.setup.agency.state,
            notes: inv.notes ?? "",
            applicationId: inv.applicationId,
            lines: inv.items.map((i) => ({ serviceId: i.serviceId ?? "", description: i.description, sacCode: i.sacCode ?? "", quantity: String(Number(i.quantity.toString())), unitPrice: i.unitPrice.toString(), gstRate: String(Number(i.gstRate.toString())) })),
            instalments: inv.instalments.map((x) => ({ dueDate: x.dueDate.toISOString().slice(0, 10), amount: x.amount.toString() })),
          }}
        />
      </div>
    </div>
  );
}
