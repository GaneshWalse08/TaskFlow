-- AlterTable
ALTER TABLE "Job" ADD COLUMN     "scheduleId" UUID,
ADD COLUMN     "scheduledFor" TIMESTAMPTZ(3);

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "notifyOnFailure" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "notifyOnSuccess" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "JobSchedule" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "type" "JobType" NOT NULL,
    "payload" JSONB NOT NULL,
    "priority" "JobPriority" NOT NULL DEFAULT 'NORMAL',
    "maxAttempts" INTEGER NOT NULL,
    "backoffType" "BackoffType" NOT NULL,
    "backoffDelayMs" INTEGER NOT NULL,
    "timeoutSeconds" INTEGER NOT NULL,
    "cronExpression" TEXT NOT NULL,
    "timezone" TEXT NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "nextRunAt" TIMESTAMPTZ(3),
    "lastRunAt" TIMESTAMPTZ(3),
    "lastSkippedAt" TIMESTAMPTZ(3),
    "lastSkipReason" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "JobSchedule_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "JobSchedule_userId_createdAt_idx" ON "JobSchedule"("userId", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "JobSchedule_isActive_nextRunAt_idx" ON "JobSchedule"("isActive", "nextRunAt");

-- CreateIndex
CREATE UNIQUE INDEX "Job_scheduleId_scheduledFor_key" ON "Job"("scheduleId", "scheduledFor");

-- AddForeignKey
ALTER TABLE "Job" ADD CONSTRAINT "Job_scheduleId_fkey" FOREIGN KEY ("scheduleId") REFERENCES "JobSchedule"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JobSchedule" ADD CONSTRAINT "JobSchedule_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
