import { useCallback, useEffect, useRef, useState } from 'react';

interface UseIdleSleepOptions {
  enabled: boolean;
  timeoutMinutes: number;
  active?: boolean;
}

interface UseIdleSleepResult {
  isSleeping: boolean;
  resume: () => void;
  enterSleepNow: () => void;
}

const ACTIVITY_THROTTLE_MS = 1_000;
const CHECK_INTERVAL_MS = 15_000;

export function useIdleSleep({
  enabled,
  timeoutMinutes,
  active = true,
}: UseIdleSleepOptions): UseIdleSleepResult {
  const safeMinutes = Math.max(1, Math.min(240, Math.round(timeoutMinutes || 15)));
  const timeoutMs = safeMinutes * 60_000;

  const [isSleeping, setIsSleeping] = useState(false);
  const lastActivityRef = useRef<number>(Date.now());
  const isSleepingRef = useRef(false);
  isSleepingRef.current = isSleeping;

  const resume = useCallback(() => {
    lastActivityRef.current = Date.now();
    setIsSleeping(false);
  }, []);

  const enterSleepNow = useCallback(() => {
    setIsSleeping(true);
  }, []);

  useEffect(() => {
    if (!enabled || !active) {
      if (isSleepingRef.current) setIsSleeping(false);
      lastActivityRef.current = Date.now();
      return;
    }

    lastActivityRef.current = Date.now();

    const checkIdle = () => {
      if (isSleepingRef.current) return;
      if (Date.now() - lastActivityRef.current >= timeoutMs) {
        setIsSleeping(true);
      }
    };

    const markActivity = () => {
      if (isSleepingRef.current) return;
      const now = Date.now();
      if (now - lastActivityRef.current >= ACTIVITY_THROTTLE_MS) {
        lastActivityRef.current = now;
      }
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        checkIdle();
      }
    };

    const passiveEvents: Array<keyof WindowEventMap> = [
      'pointerdown',
      'keydown',
      'wheel',
      'touchstart',
      'mousemove',
    ];
    passiveEvents.forEach((evt) =>
      window.addEventListener(evt, markActivity, { passive: true })
    );
    document.addEventListener('visibilitychange', onVisibilityChange);
    const intervalId = window.setInterval(checkIdle, CHECK_INTERVAL_MS);

    return () => {
      passiveEvents.forEach((evt) => window.removeEventListener(evt, markActivity));
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.clearInterval(intervalId);
    };
  }, [enabled, active, timeoutMs]);

  return { isSleeping, resume, enterSleepNow };
}
