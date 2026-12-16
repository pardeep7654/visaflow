/**
 * Approved VisaFlow plan catalogue (source: product brochure, approved 2026-11-25).
 *
 * This module is the single source of truth for prices and limits: the seed
 * upserts it into the `Plan` table, and the app reads limits from the DB rows.
 * All prices are INR and EXCLUDE GST. No payment gateway yet (Phase 8).
 */

export type PlanCodeValue = "STARTER" | "GROWTH" | "PRO";

export type PlanFeatures = {
  leads: boolean;
  clientProfiles: boolean;
  documents: boolean;
  caseTracking: boolean;
  reminders: boolean;
  whatsappTemplates: boolean;
  smsTemplates: boolean;
  invoicesAndInstalments: boolean;
  multipleBranches: boolean;
  advancedReports: boolean;
  dedicatedAccountManager: boolean;
  /** AI assistant (Phase 7): summaries, drafts, priority suggestions, document extraction. */
  aiAssistant: boolean;
  /** Monthly AI allowance in tokens (input + output) per agency; 0 = none. */
  aiMonthlyTokens: number;
  support: "email" | "phone_whatsapp" | "dedicated";
};

export type PlanDefinition = {
  code: PlanCodeValue;
  name: string;
  description: string;
  monthlyPrice: string;
  yearlyPrice: string;
  maxStaff: number;
  maxBranches: number;
  /** null = unlimited */
  maxActiveClients: number | null;
  maxStorageMb: number;
  features: PlanFeatures;
  sortOrder: number;
};

/** Platform-wide commercial rules. */
export const BILLING_RULES = {
  currency: "INR",
  /** Yearly price = monthly × (12 − free months). */
  yearlyFreeMonths: 2,
  extraUserMonthlyPrice: "399.00",
  /** One-time setup & Excel data migration; waived on yearly plans. */
  setupFee: "4999.00",
  setupFeeWaivedOnYearly: true,
  /** WhatsApp/SMS message credits are billed at actual usage. */
  messageCreditsBilledAtActuals: true,
  /** Prices exclude GST; GST is added on invoices (rate applied at billing time, Phase 8). */
  pricesExcludeGst: true,
  gstRatePercent: 18,
  trialDays: 14,
} as const;

function yearly(monthly: number): string {
  return (monthly * (12 - BILLING_RULES.yearlyFreeMonths)).toFixed(2);
}

const BASE_FEATURES: PlanFeatures = {
  leads: true,
  clientProfiles: true,
  documents: true,
  caseTracking: true,
  reminders: true,
  whatsappTemplates: false,
  smsTemplates: false,
  invoicesAndInstalments: false,
  multipleBranches: false,
  advancedReports: false,
  dedicatedAccountManager: false,
  aiAssistant: false,
  aiMonthlyTokens: 0,
  support: "email",
};

export const PLAN_CATALOGUE: readonly PlanDefinition[] = [
  {
    code: "STARTER",
    name: "Starter",
    description: "For solo consultants & small offices",
    monthlyPrice: "1499.00",
    yearlyPrice: yearly(1499),
    maxStaff: 2,
    maxBranches: 1,
    maxActiveClients: 500,
    maxStorageMb: 5 * 1024,
    features: BASE_FEATURES,
    sortOrder: 1,
  },
  {
    code: "GROWTH",
    name: "Growth",
    description: "Most popular — growing teams",
    monthlyPrice: "3499.00",
    yearlyPrice: yearly(3499),
    maxStaff: 6,
    maxBranches: 1,
    maxActiveClients: null,
    maxStorageMb: 25 * 1024,
    features: {
      ...BASE_FEATURES,
      whatsappTemplates: true,
      smsTemplates: true,
      invoicesAndInstalments: true,
      aiAssistant: true,
      aiMonthlyTokens: 1_000_000,
      support: "phone_whatsapp",
    },
    sortOrder: 2,
  },
  {
    code: "PRO",
    name: "Pro",
    description: "Multi-branch firms",
    monthlyPrice: "6999.00",
    yearlyPrice: yearly(6999),
    maxStaff: 15,
    // "Multiple branches": a generous cap so limits stay enforceable; adjustable here.
    maxBranches: 10,
    maxActiveClients: null,
    maxStorageMb: 100 * 1024,
    features: {
      ...BASE_FEATURES,
      whatsappTemplates: true,
      smsTemplates: true,
      invoicesAndInstalments: true,
      multipleBranches: true,
      advancedReports: true,
      dedicatedAccountManager: true,
      aiAssistant: true,
      aiMonthlyTokens: 3_000_000,
      support: "dedicated",
    },
    sortOrder: 3,
  },
];

/** Seats available to an agency = plan seats + purchased extra seats. */
export function seatLimit(plan: { maxStaff: number }, subscription: { extraSeats: number }): number {
  return plan.maxStaff + Math.max(0, subscription.extraSeats);
}
