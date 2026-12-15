# Failure recovery

TaskFlow runs each job **at least once**. No queue can promise exactly once: when a worker dies, nothing can prove whether its last action took effect. So the design has two parts: make sure work is never lost, and make repeats harmless.

## Who decides what

| System | Responsible for |
|---|---|
| PostgreSQL | Job status, attempt history, retry limits, and who owns the current attempt |
| BullMQ / Redis | Delivering messages, locks, retry timing |

A worker always updates PostgreSQL first and BullMQ second. If it dies in between, BullMQ delivers the message again, the new worker sees that the job is already finished, and ignores it.

## What happens when something fails

| Failure | What happens | Uses up a retry? |
|---|---|---|
| Handler throws a temporary error | Retried after the job's backoff delay | Yes |
| Handler throws a permanent error, such as bad input | Job fails at once | Not applicable |
| Job exceeds its timeout | Stopped, then retried | Yes |
| Worker crashes | Another worker takes over after the lock expires (30-60 seconds by default) | No |
| Worker is shut down | Running jobs get 30 seconds to finish; the rest go back to the queue | No |
| PostgreSQL unavailable when a job starts | The message is delayed 5 seconds | No |
| PostgreSQL unavailable when a job ends | Saving the result is retried for about 9 seconds, then the job runs again | No |
| Redis restarts | Workers reconnect and continue | No |
| Redis loses its data | The API restores unfinished jobs from PostgreSQL | No |
| The API stops while schedules are due | One catch-up job per schedule when it returns | Not applicable |
| A job loses its worker 3 times | Job fails, because it is probably the cause | Not applicable |

Backoff is fixed or exponential. With a 2 second delay, exponential waits 2, 4, then 8 seconds. A manual retry starts a new run with a full set of attempts, and earlier runs stay in the history.

## Locks and long jobs

BullMQ gives each running job a lock that expires after 30 seconds. The worker renews it every 15 seconds, so a job may run for much longer than the lock lasts.

Renewal runs on Node's main thread. CPU-heavy work there would delay it and make a healthy worker look dead. CSV, PDF and data transformation therefore run in separate threads, and image resizing uses native threads. Threads can also be stopped when a job times out.

## Late results

A worker can freeze, lose its job to another worker, and then wake up with a result. Each attempt has its own `JobExecution` row, and a result is accepted only while that row is still `RUNNING`. The replacement worker marks the old row `STALLED` when it takes over, so the late result, including any output file, is discarded.

## Idempotency

Before acting on another system, a handler writes a `SideEffect` record with status `STARTED`, and marks it `COMPLETED` afterwards. A repeated attempt reads it:

| Record | Meaning | What the handler does |
|---|---|---|
| None | Never attempted | Goes ahead |
| `COMPLETED` | Done | Returns the saved result |
| `STARTED` | **Unknown.** It may have happened | Depends on the target, see below |

- **Email simulation:** repeats the call with the same idempotency key. The simulated provider recognises the key and returns the original message, as many real providers do. There is one key per job, so a manual retry does not send a second copy either.
- **HTTP jobs using GET or HEAD:** repeated freely.
- **Other HTTP methods:** not repeated. The job fails with `OUTCOME_UNKNOWN` so that a person can check the target. Users can opt in to repeats with `retryUnsafe`. Every request carries an `Idempotency-Key` header for servers that support it.

### Limits of this approach

- Protection for email depends on the provider recognising keys. Without that, a crash at the wrong moment could still send twice.
- `OUTCOME_UNKNOWN` can stop a request that never actually arrived. That is deliberate: a missed call is visible, while a duplicate payment may not be.
- The simulated provider shares TaskFlow's database server. It is written in a separate transaction to behave like an outside system, but its failures are simpler than a real network's.

## Worker health

Workers report every 5 seconds to PostgreSQL and to a Redis key that expires after 15 seconds. The newest of the two counts. A worker is `UNHEALTHY` after 15 seconds of silence and `OFFLINE` after 45. Reports run on a timer, so a long job does not make a worker look dead.

Health is for display. It does not decide when a job is recovered; the lock does.

## See it happen

With the Docker stack running:

```sh
npm run demo:crash
```

This starts a job, kills the worker container running it, and shows another worker finish it. A recorded run:

```
[  1.4s] Worker 92240b1c46c6 started the job
[  3.8s] Killed container 92240b1c46c6 while it was working
[ 38.7s] Another worker picked the job up
[ 46.4s] Job finished with status COMPLETED
```

Automated tests kill real worker processes too, including straight after an email is sent and in the middle of a POST: see [`crash.test.js`](../tests/integration/crash.test.js).
