export const WORKER_HEARTBEAT_INTERVAL_MS = 5_000;
export const WORKER_UNHEALTHY_AFTER_MS = 15_000;
export const WORKER_OFFLINE_AFTER_MS = 45_000;

/** Redis key a live worker keeps refreshing. It expires by itself when the worker dies. */
export const workerHeartbeatKey = (workerId: string) => `taskflow:worker:${workerId}`;

type ReportedStatus = 'STARTING' | 'IDLE' | 'PROCESSING' | 'STOPPING' | 'OFFLINE';
export type WorkerHealth = ReportedStatus | 'UNHEALTHY';

/**
 * Works out a worker's real state. What it last reported counts only while its
 * heartbeat is fresh. Heartbeats are sent on a timer, whatever job is running, so
 * a long job does not make a worker look dead.
 */
export function workerHealth(reported: ReportedStatus, lastSeenAt: Date, now = Date.now()): WorkerHealth {
  if (reported === 'OFFLINE') return 'OFFLINE';
  const silentFor = now - lastSeenAt.getTime();
  if (silentFor > WORKER_OFFLINE_AFTER_MS) return 'OFFLINE';
  return silentFor > WORKER_UNHEALTHY_AFTER_MS ? 'UNHEALTHY' : reported;
}
