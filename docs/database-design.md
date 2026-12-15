# Database design

PostgreSQL with Prisma. The schema is in [`schema.prisma`](../packages/database/prisma/schema.prisma). Each phase adds the tables it uses.

## Current tables

| Table | Purpose | Key constraints |
|---|---|---|
| `User` | Account, role, timezone, job defaults, notification preferences | Unique `email`, stored in lower case |
| `Job` | What to run, and its current status | Unique `(userId, idempotencyKey)` and `(scheduleId, scheduledFor)` |
| `JobSchedule` | Recurring schedule and its next run time | |
| `JobExecution` | One row per attempt, never reused | Unique `(jobId, runNumber, attemptNumber)` |
| `ExecutionLog` | Log lines of an attempt | At most 200 per attempt |
| `Worker` | One row per worker process start | |
| `SideEffect` | Remembers actions on other systems | Primary key is the idempotency key |
| `SimulatedEmail` | Stands in for an external email provider | Unique `idempotencyKey` |
| `JobArtifact` | Uploaded inputs and generated outputs | Unique `executionId`; size-capped per user |
| `AuditLog` | Who did what | `userId` becomes null if the user is deleted |

Job indexes:

- `(userId, createdAt)` and `(userId, status, createdAt)` serve the jobs table.
- `(status, updatedAt)` serves the dispatcher, which looks for jobs that are not queued yet.

The `JobSchedule` index `(isActive, nextRunAt)` serves the scheduler's search for due schedules.

`dispatchVersion` identifies the current queue message for a job; see [Architecture](architecture.md#edits-and-cancellation). `queuedAt` records when a job became ready to run, for measuring waiting time.

## Planned tables

| Table | Phase | Purpose |
|---|---|---|
| `QueueSnapshot` | 10 | Queue depth over time |

## Decisions

- **IDs are UUIDv7.** They are hard to guess, and because they are time-ordered they index better than random UUIDs.
- **Timestamps are `timestamptz`**, stored in UTC and converted only for display.
- **Payloads are `jsonb`.** Each job type has a different shape, and Zod validates it before storage.
- **Worker totals are counted from executions** rather than stored, so they cannot drift.
- **A result, its output file and the new job status are saved in one transaction.**
- **Deleting a job archives it**, so history and analytics stay complete.
- **An action and its audit record share a transaction**, so neither exists without the other.
