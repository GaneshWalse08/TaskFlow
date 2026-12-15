import { useQuery, useQueryClient } from '@tanstack/react-query';
import { createContext, useContext, useMemo } from 'react';
import { ApiError, request } from '@/lib/api';
import { formatDateTime } from '@/lib/time';
import type { User } from '@/lib/types';

export const SESSION_KEY = ['session'];
export const isSessionQuery = ({ queryKey }: { queryKey: readonly unknown[] }) => queryKey[0] === SESSION_KEY[0];

/** The signed-in user, or null. */
export function useSession() {
  return useQuery({
    queryKey: SESSION_KEY,
    queryFn: async ({ signal }) => {
      try {
        return (await request<User>('/auth/me', { signal })).data;
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) return null;
        throw err;
      }
    },
    staleTime: 60_000,
  });
}

export function useSessionControl() {
  const client = useQueryClient();
  /** Nothing from an earlier session may stay in memory. */
  const setUser = async (user: User | null) => {
    await client.cancelQueries();
    client.setQueryData(SESSION_KEY, user);
    client.removeQueries({ predicate: (query) => !isSessionQuery(query) });
  };
  return {
    start: (user: User) => setUser(user),
    update: (user: User) => client.setQueryData(SESSION_KEY, user),
    end: async () => {
      await request('/auth/logout', { method: 'POST' });
      await setUser(null);
    },
  };
}

export const UserContext = createContext<User | null>(null);

/** The signed-in user. Only for pages behind RequireUser. */
export function useUser(): User {
  const user = useContext(UserContext);
  if (!user) throw new Error('useUser needs a signed-in page');
  return user;
}

/** Formats dates in the user's own timezone. */
export function useDates() {
  const { timezone } = useUser();
  return useMemo(() => ({ timezone, full: (value: string | Date) => formatDateTime(value, timezone) }), [timezone]);
}
