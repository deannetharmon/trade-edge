'use client';
// ROTATION-0005a -- the kill switch. Off by default; per browser, so each browser must be turned on deliberately.
import { useCallback, useEffect, useState } from 'react';

export const ROTATION_ORDERS_KEY = 'te-rotation-orders-enabled';

export function useRotationOrdersEnabled(): [boolean, (on: boolean) => void] {
  const [on, setOn] = useState(false);
  useEffect(() => { try { setOn(window.localStorage.getItem(ROTATION_ORDERS_KEY) === '1'); } catch { setOn(false); } }, []);
  const set = useCallback((next: boolean) => {
    setOn(next);
    try { if (next) window.localStorage.setItem(ROTATION_ORDERS_KEY, '1'); else window.localStorage.removeItem(ROTATION_ORDERS_KEY); } catch { /* the switch stays off for the next visit */ }
  }, []);
  return [on, set];
}
