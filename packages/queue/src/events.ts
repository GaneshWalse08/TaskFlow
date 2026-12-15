import type { Job } from '@taskflow/database';
import type { JobEvent, ScheduleEvent, WorkerEvent } from '@taskflow/shared';
import type { Logger } from '@taskflow/shared/node';
import type { Redis } from 'ioredis';
import { QUEUE_PREFIX } from './config.ts';

export type PlatformEvent =
  | { kind: 'job'; userId: string; event: JobEvent }
  | { kind: 'schedule'; userId: string; event: ScheduleEvent }
  | { kind: 'worker'; event: WorkerEvent }
  /** All of the user's sessions were revoked. */
  | { kind: 'sessions-ended'; userId: string };

const channel = (prefix: string) => `${prefix}:events`;

type EventJob = Pick<Job, 'id' | 'userId' | 'name' | 'type' | 'status' | 'scheduleId'>;

/**
 * Announces changes to every API process through Redis pub/sub. Delivery is best
 * effort: publishing never waits, never throws and is skipped while Redis is down.
 * Nothing may depend on an event arriving. Publish only after the database commit.
 */
export class EventPublisher {
  readonly #redis: Redis;
  readonly #channel: string;
  readonly #logger: Logger;

  constructor(redis: Redis, logger: Logger, { prefix = QUEUE_PREFIX } = {}) {
    this.#redis = redis;
    this.#logger = logger;
    this.#channel = channel(prefix);
  }

  publish(event: PlatformEvent): void {
    if (this.#redis.status !== 'ready') return;
    this.#redis
      .publish(this.#channel, JSON.stringify(event))
      .catch((err: unknown) => this.#logger.debug({ err, kind: event.kind }, 'Event not published'));
  }

  job({ id, userId, name, type, status, scheduleId }: EventJob): void {
    this.publish({ kind: 'job', userId, event: { jobId: id, name, type, status, scheduleId, at: new Date().toISOString() } });
  }

  schedule({ id, userId }: { id: string; userId: string }): void {
    this.publish({ kind: 'schedule', userId, event: { scheduleId: id } });
  }
}

interface EventListener {
  onEvent: (event: PlatformEvent) => void;
  /** False while the connection is down, when events are being missed. */
  onConnectionChange: (connected: boolean) => void;
}

/** Receives events on a connection of its own, as Redis requires. Returns a function that stops it. */
export function subscribeToEvents(redis: Redis, logger: Logger, listener: EventListener, { prefix = QUEUE_PREFIX } = {}) {
  const connection = redis.duplicate({
    enableOfflineQueue: true,
    maxRetriesPerRequest: null,
    // Subscribing again is done below, so that "connected" means "subscribed".
    autoResubscribe: false,
  });
  connection.on('ready', () => {
    connection.subscribe(channel(prefix)).then(
      () => listener.onConnectionChange(true),
      (err: unknown) => logger.debug({ err }, 'Event subscription failed'),
    );
  });
  connection.on('close', () => listener.onConnectionChange(false));
  // The main Redis connection already logs outages.
  connection.on('error', () => undefined);
  connection.on('message', (_channel, message) => listener.onEvent(JSON.parse(message) as PlatformEvent));
  return () => connection.disconnect();
}
