-- AlterTable
ALTER TABLE "Application" ADD COLUMN     "attributes" JSONB;

-- AlterTable
ALTER TABLE "Employee" ADD COLUMN     "attributes" JSONB;

-- AlterTable
ALTER TABLE "FieldMapping" ADD COLUMN     "customLabel" TEXT,
ADD COLUMN     "customType" TEXT,
ADD COLUMN     "sensitiveCategory" TEXT;

-- AlterTable
ALTER TABLE "Offer" ADD COLUMN     "attributes" JSONB;

-- AlterTable
ALTER TABLE "PipelineRole" ADD COLUMN     "attributes" JSONB;

-- CreateTable
CREATE TABLE "FieldDefinition" (
    "id" TEXT NOT NULL,
    "organisationId" TEXT NOT NULL,
    "entity" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "allowedValues" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "source" TEXT NOT NULL DEFAULT 'import',
    "dataSourceId" TEXT,
    "restricted" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FieldDefinition_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "FieldDefinition_organisationId_idx" ON "FieldDefinition"("organisationId");

-- CreateIndex
CREATE UNIQUE INDEX "FieldDefinition_organisationId_entity_key_key" ON "FieldDefinition"("organisationId", "entity", "key");

-- AddForeignKey
ALTER TABLE "FieldDefinition" ADD CONSTRAINT "FieldDefinition_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "Organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

