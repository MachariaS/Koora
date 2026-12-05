-- Brings the migration history in line with schema.prisma. These changes were
-- applied to local databases with `prisma db push` during Phase 1/2 and never
-- captured as a migration.

-- AlterEnum
ALTER TYPE "ImportStatus" ADD VALUE IF NOT EXISTS 'MAPPED_PENDING' AFTER 'PROCESSING';

-- AlterTable
ALTER TABLE "FieldMapping" ADD COLUMN IF NOT EXISTS "aiSuggested" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "ImportRun" ADD COLUMN IF NOT EXISTS "metadata" JSONB;

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Employee_organisationId_startDate_idx" ON "Employee"("organisationId", "startDate");
CREATE INDEX IF NOT EXISTS "Employee_organisationId_endDate_idx" ON "Employee"("organisationId", "endDate");
CREATE INDEX IF NOT EXISTS "PipelineRole_organisationId_status_idx" ON "PipelineRole"("organisationId", "status");
CREATE INDEX IF NOT EXISTS "Application_pipelineRoleId_stage_idx" ON "Application"("pipelineRoleId", "stage");
