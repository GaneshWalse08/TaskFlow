import { useSyncExternalStore } from 'react';

const MAX_ITEMS = 30;
const EMPTY = { items: [], readAt: '' };

/**
 * Finished jobs reported to this browser while TaskFlow was open, kept per user.
 * localStorage also shares them between tabs.
 */
const storageKey = (userId) => `taskflow:notifications:${userId}`;
const listeners = new Set();
const cache = new Map();

function read(userId) {
  const raw = localStorage.getItem(storageKey(userId));
  const cached = cache.get(userId);
  if (cached && cached.raw === raw) return cached.state;
  let state = EMPTY;
  try {
    if (raw) state = { ...EMPTY, ...JSON.parse(raw) };
  } catch {
    // Damaged data is treated as empty.
  }
  cache.set(userId, { raw, state });
  return state;
}

function write(userId, state) {
  try {
    localStorage.setItem(storageKey(userId), JSON.stringify(state));
  } catch {
    // Storage can be full or disabled. Notifications are only a convenience.
  }
  listeners.forEach((listener) => listener());
}

function subscribe(listener) {
  listeners.add(listener);
  window.addEventListener('storage', listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', listener);
  };
}

export function addNotification(userId, { jobId, name, status, at }) {
  const { items, readAt } = read(userId);
  // Every open tab receives the same event.
  if (items.some((item) => item.jobId === jobId && item.at === at)) return;
  write(userId, { readAt, items: [{ jobId, name, status, at }, ...items].slice(0, MAX_ITEMS) });
}

export function useNotifications(userId) {
  const { items, readAt } = useSyncExternalStore(subscribe, () => read(userId));
  return {
    items,
    unread: items.filter((item) => item.at > readAt).length,
    // Uses the server's time, because this computer's clock may differ.
    markRead: () => write(userId, { items, readAt: items[0]?.at ?? readAt }),
    clear: () => write(userId, EMPTY),
  };
}
