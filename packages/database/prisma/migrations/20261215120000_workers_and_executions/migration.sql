-- CreateEnum
CREATE TYPE "ExecutionStatus" AS ENUM ('RUNNING', 'COMPLETED', 'FAILED', 'TIMED_OUT', 'STALLED', 'INTERRUPTED');

-- CreateEnum
CREATE TYPE "WorkerStatus" AS ENUM ('STARTING', 'IDLE', 'PROCESSING', 'STOPPING', 'OFFLINE');

-- CreateEnum
CREATE TYPE "SideEffectStatus" AS ENUM ('STARTED', 'COMPLETED');

-- AlterTable
ALTER TABLE "Job" ADD COLUMN     "runNumber" INTEGER NOT NULL DEFAULT 1;

-- AlterTable
ALTER TABLE "JobArtifact" ADD COLUMN     "executionId" UUID;

-- CreateTable
CREATE TABLE "Worker" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "hostname" TEXT NOT NULL,
    "processId" INTEGER NOT NULL,
    "status" "WorkerStatus" NOT NULL DEFAULT 'STARTING',
    "concurrency" INTEGER NOT NULL,
    "lastHeartbeatAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastActivityAt" TIMESTAMPTZ(3),
    "startedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "stoppedAt" TIMESTAMPTZ(3),

    CONSTRAINT "Worker_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "JobExecution" (
    "id" UUID NOT NULL,
    "jobId" UUID NOT NULL,
    "workerId" UUID,
    "runNumber" INTEGER NOT NULL,
    "attemptNumber" INTEGER NOT NULL,
    "status" "ExecutionStatus" NOT NULL DEFAULT 'RUNNING',
    "startedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMPTZ(3),
    "durationMs" INTEGER,
    "queueWaitMs" INTEGER,
    "errorCode" TEXT,
    "errorMessage" TEXT,
    "output" JSONB,

    CONSTRAINT "JobExecution_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ExecutionLog" (
    "id" BIGSERIAL NOT NULL,
    "executionId" UUID NOT NULL,
    "message" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ExecutionLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SideEffect" (
    "key" TEXT NOT NULL,
    "jobId" UUID NOT NULL,
    "status" "SideEffectStatus" NOT NULL DEFAULT 'STARTED',
    "result" JSONB,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMPTZ(3),

    CONSTRAINT "SideEffect_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "SimulatedEmail" (
    "id" UUID NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "recipient" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SimulatedEmail_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Worker_lastHeartbeatAt_idx" ON "Worker"("lastHeartbeatAt");

-- CreateIndex
CREATE INDEX "JobExecution_workerId_startedAt_idx" ON "JobExecution"("workerId", "startedAt");

-- CreateIndex
CREATE INDEX "JobExecution_status_startedAt_idx" ON "JobExecution"("status", "startedAt");

-- CreateIndex
CREATE UNIQUE INDEX "JobExecution_jobId_runNumber_attemptNumber_key" ON "JobExecution"("jobId", "runNumber", "attemptNumber");

-- CreateIndex
CREATE INDEX "ExecutionLog_executionId_id_idx" ON "ExecutionLog"("executionId", "id");

-- CreateIndex
CREATE INDEX "SideEffect_jobId_idx" ON "SideEffect"("jobId");

-- CreateIndex
CREATE UNIQUE INDEX "SimulatedEmail_idempotencyKey_key" ON "SimulatedEmail"("idempotencyKey");

-- CreateIndex
CREATE UNIQUE INDEX "JobArtifact_executionId_key" ON "JobArtifact"("executionId");

-- AddForeignKey
ALTER TABLE "JobArtifact" ADD CONSTRAINT "JobArtifact_executionId_fkey" FOREIGN KEY ("executionId") REFERENCES "JobExecution"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JobExecution" ADD CONSTRAINT "JobExecution_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "Job"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JobExecution" ADD CONSTRAINT "JobExecution_workerId_fkey" FOREIGN KEY ("workerId") REFERENCES "Worker"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExecutionLog" ADD CONSTRAINT "ExecutionLog_executionId_fkey" FOREIGN KEY ("executionId") REFERENCES "JobExecution"("id") ON DELETE CASCADE ON UPDATE CASCADE;
