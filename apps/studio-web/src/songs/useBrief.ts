import { useCallback, useEffect, useRef, useState } from 'react';

/** How long words that answer one tap stay. */
export const BRIEF_MS = 6000;

/** Something said for a few seconds, then gone by itself. */
export function useBrief<T>(): [T | null, (next: T | null) => void] {
  const [value, setValue] = useState<T | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const say = useCallback((next: T | null) => {
    window.clearTimeout(timer.current);
    setValue(next);
    if (next !== null) timer.current = window.setTimeout(() => setValue(null), BRIEF_MS);
  }, []);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  return [value, say];
}
