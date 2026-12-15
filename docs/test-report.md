# Test report

Last full run: 16 December 2026, on Windows 11 with Docker 29.9 and Node.js 24.16.

| Suite | Tests | Result | Runs against |
|---|---|---|---|
| Unit | 120 | All passed | Single functions, with no services |
| Integration and distributed system | 135 | All passed | Real PostgreSQL and Redis, with the API and workers as real processes where a test needs them |
| Browser and recovery (Playwright) | 15 | All passed | The built Docker images: two APIs and several workers |

Type checks and lint also passed. Databases, queues and workers are never mocked.

## Run it yourself

```sh
npm install
npm run setup           # only if there is no .env yet
npm run infra           # PostgreSQL and Redis
npm run check           # types, lint, unit and integration: about 3 minutes
npm run test:e2e        # about 5 minutes, including the images
```

- Integration tests use their own database and Redis namespace, not your development data.
- `test:e2e` starts a separate stack on other ports and deletes it afterwards. On Windows it uses the installed Edge. Elsewhere, run `npx playwright install chromium` once.

## Distributed system tests

| Requirement | How it is tested | Where |
|---|---|---|
| Several workers at once | Workers share a batch, and each job runs once | [`worker.test.ts`](../tests/integration/worker.test.ts) |
| Worker crash during a job | The process is killed, and another worker finishes the job | [`crash.test.ts`](../tests/integration/crash.test.ts), [`resilience.spec.ts`](../tests/e2e/resilience.spec.ts) |
| Stalled job recovery | As above. A job that keeps killing its worker is given up. | `crash.test.ts`, `worker.test.ts` |
| Retry after a temporary failure | Exponential delays, and every attempt is kept | `worker.test.ts` |
| Duplicate delivery and idempotency | A worker is killed straight after sending an email, and only one email exists. A POST whose outcome is unknown is not repeated. | `crash.test.ts` |
| Long jobs and lock renewal | A job runs much longer than its lock period without a second worker taking it | `worker.test.ts` |
| Late results | The result of a replaced worker is refused | `worker.test.ts` |
| Graceful shutdown | Jobs finish, or return to the queue without losing an attempt | `worker.test.ts` |
| Redis disconnects and returns | One worker loses its connection mid-job; the Redis container is restarted mid-job; jobs are created while Redis is down | [`outages.test.ts`](../tests/integration/outages.test.ts), `resilience.spec.ts`, [`schedules.test.ts`](../tests/integration/schedules.test.ts) |
| API restarts while workers run | Workers finish with no API running, and both API containers restart mid-job | `outages.test.ts`, `resilience.spec.ts` |
| Several API processes | They accept jobs and run maintenance together without duplicates. One of two stops, and the other serves everybody. | `outages.test.ts`, `resilience.spec.ts` |
| Scheduler restarts and races | Many schedulers see the same run, and one job is created | `schedules.test.ts` |

## Browser tests

| Requirement | Covered |
|---|---|
| Register, log in, create a job, watch it run, history, analytics | Yes, as one journey |
| Failed job and retry | Yes, automatic and manual |
| Delayed job | Yes, including cancelling it |
| Recurring job | Yes, waits for a real run |
| Worker monitoring | Yes, a killed worker returns to the list after a restart |
| Unauthorized access | Yes: signed out, another user's job, and administrator pages |
| Error monitoring | Yes: a real failure is hidden from the user, then found and resolved by an administrator |
| Phone layout | Ten pages are checked for sideways scrolling |

## Checked by hand

The [production setup](deployment.md) was run on the same computer as a separate project with `DOMAIN=localhost`:

- The site works over HTTPS, HTTP redirects to it, and the session cookie is marked `Secure`.
- Live updates arrive over an encrypted WebSocket.
- Forged `X-Forwarded-For` headers do not get around the sign-in limit, and a second client has its own limit.
- Redis refuses connections without the password. PostgreSQL and Redis have no open ports.
- The API, worker and web containers cannot write to their file systems and have no Linux capabilities.
- Jobs of every type except HTTP requests ran. The integration tests cover that type.
- After a backup, a deliberate change and a restore, the original data was back.

The files that Git would include were also copied to an empty folder. Installation, type checks, unit tests and the build passed there.

## Defects found by these tests and fixed

| Defect | Effect |
|---|---|
| The documented start command did not start any workers | A new installation accepted jobs but never ran them |
| The documented setup command for servers created `.env` as root | A normal user could not read it, so Docker Compose would fail |
| A page opened during an outage did not reload its data after the first connection | Old data until the next refresh |
| The demo data script sent a field that registration refuses | The script stopped at once |

## Not tested

- **A public server:** a real domain, a Let's Encrypt certificate, and workers on separate machines.
- **The GitHub Actions workflow:** it runs the same commands, but has not run on GitHub yet.
- **Long operation:** nothing ran for days, so slow leaks or very large tables would not have shown up.
- **PostgreSQL crashing mid-job:** only an unreachable database for error reports and health checks is tested.
- **Browsers other than Edge on Windows.**
- **Accessibility with a screen reader.**

## Known issue in a dependency

`npm audit` reports three high findings with one cause: the Prisma command line tool includes a version of `effect` that a crafted pattern can slow down. The tool only runs migrations. It is not part of the API, worker or web images and never handles user input. The suggested fix is a downgrade to Prisma 6, so the plan is to update when Prisma does.

See also the [known limitations](architecture.md#known-limitations) of the system and the [limits of the benchmarks](benchmark-report.md#limitations).
