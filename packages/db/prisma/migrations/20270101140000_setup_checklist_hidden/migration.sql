-- AlterTable: who hid the setup checklist, for each organisation they belong to (F6)
ALTER TABLE "Membership" ADD COLUMN     "setupHiddenAt" TIMESTAMP(3);
