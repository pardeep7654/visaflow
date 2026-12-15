-- CreateEnum
CREATE TYPE "NotificationChannel" AS ENUM ('IN_APP', 'EMAIL', 'WHATSAPP');

-- CreateEnum
CREATE TYPE "NotificationCategory" AS ENUM ('TASKS', 'FOLLOW_UPS', 'LEADS', 'APPLICATIONS', 'DOCUMENTS', 'FINANCE', 'SYSTEM');

-- CreateEnum
CREATE TYPE "DeliveryStatus" AS ENUM ('QUEUED', 'PROCESSING', 'SENT', 'DELIVERED', 'READ', 'FAILED', 'SKIPPED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "RecipientKind" AS ENUM ('MEMBER', 'CLIENT');

-- CreateEnum
CREATE TYPE "AttemptOutcome" AS ENUM ('SUCCESS', 'RETRY', 'FAILED', 'SKIPPED');

-- CreateEnum
CREATE TYPE "ReminderFrequency" AS ENUM ('ONCE', 'DAILY');

-- CreateEnum
CREATE TYPE "WhatsAppPurpose" AS ENUM ('FOLLOW_UP_REMINDER', 'APPLICATION_STATUS', 'APPLICATION_DEADLINE', 'DOCUMENT_MISSING', 'DOCUMENT_EXPIRY', 'INVOICE_ISSUED', 'PAYMENT_RECEIVED', 'STAFF_ALERT');

-- CreateEnum
CREATE TYPE "WhatsAppTemplateCategory" AS ENUM ('UTILITY', 'MARKETING');

-- CreateEnum
CREATE TYPE "MessageDirection" AS ENUM ('OUTBOUND', 'INBOUND');

-- CreateEnum
CREATE TYPE "WhatsAppMessageStatus" AS ENUM ('SENT', 'DELIVERED', 'READ', 'FAILED', 'RECEIVED');

-- AlterTable
ALTER TABLE "Application" ADD COLUMN     "deadline" DATE;

-- CreateTable
CREATE TABLE "Notification" (
    "id" UUID NOT NULL,
    "agencyId" UUID NOT NULL,
    "membershipId" UUID NOT NULL,
    "category" "NotificationCategory" NOT NULL,
    "type" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "link" TEXT,
    "deliveryId" UUID,
    "readAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Notification_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "NotificationDelivery" (
    "id" UUID NOT NULL,
    "agencyId" UUID NOT NULL,
    "channel" "NotificationChannel" NOT NULL,
    "category" "NotificationCategory" NOT NULL,
    "type" TEXT NOT NULL,
    "dedupeKey" TEXT NOT NULL,
    "recipientKind" "RecipientKind" NOT NULL,
    "membershipId" UUID,
    "leadId" UUID,
    "studentId" UUID,
    "payload" JSONB NOT NULL DEFAULT '{}',
    "status" "DeliveryStatus" NOT NULL DEFAULT 'QUEUED',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "maxAttempts" INTEGER NOT NULL DEFAULT 5,
    "nextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lockedUntil" TIMESTAMP(3),
    "lockedBy" TEXT,
    "sentTo" TEXT,
    "providerMessageId" TEXT,
    "lastErrorCode" TEXT,
    "lastError" TEXT,
    "sentAt" TIMESTAMP(3),
    "deliveredAt" TIMESTAMP(3),
    "readAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "NotificationDelivery_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "NotificationAttempt" (
    "id" UUID NOT NULL,
    "agencyId" UUID NOT NULL,
    "deliveryId" UUID NOT NULL,
    "attempt" INTEGER NOT NULL,
    "outcome" "AttemptOutcome" NOT NULL,
    "errorCode" TEXT,
    "error" TEXT,
    "durationMs" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "NotificationAttempt_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "NotificationPreference" (
    "id" UUID NOT NULL,
    "agencyId" UUID NOT NULL,
    "membershipId" UUID NOT NULL,
    "category" "NotificationCategory" NOT NULL,
    "inApp" BOOLEAN NOT NULL DEFAULT true,
    "email" BOOLEAN NOT NULL DEFAULT true,
    "whatsapp" BOOLEAN NOT NULL DEFAULT false,
    "reminderFrequency" "ReminderFrequency" NOT NULL DEFAULT 'ONCE',
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "NotificationPreference_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AgencyNotificationSettings" (
    "agencyId" UUID NOT NULL,
    "inAppEnabled" BOOLEAN NOT NULL DEFAULT true,
    "emailEnabled" BOOLEAN NOT NULL DEFAULT true,
    "whatsappEnabled" BOOLEAN NOT NULL DEFAULT false,
    "clientEmailEnabled" BOOLEAN NOT NULL DEFAULT false,
    "clientWhatsappEnabled" BOOLEAN NOT NULL DEFAULT false,
    "emailFromName" TEXT,
    "emailReplyTo" TEXT,
    "taskDueLeadMinutes" INTEGER NOT NULL DEFAULT 120,
    "followUpLeadMinutes" INTEGER NOT NULL DEFAULT 60,
    "documentExpiryDays" INTEGER[] DEFAULT ARRAY[30, 7]::INTEGER[],
    "applicationDeadlineDays" INTEGER[] DEFAULT ARRAY[14, 3]::INTEGER[],
    "missingDocumentIntervalDays" INTEGER NOT NULL DEFAULT 7,
    "updatedByUserId" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AgencyNotificationSettings_pkey" PRIMARY KEY ("agencyId")
);

-- CreateTable
CREATE TABLE "WhatsAppConfiguration" (
    "agencyId" UUID NOT NULL,
    "phoneNumberId" TEXT NOT NULL,
    "businessAccountId" TEXT NOT NULL,
    "displayPhoneNumber" TEXT,
    "accessTokenCiphertext" TEXT NOT NULL,
    "accessTokenLast4" TEXT NOT NULL,
    "appSecretCiphertext" TEXT NOT NULL,
    "verifyTokenHash" TEXT NOT NULL,
    "webhookKey" TEXT NOT NULL,
    "defaultLanguage" TEXT NOT NULL DEFAULT 'en',
    "isEnabled" BOOLEAN NOT NULL DEFAULT false,
    "lastWebhookAt" TIMESTAMP(3),
    "webhookVerifiedAt" TIMESTAMP(3),
    "updatedByUserId" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WhatsAppConfiguration_pkey" PRIMARY KEY ("agencyId")
);

-- CreateTable
CREATE TABLE "WhatsAppTemplate" (
    "id" UUID NOT NULL,
    "agencyId" UUID NOT NULL,
    "purpose" "WhatsAppPurpose" NOT NULL,
    "templateName" TEXT NOT NULL,
    "language" TEXT NOT NULL,
    "category" "WhatsAppTemplateCategory" NOT NULL DEFAULT 'UTILITY',
    "parameters" TEXT[],
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WhatsAppTemplate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WhatsAppMessage" (
    "id" UUID NOT NULL,
    "agencyId" UUID NOT NULL,
    "direction" "MessageDirection" NOT NULL,
    "phoneE164" TEXT NOT NULL,
    "waMessageId" TEXT,
    "deliveryId" UUID,
    "leadId" UUID,
    "studentId" UUID,
    "templateName" TEXT,
    "body" TEXT,
    "status" "WhatsAppMessageStatus" NOT NULL,
    "errorCode" TEXT,
    "errorTitle" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WhatsAppMessage_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Notification_agencyId_membershipId_readAt_idx" ON "Notification"("agencyId", "membershipId", "readAt");

-- CreateIndex
CREATE INDEX "Notification_agencyId_membershipId_createdAt_idx" ON "Notification"("agencyId", "membershipId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "Notification_agencyId_id_key" ON "Notification"("agencyId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "Notification_agencyId_deliveryId_key" ON "Notification"("agencyId", "deliveryId");

-- CreateIndex
CREATE INDEX "NotificationDelivery_status_nextAttemptAt_idx" ON "NotificationDelivery"("status", "nextAttemptAt");

-- CreateIndex
CREATE INDEX "NotificationDelivery_agencyId_status_createdAt_idx" ON "NotificationDelivery"("agencyId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "NotificationDelivery_agencyId_channel_providerMessageId_idx" ON "NotificationDelivery"("agencyId", "channel", "providerMessageId");

-- CreateIndex
CREATE UNIQUE INDEX "NotificationDelivery_agencyId_id_key" ON "NotificationDelivery"("agencyId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "NotificationDelivery_agencyId_channel_dedupeKey_key" ON "NotificationDelivery"("agencyId", "channel", "dedupeKey");

-- CreateIndex
CREATE INDEX "NotificationAttempt_agencyId_deliveryId_createdAt_idx" ON "NotificationAttempt"("agencyId", "deliveryId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "NotificationPreference_agencyId_membershipId_category_key" ON "NotificationPreference"("agencyId", "membershipId", "category");

-- CreateIndex
CREATE UNIQUE INDEX "WhatsAppConfiguration_webhookKey_key" ON "WhatsAppConfiguration"("webhookKey");

-- CreateIndex
CREATE UNIQUE INDEX "WhatsAppTemplate_agencyId_id_key" ON "WhatsAppTemplate"("agencyId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "WhatsAppTemplate_agencyId_purpose_language_key" ON "WhatsAppTemplate"("agencyId", "purpose", "language");

-- CreateIndex
CREATE INDEX "WhatsAppMessage_agencyId_phoneE164_createdAt_idx" ON "WhatsAppMessage"("agencyId", "phoneE164", "createdAt");

-- CreateIndex
CREATE INDEX "WhatsAppMessage_agencyId_studentId_createdAt_idx" ON "WhatsAppMessage"("agencyId", "studentId", "createdAt");

-- CreateIndex
CREATE INDEX "WhatsAppMessage_agencyId_leadId_createdAt_idx" ON "WhatsAppMessage"("agencyId", "leadId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "WhatsAppMessage_agencyId_waMessageId_key" ON "WhatsAppMessage"("agencyId", "waMessageId");

-- AddForeignKey
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "Agency"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_agencyId_membershipId_fkey" FOREIGN KEY ("agencyId", "membershipId") REFERENCES "Membership"("agencyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_agencyId_deliveryId_fkey" FOREIGN KEY ("agencyId", "deliveryId") REFERENCES "NotificationDelivery"("agencyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NotificationDelivery" ADD CONSTRAINT "NotificationDelivery_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "Agency"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NotificationDelivery" ADD CONSTRAINT "NotificationDelivery_agencyId_membershipId_fkey" FOREIGN KEY ("agencyId", "membershipId") REFERENCES "Membership"("agencyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NotificationDelivery" ADD CONSTRAINT "NotificationDelivery_agencyId_leadId_fkey" FOREIGN KEY ("agencyId", "leadId") REFERENCES "Lead"("agencyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NotificationDelivery" ADD CONSTRAINT "NotificationDelivery_agencyId_studentId_fkey" FOREIGN KEY ("agencyId", "studentId") REFERENCES "Student"("agencyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NotificationAttempt" ADD CONSTRAINT "NotificationAttempt_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "Agency"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NotificationAttempt" ADD CONSTRAINT "NotificationAttempt_agencyId_deliveryId_fkey" FOREIGN KEY ("agencyId", "deliveryId") REFERENCES "NotificationDelivery"("agencyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NotificationPreference" ADD CONSTRAINT "NotificationPreference_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "Agency"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NotificationPreference" ADD CONSTRAINT "NotificationPreference_agencyId_membershipId_fkey" FOREIGN KEY ("agencyId", "membershipId") REFERENCES "Membership"("agencyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AgencyNotificationSettings" ADD CONSTRAINT "AgencyNotificationSettings_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "Agency"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AgencyNotificationSettings" ADD CONSTRAINT "AgencyNotificationSettings_updatedByUserId_fkey" FOREIGN KEY ("updatedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WhatsAppConfiguration" ADD CONSTRAINT "WhatsAppConfiguration_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "Agency"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WhatsAppConfiguration" ADD CONSTRAINT "WhatsAppConfiguration_updatedByUserId_fkey" FOREIGN KEY ("updatedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WhatsAppTemplate" ADD CONSTRAINT "WhatsAppTemplate_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "Agency"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WhatsAppMessage" ADD CONSTRAINT "WhatsAppMessage_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "Agency"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WhatsAppMessage" ADD CONSTRAINT "WhatsAppMessage_agencyId_deliveryId_fkey" FOREIGN KEY ("agencyId", "deliveryId") REFERENCES "NotificationDelivery"("agencyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WhatsAppMessage" ADD CONSTRAINT "WhatsAppMessage_agencyId_leadId_fkey" FOREIGN KEY ("agencyId", "leadId") REFERENCES "Lead"("agencyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WhatsAppMessage" ADD CONSTRAINT "WhatsAppMessage_agencyId_studentId_fkey" FOREIGN KEY ("agencyId", "studentId") REFERENCES "Student"("agencyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- =============================================================================
-- Integrity rules (CHECK constraints)
-- =============================================================================

-- Exactly one recipient of the right kind; in-app is for team members only.
ALTER TABLE "NotificationDelivery" ADD CONSTRAINT "NotificationDelivery_recipient" CHECK (
  ("recipientKind" = 'MEMBER' AND "membershipId" IS NOT NULL AND "leadId" IS NULL AND "studentId" IS NULL)
  OR ("recipientKind" = 'CLIENT' AND "membershipId" IS NULL AND num_nonnulls("leadId", "studentId") = 1)
);
ALTER TABLE "NotificationDelivery" ADD CONSTRAINT "NotificationDelivery_in_app_members_only" CHECK ("channel" <> 'IN_APP' OR "recipientKind" = 'MEMBER');
ALTER TABLE "NotificationDelivery" ADD CONSTRAINT "NotificationDelivery_attempts" CHECK ("maxAttempts" BETWEEN 1 AND 10 AND "attempts" BETWEEN 0 AND "maxAttempts");
ALTER TABLE "NotificationDelivery" ADD CONSTRAINT "NotificationDelivery_dedupe_not_blank" CHECK (length(btrim("dedupeKey")) > 0);
-- Final states carry a completion time; a claimed row carries a lease.
ALTER TABLE "NotificationDelivery" ADD CONSTRAINT "NotificationDelivery_completion" CHECK (
  ("status" IN ('QUEUED', 'PROCESSING')) = ("completedAt" IS NULL)
);
ALTER TABLE "NotificationDelivery" ADD CONSTRAINT "NotificationDelivery_lease" CHECK ("status" <> 'PROCESSING' OR "lockedUntil" IS NOT NULL);

ALTER TABLE "NotificationAttempt" ADD CONSTRAINT "NotificationAttempt_number" CHECK ("attempt" >= 1 AND ("durationMs" IS NULL OR "durationMs" >= 0));

ALTER TABLE "Notification" ADD CONSTRAINT "Notification_text_not_blank" CHECK (length(btrim("title")) > 0);
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_link_relative" CHECK ("link" IS NULL OR "link" ~ '^/[^/]');

ALTER TABLE "AgencyNotificationSettings" ADD CONSTRAINT "AgencyNotificationSettings_timing" CHECK (
  "taskDueLeadMinutes" BETWEEN 0 AND 10080 AND "followUpLeadMinutes" BETWEEN 0 AND 10080
  AND "missingDocumentIntervalDays" BETWEEN 1 AND 90
  AND cardinality("documentExpiryDays") <= 5 AND cardinality("applicationDeadlineDays") <= 5
  AND 0 < ALL ("documentExpiryDays") AND 366 > ALL ("documentExpiryDays")
  AND 0 < ALL ("applicationDeadlineDays") AND 366 > ALL ("applicationDeadlineDays")
);
ALTER TABLE "AgencyNotificationSettings" ADD CONSTRAINT "AgencyNotificationSettings_reply_to" CHECK ("emailReplyTo" IS NULL OR "emailReplyTo" ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$');

-- Credentials are only ever stored encrypted (same envelope as passport numbers).
ALTER TABLE "WhatsAppConfiguration" ADD CONSTRAINT "WhatsAppConfiguration_ciphertext" CHECK (
  "accessTokenCiphertext" ~ '^v[0-9]+:[A-Za-z0-9_-]+:[A-Za-z0-9_-]+:[A-Za-z0-9_-]+$'
  AND "appSecretCiphertext" ~ '^v[0-9]+:[A-Za-z0-9_-]+:[A-Za-z0-9_-]+:[A-Za-z0-9_-]+$'
);
ALTER TABLE "WhatsAppConfiguration" ADD CONSTRAINT "WhatsAppConfiguration_ids" CHECK (
  "phoneNumberId" ~ '^[0-9]{5,30}$' AND "businessAccountId" ~ '^[0-9]{5,30}$' AND "verifyTokenHash" ~ '^[0-9a-f]{64}$' AND length("webhookKey") >= 32
);
ALTER TABLE "WhatsAppTemplate" ADD CONSTRAINT "WhatsAppTemplate_name" CHECK ("templateName" ~ '^[a-z0-9_]{1,512}$' AND "language" ~ '^[a-z]{2,3}(_[A-Z]{2})?$' AND cardinality("parameters") <= 20);
ALTER TABLE "WhatsAppMessage" ADD CONSTRAINT "WhatsAppMessage_phone" CHECK ("phoneE164" ~ '^\+[1-9][0-9]{6,14}$');
