import { createHash } from 'node:crypto';
import { Prisma, type PrismaClient } from './generated/client.ts';

const FLUSH_INTERVAL_MS = 2000;
/** Distinct errors held while the database is unreachable. */
const MAX_WAITING = 100;

/** One log entry that contains an error. The logger in `@taskflow/shared/node` produces these. */
export interface LoggedError {
  service: string;
  /** What the code was doing, in its own words. */
  during: string;
  err: Error;
  /** IDs that lead to the matching log lines. */
  ids: Record<string, string>;
}

interface WaitingReport {
  service: string;
  name: string;
  message: string;
  stack: string | null;
  context: Record<string, string>;
  count: number;
  firstSeenAt: Date;
  lastSeenAt: Date;
}

/**
 * Stores unexpected errors in PostgreSQL, grouped, so an administrator can see
 * them without reading logs. Repeats are added up in memory and written every few
 * seconds, so a burst of errors does not become a burst of writes. While the
 * database is down the reports wait here.
 */
export class ErrorRecorder {
  readonly #prisma: PrismaClient;
  readonly #waiting = new Map<string, WaitingReport>();
  readonly #timer: NodeJS.Timeout;
  #flushing: Promise<void> | undefined;

  constructor(prisma: PrismaClient) {
    this.#prisma = prisma;
    this.#timer = setInterval(() => void this.flush(), FLUSH_INTERVAL_MS);
    this.#timer.unref();
  }

  /** Never throws: it is called while something else is already failing. */
  record = ({ service, during, err, ids }: LoggedError): void => {
    const key = fingerprint(service, err);
    const now = new Date();
    const known = this.#waiting.get(key);
    if (!known && this.#waiting.size >= MAX_WAITING) return;
    this.#waiting.set(key, {
      service,
      name: err.name.slice(0, 200),
      message: err.message.slice(0, 2000),
      stack: err.stack?.slice(0, 8000) ?? null,
      context: { during, ...ids },
      count: (known?.count ?? 0) + 1,
      firstSeenAt: known?.firstSeenAt ?? now,
      lastSeenAt: now,
    });
  };

  flush(): Promise<void> {
    this.#flushing ??= this.#write().finally(() => (this.#flushing = undefined));
    return this.#flushing;
  }

  async #write(): Promise<void> {
    for (const [key, report] of [...this.#waiting]) {
      const { count, firstSeenAt, context, ...rest } = report;
      try {
        await this.#prisma.errorReport.upsert({
          where: { fingerprint: key },
          create: { fingerprint: key, ...rest, context, count, firstSeenAt },
          update: { ...rest, context, count: { increment: count }, resolvedAt: null },
        });
      } catch (err) {
        // Two processes can both try to create the row. The next pass then updates it.
        if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') continue;
        // The database is unreachable. Logging here would only record more errors.
        return;
      }
      // More may have arrived during the write.
      const latest = this.#waiting.get(key);
      if (latest === report) this.#waiting.delete(key);
      else if (latest) this.#waiting.set(key, { ...latest, count: latest.count - count });
    }
  }

  async stop(): Promise<void> {
    clearInterval(this.#timer);
    await this.flush();
  }
}

/** Ignores the parts of a message that differ between repeats: IDs, numbers and quoted values. */
export function fingerprint(service: string, err: Error): string {
  const code = 'code' in err ? String(err.code) : '';
  const message = err.message
    .replace(/[0-9a-f]{8}-[0-9a-f-]{27}/gi, '#')
    .replace(/(["'`]).*?\1/g, '#')
    .replace(/\d+/g, '#');
  return createHash('sha256').update([service, err.name, code, message].join('\n')).digest('hex').slice(0, 32);
}
