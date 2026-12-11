import { useEffect, useState } from 'react';

/**
 * Connection helpers. The dashboard distinguishes "the server said no" from
 * "the browser could not reach anything": the first is a decision (401/404),
 * the second is the offline state people can actually act on.
 */

/** True for fetch/network failures, never for an HTTP status we received. */
export function isNetworkError(error: unknown): boolean {
  if (!error) return false;
  if (error instanceof TypeError) {
    return /fetch|network|load failed/i.test(error.message);
  }
  const message = error instanceof Error ? error.message : String(error);
  return /failed to fetch|network ?error|network request failed|load failed|internet disconnected|err_internet/i.test(
    message
  );
}

/** Browser online state, kept current by the online/offline events. */
export function useOnlineStatus(): boolean {
  const [online, setOnline] = useState(() =>
    typeof navigator === 'undefined' ? true : navigator.onLine
  );

  useEffect(() => {
    const up = (): void => setOnline(true);
    const down = (): void => setOnline(false);
    window.addEventListener('online', up);
    window.addEventListener('offline', down);
    return () => {
      window.removeEventListener('online', up);
      window.removeEventListener('offline', down);
    };
  }, []);

  return online;
}
