-- Align the plan catalogue with the approved brochure.
-- Hand-written to be NON-DESTRUCTIVE (Prisma's generated diff would recreate
-- the enum, failing on existing rows, and drop maxLeadsPerMonth).

-- Rename plan codes in place: existing Plan rows and their Subscriptions keep
-- their identity; only the enum label changes.
ALTER TYPE "PlanCode" RENAME VALUE 'PROFESSIONAL' TO 'GROWTH';
ALTER TYPE "PlanCode" RENAME VALUE 'BUSINESS' TO 'PRO';

-- "Leads per month" becomes "active clients" (brochure: Starter = 500 active
-- clients). Rename keeps any existing values.
ALTER TABLE "Plan" RENAME COLUMN "maxLeadsPerMonth" TO "maxActiveClients";

ALTER TABLE "Plan"
  ADD COLUMN "extraUserMonthlyPrice" DECIMAL(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN "setupFee" DECIMAL(12,2) NOT NULL DEFAULT 0;

ALTER TABLE "Subscription" ADD COLUMN "extraSeats" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "Subscription" ADD CONSTRAINT "Subscription_extraSeats_nonnegative" CHECK ("extraSeats" >= 0);
