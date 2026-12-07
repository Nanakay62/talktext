import { useEffect, useRef, useState } from 'react';

interface WakeLockSentinelLike {
  released: boolean;
  release(): Promise<void>;
  addEventListener(type: 'release', listener: () => void): void;
}

interface NavigatorWithWakeLock {
  wakeLock?: {
    request(type: 'screen'): Promise<WakeLockSentinelLike>;
  };
}

export interface WakeLockState {
  supported: boolean;
  active: boolean;
  error: string | null;
}

export function useWakeLock(shouldKeepAwake: boolean): WakeLockState {
  const supported =
    typeof navigator !== 'undefined' &&
    'wakeLock' in navigator &&
    Boolean((navigator as unknown as NavigatorWithWakeLock).wakeLock);

  const [active, setActive] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const sentinelRef = useRef<WakeLockSentinelLike | null>(null);
  const shouldKeepRef = useRef(shouldKeepAwake);
  shouldKeepRef.current = shouldKeepAwake;

  useEffect(() => {
    if (!supported) {
      setActive(false);
      return;
    }

    let cancelled = false;

    async function acquire() {
      if (!shouldKeepRef.current || cancelled) return;
      if (document.visibilityState !== 'visible') return;
      if (sentinelRef.current && !sentinelRef.current.released) return;

      try {
        const nav = navigator as unknown as NavigatorWithWakeLock;
        const sentinel = await nav.wakeLock!.request('screen');
        if (cancelled || !shouldKeepRef.current) {
          await sentinel.release().catch(() => {});
          return;
        }
        sentinelRef.current = sentinel;
        setActive(true);
        setError(null);
        sentinel.addEventListener('release', () => {
          sentinelRef.current = null;
          setActive(false);
        });
      } catch (err) {
        if (!cancelled) {
          setActive(false);
          setError(err instanceof Error ? err.message : 'Wake lock unavailable');
        }
      }
    }

    async function release() {
      const sentinel = sentinelRef.current;
      sentinelRef.current = null;
      setActive(false);
      if (sentinel && !sentinel.released) {
        await sentinel.release().catch(() => {});
      }
    }

    function handleVisibilityChange() {
      if (document.visibilityState === 'visible' && shouldKeepRef.current) {
        void acquire();
      }
    }

    if (shouldKeepAwake) {
      void acquire();
      document.addEventListener('visibilitychange', handleVisibilityChange);
    } else {
      void release();
    }

    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      void release();
    };
  }, [shouldKeepAwake, supported]);

  return { supported, active, error };
}
