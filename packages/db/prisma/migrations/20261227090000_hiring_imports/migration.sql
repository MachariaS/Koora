-- AlterEnum
ALTER TYPE "OfferStatus" ADD VALUE 'EXPIRED';

-- AlterTable
ALTER TABLE "PipelineRole" ADD COLUMN     "openings" INTEGER NOT NULL DEFAULT 1;

-- AlterTable
ALTER TABLE "Application" ADD COLUMN     "candidateExternalId" TEXT,
ADD COLUMN     "dataSourceId" TEXT,
ALTER COLUMN "candidateName" DROP NOT NULL;

-- AlterTable
ALTER TABLE "Offer" ADD COLUMN     "dataSourceId" TEXT,
ADD COLUMN     "externalId" TEXT,
ADD COLUMN     "respondedAt" TIMESTAMP(3);

-- CreateIndex
CREATE UNIQUE INDEX "Application_dataSourceId_externalId_key" ON "Application"("dataSourceId", "externalId");

-- CreateIndex
CREATE UNIQUE INDEX "Offer_dataSourceId_externalId_key" ON "Offer"("dataSourceId", "externalId");

-- AddForeignKey
ALTER TABLE "Application" ADD CONSTRAINT "Application_dataSourceId_fkey" FOREIGN KEY ("dataSourceId") REFERENCES "DataSource"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Offer" ADD CONSTRAINT "Offer_dataSourceId_fkey" FOREIGN KEY ("dataSourceId") REFERENCES "DataSource"("id") ON DELETE SET NULL ON UPDATE CASCADE;

