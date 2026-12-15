import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router';

/** Filters live in the URL, so they survive a reload and can be shared or bookmarked. */
export function useFilters<K extends string>(keys: readonly K[]) {
  const [params, setParams] = useSearchParams();
  const values = Object.fromEntries(keys.map((key) => [key, params.get(key) ?? ''])) as Record<K, string>;
  const page = Math.max(1, Math.trunc(Number(params.get('page'))) || 1);

  return {
    values,
    page,
    active: keys.some((key) => values[key] !== ''),
    /** Any change of filter returns to the first page. */
    set: (changes: Partial<Record<K, string>>) =>
      setParams(
        (current) => {
          const next = new URLSearchParams(current);
          next.delete('page');
          for (const [key, value] of Object.entries(changes) as [K, string][]) {
            if (value) next.set(key, value);
            else next.delete(key);
          }
          return next;
        },
        { replace: true },
      ),
    setPage: (next: number) =>
      setParams((current) => {
        const updated = new URLSearchParams(current);
        updated.set('page', String(next));
        return updated;
      }),
    clear: () => setParams({}, { replace: true }),
  };
}

/** Text that is reported only after typing pauses. */
export function useDelayedText(value: string, onChange: (value: string) => void, delayMs = 300) {
  const [text, setText] = useState(value);
  const [reported, setReported] = useState(value);
  // Follow changes from outside, such as "Clear filters".
  if (value !== reported) {
    setReported(value);
    setText(value);
  }
  useEffect(() => {
    if (text.trim() === reported) return;
    const timer = window.setTimeout(() => {
      setReported(text.trim());
      onChange(text.trim());
    }, delayMs);
    return () => window.clearTimeout(timer);
  }, [text, reported, onChange, delayMs]);
  return [text, setText] as const;
}
