-- Phase 2: agency profile, logo, branch managers, invitations, role policies.
-- Additive only (new nullable columns / new tables).

-- AlterTable
ALTER TABLE "Agency" ADD COLUMN     "about" TEXT,
ADD COLUMN     "establishedYear" INTEGER,
ADD COLUMN     "registrationNumber" TEXT;

-- AlterTable
ALTER TABLE "Branch" ADD COLUMN     "addressLine2" TEXT,
ADD COLUMN     "managerMembershipId" UUID;

-- AlterTable
ALTER TABLE "Membership" ADD COLUMN     "deactivatedAt" TIMESTAMP(3),
ADD COLUMN     "removedAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "AgencyLogo" (
    "agencyId" UUID NOT NULL,
    "data" BYTEA NOT NULL,
    "mimeType" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AgencyLogo_pkey" PRIMARY KEY ("agencyId")
);

-- CreateTable
CREATE TABLE "Invitation" (
    "id" UUID NOT NULL,
    "agencyId" UUID NOT NULL,
    "email" TEXT NOT NULL,
    "role" "MembershipRole" NOT NULL,
    "branchId" UUID,
    "tokenHash" TEXT NOT NULL,
    "invitedById" UUID NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "acceptedAt" TIMESTAMP(3),
    "acceptedByUserId" UUID,
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Invitation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AgencyRolePolicy" (
    "id" UUID NOT NULL,
    "agencyId" UUID NOT NULL,
    "role" "MembershipRole" NOT NULL,
    "permissions" TEXT[],
    "updatedById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AgencyRolePolicy_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Invitation_tokenHash_key" ON "Invitation"("tokenHash");

-- CreateIndex
CREATE INDEX "Invitation_agencyId_createdAt_idx" ON "Invitation"("agencyId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "Invitation_agencyId_id_key" ON "Invitation"("agencyId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "Invitation_one_open_per_email" ON "Invitation"("agencyId", "email") WHERE ("acceptedAt" IS NULL AND "revokedAt" IS NULL);

-- CreateIndex
CREATE UNIQUE INDEX "AgencyRolePolicy_agencyId_role_key" ON "AgencyRolePolicy"("agencyId", "role");

-- CreateIndex
CREATE UNIQUE INDEX "Branch_agencyId_managerMembershipId_key" ON "Branch"("agencyId", "managerMembershipId");

-- CreateIndex
CREATE UNIQUE INDEX "Branch_one_head_office_per_agency" ON "Branch"("agencyId") WHERE ("isHeadOffice" = true AND "deletedAt" IS NULL);

-- AddForeignKey
ALTER TABLE "AgencyLogo" ADD CONSTRAINT "AgencyLogo_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "Agency"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Branch" ADD CONSTRAINT "Branch_agencyId_managerMembershipId_fkey" FOREIGN KEY ("agencyId", "managerMembershipId") REFERENCES "Membership"("agencyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Invitation" ADD CONSTRAINT "Invitation_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "Agency"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Invitation" ADD CONSTRAINT "Invitation_agencyId_branchId_fkey" FOREIGN KEY ("agencyId", "branchId") REFERENCES "Branch"("agencyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Invitation" ADD CONSTRAINT "Invitation_invitedById_fkey" FOREIGN KEY ("invitedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Invitation" ADD CONSTRAINT "Invitation_acceptedByUserId_fkey" FOREIGN KEY ("acceptedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AgencyRolePolicy" ADD CONSTRAINT "AgencyRolePolicy_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "Agency"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Defence in depth: constraints the application also validates.
ALTER TABLE "AgencyLogo" ADD CONSTRAINT "AgencyLogo_size_limit" CHECK ("sizeBytes" > 0 AND "sizeBytes" <= 524288);
ALTER TABLE "AgencyLogo" ADD CONSTRAINT "AgencyLogo_raster_only" CHECK ("mimeType" IN ('image/png', 'image/jpeg', 'image/webp'));
ALTER TABLE "Invitation" ADD CONSTRAINT "Invitation_email_lowercase" CHECK ("email" = lower("email"));
