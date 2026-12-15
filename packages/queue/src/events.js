import { QUEUE_PREFIX } from './config.js';

const channel = (prefix) => `${prefix}:events`;

/**
 * Announces changes to every API process through Redis pub/sub. Delivery is best
 * effort: publishing never waits, never throws and is skipped while Redis is down.
 * Nothing may depend on an event arriving. Publish only after the database commit.
 */
export class EventPublisher {
  #redis;
  #channel;
  #logger;

  constructor(redis, logger, { prefix = QUEUE_PREFIX } = {}) {
    this.#redis = redis;
    this.#logger = logger;
    this.#channel = channel(prefix);
  }

  publish(event) {
    if (this.#redis.status !== 'ready') return;
    this.#redis
      .publish(this.#channel, JSON.stringify(event))
      .catch((err) => this.#logger.debug({ err, kind: event.kind }, 'Event not published'));
  }

  job({ id, userId, name, type, status, scheduleId }) {
    this.publish({ kind: 'job', userId, event: { jobId: id, name, type, status, scheduleId, at: new Date().toISOString() } });
  }

  schedule({ id, userId }) {
    this.publish({ kind: 'schedule', userId, event: { scheduleId: id } });
  }
}

/** Receives events on a connection of its own, as Redis requires. Returns a function that stops it. */
export function subscribeToEvents(redis, logger, listener, { prefix = QUEUE_PREFIX } = {}) {
  const connection = redis.duplicate({
    enableOfflineQueue: true,
    maxRetriesPerRequest: null,
    // Subscribing again is done below, so that "connected" means "subscribed".
    autoResubscribe: false,
  });
  connection.on('ready', () => {
    connection.subscribe(channel(prefix)).then(
      () => listener.onConnectionChange(true),
      (err) => logger.debug({ err }, 'Event subscription failed'),
    );
  });
  connection.on('close', () => listener.onConnectionChange(false));
  // The main Redis connection already logs outages.
  connection.on('error', () => undefined);
  connection.on('message', (_channel, message) => listener.onEvent(JSON.parse(message)));
  return () => connection.disconnect();
}
