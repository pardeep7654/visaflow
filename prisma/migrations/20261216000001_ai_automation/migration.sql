-- CreateEnum
CREATE TYPE "AiFeature" AS ENUM ('LEAD_SUMMARY', 'STUDENT_SUMMARY', 'MESSAGE_DRAFT', 'LEAD_SCORE', 'DOCUMENT_EXTRACTION');

-- CreateEnum
CREATE TYPE "AiRequestStatus" AS ENUM ('PENDING', 'SUCCEEDED', 'FAILED', 'REFUSED');

-- CreateEnum
CREATE TYPE "AiSuggestionStatus" AS ENUM ('PENDING', 'APPLIED', 'DISMISSED');

-- CreateEnum
CREATE TYPE "AutomationTrigger" AS ENUM ('LEAD_CREATED', 'LEAD_STATUS_CHANGED', 'STUDENT_CREATED', 'APPLICATION_STATUS_CHANGED', 'DOCUMENT_REJECTED');

-- CreateEnum
CREATE TYPE "AutomationExecutionStatus" AS ENUM ('QUEUED', 'PROCESSING', 'SUCCEEDED', 'SKIPPED', 'FAILED');

-- CreateTable
CREATE TABLE "AgencyAiSettings" (
    "agencyId" UUID NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "summariesEnabled" BOOLEAN NOT NULL DEFAULT true,
    "scoringEnabled" BOOLEAN NOT NULL DEFAULT true,
    "extractionEnabled" BOOLEAN NOT NULL DEFAULT false,
    "dataNoticeVersion" INTEGER,
    "dataNoticeAcceptedAt" TIMESTAMP(3),
    "dataNoticeAcceptedByUserId" UUID,
    "updatedByUserId" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AgencyAiSettings_pkey" PRIMARY KEY ("agencyId")
);

-- CreateTable
CREATE TABLE "AiRequest" (
    "id" UUID NOT NULL,
    "agencyId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "feature" "AiFeature" NOT NULL,
    "leadId" UUID,
    "studentId" UUID,
    "documentId" UUID,
    "status" "AiRequestStatus" NOT NULL DEFAULT 'PENDING',
    "provider" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "reservedTokens" INTEGER NOT NULL,
    "inputTokens" INTEGER NOT NULL DEFAULT 0,
    "outputTokens" INTEGER NOT NULL DEFAULT 0,
    "latencyMs" INTEGER,
    "errorCode" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMP(3),

    CONSTRAINT "AiRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AiSuggestion" (
    "id" UUID NOT NULL,
    "agencyId" UUID NOT NULL,
    "requestId" UUID NOT NULL,
    "feature" "AiFeature" NOT NULL,
    "leadId" UUID,
    "studentId" UUID,
    "documentId" UUID,
    "output" JSONB NOT NULL,
    "status" "AiSuggestionStatus" NOT NULL DEFAULT 'PENDING',
    "createdByUserId" UUID NOT NULL,
    "reviewedByUserId" UUID,
    "reviewedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AiSuggestion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AutomationRule" (
    "id" UUID NOT NULL,
    "agencyId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "trigger" "AutomationTrigger" NOT NULL,
    "conditions" JSONB NOT NULL DEFAULT '{}',
    "actions" JSONB NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdByUserId" UUID NOT NULL,
    "updatedByUserId" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "AutomationRule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AutomationExecution" (
    "id" UUID NOT NULL,
    "agencyId" UUID NOT NULL,
    "ruleId" UUID NOT NULL,
    "ruleVersion" INTEGER NOT NULL,
    "trigger" "AutomationTrigger" NOT NULL,
    "eventKey" TEXT NOT NULL,
    "leadId" UUID,
    "studentId" UUID,
    "applicationId" UUID,
    "payload" JSONB NOT NULL DEFAULT '{}',
    "status" "AutomationExecutionStatus" NOT NULL DEFAULT 'QUEUED',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "maxAttempts" INTEGER NOT NULL DEFAULT 5,
    "nextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lockedUntil" TIMESTAMP(3),
    "lockedBy" TEXT,
    "result" JSONB,
    "lastErrorCode" TEXT,
    "lastError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMP(3),

    CONSTRAINT "AutomationExecution_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AiRequest_agencyId_createdAt_idx" ON "AiRequest"("agencyId", "createdAt");

-- CreateIndex
CREATE INDEX "AiRequest_agencyId_userId_createdAt_idx" ON "AiRequest"("agencyId", "userId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "AiRequest_agencyId_id_key" ON "AiRequest"("agencyId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "AiSuggestion_requestId_key" ON "AiSuggestion"("requestId");

-- CreateIndex
CREATE INDEX "AiSuggestion_agencyId_leadId_feature_createdAt_idx" ON "AiSuggestion"("agencyId", "leadId", "feature", "createdAt");

-- CreateIndex
CREATE INDEX "AiSuggestion_agencyId_studentId_feature_createdAt_idx" ON "AiSuggestion"("agencyId", "studentId", "feature", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "AiSuggestion_agencyId_id_key" ON "AiSuggestion"("agencyId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "AiSuggestion_agencyId_requestId_key" ON "AiSuggestion"("agencyId", "requestId");

-- CreateIndex
CREATE INDEX "AutomationRule_agencyId_trigger_isActive_idx" ON "AutomationRule"("agencyId", "trigger", "isActive");

-- CreateIndex
CREATE UNIQUE INDEX "AutomationRule_agencyId_id_key" ON "AutomationRule"("agencyId", "id");

-- CreateIndex
CREATE INDEX "AutomationExecution_status_nextAttemptAt_idx" ON "AutomationExecution"("status", "nextAttemptAt");

-- CreateIndex
CREATE INDEX "AutomationExecution_agencyId_createdAt_idx" ON "AutomationExecution"("agencyId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "AutomationExecution_agencyId_ruleId_eventKey_key" ON "AutomationExecution"("agencyId", "ruleId", "eventKey");

-- AddForeignKey
ALTER TABLE "AgencyAiSettings" ADD CONSTRAINT "AgencyAiSettings_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "Agency"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AgencyAiSettings" ADD CONSTRAINT "AgencyAiSettings_dataNoticeAcceptedByUserId_fkey" FOREIGN KEY ("dataNoticeAcceptedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AgencyAiSettings" ADD CONSTRAINT "AgencyAiSettings_updatedByUserId_fkey" FOREIGN KEY ("updatedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiRequest" ADD CONSTRAINT "AiRequest_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "Agency"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiRequest" ADD CONSTRAINT "AiRequest_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiRequest" ADD CONSTRAINT "AiRequest_agencyId_leadId_fkey" FOREIGN KEY ("agencyId", "leadId") REFERENCES "Lead"("agencyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiRequest" ADD CONSTRAINT "AiRequest_agencyId_studentId_fkey" FOREIGN KEY ("agencyId", "studentId") REFERENCES "Student"("agencyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiRequest" ADD CONSTRAINT "AiRequest_agencyId_studentId_documentId_fkey" FOREIGN KEY ("agencyId", "studentId", "documentId") REFERENCES "Document"("agencyId", "studentId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiSuggestion" ADD CONSTRAINT "AiSuggestion_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "Agency"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiSuggestion" ADD CONSTRAINT "AiSuggestion_agencyId_requestId_fkey" FOREIGN KEY ("agencyId", "requestId") REFERENCES "AiRequest"("agencyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiSuggestion" ADD CONSTRAINT "AiSuggestion_agencyId_leadId_fkey" FOREIGN KEY ("agencyId", "leadId") REFERENCES "Lead"("agencyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiSuggestion" ADD CONSTRAINT "AiSuggestion_agencyId_studentId_fkey" FOREIGN KEY ("agencyId", "studentId") REFERENCES "Student"("agencyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiSuggestion" ADD CONSTRAINT "AiSuggestion_agencyId_studentId_documentId_fkey" FOREIGN KEY ("agencyId", "studentId", "documentId") REFERENCES "Document"("agencyId", "studentId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiSuggestion" ADD CONSTRAINT "AiSuggestion_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiSuggestion" ADD CONSTRAINT "AiSuggestion_reviewedByUserId_fkey" FOREIGN KEY ("reviewedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AutomationRule" ADD CONSTRAINT "AutomationRule_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "Agency"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AutomationRule" ADD CONSTRAINT "AutomationRule_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AutomationRule" ADD CONSTRAINT "AutomationRule_updatedByUserId_fkey" FOREIGN KEY ("updatedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AutomationExecution" ADD CONSTRAINT "AutomationExecution_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "Agency"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AutomationExecution" ADD CONSTRAINT "AutomationExecution_agencyId_ruleId_fkey" FOREIGN KEY ("agencyId", "ruleId") REFERENCES "AutomationRule"("agencyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AutomationExecution" ADD CONSTRAINT "AutomationExecution_agencyId_leadId_fkey" FOREIGN KEY ("agencyId", "leadId") REFERENCES "Lead"("agencyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AutomationExecution" ADD CONSTRAINT "AutomationExecution_agencyId_studentId_fkey" FOREIGN KEY ("agencyId", "studentId") REFERENCES "Student"("agencyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AutomationExecution" ADD CONSTRAINT "AutomationExecution_agencyId_studentId_applicationId_fkey" FOREIGN KEY ("agencyId", "studentId", "applicationId") REFERENCES "Application"("agencyId", "studentId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- =============================================================================
-- Phase 7 integrity constraints
-- =============================================================================
ALTER TABLE "AiRequest" ADD CONSTRAINT "AiRequest_tokens" CHECK (
  "reservedTokens" BETWEEN 1 AND 500000 AND "inputTokens" >= 0 AND "outputTokens" >= 0
);
ALTER TABLE "AiRequest" ADD CONSTRAINT "AiRequest_completion" CHECK (("status" = 'PENDING') = ("completedAt" IS NULL));
ALTER TABLE "AiRequest" ADD CONSTRAINT "AiRequest_labels" CHECK (
  length("provider") BETWEEN 1 AND 40 AND length("model") BETWEEN 1 AND 100 AND ("errorCode" IS NULL OR length("errorCode") <= 60)
);
-- Each feature has exactly the target it works on.
ALTER TABLE "AiRequest" ADD CONSTRAINT "AiRequest_target" CHECK (
  CASE "feature"
    WHEN 'LEAD_SUMMARY' THEN "leadId" IS NOT NULL AND "studentId" IS NULL AND "documentId" IS NULL
    WHEN 'LEAD_SCORE' THEN "leadId" IS NOT NULL AND "studentId" IS NULL AND "documentId" IS NULL
    WHEN 'STUDENT_SUMMARY' THEN "studentId" IS NOT NULL AND "leadId" IS NULL AND "documentId" IS NULL
    WHEN 'DOCUMENT_EXTRACTION' THEN "studentId" IS NOT NULL AND "documentId" IS NOT NULL AND "leadId" IS NULL
    WHEN 'MESSAGE_DRAFT' THEN ("leadId" IS NULL) <> ("studentId" IS NULL) AND "documentId" IS NULL
  END
);
ALTER TABLE "AiSuggestion" ADD CONSTRAINT "AiSuggestion_review" CHECK (
  ("status" = 'PENDING') = ("reviewedAt" IS NULL) AND ("reviewedAt" IS NULL) = ("reviewedByUserId" IS NULL)
);
ALTER TABLE "AiSuggestion" ADD CONSTRAINT "AiSuggestion_target" CHECK (("leadId" IS NOT NULL) OR ("studentId" IS NOT NULL));
ALTER TABLE "AiSuggestion" ADD CONSTRAINT "AiSuggestion_output" CHECK (jsonb_typeof("output") = 'object');

ALTER TABLE "AgencyAiSettings" ADD CONSTRAINT "AgencyAiSettings_notice" CHECK (
  NOT "enabled" OR ("dataNoticeAcceptedAt" IS NOT NULL AND "dataNoticeAcceptedByUserId" IS NOT NULL AND "dataNoticeVersion" >= 1)
);

ALTER TABLE "AutomationRule" ADD CONSTRAINT "AutomationRule_shape" CHECK (
  length(btrim("name")) BETWEEN 1 AND 80 AND "version" >= 1
  AND jsonb_typeof("conditions") = 'object'
  AND jsonb_typeof("actions") = 'array' AND jsonb_array_length("actions") BETWEEN 1 AND 5
);
ALTER TABLE "AutomationExecution" ADD CONSTRAINT "AutomationExecution_attempts" CHECK (
  "maxAttempts" BETWEEN 1 AND 10 AND "attempts" BETWEEN 0 AND "maxAttempts" AND "ruleVersion" >= 1
);
ALTER TABLE "AutomationExecution" ADD CONSTRAINT "AutomationExecution_completion" CHECK (
  ("status" IN ('SUCCEEDED', 'SKIPPED', 'FAILED')) = ("completedAt" IS NOT NULL)
);
ALTER TABLE "AutomationExecution" ADD CONSTRAINT "AutomationExecution_lease" CHECK (
  "status" <> 'PROCESSING' OR ("lockedUntil" IS NOT NULL AND "lockedBy" IS NOT NULL)
);
ALTER TABLE "AutomationExecution" ADD CONSTRAINT "AutomationExecution_event" CHECK (
  length("eventKey") BETWEEN 1 AND 200 AND jsonb_typeof("payload") = 'object'
  AND ("leadId" IS NOT NULL OR "studentId" IS NOT NULL)
);
