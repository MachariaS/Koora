-- CreateTable
CREATE TABLE "OrgMetric" (
    "id" TEXT NOT NULL,
    "organisationId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "config" JSONB NOT NULL,
    "fieldsUsed" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "createdByUserId" TEXT,
    "versionId" TEXT,
    "itemId" TEXT,
    "archivedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "OrgMetric_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "OrgMetric_organisationId_archivedAt_idx" ON "OrgMetric"("organisationId", "archivedAt");

-- CreateIndex
CREATE UNIQUE INDEX "OrgMetric_organisationId_key_key" ON "OrgMetric"("organisationId", "key");

-- AddForeignKey
ALTER TABLE "OrgMetric" ADD CONSTRAINT "OrgMetric_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "Organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

