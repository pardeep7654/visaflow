import { z } from "zod";
import { AppError, ForbiddenError } from "@/lib/errors";
import { resolveTenant } from "@/lib/tenant";
import { renderInvoicePdf } from "@/server/finance/pdf";
import { getInvoiceDetail } from "@/server/services/invoice.service";
import { pdfResponse } from "@/server/finance/pdf-response";

/**
 * Invoice PDF for members with `payments:read` in branch scope. Built from the
 * snapshot stored at issue; drafts have no PDF. Everyone else gets 404.
 */
export async function GET(_req: Request, { params }: RouteContext<"/api/agencies/[agencySlug]/invoices/[invoiceId]/pdf">) {
  const { agencySlug, invoiceId } = await params;
  if (!z.uuid().safeParse(invoiceId).success) return new Response("Not found", { status: 404 });
  const tenant = await resolveTenant(agencySlug);
  if (tenant.status !== "ok") return new Response("Not found", { status: 404 });
  try {
    const invoice = await getInvoiceDetail(tenant.ctx, invoiceId);
    if (invoice.status === "DRAFT" || !invoice.number) return new Response("Not found", { status: 404 });
    return pdfResponse(await renderInvoicePdf(invoice), invoice.number);
  } catch (err) {
    if (err instanceof ForbiddenError || (err instanceof AppError && err.code === "NOT_FOUND")) return new Response("Not found", { status: 404 });
    throw err;
  }
}
