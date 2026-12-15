import { z } from "zod";
import { AppError, ForbiddenError } from "@/lib/errors";
import { resolveTenant } from "@/lib/tenant";
import { renderReceiptPdf } from "@/server/finance/pdf";
import { pdfResponse } from "@/server/finance/pdf-response";
import { getPaymentForReceipt } from "@/server/services/payment.service";

/** Payment receipt PDF (`payments:read`, branch scope). Everyone else gets 404. */
export async function GET(_req: Request, { params }: RouteContext<"/api/agencies/[agencySlug]/receipts/[paymentId]/pdf">) {
  const { agencySlug, paymentId } = await params;
  if (!z.uuid().safeParse(paymentId).success) return new Response("Not found", { status: 404 });
  const tenant = await resolveTenant(agencySlug);
  if (tenant.status !== "ok") return new Response("Not found", { status: 404 });
  try {
    const payment = await getPaymentForReceipt(tenant.ctx, paymentId);
    return pdfResponse(await renderReceiptPdf(payment), payment.receiptNumber);
  } catch (err) {
    if (err instanceof ForbiddenError || (err instanceof AppError && err.code === "NOT_FOUND")) return new Response("Not found", { status: 404 });
    throw err;
  }
}
