import type { Metadata } from "next";
import { FormAlert } from "@/components/shared/form-alert";
import { FinanceSettingsForm, ServicesManager } from "@/features/finance/components/finance-settings";
import { requirePagePermission, requireTenant } from "@/lib/tenant";
import { getFinanceSetup } from "@/server/services/finance-settings.service";
import { withTenant } from "@/server/db/scoped";

export const metadata: Metadata = { title: "Finance settings" };

export default async function FinanceSettingsPage({ params }: PageProps<"/[agencySlug]/settings/finance">) {
  const { agencySlug } = await params;
  const ctx = await requireTenant(agencySlug);
  // Layouts and pages render concurrently: the page must guard itself too.
  requirePagePermission(ctx, "agency:settings");
  const { settings, agency, services, plan } = await getFinanceSetup(ctx);
  const confirmedBy = settings ? await withTenant(ctx.agencyId, (tx) => tx.user.findUnique({ where: { id: settings.taxSetupConfirmedByUserId }, select: { name: true } })) : null;
  return (
    <div className="grid gap-6">
      <div>
        <h2 className="font-semibold">Finance</h2>
        <p className="text-sm text-muted-foreground">How your invoices are taxed, numbered and printed. Review these with your accountant.</p>
      </div>
      {!plan.features.invoicesAndInstalments ? <FormAlert tone="info">Invoices are part of the Growth and Pro plans. You can prepare these settings now.</FormAlert> : null}
      <FinanceSettingsForm
        agencySlug={ctx.agencySlug}
        gstin={agency.gstin}
        settings={
          settings
            ? {
                taxMode: settings.taxMode,
                documentTitle: settings.documentTitle,
                invoicePrefix: settings.invoicePrefix,
                receiptPrefix: settings.receiptPrefix,
                refundPrefix: settings.refundPrefix,
                paymentTermsDays: settings.paymentTermsDays,
                bankDetails: settings.bankDetails ?? "",
                upiId: settings.upiId ?? "",
                footerNote: settings.footerNote ?? "",
                confirmedAt: settings.taxSetupConfirmedAt.toISOString(),
                confirmedBy: confirmedBy?.name ?? null,
              }
            : null
        }
      />
      <ServicesManager
        agencySlug={ctx.agencySlug}
        services={services.map((s) => ({ id: s.id, name: s.name, sacCode: s.sacCode, gstRate: s.gstRate.toString(), defaultPrice: s.defaultPrice?.toString() ?? null, isActive: s.isActive }))}
      />
    </div>
  );
}
