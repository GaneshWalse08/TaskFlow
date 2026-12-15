# Demo guide

A walk through TaskFlow in about ten minutes. It needs Docker, Node.js 24.11 or later, and ports 8080, 5432 and 6380.

## Prepare

```sh
npm install
npm run setup
docker compose up -d --build --wait web worker
npm run demo:data
```

The last command creates an account with about 40 real jobs and prints its email and password. Sign in at <http://localhost:8080>.

## 1. Live processing

Open **Overview** right after signing in. The batch jobs are still running: the figures change without reloading, and the workers panel shows the slots in use.

Say: *the browser holds a WebSocket to the API. Workers publish each change through Redis, and the page then reads the new state from the API.*

## 2. Create a job

**Create job** > *CSV processing*. Paste a few lines, name a column to summarise, and create it. The job page shows it waiting, running and completed, with the result and log lines.

Say: *the API only stores and queues the job. A separate worker process did the calculation, in its own thread.*

## 3. Failure and retry

Open **Flaky import** in **Jobs**. It failed twice and then succeeded. Every attempt has its own entry, and the timeline shows the growing delays.

Open **Broken export**. Its error is permanent, so it was not retried. Use **Run again** to start a second run and watch the notification.

## 4. Kill a worker

The main point of the project. In a terminal:

```sh
npm run demo:crash
```

It starts an 8 second job, kills the container that runs it, and waits. After 30 to 60 seconds another worker takes over and finishes. Keep **Workers** open to see one go offline.

Say: *the job was not lost, because its queue entry is locked rather than removed. When the lock expired, another worker claimed it. The first attempt is recorded as stalled, and does not count as a retry.*

## 5. Duplicate protection

Say: *a job can run twice, if a worker dies after acting but before recording it. So the email handler stores an idempotency key first. A test kills a worker straight after sending and checks that one email exists.* The test is in [`crash.test.ts`](../tests/integration/crash.test.ts).

## 6. Schedules

Open **Schedules**. *Cache warm-up* runs every minute, each time as a separate job. Pause and resume it.

Say: *creating the job and moving the schedule to its next run is one database transaction, so a restart cannot skip or repeat a run.*

## 7. Metrics and traces

**Analytics** > *Platform* > *1 hour* shows throughput, waiting time, backlog and worker use. Then copy a job ID from its page:

```sh
npm run trace -- <job ID>
```

It prints the log lines of that job from the API and the worker in order.

## Questions to expect

| Question | Short answer | More |
|---|---|---|
| Why PostgreSQL and Redis? | PostgreSQL is the truth; Redis delivers quickly and can be rebuilt | [Architecture](architecture.md) |
| What if the API stops between saving and queueing? | A dispatcher finds jobs that were saved but not queued | [Architecture](architecture.md#getting-a-job-into-the-queue) |
| Is it exactly once? | No. At least once, with repeats made harmless | [Failure recovery](failure-recovery.md) |
| What if a frozen worker wakes up? | Its result is refused, because its attempt was closed | [Failure recovery](failure-recovery.md#late-results) |
| How far does it scale? | Measured, with the limits | [Benchmark report](benchmark-report.md) |

## Clean up

`docker compose down` stops everything and keeps the data. Adding `--volumes` **deletes all data** as well.
