# Observability

Three questions, and where to find the answer:

| Question | Where |
|---|---|
| How is the system doing? | **Analytics** page, *Platform* tab |
| What happened to this job? | Job page, or `npm run trace` for the logs |
| Is something broken? | **Errors** page, for administrators |

## Metrics

Every figure is calculated from stored records when it is requested. Nothing is estimated, and a figure without data is shown as a dash, not as zero.

| Metric | Definition |
|---|---|
| Throughput | Attempts finished per minute, hour or day |
| Success rate | Completed attempts ÷ (completed + failed + timed out) |
| Retries | Attempts that followed a failed or timed out attempt. Recovery after a lost worker does not count. |
| Wait in queue | Time between a job being ready and its first attempt starting |
| Execution time | Duration of completed attempts: average and 95th percentile |
| Worker utilization | Time slots spent on jobs ÷ time slots were available, while the worker was alive |
| Queue backlog | Most jobs waiting at once, from one sample per queue per minute |

The *Your jobs* tab covers the signed-in user and can be filtered by job type and priority. The *Platform* tab covers everyone and identifies nobody.

Redis only knows the current queue length, so the API stores a sample every minute in `QueueSnapshot` and keeps 32 days. Every API process samples, and the table's key keeps one row per minute. If Redis or the API is down, the minute is missing and the chart shows a gap.

## Logs

Services write one JSON object per line to standard output. Each line has a time, level, service and message, plus these IDs where they apply:

| Field | Identifies |
|---|---|
| `traceId` | Everything caused by one request, in every service |
| `jobId` | A job, over all its runs |
| `executionId` | One attempt |
| `workerId` | One worker process |

Passwords, tokens, cookies and job payloads are never logged.

## Tracing a job

Each API request gets a random ID, which is also returned in the `X-Request-Id` header. If the request queues a job, the ID is stored on the job, travels in the queue message, and appears in the worker's log lines as `traceId`. A scheduled run gets an ID of its own. Running a job again starts a new trace.

```sh
npm run trace -- <job ID or trace ID>
```

```
18:27:07.389  api    info  Job accepted                       trace=cf21b70a
18:27:07.390  api    info  request completed                  trace=cf21b70a  POST /api/jobs 201 36ms
18:27:07.406  worker info  Execution started                  trace=cf21b70a  worker=6711c41d  execution=01a27af5  attempt=1
18:27:08.227  worker warn  Execution failed; will retry       trace=cf21b70a  worker=6711c41d  execution=01a27af5  attempt=1  code=DEMO_FAILURE
18:27:15.473  worker info  Execution started                  trace=cf21b70a  worker=6711c41d  execution=01a27af5  attempt=2
18:27:16.283  worker warn  Execution failed; will retry       trace=cf21b70a  worker=6711c41d  execution=01a27af5  attempt=2  code=DEMO_FAILURE
18:27:20.327  worker info  Execution started                  trace=cf21b70a  worker=9c5c8321  execution=01a27af5  attempt=3
18:27:21.141  worker info  Execution completed                trace=cf21b70a  worker=9c5c8321  execution=01a27af5  attempt=3
```

Times are in UTC and IDs are shortened. The third attempt ran on another worker.

This is a plain correlation ID, not OpenTelemetry. With two services and one queue, it answers the same questions without a collector and a trace database to run. Spans would be the next step if more services were added.

## Error reports

Each service sends its unexpected errors to PostgreSQL as well as to the log. Repeats of the same error share one entry with a counter: IDs, numbers and quoted values in the message are ignored when comparing. Each entry keeps the stack trace and the IDs from the latest occurrence, which lead to the log lines. A resolved error opens again if it returns. Entries are deleted 90 days after they last happened.

Jobs that fail for a known reason, such as a missing CSV column, are not errors of the system. They appear in the job's history and in the user's analytics.

If PostgreSQL is down, reports wait in memory, up to 100 different errors. They are lost if the process also stops. The log has them in any case.
