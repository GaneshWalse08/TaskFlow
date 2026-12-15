# Job lifecycle

```
CREATED   -> QUEUED | SCHEDULED | CANCELLED
SCHEDULED -> QUEUED | RUNNING | CANCELLED
QUEUED    -> RUNNING | CANCELLED
RUNNING   -> COMPLETED | RETRYING | FAILED | TIMED_OUT
RETRYING  -> RUNNING | CANCELLED | FAILED
FAILED    -> QUEUED   (manual retry)
TIMED_OUT -> QUEUED   (manual retry)
```

`COMPLETED` and `CANCELLED` are final. The rules are defined once, in [`job-state.ts`](../packages/shared/src/job-state.ts).

**Today only `CREATED` and `CANCELLED` occur.** The other statuses arrive with the queue and workers.

## Concurrent changes

Status changes are conditional updates: `UPDATE ... WHERE id = ? AND status IN (allowed)`. If two requests race, PostgreSQL applies exactly one and the other receives a 409. The same rule will decide between a user cancelling a job and a worker claiming it.

## What users can do

| Action | Allowed when |
|---|---|
| Edit | `CREATED` |
| Cancel | `CREATED`, `SCHEDULED`, `QUEUED`, `RETRYING` |
| Delete (archive) | `COMPLETED`, `FAILED`, `TIMED_OUT`, `CANCELLED` |
