'use client';

import { useCallback, useEffect, useState } from 'react';

/**
 * Boolean UI preference (e.g. expanded/collapsed section) persisted in localStorage.
 * Starts with `defaultValue` on first render to avoid hydration mismatch, then
 * syncs from storage after mount.
 */
export function usePersistedToggle(key: string, defaultValue: boolean) {
  const [value, setValue] = useState(defaultValue);

  useEffect(() => {
    try {
      const stored = window.localStorage.getItem(key);
      if (stored === 'true' || stored === 'false') {
        setValue(stored === 'true');
      }
    } catch {
      // Storage unavailable (private mode, blocked) – keep the default
    }
  }, [key]);

  const toggle = useCallback(() => {
    setValue((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(key, String(next));
      } catch {
        // ignore
      }
      return next;
    });
  }, [key]);

  return [value, toggle] as const;
}
