// lib/scans/ccRsiBand.ts

// CC-VISIBILITY-0001 P3 (Dean's final selling rule, 2026-12-07). Pure; no I/O. Advisory only: no band ever blocks, hides or
// disables a Sell, and there is no override. Daily 14-period RSI from the last completed bar.
//   below the floor (default 50, editable) -> Wait          (sub-label "Bounce zone" at 30 to 40 inclusive)
//   floor to under 60                      -> no flag
//   60 to under 70                         -> Review
//   70 or above                            -> Check for breakout (see ccBreakoutCheck)
// Position intent "Exit at strike" bypasses RSI timing only; callers pass exitAtStrike and the assignment and premium checks stay theirs.

import { sanitizeCcRsiCutoff } from './ccRsiChip';

export const CC_RSI_REVIEW_FROM = 60;
export const CC_RSI_BREAKOUT_FROM = 70;
export const CC_RSI_BOUNCE_ZONE = { low: 30, high: 40 } as const;

export type CcRsiBandId = 'wait' | 'none' | 'review' | 'check_breakout' | 'exit_at_strike';

export interface CcRsiBand {
  band: CcRsiBandId;
  /** Chip text; null when there is nothing to show (no flag, or exit at strike). */
  label: 'Wait' | 'Review' | 'Check for breakout' | null;
  /** "Bounce zone" inside Wait at 30 to 40; otherwise null. */
  subLabel: 'Bounce zone' | null;
  /** One plain sentence for the tooltip. */
  reason: string;
  /** Always false: every band is advisory. */
  blocksSell: false;
}

export function ccRsiBand(input: { rsi: number | null | undefined; floor?: number; asOf?: string | null; exitAtStrike?: boolean }): CcRsiBand {
  const floor = sanitizeCcRsiCutoff(input.floor);
  const bar = input.asOf ? ` (close of ${input.asOf}; today's session is not included)` : '';
  if (input.exitAtStrike) {
    return { band: 'exit_at_strike', label: null, subLabel: null, reason: 'Exit at strike: RSI timing does not apply. The assignment and premium checks still do.', blocksSell: false };
  }
  const { rsi } = input;
  if (typeof rsi !== 'number' || !Number.isFinite(rsi)) {
    return { band: 'wait', label: 'Wait', subLabel: null, reason: 'Daily RSI is unavailable, so timing cannot be confirmed. You can still sell.', blocksSell: false };
  }
  const shown = rsi.toFixed(0);
  if (rsi < floor) {
    const bounce = rsi >= CC_RSI_BOUNCE_ZONE.low && rsi <= CC_RSI_BOUNCE_ZONE.high;
    return {
      band: 'wait', label: 'Wait', subLabel: bounce ? 'Bounce zone' : null,
      reason: `Daily RSI ${shown}${bar} is below your ${floor} floor: a call sold now may leave you selling a bounce too cheaply. Advisory only; you can still sell.`,
      blocksSell: false,
    };
  }
  if (rsi >= CC_RSI_BREAKOUT_FROM) {
    return { band: 'check_breakout', label: 'Check for breakout', subLabel: null, reason: `Daily RSI ${shown}${bar} is 70 or above. Check whether the price is breaking out before capping the upside.`, blocksSell: false };
  }
  if (rsi >= CC_RSI_REVIEW_FROM) {
    return { band: 'review', label: 'Review', subLabel: null, reason: `Daily RSI ${shown}${bar} is 60 to under 70. Review the trade before selling.`, blocksSell: false };
  }
  return { band: 'none', label: null, subLabel: null, reason: `Daily RSI ${shown}${bar} is at or above your ${floor} floor and under 60. No flag.`, blocksSell: false };
}

export interface CcBreakoutBar { /** daily high */ h: number; /** daily close */ c: number }

export interface CcBreakoutResult {
  /** Latest completed close is above the highest high of the 20 sessions before it. */
  breakout: boolean;
  close: number;
  /** Highest HIGH of the 20 sessions before the signal day (signal day excluded). */
  priorHigh: number;
  sessions: 20;
}

/**
 * Breakout check for RSI 70+. `bars` are daily bars in time order; the LAST bar is the latest COMPLETED session (the caller
 * drops a partial session for today). Compares its close with the highest HIGH of the 20 sessions before it. Both numbers are
 * returned so the screen can show them. A close equal to the prior high is not a breakout. Fewer than 21 usable bars, or any
 * non-finite high or close, returns null (never a guess).
 */
export function ccBreakoutCheck(bars: ReadonlyArray<CcBreakoutBar>): CcBreakoutResult | null {
  if (bars.length < 21) return null;
  const signal = bars[bars.length - 1];
  const prior = bars.slice(bars.length - 21, bars.length - 1);
  if (!Number.isFinite(signal.c)) return null;
  let priorHigh = -Infinity;
  for (const b of prior) {
    if (!Number.isFinite(b.h)) return null;
    if (b.h > priorHigh) priorHigh = b.h;
  }
  return { breakout: signal.c > priorHigh, close: signal.c, priorHigh, sessions: 20 };
}
