# Database design

PostgreSQL with Prisma. The schema is in [`schema.prisma`](../packages/database/prisma/schema.prisma). Each phase adds the tables it uses.

## Current tables

| Table | Purpose | Key constraints |
|---|---|---|
| `User` | Account, role, timezone, job defaults | Unique `email`, stored in lower case |
| `Job` | What to run, and its current status | Unique `(userId, idempotencyKey)` |
| `JobArtifact` | Uploaded inputs, later also outputs | Size-capped by the API |
| `AuditLog` | Who did what | `userId` becomes null if the user is deleted |

Job indexes:

- `(userId, createdAt)` and `(userId, status, createdAt)` serve the jobs table.
- `(status, updatedAt)` serves the dispatcher, which looks for jobs that are not queued yet.

`dispatchVersion` identifies the current queue message for a job; see [Architecture](architecture.md#edits-and-cancellation). `queuedAt` records when a job became ready to run, for measuring waiting time.

## Planned tables

| Table | Phase | Purpose |
|---|---|---|
| `Worker` | 5 | Registered workers and heartbeats |
| `JobExecution`, `ExecutionLog` | 5 | One row per attempt, unique on `(jobId, runNumber, attemptNumber)` |
| `SideEffect` | 6 | Idempotency records, unique by key |
| `JobSchedule` | 7 | Recurring schedules; each trigger unique on `(scheduleId, scheduledFor)` |
| `QueueSnapshot` | 10 | Queue depth over time |

## Decisions

- **IDs are UUIDv7.** They are hard to guess, and because they are time-ordered they index better than random UUIDs.
- **Timestamps are `timestamptz`**, stored in UTC and converted only for display.
- **Payloads are `jsonb`.** Each job type has a different shape, and Zod validates it before storage.
- **Deleting a job archives it**, so history and analytics stay complete.
- **An action and its audit record share a transaction**, so neither exists without the other.
