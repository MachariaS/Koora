-- Weekly hiring report (F7): the day the week starts, and the hiring pipeline
-- as it was, so a week can be compared with the one before.
ALTER TABLE "Organisation" ADD COLUMN "weekStart" INTEGER NOT NULL DEFAULT 1;

-- CreateTable
CREATE TABLE "HiringSnapshot" (
    "id" TEXT NOT NULL,
    "organisationId" TEXT NOT NULL,
    "takenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "state" JSONB NOT NULL,

    CONSTRAINT "HiringSnapshot_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "HiringSnapshot_organisationId_takenAt_idx" ON "HiringSnapshot"("organisationId", "takenAt");

-- AddForeignKey
ALTER TABLE "HiringSnapshot" ADD CONSTRAINT "HiringSnapshot_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "Organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;
