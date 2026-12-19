-- Calculated fields (D1.5): a formula over one record's fields.
CREATE TABLE "CalculatedField" (
    "id" TEXT NOT NULL,
    "organisationId" TEXT NOT NULL,
    "entity" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "description" TEXT,
    "formula" TEXT NOT NULL,
    "createdByUserId" TEXT,
    "archivedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CalculatedField_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "CalculatedField_organisationId_entity_key_key" ON "CalculatedField"("organisationId", "entity", "key");
CREATE INDEX "CalculatedField_organisationId_archivedAt_idx" ON "CalculatedField"("organisationId", "archivedAt");

ALTER TABLE "CalculatedField" ADD CONSTRAINT "CalculatedField_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "Organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;
