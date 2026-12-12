-- CreateEnum
CREATE TYPE "SyncFrequency" AS ENUM ('MANUAL', 'DAILY', 'WEEKLY');

-- AlterTable
ALTER TABLE "DataSource" ADD COLUMN     "lastSyncAttemptAt" TIMESTAMP(3),
ADD COLUMN     "lastSyncError" TEXT,
ADD COLUMN     "nextSyncAt" TIMESTAMP(3),
ADD COLUMN     "syncDayOfWeek" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN     "syncFailureCount" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "syncFrequency" "SyncFrequency" NOT NULL DEFAULT 'MANUAL',
ADD COLUMN     "syncHour" INTEGER NOT NULL DEFAULT 2;

-- CreateIndex
CREATE INDEX "DataSource_syncFrequency_nextSyncAt_idx" ON "DataSource"("syncFrequency", "nextSyncAt");

