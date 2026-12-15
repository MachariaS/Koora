-- AlterEnum
ALTER TYPE "Role" ADD VALUE 'VIEWER';

-- AlterTable
ALTER TABLE "Organisation" ADD COLUMN     "ownerTransferFromId" TEXT,
ADD COLUMN     "ownerTransferRequestedAt" TIMESTAMP(3),
ADD COLUMN     "ownerTransferToId" TEXT;

-- An organisation has one Owner from now on (O3): invites still waiting to
-- make someone an Owner make them an Admin instead.
UPDATE "Invite" SET "role" = 'ADMIN' WHERE "role" = 'OWNER' AND "acceptedAt" IS NULL;
