'use client';

// features/screener/useCcVerdictFlag.ts
// CC-VERDICT-0001 -- the on/off flag for the new Good / OK / Poor call grades. Default OFF: with it off the screens are exactly
// what shipped. A runtime setting (localStorage, synced across components by a window event), so turning it off needs no deploy.
// A visit with ?ccVerdict=on or ?ccVerdict=off sets it, so the flag can be flipped from a link.

import { useCallback, useEffect, useState } from 'react';

const KEY = 'te-cc-verdict';
const EVENT = 'te-cc-verdict-change';

export function parseCcVerdictFlag(raw: string | null | undefined): boolean {
  return raw === 'on';
}

function read(): boolean {
  try { return parseCcVerdictFlag(window.localStorage.getItem(KEY)); } catch { return false; }
}

function applyUrlParam(): void {
  try {
    const v = new URLSearchParams(window.location.search).get('ccVerdict');
    if (v === 'on' || v === 'off') window.localStorage.setItem(KEY, v);
  } catch { /* no storage: the flag stays off */ }
}

export function useCcVerdictFlag(): [boolean, (on: boolean) => void] {
  const [on, setState] = useState<boolean>(false);
  useEffect(() => {
    applyUrlParam();
    setState(read());
    const sync = () => setState(read());
    window.addEventListener(EVENT, sync);
    window.addEventListener('storage', sync);
    return () => { window.removeEventListener(EVENT, sync); window.removeEventListener('storage', sync); };
  }, []);
  const set = useCallback((next: boolean) => {
    setState(next);
    try { window.localStorage.setItem(KEY, next ? 'on' : 'off'); } catch { /* the choice still applies for this visit */ }
    window.dispatchEvent(new Event(EVENT));
  }, []);
  return [on, set];
}
