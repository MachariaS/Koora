-- CreateTable
CREATE TABLE "DatasetLink" (
    "id" TEXT NOT NULL,
    "organisationId" TEXT NOT NULL,
    "fromField" TEXT NOT NULL,
    "toField" TEXT NOT NULL,
    "createdByUserId" TEXT,
    "archivedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DatasetLink_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "DatasetLink_organisationId_archivedAt_idx" ON "DatasetLink"("organisationId", "archivedAt");

-- AddForeignKey
ALTER TABLE "DatasetLink" ADD CONSTRAINT "DatasetLink_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "Organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;
