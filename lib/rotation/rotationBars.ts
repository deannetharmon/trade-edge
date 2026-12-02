// lib/rotation/rotationBars.ts
// ROTATION-0004a: three years of daily bars for one symbol from /api/chart-history (split-adjusted, dividend-unadjusted), oldest first.
// Null when they cannot be read; the verdict then fails closed instead of guessing.

import type { Bar } from './rotationSignals';

export async function fetchRotationBars(symbol: string, fetchImpl: typeof fetch = (...a) => fetch(...a), years = 3): Promise<Bar[] | null> {
  try {
    const res = await fetchImpl(`/api/chart-history?symbol=${encodeURIComponent(symbol)}&years=${years}`);
    if (!res.ok) return null;
    const payload = (await res.json()) as { closes?: Array<{ t?: number; c?: number }> };
    if (!Array.isArray(payload?.closes)) return null;
    const bars: Bar[] = [];
    for (const b of payload.closes) if (typeof b?.t === 'number' && typeof b?.c === 'number' && Number.isFinite(b.c) && b.c > 0) bars.push({ t: b.t, c: b.c });
    return bars.length > 0 ? bars : null;
  } catch {
    return null;
  }
}
