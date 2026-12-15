# Job lifecycle

```mermaid
stateDiagram-v2
  [*] --> CREATED
  CREATED --> QUEUED
  CREATED --> SCHEDULED
  CREATED --> RUNNING
  SCHEDULED --> QUEUED
  SCHEDULED --> RUNNING
  SCHEDULED --> CREATED: edited
  QUEUED --> RUNNING
  RUNNING --> COMPLETED
  RUNNING --> RETRYING
  RUNNING --> FAILED
  RUNNING --> TIMED_OUT
  RUNNING --> QUEUED: worker shut down
  RETRYING --> RUNNING
  RETRYING --> FAILED
  FAILED --> CREATED: manual retry
  TIMED_OUT --> CREATED: manual retry
  COMPLETED --> [*]
```

To keep the diagram readable, it leaves out `CANCELLED`, which can follow `CREATED`, `SCHEDULED`, `QUEUED` and `RETRYING`. `COMPLETED` and `CANCELLED` are final. The rules are defined once, in [`job-state.js`](../packages/shared/src/job-state.js).

| Status | Meaning |
|---|---|
| `CREATED` | Saved, not in the queue yet. Normally lasts milliseconds; longer if Redis is down. |
| `SCHEDULED` | In the queue, waiting for its start time |
| `QUEUED` | Ready to run, waiting for a worker |
| `RUNNING` | A worker is executing it |
| `RETRYING` | An attempt failed; waiting for the next one |
| `COMPLETED` | Finished successfully |
| `FAILED` | No attempts left, or the error was permanent |
| `TIMED_OUT` | The last attempt ran out of time |
| `CANCELLED` | Stopped by the user before it ran |

Three transitions are less obvious. `RUNNING -> QUEUED` happens when a worker shuts down and hands unfinished work back. `CREATED -> RUNNING` covers a worker claiming a job before the API has recorded it as queued. `SCHEDULED -> CREATED` happens when a scheduled job is edited and must be queued again.

Every run of a recurring schedule is a separate job that starts at `CREATED`, with its own attempts and history. `scheduledFor` records which run it is.

## Concurrent changes

Status changes are conditional updates: `UPDATE ... WHERE id = ? AND status IN (allowed)`. If two requests race, PostgreSQL applies exactly one and the other receives a 409. The same rule decides between a user cancelling a job and a worker claiming it.

## What users can do

| Action | Allowed when |
|---|---|
| Edit | `CREATED`, `SCHEDULED` |
| Retry | `FAILED`, `TIMED_OUT` |
| Cancel | `CREATED`, `SCHEDULED`, `QUEUED`, `RETRYING` |
| Delete (archive) | `COMPLETED`, `FAILED`, `TIMED_OUT`, `CANCELLED` |

## Attempts

Each attempt has its own `JobExecution` row with its own status: `RUNNING`, `COMPLETED`, `FAILED`, `TIMED_OUT`, `STALLED` (the worker was lost) or `INTERRUPTED` (the worker shut down). Only `FAILED` and `TIMED_OUT` count towards the job's attempt limit. See [Failure recovery](failure-recovery.md).
