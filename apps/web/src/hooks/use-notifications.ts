import type { JobEvent } from '@taskflow/shared';
import { useSyncExternalStore } from 'react';

type Notification = Pick<JobEvent, 'jobId' | 'name' | 'status' | 'at'>;
interface State {
  items: Notification[];
  readAt: string;
}

const MAX_ITEMS = 30;
const EMPTY: State = { items: [], readAt: '' };

/**
 * Finished jobs reported to this browser while TaskFlow was open, kept per user.
 * localStorage also shares them between tabs.
 */
const storageKey = (userId: string) => `taskflow:notifications:${userId}`;
const listeners = new Set<() => void>();
const cache = new Map<string, { raw: string | null; state: State }>();

function read(userId: string): State {
  const raw = localStorage.getItem(storageKey(userId));
  const cached = cache.get(userId);
  if (cached && cached.raw === raw) return cached.state;
  let state = EMPTY;
  try {
    if (raw) state = { ...EMPTY, ...(JSON.parse(raw) as State) };
  } catch {
    // Damaged data is treated as empty.
  }
  cache.set(userId, { raw, state });
  return state;
}

function write(userId: string, state: State) {
  try {
    localStorage.setItem(storageKey(userId), JSON.stringify(state));
  } catch {
    // Storage can be full or disabled. Notifications are only a convenience.
  }
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  window.addEventListener('storage', listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', listener);
  };
}

export function addNotification(userId: string, { jobId, name, status, at }: JobEvent) {
  const { items, readAt } = read(userId);
  // Every open tab receives the same event.
  if (items.some((item) => item.jobId === jobId && item.at === at)) return;
  write(userId, { readAt, items: [{ jobId, name, status, at }, ...items].slice(0, MAX_ITEMS) });
}

export function useNotifications(userId: string) {
  const { items, readAt } = useSyncExternalStore(subscribe, () => read(userId));
  return {
    items,
    unread: items.filter((item) => item.at > readAt).length,
    // Uses the server's time, because this computer's clock may differ.
    markRead: () => write(userId, { items, readAt: items[0]?.at ?? readAt }),
    clear: () => write(userId, EMPTY),
  };
}
