// lib/rotation/rotationSignals.ts
//
// ROTATION-0004a -- the market facts the rotation verdict needs, from daily bars. Pure; the clock is a parameter.
// Daily bars are { t: unix seconds, c: close }, oldest first, as /api/chart-history returns them. The still-forming bar is dropped
// (completedDailyCloses), and the current week and month are dropped for the weekly and monthly RSI, so nothing repaints during the day.

import { completedDailyCloses } from '@/lib/indicators/completedBars';
import { rsiSeries } from '@/lib/indicators/rsi';
import { leveragedProduct } from '@/lib/leveragedProductMap';
import { currentSymbol, nyDateOf, ROTATION_GUARDRAIL_DEFAULTS, type Rotation } from './rotationEngine';

export { nyDateOf };

export interface Bar { t: number; c: number }

export const SMA_DAYS = 200;
/** Reference annual volatility of a 1x fund the 30%/10% defaults are set for. Triggers widen above it and narrow below it. */
export const REFERENCE_BASE_VOL_PCT = 35;
const TRADING_DAYS = 252;

export function sma(closes: readonly number[], n: number): number | null {
  if (closes.length < n) return null;
  let sum = 0;
  for (let i = closes.length - n; i < closes.length; i += 1) sum += closes[i];
  return sum / n;
}

/** Annualized realized volatility, in %, from the last `days` daily log returns. Null without enough closes. */
export function realizedVolPct(closes: readonly number[], days = 60): number | null {
  if (closes.length < days + 1) return null;
  const tail = closes.slice(-(days + 1));
  const r: number[] = [];
  for (let i = 1; i < tail.length; i += 1) {
    if (!(tail[i] > 0) || !(tail[i - 1] > 0)) return null;
    r.push(Math.log(tail[i] / tail[i - 1]));
  }
  const mean = r.reduce((a, b) => a + b, 0) / r.length;
  const variance = r.reduce((a, b) => a + (b - mean) ** 2, 0) / (r.length - 1);
  return Math.sqrt(variance) * Math.sqrt(TRADING_DAYS) * 100;
}

const dayNumber = (isoDate: string) => Math.floor(Date.UTC(+isoDate.slice(0, 4), +isoDate.slice(5, 7) - 1, +isoDate.slice(8, 10)) / 86_400_000);
const weekKey = (isoDate: string) => String(Math.floor((dayNumber(isoDate) - 4) / 7)); // Monday-based weeks
const monthKey = (isoDate: string) => isoDate.slice(0, 7);

/** Closes of the finished weeks (or months), oldest first: the last close of each period, never the period that is still running. */
export function periodCloses(bars: readonly Bar[], keyOf: (isoDate: string) => string, now: Date): number[] {
  const nowKey = keyOf(nyDateOf(now.getTime()));
  const out: number[] = [];
  let lastKey: string | null = null;
  for (const b of bars) {
    const key = keyOf(nyDateOf(b.t * 1000));
    if (key === lastKey) out[out.length - 1] = b.c; else out.push(b.c);
    lastKey = key;
  }
  return lastKey === nowKey ? out.slice(0, -1) : out;
}

const lastRsi = (closes: readonly number[]): number | null => { const s = rsiSeries(closes as number[]); return s ? s[s.length - 1] : null; };

/** Expected yearly loss of an L-times daily fund when the 1x goes nowhere: 1 - exp(-(L^2 - L)/2 x sigma^2), in %. */
export function expectedDragPctPerYear(multiple: number, annualVolPct: number): number | null {
  if (!(multiple > 1) || !(annualVolPct > 0)) return null;
  const s = annualVolPct / 100;
  return (1 - Math.exp(-((multiple * multiple - multiple) / 2) * s * s)) * 100;
}

export interface RotationContext {
  /** Date of the last finished daily bar used (YYYY-MM-DD). */
  asOf: string | null;
  baseClose: number | null;
  baseSma200: number | null;
  baseAboveSma200: boolean | null;
  /** ROTATION-0004c: how many of the latest closes in a row sit at least the stop buffer % under that day's 200-day average (0 to 5). Null when unknown. */
  baseBelowSmaStreak?: number | null;
  /** ROTATION-0008: closes in a row (up to 5) at least the buffer % ABOVE that day's 200-day average. Null when unknown. */
  baseAboveSmaStreak?: number | null;
  /** ROTATION-0008: the 1x had a confirmed trend break (the stop's own test) since just before the last exit to the 1x fund. Null when unknown. */
  baseBrokeTrendSinceExit?: boolean | null;
  baseRsi: { daily: number | null; weekly: number | null; monthly: number | null };
  baseVolPct: number | null;
  levVolPct: number | null;
  /** Leveraged fund return since the position opened, against the multiple times the 1x return. Null when unknown or too soon to mean anything. */
  decay: { sinceDate: string; levPct: number; basePct: number; expectedLevPct: number; costPts: number } | null;
  expectedDragPctPerYear: number | null;
}

const closeOnOrAfter = (bars: readonly Bar[], isoDate: string): number | null => {
  for (const b of bars) if (nyDateOf(b.t * 1000) >= isoDate) return b.c;
  return null;
};

/** Latest closes in a row (up to 5) that are at least bufferPct under that day's own 200-day average. Null when there is not enough history. */
export function belowStreak(closes: readonly number[], bufferPct: number): number | null {
  if (closes.length < SMA_DAYS) return null;
  let n = 0;
  for (let back = 0; back < 5 && closes.length - back >= SMA_DAYS; back += 1) {
    const upto = closes.slice(0, closes.length - back);
    const avg = sma(upto, SMA_DAYS);
    if (avg == null || !(upto[upto.length - 1] < avg * (1 - bufferPct / 100))) break;
    n += 1;
  }
  return n;
}

/** Latest closes in a row (up to 5) that are at least bufferPct ABOVE that day's own 200-day average. Null when there is not enough history. */
export function aboveStreak(closes: readonly number[], bufferPct: number): number | null {
  if (closes.length < SMA_DAYS) return null;
  let n = 0;
  for (let back = 0; back < 5 && closes.length - back >= SMA_DAYS; back += 1) {
    const upto = closes.slice(0, closes.length - back);
    const avg = sma(upto, SMA_DAYS);
    if (avg == null || !(upto[upto.length - 1] > avg * (1 + bufferPct / 100))) break;
    n += 1;
  }
  return n;
}

/**
 * Did the 1x fund have a confirmed trend break (confirmN closes in a row at least bufferPct under its own 200-day average) on or after
 * `sinceDate`? The scan starts a week before it, because the stop that caused an exit is seen the close before the trade is made.
 */
export function trendBrokeSince(closes: readonly number[], dates: readonly string[], sinceDate: string, bufferPct: number, confirmN: number): boolean | null {
  if (closes.length < SMA_DAYS || closes.length !== dates.length) return null;
  const from = nyDateOf(Date.parse(`${sinceDate}T12:00:00Z`) - 7 * 86_400_000);
  let run = 0; let sum = 0;
  for (let i = 0; i < closes.length; i += 1) {
    sum += closes[i];
    if (i >= SMA_DAYS) sum -= closes[i - SMA_DAYS];
    if (i < SMA_DAYS - 1) continue;
    const avg = sum / SMA_DAYS;
    run = closes[i] < avg * (1 - bufferPct / 100) ? run + 1 : 0;
    if (dates[i] >= from && run >= confirmN) return true;
  }
  return false;
}

export function buildRotationContext(rot: Rotation, baseBars: readonly Bar[] | null, levBars: readonly Bar[] | null, now: Date = new Date()): RotationContext {
  const empty: RotationContext = { asOf: null, baseClose: null, baseSma200: null, baseAboveSma200: null, baseBelowSmaStreak: null, baseRsi: { daily: null, weekly: null, monthly: null }, baseVolPct: null, levVolPct: null, decay: null, expectedDragPctPerYear: null };
  const baseCloses = baseBars ? completedDailyCloses(baseBars, now) : null;
  if (!baseBars || !baseCloses || baseCloses.length === 0) return empty;
  const done = baseBars.slice(0, baseCloses.length);
  const baseClose = baseCloses[baseCloses.length - 1];
  const baseSma200 = sma(baseCloses, SMA_DAYS);
  const baseVolPct = realizedVolPct(baseCloses);
  const levDone = levBars && completedDailyCloses(levBars, now);
  const levVolPct = levDone ? realizedVolPct(levDone) : null;
  const multiple = leveragedProduct(rot.leveraged)?.multiple ?? 0;

  let decay: RotationContext['decay'] = null;
  if (rot.leg === 'leveraged' && levBars && levDone && levDone.length > 0 && multiple > 1) {
    const since = rot.ledger[rot.ledger.length - 1]?.date;
    const levDoneBars = levBars.slice(0, levDone.length);
    const days = since ? dayNumber(nyDateOf(now.getTime())) - dayNumber(since) : 0;
    const l0 = since ? closeOnOrAfter(levDoneBars, since) : null;
    const b0 = since ? closeOnOrAfter(done, since) : null;
    if (since && days >= 5 && l0 && b0) {
      const levPct = (levDone[levDone.length - 1] / l0 - 1) * 100;
      const basePct = (baseClose / b0 - 1) * 100;
      decay = { sinceDate: since, levPct, basePct, expectedLevPct: multiple * basePct, costPts: levPct - multiple * basePct };
    }
  }
  return {
    asOf: nyDateOf(done[done.length - 1].t * 1000), baseClose, baseSma200,
    baseAboveSma200: baseSma200 == null ? null : baseClose >= baseSma200,
    baseBelowSmaStreak: belowStreak(baseCloses, rot.stopBufferPct ?? ROTATION_GUARDRAIL_DEFAULTS.stopBufferPct),
    baseAboveSmaStreak: aboveStreak(baseCloses, rot.stopBufferPct ?? ROTATION_GUARDRAIL_DEFAULTS.stopBufferPct),
    baseBrokeTrendSinceExit: rot.leg === 'base' && rot.ledger.length > 0
      ? trendBrokeSince(baseCloses, done.map(b => nyDateOf(b.t * 1000)), rot.ledger[rot.ledger.length - 1].date, rot.stopBufferPct ?? ROTATION_GUARDRAIL_DEFAULTS.stopBufferPct, rot.confirmCloses ?? ROTATION_GUARDRAIL_DEFAULTS.confirmCloses)
      : null,
    baseRsi: { daily: lastRsi(baseCloses), weekly: lastRsi(periodCloses(done, weekKey, now)), monthly: lastRsi(periodCloses(done, monthKey, now)) },
    baseVolPct, levVolPct, decay,
    expectedDragPctPerYear: baseVolPct != null ? expectedDragPctPerYear(multiple, baseVolPct) : null,
  };
}

export const heldSymbolOf = currentSymbol;
