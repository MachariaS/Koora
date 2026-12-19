-- CreateEnum
CREATE TYPE "ReportRunStatus" AS ENUM ('DRAFT', 'APPROVED', 'SENT');

-- CreateTable
CREATE TABLE "ReportSchedule" (
    "id" TEXT NOT NULL,
    "organisationId" TEXT NOT NULL,
    "reportKey" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "day" INTEGER NOT NULL DEFAULT 3,
    "hour" INTEGER NOT NULL DEFAULT 8,
    "timezone" TEXT NOT NULL,
    "recipients" JSONB NOT NULL DEFAULT '[]',
    "needsApproval" BOOLEAN NOT NULL DEFAULT true,
    "nextRunAt" TIMESTAMP(3),
    "lastStatus" TEXT,
    "updatedByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ReportSchedule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReportRun" (
    "id" TEXT NOT NULL,
    "organisationId" TEXT NOT NULL,
    "reportKey" TEXT NOT NULL,
    "periodKey" TEXT NOT NULL,
    "status" "ReportRunStatus" NOT NULL DEFAULT 'DRAFT',
    "data" JSONB NOT NULL,
    "commentary" JSONB NOT NULL,
    "hiddenSections" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "recipients" JSONB NOT NULL DEFAULT '[]',
    "revision" INTEGER NOT NULL DEFAULT 1,
    "deliveredTo" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "scheduled" BOOLEAN NOT NULL DEFAULT false,
    "approvedAt" TIMESTAMP(3),
    "approvedByLabel" TEXT,
    "sentAt" TIMESTAMP(3),
    "lastStatus" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ReportRun_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ReportSchedule_enabled_nextRunAt_idx" ON "ReportSchedule"("enabled", "nextRunAt");

-- CreateIndex
CREATE UNIQUE INDEX "ReportSchedule_organisationId_reportKey_key" ON "ReportSchedule"("organisationId", "reportKey");

-- CreateIndex
CREATE INDEX "ReportRun_organisationId_status_createdAt_idx" ON "ReportRun"("organisationId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "ReportRun_organisationId_reportKey_periodKey_idx" ON "ReportRun"("organisationId", "reportKey", "periodKey");

-- AddForeignKey
ALTER TABLE "ReportSchedule" ADD CONSTRAINT "ReportSchedule_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "Organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReportRun" ADD CONSTRAINT "ReportRun_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "Organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

