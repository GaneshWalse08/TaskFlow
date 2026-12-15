import { useSyncExternalStore } from 'react';
import { useDates } from '@/hooks/use-session';
import { formatDuration, formatRelative } from '@/lib/time';

const TICK_MS = 5000;
let now = Date.now();
let timer: number | undefined;
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  now = Date.now();
  timer ??= window.setInterval(() => {
    now = Date.now();
    listeners.forEach((notify) => notify());
  }, TICK_MS);
  return () => {
    listeners.delete(listener);
    if (listeners.size > 0) return;
    window.clearInterval(timer);
    timer = undefined;
  };
}

/** The current time, updated every few seconds by one timer for the whole page. */
export const useNow = () => useSyncExternalStore(subscribe, () => now);

/** "5 minutes ago", with the exact time on hover. */
export function RelativeTime({ value, fallback = '–' }: { value: string | null | undefined; fallback?: string }) {
  const { full } = useDates();
  const current = useNow();
  if (!value) return <span className="text-muted-foreground">{fallback}</span>;
  // The shared clock can be a few seconds behind a new record. That must not read as the future.
  const at = Date.parse(value);
  const justNow = at > current && at - current < TICK_MS * 2;
  return (
    <time dateTime={value} title={full(value)} className="whitespace-nowrap">
      {formatRelative(value, justNow ? at : current)}
    </time>
  );
}

export function Elapsed({ since }: { since: string }) {
  return <>{formatDuration(Math.max(0, useNow() - Date.parse(since)))}</>;
}
