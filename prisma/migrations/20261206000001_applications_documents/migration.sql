-- CreateEnum
CREATE TYPE "ApplicationStatus" AS ENUM ('DRAFT', 'DOCUMENTS_PENDING', 'READY_TO_SUBMIT', 'SUBMITTED', 'OFFER_RECEIVED', 'VISA_FILED', 'APPROVED', 'REFUSED', 'WITHDRAWN', 'CLOSED');

-- CreateEnum
CREATE TYPE "DocumentType" AS ENUM ('PASSPORT', 'ACADEMIC', 'ENGLISH_TEST', 'BANK_STATEMENT', 'SOP', 'OFFER_LETTER', 'VISA', 'OTHER');

-- CreateEnum
CREATE TYPE "DocumentStatus" AS ENUM ('UPLOADED', 'VERIFIED', 'REJECTED');

-- CreateEnum
CREATE TYPE "UploadState" AS ENUM ('PENDING', 'AVAILABLE');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "ActivityType" ADD VALUE 'APPLICATION_CREATED';
ALTER TYPE "ActivityType" ADD VALUE 'APPLICATION_UPDATED';
ALTER TYPE "ActivityType" ADD VALUE 'APPLICATION_STATUS_CHANGED';
ALTER TYPE "ActivityType" ADD VALUE 'APPLICATION_ASSIGNED';
ALTER TYPE "ActivityType" ADD VALUE 'APPLICATION_DELETED';
ALTER TYPE "ActivityType" ADD VALUE 'CHECKLIST_ITEM_WAIVED';
ALTER TYPE "ActivityType" ADD VALUE 'CHECKLIST_ITEM_RESTORED';
ALTER TYPE "ActivityType" ADD VALUE 'DOCUMENT_UPLOADED';
ALTER TYPE "ActivityType" ADD VALUE 'DOCUMENT_VERIFIED';
ALTER TYPE "ActivityType" ADD VALUE 'DOCUMENT_REJECTED';
ALTER TYPE "ActivityType" ADD VALUE 'DOCUMENT_DELETED';
ALTER TYPE "ActivityType" ADD VALUE 'DOCUMENT_UPDATED';

-- AlterTable
ALTER TABLE "ActivityLog" ADD COLUMN     "applicationId" UUID;

-- AlterTable
ALTER TABLE "Note" ADD COLUMN     "applicationId" UUID;

-- CreateTable
CREATE TABLE "University" (
    "id" UUID NOT NULL,
    "agencyId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "country" TEXT NOT NULL,
    "city" TEXT,
    "website" TEXT,
    "notes" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "University_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Course" (
    "id" UUID NOT NULL,
    "agencyId" UUID NOT NULL,
    "universityId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "level" "EducationLevel",
    "durationMonths" INTEGER,
    "tuitionFee" DECIMAL(12,2),
    "currency" TEXT,
    "intakeMonths" INTEGER[],
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Course_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Application" (
    "id" UUID NOT NULL,
    "agencyId" UUID NOT NULL,
    "studentId" UUID NOT NULL,
    "referenceNo" TEXT NOT NULL,
    "visaType" "VisaType" NOT NULL,
    "country" TEXT NOT NULL,
    "universityId" UUID,
    "courseId" UUID,
    "intake" TEXT,
    "externalRef" TEXT,
    "assignedMembershipId" UUID,
    "status" "ApplicationStatus" NOT NULL DEFAULT 'DRAFT',
    "version" INTEGER NOT NULL DEFAULT 0,
    "statusChangedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "submittedAt" TIMESTAMP(3),
    "decidedAt" TIMESTAMP(3),
    "closedAt" TIMESTAMP(3),
    "createdByUserId" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),
    "deletedByUserId" UUID,

    CONSTRAINT "Application_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ApplicationStageHistory" (
    "id" UUID NOT NULL,
    "agencyId" UUID NOT NULL,
    "applicationId" UUID NOT NULL,
    "fromStatus" "ApplicationStatus",
    "toStatus" "ApplicationStatus" NOT NULL,
    "reason" TEXT,
    "changedByUserId" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ApplicationStageHistory_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DocumentChecklist" (
    "id" UUID NOT NULL,
    "agencyId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "country" TEXT NOT NULL,
    "visaType" "VisaType" NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DocumentChecklist_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DocumentChecklistItem" (
    "id" UUID NOT NULL,
    "agencyId" UUID NOT NULL,
    "checklistId" UUID NOT NULL,
    "label" TEXT NOT NULL,
    "documentType" "DocumentType" NOT NULL,
    "required" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DocumentChecklistItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ApplicationChecklistItem" (
    "id" UUID NOT NULL,
    "agencyId" UUID NOT NULL,
    "applicationId" UUID NOT NULL,
    "studentId" UUID NOT NULL,
    "label" TEXT NOT NULL,
    "documentType" "DocumentType" NOT NULL,
    "required" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "documentId" UUID,
    "waivedAt" TIMESTAMP(3),
    "waivedByUserId" UUID,
    "waiverReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ApplicationChecklistItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Document" (
    "id" UUID NOT NULL,
    "agencyId" UUID NOT NULL,
    "studentId" UUID NOT NULL,
    "applicationId" UUID,
    "type" "DocumentType" NOT NULL,
    "title" TEXT NOT NULL,
    "status" "DocumentStatus" NOT NULL DEFAULT 'UPLOADED',
    "currentVersion" INTEGER NOT NULL DEFAULT 0,
    "expiryDate" DATE,
    "reviewedAt" TIMESTAMP(3),
    "reviewedByUserId" UUID,
    "rejectionReason" TEXT,
    "uploadedByUserId" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),
    "deletedByUserId" UUID,

    CONSTRAINT "Document_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DocumentVersion" (
    "id" UUID NOT NULL,
    "agencyId" UUID NOT NULL,
    "documentId" UUID NOT NULL,
    "versionNumber" INTEGER,
    "storageKey" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "originalFileName" TEXT NOT NULL,
    "state" "UploadState" NOT NULL DEFAULT 'PENDING',
    "uploadedByUserId" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMP(3),

    CONSTRAINT "DocumentVersion_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "University_agencyId_isActive_idx" ON "University"("agencyId", "isActive");

-- CreateIndex
CREATE UNIQUE INDEX "University_agencyId_id_key" ON "University"("agencyId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "University_agencyId_country_name_key" ON "University"("agencyId", "country", "name");

-- CreateIndex
CREATE INDEX "Course_agencyId_universityId_isActive_idx" ON "Course"("agencyId", "universityId", "isActive");

-- CreateIndex
CREATE UNIQUE INDEX "Course_agencyId_id_key" ON "Course"("agencyId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "Course_agencyId_universityId_id_key" ON "Course"("agencyId", "universityId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "Course_agencyId_universityId_name_key" ON "Course"("agencyId", "universityId", "name");

-- CreateIndex
CREATE INDEX "Application_agencyId_status_idx" ON "Application"("agencyId", "status");

-- CreateIndex
CREATE INDEX "Application_agencyId_studentId_idx" ON "Application"("agencyId", "studentId");

-- CreateIndex
CREATE INDEX "Application_agencyId_assignedMembershipId_idx" ON "Application"("agencyId", "assignedMembershipId");

-- CreateIndex
CREATE INDEX "Application_agencyId_country_idx" ON "Application"("agencyId", "country");

-- CreateIndex
CREATE UNIQUE INDEX "Application_agencyId_id_key" ON "Application"("agencyId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "Application_agencyId_studentId_id_key" ON "Application"("agencyId", "studentId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "Application_agencyId_referenceNo_key" ON "Application"("agencyId", "referenceNo");

-- CreateIndex
CREATE INDEX "ApplicationStageHistory_agencyId_applicationId_createdAt_idx" ON "ApplicationStageHistory"("agencyId", "applicationId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "DocumentChecklist_agencyId_id_key" ON "DocumentChecklist"("agencyId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "DocumentChecklist_agencyId_country_visaType_key" ON "DocumentChecklist"("agencyId", "country", "visaType");

-- CreateIndex
CREATE UNIQUE INDEX "DocumentChecklistItem_agencyId_id_key" ON "DocumentChecklistItem"("agencyId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "DocumentChecklistItem_agencyId_checklistId_label_key" ON "DocumentChecklistItem"("agencyId", "checklistId", "label");

-- CreateIndex
CREATE INDEX "ApplicationChecklistItem_agencyId_documentId_idx" ON "ApplicationChecklistItem"("agencyId", "documentId");

-- CreateIndex
CREATE UNIQUE INDEX "ApplicationChecklistItem_agencyId_id_key" ON "ApplicationChecklistItem"("agencyId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "ApplicationChecklistItem_agencyId_applicationId_label_key" ON "ApplicationChecklistItem"("agencyId", "applicationId", "label");

-- CreateIndex
CREATE INDEX "Document_agencyId_studentId_idx" ON "Document"("agencyId", "studentId");

-- CreateIndex
CREATE INDEX "Document_agencyId_applicationId_idx" ON "Document"("agencyId", "applicationId");

-- CreateIndex
CREATE INDEX "Document_agencyId_status_idx" ON "Document"("agencyId", "status");

-- CreateIndex
CREATE INDEX "Document_agencyId_expiryDate_idx" ON "Document"("agencyId", "expiryDate");

-- CreateIndex
CREATE UNIQUE INDEX "Document_agencyId_id_key" ON "Document"("agencyId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "Document_agencyId_studentId_id_key" ON "Document"("agencyId", "studentId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "DocumentVersion_storageKey_key" ON "DocumentVersion"("storageKey");

-- CreateIndex
CREATE INDEX "DocumentVersion_agencyId_state_createdAt_idx" ON "DocumentVersion"("agencyId", "state", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "DocumentVersion_agencyId_id_key" ON "DocumentVersion"("agencyId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "DocumentVersion_agencyId_documentId_versionNumber_key" ON "DocumentVersion"("agencyId", "documentId", "versionNumber");

-- CreateIndex
CREATE INDEX "ActivityLog_agencyId_applicationId_createdAt_idx" ON "ActivityLog"("agencyId", "applicationId", "createdAt");

-- CreateIndex
CREATE INDEX "Note_agencyId_applicationId_createdAt_idx" ON "Note"("agencyId", "applicationId", "createdAt");

-- AddForeignKey
ALTER TABLE "Note" ADD CONSTRAINT "Note_agencyId_studentId_applicationId_fkey" FOREIGN KEY ("agencyId", "studentId", "applicationId") REFERENCES "Application"("agencyId", "studentId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ActivityLog" ADD CONSTRAINT "ActivityLog_agencyId_studentId_applicationId_fkey" FOREIGN KEY ("agencyId", "studentId", "applicationId") REFERENCES "Application"("agencyId", "studentId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "University" ADD CONSTRAINT "University_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "Agency"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Course" ADD CONSTRAINT "Course_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "Agency"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Course" ADD CONSTRAINT "Course_agencyId_universityId_fkey" FOREIGN KEY ("agencyId", "universityId") REFERENCES "University"("agencyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Application" ADD CONSTRAINT "Application_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "Agency"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Application" ADD CONSTRAINT "Application_agencyId_studentId_fkey" FOREIGN KEY ("agencyId", "studentId") REFERENCES "Student"("agencyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Application" ADD CONSTRAINT "Application_agencyId_universityId_fkey" FOREIGN KEY ("agencyId", "universityId") REFERENCES "University"("agencyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Application" ADD CONSTRAINT "Application_agencyId_universityId_courseId_fkey" FOREIGN KEY ("agencyId", "universityId", "courseId") REFERENCES "Course"("agencyId", "universityId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Application" ADD CONSTRAINT "Application_agencyId_assignedMembershipId_fkey" FOREIGN KEY ("agencyId", "assignedMembershipId") REFERENCES "Membership"("agencyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Application" ADD CONSTRAINT "Application_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Application" ADD CONSTRAINT "Application_deletedByUserId_fkey" FOREIGN KEY ("deletedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApplicationStageHistory" ADD CONSTRAINT "ApplicationStageHistory_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "Agency"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApplicationStageHistory" ADD CONSTRAINT "ApplicationStageHistory_agencyId_applicationId_fkey" FOREIGN KEY ("agencyId", "applicationId") REFERENCES "Application"("agencyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApplicationStageHistory" ADD CONSTRAINT "ApplicationStageHistory_changedByUserId_fkey" FOREIGN KEY ("changedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DocumentChecklist" ADD CONSTRAINT "DocumentChecklist_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "Agency"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DocumentChecklistItem" ADD CONSTRAINT "DocumentChecklistItem_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "Agency"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DocumentChecklistItem" ADD CONSTRAINT "DocumentChecklistItem_agencyId_checklistId_fkey" FOREIGN KEY ("agencyId", "checklistId") REFERENCES "DocumentChecklist"("agencyId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApplicationChecklistItem" ADD CONSTRAINT "ApplicationChecklistItem_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "Agency"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApplicationChecklistItem" ADD CONSTRAINT "ApplicationChecklistItem_agencyId_studentId_applicationId_fkey" FOREIGN KEY ("agencyId", "studentId", "applicationId") REFERENCES "Application"("agencyId", "studentId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApplicationChecklistItem" ADD CONSTRAINT "ApplicationChecklistItem_agencyId_studentId_documentId_fkey" FOREIGN KEY ("agencyId", "studentId", "documentId") REFERENCES "Document"("agencyId", "studentId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApplicationChecklistItem" ADD CONSTRAINT "ApplicationChecklistItem_waivedByUserId_fkey" FOREIGN KEY ("waivedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Document" ADD CONSTRAINT "Document_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "Agency"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Document" ADD CONSTRAINT "Document_agencyId_studentId_fkey" FOREIGN KEY ("agencyId", "studentId") REFERENCES "Student"("agencyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Document" ADD CONSTRAINT "Document_agencyId_studentId_applicationId_fkey" FOREIGN KEY ("agencyId", "studentId", "applicationId") REFERENCES "Application"("agencyId", "studentId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Document" ADD CONSTRAINT "Document_uploadedByUserId_fkey" FOREIGN KEY ("uploadedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Document" ADD CONSTRAINT "Document_reviewedByUserId_fkey" FOREIGN KEY ("reviewedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Document" ADD CONSTRAINT "Document_deletedByUserId_fkey" FOREIGN KEY ("deletedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DocumentVersion" ADD CONSTRAINT "DocumentVersion_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "Agency"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DocumentVersion" ADD CONSTRAINT "DocumentVersion_agencyId_documentId_fkey" FOREIGN KEY ("agencyId", "documentId") REFERENCES "Document"("agencyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DocumentVersion" ADD CONSTRAINT "DocumentVersion_uploadedByUserId_fkey" FOREIGN KEY ("uploadedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- =============================================================================
-- Integrity rules (CHECK constraints) — not expressible in the Prisma schema.
-- =============================================================================

-- Application notes / timeline entries always belong to the application's student
-- (with MATCH SIMPLE, a NULL studentId would otherwise skip the composite FK).
ALTER TABLE "Note" ADD CONSTRAINT "Note_application_needs_student" CHECK ("applicationId" IS NULL OR "studentId" IS NOT NULL);
ALTER TABLE "ActivityLog" ADD CONSTRAINT "ActivityLog_application_needs_student" CHECK ("applicationId" IS NULL OR "studentId" IS NOT NULL);

-- Catalogue
ALTER TABLE "University" ADD CONSTRAINT "University_name_not_blank" CHECK (length(btrim("name")) > 0);
ALTER TABLE "Course" ADD CONSTRAINT "Course_name_not_blank" CHECK (length(btrim("name")) > 0);
ALTER TABLE "Course" ADD CONSTRAINT "Course_duration_range" CHECK ("durationMonths" IS NULL OR "durationMonths" BETWEEN 1 AND 120);
ALTER TABLE "Course" ADD CONSTRAINT "Course_tuition_nonnegative" CHECK ("tuitionFee" IS NULL OR "tuitionFee" >= 0);
ALTER TABLE "Course" ADD CONSTRAINT "Course_currency_format" CHECK ("currency" IS NULL OR "currency" ~ '^[A-Z]{3}$');
ALTER TABLE "Course" ADD CONSTRAINT "Course_fee_has_currency" CHECK ("tuitionFee" IS NULL OR "currency" IS NOT NULL);
ALTER TABLE "Course" ADD CONSTRAINT "Course_intake_months" CHECK ("intakeMonths" <@ ARRAY[1,2,3,4,5,6,7,8,9,10,11,12]);

-- Applications
-- A course can only be chosen together with its university (the composite FK
-- (agencyId, universityId, courseId) is skipped when universityId is NULL).
ALTER TABLE "Application" ADD CONSTRAINT "Application_course_needs_university" CHECK ("courseId" IS NULL OR "universityId" IS NOT NULL);
ALTER TABLE "Application" ADD CONSTRAINT "Application_intake_format" CHECK ("intake" IS NULL OR "intake" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$');
ALTER TABLE "Application" ADD CONSTRAINT "Application_closed_has_timestamp" CHECK (("status" = 'CLOSED') = ("closedAt" IS NOT NULL));
ALTER TABLE "Application" ADD CONSTRAINT "Application_deletion_consistent" CHECK (("deletedAt" IS NULL) = ("deletedByUserId" IS NULL));
ALTER TABLE "Application" ADD CONSTRAINT "Application_version_nonnegative" CHECK ("version" >= 0);

-- Checklists
ALTER TABLE "ApplicationChecklistItem" ADD CONSTRAINT "ApplicationChecklistItem_waiver_consistent" CHECK (
  ("waivedAt" IS NULL) = ("waiverReason" IS NULL) AND ("waivedAt" IS NULL) = ("waivedByUserId" IS NULL)
);
ALTER TABLE "ApplicationChecklistItem" ADD CONSTRAINT "ApplicationChecklistItem_label_not_blank" CHECK (length(btrim("label")) > 0);
ALTER TABLE "DocumentChecklistItem" ADD CONSTRAINT "DocumentChecklistItem_label_not_blank" CHECK (length(btrim("label")) > 0);

-- Documents
ALTER TABLE "Document" ADD CONSTRAINT "Document_rejected_has_reason" CHECK ("status" <> 'REJECTED' OR "rejectionReason" IS NOT NULL);
ALTER TABLE "Document" ADD CONSTRAINT "Document_reviewed_has_reviewer" CHECK ("status" = 'UPLOADED' OR ("reviewedAt" IS NOT NULL AND "reviewedByUserId" IS NOT NULL));
ALTER TABLE "Document" ADD CONSTRAINT "Document_current_version_nonnegative" CHECK ("currentVersion" >= 0);
ALTER TABLE "Document" ADD CONSTRAINT "Document_deletion_consistent" CHECK (("deletedAt" IS NULL) = ("deletedByUserId" IS NULL));
-- 10 MB per file (approved limit).
ALTER TABLE "DocumentVersion" ADD CONSTRAINT "DocumentVersion_size_range" CHECK ("sizeBytes" BETWEEN 1 AND 10485760);
ALTER TABLE "DocumentVersion" ADD CONSTRAINT "DocumentVersion_completion_consistent" CHECK (
  ("state" = 'AVAILABLE') = ("completedAt" IS NOT NULL) AND ("state" = 'AVAILABLE') = ("versionNumber" IS NOT NULL)
);
ALTER TABLE "DocumentVersion" ADD CONSTRAINT "DocumentVersion_number_positive" CHECK ("versionNumber" IS NULL OR "versionNumber" >= 1);
ALTER TABLE "DocumentVersion" ADD CONSTRAINT "DocumentVersion_mime_allowed" CHECK ("mimeType" IN (
  'application/pdf', 'image/jpeg', 'image/png', 'image/webp',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
));
