import { useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';

/** Tab state kept in `?tab=` so it survives reloads and the back button (R16.2). */
export function useTabParam<T extends string>(
  allowed: readonly T[],
  fallback: T,
): [T, (t: T) => void] {
  const [params, setParams] = useSearchParams();
  const raw = params.get('tab');
  const value = (allowed as readonly string[]).includes(raw ?? '') ? (raw as T) : fallback;
  const set = useCallback(
    (t: T) =>
      setParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          next.set('tab', t);
          return next;
        },
        { replace: true },
      ),
    [setParams],
  );
  return [value, set];
}
