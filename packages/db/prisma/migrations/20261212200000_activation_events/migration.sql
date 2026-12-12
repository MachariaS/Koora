-- CreateEnum
CREATE TYPE "ActivationStep" AS ENUM ('SIGNED_UP', 'SOURCE_CONNECTED', 'IMPORT_COMPLETED', 'DASHBOARD_VIEWED');

-- CreateTable
CREATE TABLE "ActivationEvent" (
    "id" TEXT NOT NULL,
    "organisationId" TEXT NOT NULL,
    "step" "ActivationStep" NOT NULL,
    "occurredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ActivationEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ActivationEvent_organisationId_step_key" ON "ActivationEvent"("organisationId", "step");

-- AddForeignKey
ALTER TABLE "ActivationEvent" ADD CONSTRAINT "ActivationEvent_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "Organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Backfill (F1.7): the first time each existing organisation reached each step, taken from the
-- data already stored. Dashboard views were never recorded, so DASHBOARD_VIEWED starts empty.
INSERT INTO "ActivationEvent" ("id", "organisationId", "step", "occurredAt")
SELECT gen_random_uuid()::text, o."id", 'SIGNED_UP', o."createdAt"
FROM "Organisation" o;

INSERT INTO "ActivationEvent" ("id", "organisationId", "step", "occurredAt")
SELECT gen_random_uuid()::text, ds."organisationId", 'SOURCE_CONNECTED', MIN(ds."createdAt")
FROM "DataSource" ds
GROUP BY ds."organisationId";

INSERT INTO "ActivationEvent" ("id", "organisationId", "step", "occurredAt")
SELECT gen_random_uuid()::text, ds."organisationId", 'IMPORT_COMPLETED', MIN(ir."completedAt")
FROM "ImportRun" ir
JOIN "DataSource" ds ON ds."id" = ir."dataSourceId"
WHERE ir."status" = 'COMPLETE' AND ir."completedAt" IS NOT NULL AND COALESCE(ir."rowsProcessed", 0) > 0
GROUP BY ds."organisationId";
