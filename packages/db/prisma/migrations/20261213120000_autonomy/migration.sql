-- CreateEnum
CREATE TYPE "AutonomyLevel" AS ENUM ('SUGGEST', 'ASK_FIRST', 'AUTO_WITH_UNDO', 'SCHEDULED');

-- CreateEnum
CREATE TYPE "Cadence" AS ENUM ('DAILY', 'WEEKLY');

-- AlterTable
ALTER TABLE "DashboardVersion" ADD COLUMN     "taskId" TEXT;

-- AlterTable
ALTER TABLE "Organisation" ADD COLUMN     "defaultAutonomy" "AutonomyLevel" NOT NULL DEFAULT 'ASK_FIRST',
ADD COLUMN     "maxAutonomy" "AutonomyLevel" NOT NULL DEFAULT 'SCHEDULED';

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "autonomyLevel" "AutonomyLevel";

-- CreateTable
CREATE TABLE "AgentTask" (
    "id" TEXT NOT NULL,
    "organisationId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "layoutId" TEXT NOT NULL,
    "prompt" TEXT NOT NULL,
    "cadence" "Cadence" NOT NULL DEFAULT 'WEEKLY',
    "dayOfWeek" INTEGER NOT NULL DEFAULT 1,
    "hour" INTEGER NOT NULL DEFAULT 6,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "lastRunAt" TIMESTAMP(3),
    "lastStatus" TEXT,
    "lastVersionId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AgentTask_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AgentTask_organisationId_idx" ON "AgentTask"("organisationId");

-- CreateIndex
CREATE INDEX "AgentTask_enabled_hour_idx" ON "AgentTask"("enabled", "hour");

-- AddForeignKey
ALTER TABLE "AgentTask" ADD CONSTRAINT "AgentTask_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "Organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AgentTask" ADD CONSTRAINT "AgentTask_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AgentTask" ADD CONSTRAINT "AgentTask_layoutId_fkey" FOREIGN KEY ("layoutId") REFERENCES "DashboardLayout"("id") ON DELETE CASCADE ON UPDATE CASCADE;

