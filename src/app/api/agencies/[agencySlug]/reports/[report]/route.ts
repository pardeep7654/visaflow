import { AppError, ForbiddenError } from "@/lib/errors";
import { EXPENSE_CATEGORY_LABELS } from "@/lib/finance/constants";
import { fromPaise } from "@/lib/finance/money";
import { resolveTenant } from "@/lib/tenant";
import { reportFiltersSchema } from "@/lib/validations/finance";
import { withTenant } from "@/server/db/scoped";
import { assertPlanFeature } from "@/server/services/plan-limits.service";
import { getCollectionsReport, getExpenseReport, getGstSummary, getLeadSourceReport, toCsv } from "@/server/services/report.service";

/**
 * CSV export of a report (Pro plan, `reports:view`; financial reports also
 * need `payments:read`). Same scoped queries as the Reports page.
 */
export async function GET(req: Request, { params }: RouteContext<"/api/agencies/[agencySlug]/reports/[report]">) {
  const { agencySlug, report } = await params;
  const tenant = await resolveTenant(agencySlug);
  if (tenant.status !== "ok") return new Response("Not found", { status: 404 });
  const ctx = tenant.ctx;
  const f = reportFiltersSchema.parse(Object.fromEntries(new URL(req.url).searchParams));
  const now = new Date();
  try {
    if (!ctx.permissions.has("reports:view")) throw new ForbiddenError();
    await withTenant(ctx.agencyId, (tx) => assertPlanFeature(tx, ctx.agencyId, "advancedReports"));
    let header: string[];
    let rows: (string | number)[][];
    let period: { from: string; to: string };
    if (report === "lead-sources") {
      const r = await getLeadSourceReport(ctx, f, now);
      [header, rows, period] = [["Source", "Leads", "Converted", "Conversion rate %"], r.rows.map((x) => [x.source, x.leads, x.converted, x.rate]), r.period];
    } else if (report === "collections") {
      const r = await getCollectionsReport(ctx, f, now);
      [header, rows, period] = [["Month", "Received", "Refunded", "Net"], r.months.map((m) => [m.month, fromPaise(m.received), fromPaise(m.refunded), fromPaise(m.net)]), r.period];
    } else if (report === "gst") {
      const r = await getGstSummary(ctx, f, now);
      [header, rows, period] = [["Rate", "Taxable value", "CGST", "SGST", "IGST"], r.rows.map((x) => [x.rate, fromPaise(x.taxable), fromPaise(x.cgst), fromPaise(x.sgst), fromPaise(x.igst)]), r.period];
    } else if (report === "expenses") {
      const r = await getExpenseReport(ctx, f, now);
      [header, rows, period] = [["Category", "Amount"], r.rows.map((x) => [EXPENSE_CATEGORY_LABELS[x.category], fromPaise(x.amount)]), r.period];
    } else {
      return new Response("Not found", { status: 404 });
    }
    return new Response(`﻿${toCsv(header, rows)}`, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${report}_${period.from}_${period.to}.csv"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (err) {
    if (err instanceof ForbiddenError || (err instanceof AppError && (err.code === "NOT_FOUND" || err.code === "PLAN_FEATURE"))) return new Response("Not found", { status: 404 });
    throw err;
  }
}
