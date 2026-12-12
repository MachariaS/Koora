-- CreateEnum
CREATE TYPE "ChangeAuthor" AS ENUM ('USER', 'AGENT');

-- CreateEnum
CREATE TYPE "VersionStatus" AS ENUM ('PROPOSED', 'APPLIED', 'PARTIAL', 'REJECTED', 'UNDONE');

-- CreateTable
CREATE TABLE "DashboardVersion" (
    "id" TEXT NOT NULL,
    "organisationId" TEXT NOT NULL,
    "layoutId" TEXT,
    "authorType" "ChangeAuthor" NOT NULL DEFAULT 'AGENT',
    "userId" TEXT,
    "prompt" TEXT NOT NULL,
    "summary" TEXT NOT NULL,
    "items" JSONB NOT NULL,
    "appliedItemIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "newDashboardName" TEXT,
    "status" "VersionStatus" NOT NULL DEFAULT 'PROPOSED',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "appliedAt" TIMESTAMP(3),
    "closedAt" TIMESTAMP(3),
    "undoneAt" TIMESTAMP(3),

    CONSTRAINT "DashboardVersion_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "DashboardVersion_organisationId_layoutId_createdAt_idx" ON "DashboardVersion"("organisationId", "layoutId", "createdAt");

-- AddForeignKey
ALTER TABLE "DashboardVersion" ADD CONSTRAINT "DashboardVersion_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "Organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DashboardVersion" ADD CONSTRAINT "DashboardVersion_layoutId_fkey" FOREIGN KEY ("layoutId") REFERENCES "DashboardLayout"("id") ON DELETE CASCADE ON UPDATE CASCADE;

