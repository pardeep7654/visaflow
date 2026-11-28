-- Phase 3: leads, students, follow-ups, notes, activity log, consent.
-- Additive only: new enums, tables, indexes and same-agency composite foreign keys.

-- CreateEnum
CREATE TYPE "LeadStatus" AS ENUM ('NEW', 'CONTACTED', 'QUALIFIED', 'FOLLOW_UP', 'INTERESTED', 'CONVERTED', 'LOST');

-- CreateEnum
CREATE TYPE "LeadPriority" AS ENUM ('LOW', 'MEDIUM', 'HIGH', 'URGENT');

-- CreateEnum
CREATE TYPE "VisaType" AS ENUM ('STUDY', 'VISITOR', 'WORK', 'PR', 'SPOUSE_FAMILY', 'OTHER');

-- CreateEnum
CREATE TYPE "EducationLevel" AS ENUM ('SECONDARY', 'HIGHER_SECONDARY', 'DIPLOMA', 'BACHELORS', 'MASTERS', 'DOCTORATE', 'OTHER');

-- CreateEnum
CREATE TYPE "FollowUpType" AS ENUM ('CALL', 'MEETING', 'EMAIL', 'WHATSAPP');

-- CreateEnum
CREATE TYPE "FollowUpStatus" AS ENUM ('PENDING', 'COMPLETED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "FollowUpOutcome" AS ENUM ('CONNECTED', 'NO_ANSWER', 'CALLBACK_REQUESTED', 'INTERESTED', 'NOT_INTERESTED', 'OTHER');

-- CreateEnum
CREATE TYPE "StudentStatus" AS ENUM ('ACTIVE', 'ON_HOLD', 'COMPLETED', 'WITHDRAWN');

-- CreateEnum
CREATE TYPE "TestType" AS ENUM ('IELTS_ACADEMIC', 'IELTS_GENERAL', 'PTE_ACADEMIC', 'TOEFL_IBT', 'DUOLINGO', 'CELPIP', 'OTHER');

-- CreateEnum
CREATE TYPE "TestScoreStatus" AS ENUM ('PLANNED', 'BOOKED', 'TAKEN');

-- CreateEnum
CREATE TYPE "ConsentType" AS ENUM ('DATA_PROCESSING', 'MARKETING', 'WHATSAPP', 'EMAIL', 'SMS', 'DOCUMENT_SHARING');

-- CreateEnum
CREATE TYPE "ConsentStatus" AS ENUM ('GRANTED', 'WITHDRAWN');

-- CreateEnum
CREATE TYPE "ConsentSource" AS ENUM ('VERBAL', 'WRITTEN_FORM', 'WEB_FORM', 'EMAIL', 'WHATSAPP', 'OTHER');

-- CreateEnum
CREATE TYPE "ActivityType" AS ENUM ('LEAD_CREATED', 'LEAD_UPDATED', 'LEAD_STATUS_CHANGED', 'LEAD_ASSIGNED', 'LEAD_ARCHIVED', 'LEAD_RESTORED', 'LEAD_CONVERTED', 'FOLLOW_UP_SCHEDULED', 'FOLLOW_UP_COMPLETED', 'FOLLOW_UP_CANCELLED', 'NOTE_ADDED', 'CONSENT_GRANTED', 'CONSENT_WITHDRAWN', 'STUDENT_UPDATED', 'STUDENT_STATUS_CHANGED', 'STUDENT_ASSIGNED', 'PASSPORT_UPDATED', 'EDUCATION_UPDATED', 'TEST_SCORE_UPDATED');

-- CreateTable
CREATE TABLE "LeadSource" (
    "id" UUID NOT NULL,
    "agencyId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LeadSource_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Lead" (
    "id" UUID NOT NULL,
    "agencyId" UUID NOT NULL,
    "branchId" UUID NOT NULL,
    "sourceId" UUID,
    "assignedMembershipId" UUID,
    "createdByUserId" UUID NOT NULL,
    "fullName" TEXT NOT NULL,
    "email" TEXT,
    "phone" TEXT NOT NULL,
    "phoneCountry" TEXT NOT NULL DEFAULT 'IN',
    "phoneE164" TEXT,
    "altPhone" TEXT,
    "altPhoneE164" TEXT,
    "city" TEXT,
    "state" TEXT,
    "countryOfInterest" TEXT,
    "preferredDestination" TEXT,
    "visaType" "VisaType",
    "interestedCourse" TEXT,
    "educationLevel" "EducationLevel",
    "status" "LeadStatus" NOT NULL DEFAULT 'NEW',
    "priority" "LeadPriority" NOT NULL DEFAULT 'MEDIUM',
    "budget" DECIMAL(12,2),
    "budgetCurrency" TEXT NOT NULL DEFAULT 'INR',
    "intake" TEXT,
    "nextFollowUpAt" TIMESTAMP(3),
    "lostReason" TEXT,
    "convertedAt" TIMESTAMP(3),
    "archivedAt" TIMESTAMP(3),
    "archivedByUserId" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Lead_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LeadStatusChange" (
    "id" UUID NOT NULL,
    "agencyId" UUID NOT NULL,
    "leadId" UUID NOT NULL,
    "fromStatus" "LeadStatus",
    "toStatus" "LeadStatus" NOT NULL,
    "reason" TEXT,
    "changedByUserId" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LeadStatusChange_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LeadAssignment" (
    "id" UUID NOT NULL,
    "agencyId" UUID NOT NULL,
    "leadId" UUID NOT NULL,
    "fromMembershipId" UUID,
    "toMembershipId" UUID,
    "fromBranchId" UUID,
    "toBranchId" UUID NOT NULL,
    "reason" TEXT,
    "assignedByUserId" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LeadAssignment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FollowUp" (
    "id" UUID NOT NULL,
    "agencyId" UUID NOT NULL,
    "leadId" UUID,
    "studentId" UUID,
    "branchId" UUID NOT NULL,
    "assignedMembershipId" UUID,
    "type" "FollowUpType" NOT NULL,
    "scheduledAt" TIMESTAMP(3) NOT NULL,
    "status" "FollowUpStatus" NOT NULL DEFAULT 'PENDING',
    "outcome" "FollowUpOutcome",
    "notes" TEXT,
    "completedAt" TIMESTAMP(3),
    "completedByUserId" UUID,
    "createdByUserId" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FollowUp_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Student" (
    "id" UUID NOT NULL,
    "agencyId" UUID NOT NULL,
    "branchId" UUID NOT NULL,
    "leadId" UUID,
    "referenceNo" TEXT NOT NULL,
    "assignedMembershipId" UUID,
    "fullName" TEXT NOT NULL,
    "dateOfBirth" DATE,
    "gender" TEXT,
    "maritalStatus" TEXT,
    "nationality" TEXT,
    "email" TEXT,
    "phone" TEXT NOT NULL,
    "phoneCountry" TEXT NOT NULL DEFAULT 'IN',
    "phoneE164" TEXT,
    "altPhone" TEXT,
    "addressLine1" TEXT,
    "addressLine2" TEXT,
    "city" TEXT,
    "state" TEXT,
    "postalCode" TEXT,
    "preferredCountries" TEXT[],
    "preferredCourses" TEXT,
    "intake" TEXT,
    "visaType" "VisaType",
    "status" "StudentStatus" NOT NULL DEFAULT 'ACTIVE',
    "convertedAt" TIMESTAMP(3),
    "convertedByUserId" UUID,
    "convertedForMembershipId" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Student_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StudentPassport" (
    "studentId" UUID NOT NULL,
    "agencyId" UUID NOT NULL,
    "numberCiphertext" TEXT NOT NULL,
    "numberLast4" TEXT NOT NULL,
    "keyVersion" INTEGER NOT NULL,
    "issuingCountry" TEXT,
    "issueDate" DATE,
    "expiryDate" DATE,
    "placeOfIssue" TEXT,
    "updatedByUserId" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "StudentPassport_pkey" PRIMARY KEY ("studentId")
);

-- CreateTable
CREATE TABLE "Education" (
    "id" UUID NOT NULL,
    "agencyId" UUID NOT NULL,
    "studentId" UUID NOT NULL,
    "level" "EducationLevel" NOT NULL,
    "institution" TEXT NOT NULL,
    "boardOrUniversity" TEXT,
    "fieldOfStudy" TEXT,
    "country" TEXT,
    "startYear" INTEGER,
    "endYear" INTEGER,
    "result" TEXT,
    "backlogs" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Education_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TestScore" (
    "id" UUID NOT NULL,
    "agencyId" UUID NOT NULL,
    "studentId" UUID NOT NULL,
    "testType" "TestType" NOT NULL,
    "status" "TestScoreStatus" NOT NULL DEFAULT 'TAKEN',
    "testDate" DATE,
    "overall" DECIMAL(5,1),
    "listening" DECIMAL(5,1),
    "reading" DECIMAL(5,1),
    "writing" DECIMAL(5,1),
    "speaking" DECIMAL(5,1),
    "expiryDate" DATE,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TestScore_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Note" (
    "id" UUID NOT NULL,
    "agencyId" UUID NOT NULL,
    "leadId" UUID,
    "studentId" UUID,
    "body" TEXT NOT NULL,
    "pinned" BOOLEAN NOT NULL DEFAULT false,
    "authorUserId" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Note_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ActivityLog" (
    "id" UUID NOT NULL,
    "agencyId" UUID NOT NULL,
    "leadId" UUID,
    "studentId" UUID,
    "type" "ActivityType" NOT NULL,
    "actorUserId" UUID,
    "data" JSONB NOT NULL DEFAULT '{}',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ActivityLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ConsentRecord" (
    "id" UUID NOT NULL,
    "agencyId" UUID NOT NULL,
    "leadId" UUID,
    "studentId" UUID,
    "type" "ConsentType" NOT NULL,
    "status" "ConsentStatus" NOT NULL DEFAULT 'GRANTED',
    "source" "ConsentSource" NOT NULL,
    "grantedAt" TIMESTAMP(3) NOT NULL,
    "withdrawnAt" TIMESTAMP(3),
    "notes" TEXT,
    "recordedByUserId" UUID NOT NULL,
    "withdrawnByUserId" UUID,
    "copiedFromId" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ConsentRecord_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "LeadSource_agencyId_id_key" ON "LeadSource"("agencyId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "LeadSource_agencyId_name_key" ON "LeadSource"("agencyId", "name");

-- CreateIndex
CREATE INDEX "Lead_agencyId_status_idx" ON "Lead"("agencyId", "status");

-- CreateIndex
CREATE INDEX "Lead_agencyId_branchId_status_idx" ON "Lead"("agencyId", "branchId", "status");

-- CreateIndex
CREATE INDEX "Lead_agencyId_assignedMembershipId_idx" ON "Lead"("agencyId", "assignedMembershipId");

-- CreateIndex
CREATE INDEX "Lead_agencyId_phoneE164_idx" ON "Lead"("agencyId", "phoneE164");

-- CreateIndex
CREATE INDEX "Lead_agencyId_email_idx" ON "Lead"("agencyId", "email");

-- CreateIndex
CREATE INDEX "Lead_agencyId_createdAt_idx" ON "Lead"("agencyId", "createdAt");

-- CreateIndex
CREATE INDEX "Lead_agencyId_nextFollowUpAt_idx" ON "Lead"("agencyId", "nextFollowUpAt");

-- CreateIndex
CREATE UNIQUE INDEX "Lead_agencyId_id_key" ON "Lead"("agencyId", "id");

-- CreateIndex
CREATE INDEX "LeadStatusChange_agencyId_leadId_createdAt_idx" ON "LeadStatusChange"("agencyId", "leadId", "createdAt");

-- CreateIndex
CREATE INDEX "LeadAssignment_agencyId_leadId_createdAt_idx" ON "LeadAssignment"("agencyId", "leadId", "createdAt");

-- CreateIndex
CREATE INDEX "FollowUp_agencyId_status_scheduledAt_idx" ON "FollowUp"("agencyId", "status", "scheduledAt");

-- CreateIndex
CREATE INDEX "FollowUp_agencyId_leadId_scheduledAt_idx" ON "FollowUp"("agencyId", "leadId", "scheduledAt");

-- CreateIndex
CREATE INDEX "FollowUp_agencyId_studentId_scheduledAt_idx" ON "FollowUp"("agencyId", "studentId", "scheduledAt");

-- CreateIndex
CREATE INDEX "FollowUp_agencyId_assignedMembershipId_status_scheduledAt_idx" ON "FollowUp"("agencyId", "assignedMembershipId", "status", "scheduledAt");

-- CreateIndex
CREATE UNIQUE INDEX "FollowUp_agencyId_id_key" ON "FollowUp"("agencyId", "id");

-- CreateIndex
CREATE INDEX "Student_agencyId_status_idx" ON "Student"("agencyId", "status");

-- CreateIndex
CREATE INDEX "Student_agencyId_branchId_status_idx" ON "Student"("agencyId", "branchId", "status");

-- CreateIndex
CREATE INDEX "Student_agencyId_assignedMembershipId_idx" ON "Student"("agencyId", "assignedMembershipId");

-- CreateIndex
CREATE INDEX "Student_agencyId_phoneE164_idx" ON "Student"("agencyId", "phoneE164");

-- CreateIndex
CREATE INDEX "Student_agencyId_email_idx" ON "Student"("agencyId", "email");

-- CreateIndex
CREATE UNIQUE INDEX "Student_agencyId_id_key" ON "Student"("agencyId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "Student_agencyId_leadId_key" ON "Student"("agencyId", "leadId");

-- CreateIndex
CREATE UNIQUE INDEX "Student_agencyId_referenceNo_key" ON "Student"("agencyId", "referenceNo");

-- CreateIndex
CREATE INDEX "StudentPassport_agencyId_keyVersion_idx" ON "StudentPassport"("agencyId", "keyVersion");

-- CreateIndex
CREATE UNIQUE INDEX "StudentPassport_agencyId_studentId_key" ON "StudentPassport"("agencyId", "studentId");

-- CreateIndex
CREATE INDEX "Education_agencyId_studentId_idx" ON "Education"("agencyId", "studentId");

-- CreateIndex
CREATE INDEX "TestScore_agencyId_studentId_idx" ON "TestScore"("agencyId", "studentId");

-- CreateIndex
CREATE INDEX "Note_agencyId_leadId_createdAt_idx" ON "Note"("agencyId", "leadId", "createdAt");

-- CreateIndex
CREATE INDEX "Note_agencyId_studentId_createdAt_idx" ON "Note"("agencyId", "studentId", "createdAt");

-- CreateIndex
CREATE INDEX "ActivityLog_agencyId_leadId_createdAt_idx" ON "ActivityLog"("agencyId", "leadId", "createdAt");

-- CreateIndex
CREATE INDEX "ActivityLog_agencyId_studentId_createdAt_idx" ON "ActivityLog"("agencyId", "studentId", "createdAt");

-- CreateIndex
CREATE INDEX "ConsentRecord_agencyId_leadId_idx" ON "ConsentRecord"("agencyId", "leadId");

-- CreateIndex
CREATE INDEX "ConsentRecord_agencyId_studentId_idx" ON "ConsentRecord"("agencyId", "studentId");

-- CreateIndex
CREATE UNIQUE INDEX "ConsentRecord_agencyId_id_key" ON "ConsentRecord"("agencyId", "id");

-- AddForeignKey
ALTER TABLE "LeadSource" ADD CONSTRAINT "LeadSource_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "Agency"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Lead" ADD CONSTRAINT "Lead_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "Agency"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Lead" ADD CONSTRAINT "Lead_agencyId_branchId_fkey" FOREIGN KEY ("agencyId", "branchId") REFERENCES "Branch"("agencyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Lead" ADD CONSTRAINT "Lead_agencyId_sourceId_fkey" FOREIGN KEY ("agencyId", "sourceId") REFERENCES "LeadSource"("agencyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Lead" ADD CONSTRAINT "Lead_agencyId_assignedMembershipId_fkey" FOREIGN KEY ("agencyId", "assignedMembershipId") REFERENCES "Membership"("agencyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Lead" ADD CONSTRAINT "Lead_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Lead" ADD CONSTRAINT "Lead_archivedByUserId_fkey" FOREIGN KEY ("archivedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LeadStatusChange" ADD CONSTRAINT "LeadStatusChange_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "Agency"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LeadStatusChange" ADD CONSTRAINT "LeadStatusChange_agencyId_leadId_fkey" FOREIGN KEY ("agencyId", "leadId") REFERENCES "Lead"("agencyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LeadStatusChange" ADD CONSTRAINT "LeadStatusChange_changedByUserId_fkey" FOREIGN KEY ("changedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LeadAssignment" ADD CONSTRAINT "LeadAssignment_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "Agency"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LeadAssignment" ADD CONSTRAINT "LeadAssignment_agencyId_leadId_fkey" FOREIGN KEY ("agencyId", "leadId") REFERENCES "Lead"("agencyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LeadAssignment" ADD CONSTRAINT "LeadAssignment_agencyId_fromMembershipId_fkey" FOREIGN KEY ("agencyId", "fromMembershipId") REFERENCES "Membership"("agencyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LeadAssignment" ADD CONSTRAINT "LeadAssignment_agencyId_toMembershipId_fkey" FOREIGN KEY ("agencyId", "toMembershipId") REFERENCES "Membership"("agencyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LeadAssignment" ADD CONSTRAINT "LeadAssignment_agencyId_fromBranchId_fkey" FOREIGN KEY ("agencyId", "fromBranchId") REFERENCES "Branch"("agencyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LeadAssignment" ADD CONSTRAINT "LeadAssignment_agencyId_toBranchId_fkey" FOREIGN KEY ("agencyId", "toBranchId") REFERENCES "Branch"("agencyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LeadAssignment" ADD CONSTRAINT "LeadAssignment_assignedByUserId_fkey" FOREIGN KEY ("assignedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FollowUp" ADD CONSTRAINT "FollowUp_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "Agency"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FollowUp" ADD CONSTRAINT "FollowUp_agencyId_leadId_fkey" FOREIGN KEY ("agencyId", "leadId") REFERENCES "Lead"("agencyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FollowUp" ADD CONSTRAINT "FollowUp_agencyId_studentId_fkey" FOREIGN KEY ("agencyId", "studentId") REFERENCES "Student"("agencyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FollowUp" ADD CONSTRAINT "FollowUp_agencyId_branchId_fkey" FOREIGN KEY ("agencyId", "branchId") REFERENCES "Branch"("agencyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FollowUp" ADD CONSTRAINT "FollowUp_agencyId_assignedMembershipId_fkey" FOREIGN KEY ("agencyId", "assignedMembershipId") REFERENCES "Membership"("agencyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FollowUp" ADD CONSTRAINT "FollowUp_completedByUserId_fkey" FOREIGN KEY ("completedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FollowUp" ADD CONSTRAINT "FollowUp_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Student" ADD CONSTRAINT "Student_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "Agency"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Student" ADD CONSTRAINT "Student_agencyId_branchId_fkey" FOREIGN KEY ("agencyId", "branchId") REFERENCES "Branch"("agencyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Student" ADD CONSTRAINT "Student_agencyId_leadId_fkey" FOREIGN KEY ("agencyId", "leadId") REFERENCES "Lead"("agencyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Student" ADD CONSTRAINT "Student_agencyId_assignedMembershipId_fkey" FOREIGN KEY ("agencyId", "assignedMembershipId") REFERENCES "Membership"("agencyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Student" ADD CONSTRAINT "Student_agencyId_convertedForMembershipId_fkey" FOREIGN KEY ("agencyId", "convertedForMembershipId") REFERENCES "Membership"("agencyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Student" ADD CONSTRAINT "Student_convertedByUserId_fkey" FOREIGN KEY ("convertedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudentPassport" ADD CONSTRAINT "StudentPassport_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "Agency"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudentPassport" ADD CONSTRAINT "StudentPassport_agencyId_studentId_fkey" FOREIGN KEY ("agencyId", "studentId") REFERENCES "Student"("agencyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudentPassport" ADD CONSTRAINT "StudentPassport_updatedByUserId_fkey" FOREIGN KEY ("updatedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Education" ADD CONSTRAINT "Education_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "Agency"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Education" ADD CONSTRAINT "Education_agencyId_studentId_fkey" FOREIGN KEY ("agencyId", "studentId") REFERENCES "Student"("agencyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TestScore" ADD CONSTRAINT "TestScore_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "Agency"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TestScore" ADD CONSTRAINT "TestScore_agencyId_studentId_fkey" FOREIGN KEY ("agencyId", "studentId") REFERENCES "Student"("agencyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Note" ADD CONSTRAINT "Note_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "Agency"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Note" ADD CONSTRAINT "Note_agencyId_leadId_fkey" FOREIGN KEY ("agencyId", "leadId") REFERENCES "Lead"("agencyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Note" ADD CONSTRAINT "Note_agencyId_studentId_fkey" FOREIGN KEY ("agencyId", "studentId") REFERENCES "Student"("agencyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Note" ADD CONSTRAINT "Note_authorUserId_fkey" FOREIGN KEY ("authorUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ActivityLog" ADD CONSTRAINT "ActivityLog_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "Agency"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ActivityLog" ADD CONSTRAINT "ActivityLog_agencyId_leadId_fkey" FOREIGN KEY ("agencyId", "leadId") REFERENCES "Lead"("agencyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ActivityLog" ADD CONSTRAINT "ActivityLog_agencyId_studentId_fkey" FOREIGN KEY ("agencyId", "studentId") REFERENCES "Student"("agencyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ActivityLog" ADD CONSTRAINT "ActivityLog_actorUserId_fkey" FOREIGN KEY ("actorUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ConsentRecord" ADD CONSTRAINT "ConsentRecord_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "Agency"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ConsentRecord" ADD CONSTRAINT "ConsentRecord_agencyId_leadId_fkey" FOREIGN KEY ("agencyId", "leadId") REFERENCES "Lead"("agencyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ConsentRecord" ADD CONSTRAINT "ConsentRecord_agencyId_studentId_fkey" FOREIGN KEY ("agencyId", "studentId") REFERENCES "Student"("agencyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ConsentRecord" ADD CONSTRAINT "ConsentRecord_recordedByUserId_fkey" FOREIGN KEY ("recordedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ConsentRecord" ADD CONSTRAINT "ConsentRecord_withdrawnByUserId_fkey" FOREIGN KEY ("withdrawnByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ConsentRecord" ADD CONSTRAINT "ConsentRecord_agencyId_copiedFromId_fkey" FOREIGN KEY ("agencyId", "copiedFromId") REFERENCES "ConsentRecord"("agencyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- -----------------------------------------------------------------------------
-- Integrity rules enforced by the database (the application validates too).
-- -----------------------------------------------------------------------------

-- Each follow-up, note and consent belongs to exactly ONE lead or student.
ALTER TABLE "FollowUp" ADD CONSTRAINT "FollowUp_exactly_one_parent" CHECK (num_nonnulls("leadId", "studentId") = 1);
ALTER TABLE "Note" ADD CONSTRAINT "Note_exactly_one_parent" CHECK (num_nonnulls("leadId", "studentId") = 1);
ALTER TABLE "ConsentRecord" ADD CONSTRAINT "ConsentRecord_exactly_one_parent" CHECK (num_nonnulls("leadId", "studentId") = 1);
-- Activity entries relate to a lead, a student, or both (a conversion).
ALTER TABLE "ActivityLog" ADD CONSTRAINT "ActivityLog_has_parent" CHECK (num_nonnulls("leadId", "studentId") >= 1);

-- Normalised contact data.
ALTER TABLE "Lead" ADD CONSTRAINT "Lead_email_lowercase" CHECK ("email" IS NULL OR "email" = lower("email"));
ALTER TABLE "Student" ADD CONSTRAINT "Student_email_lowercase" CHECK ("email" IS NULL OR "email" = lower("email"));
ALTER TABLE "Lead" ADD CONSTRAINT "Lead_phoneE164_format" CHECK ("phoneE164" IS NULL OR "phoneE164" ~ '^\+[1-9][0-9]{6,14}$');
ALTER TABLE "Lead" ADD CONSTRAINT "Lead_altPhoneE164_format" CHECK ("altPhoneE164" IS NULL OR "altPhoneE164" ~ '^\+[1-9][0-9]{6,14}$');
ALTER TABLE "Student" ADD CONSTRAINT "Student_phoneE164_format" CHECK ("phoneE164" IS NULL OR "phoneE164" ~ '^\+[1-9][0-9]{6,14}$');
ALTER TABLE "Lead" ADD CONSTRAINT "Lead_intake_format" CHECK ("intake" IS NULL OR "intake" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$');
ALTER TABLE "Student" ADD CONSTRAINT "Student_intake_format" CHECK ("intake" IS NULL OR "intake" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$');

-- Lifecycle consistency.
ALTER TABLE "Lead" ADD CONSTRAINT "Lead_converted_has_timestamp" CHECK (("status" = 'CONVERTED') = ("convertedAt" IS NOT NULL));
ALTER TABLE "Lead" ADD CONSTRAINT "Lead_lost_has_reason" CHECK ("status" <> 'LOST' OR "lostReason" IS NOT NULL);
ALTER TABLE "Lead" ADD CONSTRAINT "Lead_budget_nonnegative" CHECK ("budget" IS NULL OR "budget" >= 0);
ALTER TABLE "FollowUp" ADD CONSTRAINT "FollowUp_completion_consistent" CHECK (("status" = 'COMPLETED') = ("completedAt" IS NOT NULL));
ALTER TABLE "ConsentRecord" ADD CONSTRAINT "ConsentRecord_withdrawal_consistent" CHECK (("status" = 'WITHDRAWN') = ("withdrawnAt" IS NOT NULL));

-- Passport: ciphertext only (never a raw number) — format "v<version>:<iv>:<tag>:<data>".
ALTER TABLE "StudentPassport" ADD CONSTRAINT "StudentPassport_ciphertext_format" CHECK ("numberCiphertext" ~ '^v[0-9]+:[A-Za-z0-9_-]+:[A-Za-z0-9_-]+:[A-Za-z0-9_-]+$');
ALTER TABLE "StudentPassport" ADD CONSTRAINT "StudentPassport_last4_format" CHECK (length("numberLast4") BETWEEN 1 AND 4);

-- Plausible test scores (all supported tests fit 0–200).
ALTER TABLE "TestScore" ADD CONSTRAINT "TestScore_ranges" CHECK (
  ("overall" IS NULL OR "overall" BETWEEN 0 AND 200) AND ("listening" IS NULL OR "listening" BETWEEN 0 AND 200) AND
  ("reading" IS NULL OR "reading" BETWEEN 0 AND 200) AND ("writing" IS NULL OR "writing" BETWEEN 0 AND 200) AND
  ("speaking" IS NULL OR "speaking" BETWEEN 0 AND 200));
ALTER TABLE "Education" ADD CONSTRAINT "Education_years" CHECK (("startYear" IS NULL OR "startYear" BETWEEN 1950 AND 2100) AND ("endYear" IS NULL OR "endYear" BETWEEN 1950 AND 2100) AND ("backlogs" IS NULL OR "backlogs" >= 0));
