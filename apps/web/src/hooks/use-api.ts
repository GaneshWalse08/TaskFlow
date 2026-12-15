import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { errorMessage, request, type Envelope, type Query } from '@/lib/api';
import { useLiveStatus } from './use-live';

const POLL_WHEN_LIVE_MS = 30_000;
const POLL_WHEN_NOT_LIVE_MS = 5_000;

interface Options {
  enabled?: boolean;
  /** For data that cannot change. */
  fixed?: boolean;
}

/**
 * Reads from the API and keeps the result current. Live events trigger most
 * refreshes. Polling runs underneath: slowly while live, quickly while not.
 * Results are grouped by the first part of the path, so events can refresh a group.
 */
export function useApi<T, M = unknown>(path: string, query: Query = {}, { enabled = true, fixed = false }: Options = {}) {
  const live = useLiveStatus() === 'live';
  return useQuery<Envelope<T, M>>({
    queryKey: [path.split('/')[1], path, query],
    queryFn: ({ signal }) => request<T, M>(path, { query, signal }),
    enabled,
    // Keeps the old rows visible while a new page or filter loads, but never another item's details.
    placeholderData: (previous, previousQuery) => (previousQuery?.queryKey[1] === path ? keepPreviousData(previous) : undefined),
    refetchInterval: fixed ? false : live ? POLL_WHEN_LIVE_MS : POLL_WHEN_NOT_LIVE_MS,
    staleTime: fixed ? Infinity : 0,
  });
}

/** A change made by the user. Failures are shown as a message, and the affected data is reloaded either way. */
export function useAction<Input = void, Result = unknown>(
  run: (input: Input) => Promise<Result>,
  { success, refresh }: { success?: string; refresh: string[] },
) {
  return useMutation<Result, unknown, Input>({
    mutationFn: run,
    onSuccess: () => {
      if (success) toast.success(success);
    },
    onError: (err) => toast.error(errorMessage(err)),
    onSettled: (_data, _err, _input, _result, { client }) =>
      Promise.all(refresh.map((group) => client.invalidateQueries({ queryKey: [group] }))),
  });
}
