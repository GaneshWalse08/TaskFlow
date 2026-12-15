import type { JobEvent, ServerToClientEvents } from '@taskflow/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { io, type Socket } from 'socket.io-client';
import { toast } from 'sonner';
import { LiveContext, type LiveStatus } from '@/hooks/use-live';
import { addNotification } from '@/hooks/use-notifications';
import { isSessionQuery, SESSION_KEY, useUser } from '@/hooks/use-session';

/** The first change appears quickly. Under constant change, pages refresh at a steady pace instead. */
const FIRST_REFRESH_MS = 250;
const REFRESH_GAP_MS = 2500;
const MAX_RECONNECT_MS = 15_000;

/** Everything that a job's progress can affect. */
const JOB_GROUPS = ['jobs', 'executions', 'analytics', 'workers', 'schedules'];

/**
 * Keeps one live connection open while signed in. Events only say what changed;
 * the data is then read again from the API, so a missed or repeated event can
 * never leave wrong data on the page.
 */
export function LiveProvider({ children }: { children: ReactNode }) {
  const client = useQueryClient();
  const user = useUser();
  const [status, setStatus] = useState<LiveStatus>('connecting');
  // Lets notification preferences change without reconnecting.
  const latestUser = useRef(user);
  useEffect(() => {
    latestUser.current = user;
  }, [user]);

  useEffect(() => {
    const changed = new Set<string>();
    let refreshTimer: number | undefined;
    let retryTimer: number | undefined;
    let lastRefresh = 0;
    let failures = 0;
    let missedChanges = false;

    const refresh = () => {
      window.clearTimeout(refreshTimer);
      refreshTimer = undefined;
      // A hidden page catches up when it is shown again.
      if (document.hidden || changed.size === 0) return;
      lastRefresh = Date.now();
      for (const group of changed) void client.invalidateQueries({ queryKey: [group] });
      changed.clear();
    };
    const markChanged = (groups: string[]) => {
      groups.forEach((group) => changed.add(group));
      refreshTimer ??= window.setTimeout(refresh, Math.max(FIRST_REFRESH_MS, lastRefresh + REFRESH_GAP_MS - Date.now()));
    };
    const notify = (event: JobEvent) => {
      const { id, notifyOnFailure, notifyOnSuccess } = latestUser.current;
      const failed = event.status === 'FAILED' || event.status === 'TIMED_OUT';
      if (!(failed ? notifyOnFailure : event.status === 'COMPLETED' && notifyOnSuccess)) return;
      addNotification(id, event);
      if (failed) toast.error(`${event.name} ${event.status === 'FAILED' ? 'failed' : 'timed out'}`);
      else toast.success(`${event.name} completed`);
    };

    const socket: Socket<ServerToClientEvents> = io({ transports: ['websocket'], reconnection: false });
    const reconnect = () => {
      missedChanges = true;
      const delay = Math.min(1000 * 2 ** failures++, MAX_RECONNECT_MS);
      window.clearTimeout(retryTimer);
      // The random part stops every browser from returning at the same instant.
      retryTimer = window.setTimeout(() => socket.connect(), delay * (1 + Math.random() / 2));
    };

    socket.on('connect', () => {
      failures = 0;
      setStatus('live');
      // Anything may have changed while disconnected, including on a page opened during an outage.
      if (missedChanges) void client.invalidateQueries({ predicate: (query) => !isSessionQuery(query) });
      missedChanges = false;
    });
    socket.on('disconnect', () => {
      setStatus('polling');
      reconnect();
    });
    socket.on('connect_error', (err) => {
      setStatus('polling');
      // If the session really has ended, this leads to the sign-in page.
      if (err.message === 'UNAUTHORIZED') void client.invalidateQueries({ queryKey: SESSION_KEY });
      reconnect();
    });
    socket.on('job', (event) => {
      markChanged(JOB_GROUPS);
      notify(event);
    });
    socket.on('schedule', () => markChanged(['schedules']));
    socket.on('worker', () => markChanged(['workers']));
    socket.on('queues', () => markChanged(['queues']));
    document.addEventListener('visibilitychange', refresh);

    return () => {
      document.removeEventListener('visibilitychange', refresh);
      window.clearTimeout(refreshTimer);
      window.clearTimeout(retryTimer);
      socket.removeAllListeners();
      socket.disconnect();
    };
  }, [client, user.id]);

  return <LiveContext.Provider value={status}>{children}</LiveContext.Provider>;
}
