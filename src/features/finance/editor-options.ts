import "server-only";
import { AppError } from "@/lib/errors";
import type { TenantContext } from "@/server/services/tenant-resolver";
import { getFinanceSetup } from "@/server/services/finance-settings.service";
import { getStudentDetail } from "@/server/services/student.service";
import { listStudentApplications } from "@/server/services/application.service";

/** Everything the invoice editor needs, or null when the student isn't visible. */
export async function loadInvoiceEditorOptions(ctx: TenantContext, studentId: string) {
  const detail = await getStudentDetail(ctx, studentId).catch((e: unknown) => {
    if (e instanceof AppError && e.code === "NOT_FOUND") return null;
    throw e;
  });
  if (!detail) return null;
  const setup = await getFinanceSetup(ctx);
  const applications = await listStudentApplications(ctx, studentId);
  return {
    student: { id: detail.student.id, name: detail.student.fullName, state: detail.student.state },
    applications: applications.map((a) => ({ id: a.id, referenceNo: a.referenceNo })),
    setup,
    services: setup.services.filter((s) => s.isActive).map((s) => ({ id: s.id, name: s.name, sacCode: s.sacCode, gstRate: s.gstRate.toString(), defaultPrice: s.defaultPrice?.toString() ?? null })),
  };
}
