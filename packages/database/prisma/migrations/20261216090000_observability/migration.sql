-- AlterTable
ALTER TABLE "Job" ADD COLUMN     "traceId" UUID;

-- CreateTable
CREATE TABLE "QueueSnapshot" (
    "queue" TEXT NOT NULL,
    "sampledAt" TIMESTAMPTZ(0) NOT NULL,
    "waiting" INTEGER NOT NULL,
    "active" INTEGER NOT NULL,
    "delayed" INTEGER NOT NULL,

    CONSTRAINT "QueueSnapshot_pkey" PRIMARY KEY ("sampledAt","queue")
);

-- CreateTable
CREATE TABLE "ErrorReport" (
    "fingerprint" TEXT NOT NULL,
    "service" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "stack" TEXT,
    "context" JSONB NOT NULL,
    "count" INTEGER NOT NULL,
    "firstSeenAt" TIMESTAMPTZ(3) NOT NULL,
    "lastSeenAt" TIMESTAMPTZ(3) NOT NULL,
    "resolvedAt" TIMESTAMPTZ(3),

    CONSTRAINT "ErrorReport_pkey" PRIMARY KEY ("fingerprint")
);

-- CreateIndex
CREATE INDEX "ErrorReport_lastSeenAt_idx" ON "ErrorReport"("lastSeenAt");

-- CreateIndex
CREATE INDEX "JobExecution_completedAt_idx" ON "JobExecution"("completedAt");
