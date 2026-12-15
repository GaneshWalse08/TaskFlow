-- AlterTable
ALTER TABLE "Job" ADD COLUMN     "dispatchVersion" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN     "queuedAt" TIMESTAMPTZ(3);
