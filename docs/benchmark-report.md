# Benchmark report

How many jobs TaskFlow processes per second, what limits it, and how well it uses more workers. Every number in the tables was measured by [`scripts/benchmark.js`](../scripts/benchmark.js). The raw results of every repeat are in [`benchmarks/results.json`](benchmarks/results.json).

## Findings

1. **More workers help, but less than proportionally.** For jobs that mostly wait, 8 workers finished 6.6 times as many jobs per second as one (263 against 40). For empty jobs, where only the overhead counts, 8 workers managed 3.3 times as many (387 against 119).
2. **One worker process levels off at about 110 to 120 jobs per second.** Its main thread is then fully used. Beyond 10 slots, more slots mostly make each job slower: 100 ms of work takes 278 ms with 50 slots. Beyond that point, adding a worker is better than adding slots.
3. **CPU-heavy jobs stop scaling when the processor is full.** Throughput rose from 8 to 13 jobs per second between 1 and 4 workers, which then used 14 of 16 threads. Doubling the workers again added nothing and doubled the time per job.
4. **The length of the queue does not slow it down.** 5,000 waiting jobs ran at the same rate as 1,000.
5. **Below capacity, jobs start almost at once.** At 100 new jobs per second, the average wait was 30 ms, and 95% started within 43 ms.
6. **Deliberate failures cost what the extra attempts cost.** With 20% of jobs failing once, all 1,000 still completed, at 126 instead of 144 jobs per second.

No job was lost or failed unexpectedly in any run. The only failed attempts are the deliberate ones.

## Method

- **Real system:** the normal Docker images run as their own stack, with one API, PostgreSQL, Redis and the number of workers under test. Nothing is mocked.
- **Backlog runs:** 10 users create all jobs through the API while the queues are paused. The queues are then released together, so the results cover processing only. The *steady* runs create jobs at a fixed rate while the workers run.
- **Times:** taken from the execution records in PostgreSQL. *Throughput* is the number of jobs divided by the time from the first start to the last completion.
- **Repeats:** each configuration runs three times on empty tables, after a short warm-up. Tables show the run with the median throughput, and *Range* shows the slowest and fastest.
- **Resources:** read with `docker stats` every one to two seconds. The run with 100 jobs was too short for a reading.

### Workloads

| Name | Work per job |
|---|---|
| 100 ms | The demonstration task waits 100 ms, like a job that calls another service |
| 0 ms | The same task without the wait, so that only the cost of TaskFlow itself remains |
| 1 MB CSV | Reads a 50,000-row file from PostgreSQL, checks it, and adds up a column in a thread |

### Configuration

Settings that differ from a normal installation:

| Setting | Value | Reason |
|---|---|---|
| Rate limits and limits on pending jobs | Effectively off | One client creates thousands of jobs |
| `LOG_LEVEL` | `warn` | Less output. Normal logging would cost some throughput. |
| `BCRYPT_ROUNDS` | 4 | Faster test accounts. Not part of the measurement. |
| `WORKER_PRIORITY_CONCURRENCY` | 1 | All jobs have Normal priority, so the urgent slots stay idle |
| `POSTGRES_MAX_CONNECTIONS` | 300 | Enough for 8 workers |

## Results

*Avg wait* in the backlog runs includes the time spent waiting while the remaining jobs were still being created, so it can be longer than *Total time*. Use the steady runs to judge waiting time.

<!-- results:start -->
| Environment | |
|---|---|
| Date | 2026-12-15 |
| Processor | AMD Ryzen 7 5800H with Radeon Graphics, 16 threads |
| Memory | 15 GB |
| System | Windows_NT 10.0.26300 |
| Docker | 29.9.2, 16 CPUs, 7.4 GB of memory |
| Node | v24.16.0 |

### Number of jobs

| Jobs | Workers × slots | Work per job | Throughput (jobs/s) | Range | Total time | Avg wait | P95 wait | Avg run time | Failed attempts | Jobs per worker | Worker CPU (cores) | PostgreSQL CPU |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 100 | 2 × 10 | 100 ms | **106** | 105–116 | 0.9 s | 2.0 s | 2.2 s | 139 ms | 0 | 49–51 | – | – |
| 500 | 2 × 10 | 100 ms | **137** | 133–138 | 3.6 s | 5.0 s | 5.4 s | 123 ms | 0 | 245–255 | 1.6 | 1.0 |
| 1000 | 2 × 10 | 100 ms | **149** | 148–152 | 6.7 s | 8.4 s | 9.3 s | 117 ms | 0 | 493–507 | 1.7 | 1.0 |
| 5000 | 2 × 10 | 100 ms | **155** | 137–155 | 32.4 s | 37.1 s | 40.1 s | 115 ms | 0 | 2492–2508 | 1.6 | 1.1 |

### Number of workers, jobs that wait

| Jobs | Workers × slots | Work per job | Throughput (jobs/s) | Range | Total time | Avg wait | P95 wait | Avg run time | Failed attempts | Jobs per worker | Worker CPU (cores) | PostgreSQL CPU |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1000 | 1 × 5 | 100 ms | **40** | 39–40 | 25.1 s | 17.5 s | 25.2 s | 113 ms | 0 | 1000 | 0.5 | 0.3 |
| 1000 | 2 × 5 | 100 ms | **79** | 74–80 | 12.7 s | 11.6 s | 13.5 s | 114 ms | 0 | 491–509 | 0.9 | 0.6 |
| 1000 | 4 × 5 | 100 ms | **152** | 151–152 | 6.6 s | 8.2 s | 8.7 s | 116 ms | 0 | 246–257 | 2.1 | 1.2 |
| 1000 | 8 × 5 | 100 ms | **263** | 257–269 | 3.8 s | 6.9 s | 8.7 s | 126 ms | 0 | 117–130 | 5.7 | 3.0 |

### Slots per worker, jobs that wait

| Jobs | Workers × slots | Work per job | Throughput (jobs/s) | Range | Total time | Avg wait | P95 wait | Avg run time | Failed attempts | Jobs per worker | Worker CPU (cores) | PostgreSQL CPU |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 200 | 1 × 1 | 100 ms | **8** | 8–8 | 24.7 s | 14.1 s | 24.5 s | 113 ms | 0 | 200 | 0.1 | 0.1 |
| 1000 | 1 × 5 | 100 ms | **40** | 39–40 | 25.0 s | 17.3 s | 25.1 s | 113 ms | 0 | 1000 | 0.5 | 0.3 |
| 1000 | 1 × 10 | 100 ms | **77** | 76–77 | 13.1 s | 11.6 s | 13.8 s | 115 ms | 0 | 1000 | 0.9 | 0.5 |
| 1000 | 1 × 25 | 100 ms | **107** | 101–119 | 9.4 s | 9.8 s | 10.3 s | 169 ms | 0 | 1000 | 1.2 | 0.8 |
| 1000 | 1 × 50 | 100 ms | **111** | 108–112 | 9.0 s | 9.5 s | 9.9 s | 278 ms | 0 | 1000 | 1.2 | 0.8 |

### Empty jobs: the limit set by the system itself

| Jobs | Workers × slots | Work per job | Throughput (jobs/s) | Range | Total time | Avg wait | P95 wait | Avg run time | Failed attempts | Jobs per worker | Worker CPU (cores) | PostgreSQL CPU |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 3000 | 1 × 10 | 0 ms | **119** | 118–120 | 25.3 s | 25.7 s | 26.3 s | 44 ms | 0 | 3000 | 1.1 | 0.8 |
| 3000 | 2 × 10 | 0 ms | **201** | 192–202 | 14.9 s | 20.3 s | 24.1 s | 52 ms | 0 | 1491–1509 | 2.3 | 1.5 |
| 3000 | 4 × 10 | 0 ms | **300** | 259–303 | 10.0 s | 17.8 s | 23.7 s | 70 ms | 0 | 710–848 | 4.5 | 2.8 |
| 3000 | 8 × 10 | 0 ms | **387** | 373–404 | 7.7 s | 16.7 s | 23.7 s | 108 ms | 0 | 329–432 | 8.2 | 4.6 |

### Number of workers, jobs that calculate

| Jobs | Workers × slots | Work per job | Throughput (jobs/s) | Range | Total time | Avg wait | P95 wait | Avg run time | Failed attempts | Jobs per worker | Worker CPU (cores) | PostgreSQL CPU |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 300 | 1 × 4 | 1 MB CSV | **8** | 8–8 | 37.2 s | 21.0 s | 36.2 s | 480 ms | 0 | 300 | 5.6 | 0.2 |
| 300 | 2 × 4 | 1 MB CSV | **11** | 11–12 | 26.3 s | 15.5 s | 25.8 s | 674 ms | 0 | 150 | 11.1 | 0.4 |
| 300 | 4 × 4 | 1 MB CSV | **13** | 13–14 | 22.5 s | 13.0 s | 22.0 s | 1.1 s | 0 | 73–76 | 14.3 | 0.5 |
| 300 | 8 × 4 | 1 MB CSV | **13** | 13–13 | 22.5 s | 12.3 s | 21.4 s | 2.3 s | 0 | 35–39 | 14.9 | 0.4 |

### Failures

| Jobs | Workers × slots | Work per job | Throughput (jobs/s) | Range | Total time | Avg wait | P95 wait | Avg run time | Failed attempts | Jobs per worker | Worker CPU (cores) | PostgreSQL CPU |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1000 | 2 × 10 | 100 ms | **144** | 142–148 | 7.0 s | 8.7 s | 9.3 s | 119 ms | 0 | 496–504 | 2.0 | 1.0 |
| 1000 | 2 × 10 | 100 ms | **126** | 117–129 | 8.0 s | 8.9 s | 10.2 s | 116 ms | 16.7% | 592–608 | 1.6 | 1.0 |

### Steady arrivals below capacity

| Jobs | Workers × slots | Work per job | Throughput (jobs/s) | Range | Total time | Avg wait | P95 wait | Avg run time | Failed attempts | Jobs per worker | Worker CPU (cores) | PostgreSQL CPU |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 500 at 25/s | 2 × 10 | 100 ms | **26** | 26–26 | 19.0 s | 7 ms | 34 ms | 111 ms | 0 | 250 | 0.4 | 0.3 |
| 2000 at 100/s | 2 × 10 | 100 ms | **105** | 100–105 | 19.1 s | 30 ms | 43 ms | 115 ms | 0 | 998–1002 | 1.4 | 1.4 |
<!-- results:end -->

## Explanation

**Why a single worker levels off.** A worker runs its queue handling, database calls and log records on one JavaScript thread. At about 110 jobs per second, the worker uses 1.1 to 1.2 processor cores, which is all that this thread and its helpers can use. Each job needs several database round trips: claiming it, recording progress and logs, and saving the result. This is the price of a full record of every attempt. Grouping these writes would raise the limit, but a crash could then lose more of the record.

**Why workers do not scale linearly.** All processes share one computer. With 8 workers and empty jobs, the workers used 8.2 cores and PostgreSQL used 4.6, out of 16 hardware threads on 8 physical cores. These tests therefore cannot show whether PostgreSQL or the processor would be the next limit on separate machines.

**Why a CSV job uses more than one core per slot.** Each job starts its own thread, which loads its code and has its own memory cleanup. That start-up work is the likely cause. The isolation protects the worker from a job that blocks or runs out of memory. A pool of reusable threads would lower the cost.

## Limitations

- **Everything ran on one laptop**, including the load generator. There was no network between services. Separate servers would add delay to each database call and more total processor time.
- **The code was TypeScript then.** The conversion to JavaScript only removed types, which do not exist at run time, so similar results are expected. The benchmarks were not repeated.
- **The laptop was not idle.** The normal TaskFlow stack was running without jobs, as were other programs. Treat differences of less than about 10% as noise.
- **The processor's speed varies** with temperature and power, which a laptop cannot hold constant.
- **Runs were short**, at most 40 seconds. They do not show behaviour over days, such as growing tables.
- **Three repeats** show the spread, but are too few for statistical claims.
- **The workloads are artificial.** Real jobs vary in length, and their results depend on the services they call.
- **Creating jobs was not a target of these tests.** With 50 requests at a time, the API created about 130 jobs per second.

These are results for this computer, not a promise for another one.

## Run it yourself

Needs Docker, about 8 GB of memory for it, and 25 to 30 minutes. Close other programs first.

```sh
npm run benchmark                  # everything
npm run benchmark -- workers cpu   # only some scenarios
```

Scenarios: `size`, `workers`, `slots`, `overhead`, `cpu`, `retries`, `steady`. The script replaces the tables above and `results.json`, but not the text. It removes its stack and data when it ends.
