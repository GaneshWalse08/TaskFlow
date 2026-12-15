import { useEffect, useState } from 'react';

/** The value once it has stopped changing. */
export function useSettled(value, delayMs = 400) {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setSettled(value), delayMs);
    return () => window.clearTimeout(timer);
  }, [value, delayMs]);
  return settled;
}
