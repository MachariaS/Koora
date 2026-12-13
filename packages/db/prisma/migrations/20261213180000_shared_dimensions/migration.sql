-- CreateTable
CREATE TABLE "DimensionLink" (
    "id" TEXT NOT NULL,
    "organisationId" TEXT NOT NULL,
    "dimension" TEXT NOT NULL,
    "fieldKey" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DimensionLink_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DimensionAlias" (
    "id" TEXT NOT NULL,
    "organisationId" TEXT NOT NULL,
    "dimension" TEXT NOT NULL,
    "alias" TEXT NOT NULL,
    "aliasKey" TEXT NOT NULL,
    "canonical" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DimensionAlias_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "DimensionLink_organisationId_dimension_idx" ON "DimensionLink"("organisationId", "dimension");

-- CreateIndex
CREATE UNIQUE INDEX "DimensionLink_organisationId_fieldKey_key" ON "DimensionLink"("organisationId", "fieldKey");

-- CreateIndex
CREATE UNIQUE INDEX "DimensionAlias_organisationId_dimension_aliasKey_key" ON "DimensionAlias"("organisationId", "dimension", "aliasKey");

-- AddForeignKey
ALTER TABLE "DimensionLink" ADD CONSTRAINT "DimensionLink_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "Organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DimensionAlias" ADD CONSTRAINT "DimensionAlias_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "Organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

