# Job lifecycle

```
CREATED   -> QUEUED | SCHEDULED | RUNNING | CANCELLED
SCHEDULED -> CREATED | QUEUED | RUNNING | CANCELLED
QUEUED    -> RUNNING | CANCELLED
RUNNING   -> COMPLETED | RETRYING | FAILED | TIMED_OUT
RETRYING  -> RUNNING | CANCELLED | FAILED
FAILED    -> QUEUED   (manual retry)
TIMED_OUT -> QUEUED   (manual retry)
```

`COMPLETED` and `CANCELLED` are final. The rules are defined once, in [`job-state.ts`](../packages/shared/src/job-state.ts).

| Status | Meaning |
|---|---|
| `CREATED` | Saved, not in the queue yet. Normally lasts milliseconds; longer if Redis is down. |
| `SCHEDULED` | In the queue, waiting for its start time |
| `QUEUED` | Ready to run, waiting for a worker |

Two transitions are less obvious. `CREATED -> RUNNING` covers a worker claiming a job before the API has recorded it as queued. `SCHEDULED -> CREATED` happens when a scheduled job is edited and must be queued again.

**`RUNNING` and later statuses do not occur yet.** They arrive with the workers in Phase 5.

## Concurrent changes

Status changes are conditional updates: `UPDATE ... WHERE id = ? AND status IN (allowed)`. If two requests race, PostgreSQL applies exactly one and the other receives a 409. The same rule will decide between a user cancelling a job and a worker claiming it.

## What users can do

| Action | Allowed when |
|---|---|
| Edit | `CREATED`, `SCHEDULED` |
| Cancel | `CREATED`, `SCHEDULED`, `QUEUED`, `RETRYING` |
| Delete (archive) | `COMPLETED`, `FAILED`, `TIMED_OUT`, `CANCELLED` |
