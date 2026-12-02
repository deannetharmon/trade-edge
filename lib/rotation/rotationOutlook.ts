// lib/rotation/rotationOutlook.ts
//
// ROTATION-0006 -- the odds behind the hold-or-rotate choice. Pure math on daily closes. Two honest sources, kept apart:
//  1. Volatility math: a lognormal model of the 1x fund (and a daily-reset leveraged fund built on it), at a drift you choose.
//     It answers "how likely is it to end beyond this level in 1, 3 or 6 months" under stated assumptions. It is not a forecast.
//  2. History: past times the 1x fund was in the same state the stop describes (closed under its 200-day average by the buffer, for the
//     confirm count in a row), and what it did next, with the number of episodes next to every figure. Few episodes means weak evidence.
// RSI, averages and key levels are context here. They choose which past situations to compare; they do not produce a probability.
// Not advice.

import { sma } from './rotationSignals';

export const HORIZON_DAYS = [21, 63, 126] as const; // about 1, 3 and 6 months of trading days
export const MOVE_GRID_PCT = [-20, -10, -5, 5, 10, 20] as const;
const YEAR = 252;
const SMA_DAYS = 200;

/** Standard normal CDF (Abramowitz and Stegun 7.1.26, error under 1.5e-7). */
export function normCdf(x: number): number {
  const t = 1 / (1 + 0.2316419 * Math.abs(x));
  const d = 0.3989422804014327 * Math.exp((-x * x) / 2);
  const p = d * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return x > 0 ? 1 - p : p;
}

/** Chance the 1x fund ends the horizon at or beyond a move: at or above it for a rise, at or below it for a fall. Drift is the arithmetic %/year. */
export function probEndBeyond(movePct: number, volPct: number, driftPctPerYear: number, days: number): number {
  const s = volPct / 100; const t = days / YEAR; const mu = driftPctPerYear / 100;
  const z = (Math.log(1 + movePct / 100) - (mu - (s * s) / 2) * t) / (s * Math.sqrt(t));
  return movePct >= 0 ? 1 - normCdf(z) : normCdf(z);
}

/** Log-mean and log-sd of a daily-reset L-times fund's growth over the horizon (continuous-rebalancing model; fees and financing not included). */
export function fundLogMoments(multiple: number, volPct: number, driftPctPerYear: number, days: number): { mean: number; sd: number } {
  const s = volPct / 100; const t = days / YEAR; const mu = driftPctPerYear / 100;
  return { mean: (multiple * mu - (multiple * multiple * s * s) / 2) * t, sd: multiple * s * Math.sqrt(t) };
}

/** Chance the fund's value ends at or above `ratio` times today's value. */
export function probFundAtLeast(ratio: number, multiple: number, volPct: number, driftPctPerYear: number, days: number): number {
  const { mean, sd } = fundLogMoments(multiple, volPct, driftPctPerYear, days);
  return 1 - normCdf((Math.log(ratio) - mean) / sd);
}
/** Chance the 1x fund ends at or above `ratio` times today's price (any ratio). */
export function probBaseAtLeast(ratio: number, volPct: number, driftPctPerYear: number, days: number): number {
  const s = volPct / 100; const t = days / YEAR; const mu = driftPctPerYear / 100;
  return 1 - normCdf((Math.log(ratio) - (mu - (s * s) / 2) * t) / (s * Math.sqrt(t)));
}

/**
 * Chance a position split between the leveraged fund (`fraction` of today's value) and the 1x fund ends at or above `ratio` times today's value.
 * The mix grows with the 1x move, so the question becomes "is the 1x move big enough", solved by bisection on the same model as the rest.
 */
export function probMixAtLeast(ratio: number, fraction: number, multiple: number, volPct: number, driftPctPerYear: number, days: number): number {
  const s = volPct / 100; const t = days / YEAR;
  const mixAt = (x: number) => fraction * Math.exp(multiple * Math.log(x) - ((multiple * multiple - multiple) / 2) * s * s * t) + (1 - fraction) * x;
  let lo = 1e-6; let hi = 1e6;
  for (let i = 0; i < 200; i += 1) { const mid = Math.sqrt(lo * hi); if (mixAt(mid) >= ratio) hi = mid; else lo = mid; }
  return probBaseAtLeast(hi, volPct, driftPctPerYear, days);
}

export const medianRatio = (multiple: number, volPct: number, drift: number, days: number) => Math.exp(fundLogMoments(multiple, volPct, drift, days).mean);
export const meanRatio = (multiple: number, drift: number, days: number) => Math.exp((multiple * (drift / 100) * days) / YEAR);

/** Average daily simple return times 252, in %. The pace the fund actually ran at over the history given. */
export function historicalDriftPctPerYear(closes: readonly number[]): number | null {
  if (closes.length < 2) return null;
  let sum = 0; let n = 0;
  for (let i = 1; i < closes.length; i += 1) { if (closes[i] > 0 && closes[i - 1] > 0) { sum += closes[i] / closes[i - 1] - 1; n += 1; } }
  return n > 0 ? (sum / n) * YEAR * 100 : null;
}

const median = (v: number[]): number | null => { if (v.length === 0) return null; const s = [...v].sort((a, b) => a - b); const m = Math.floor(s.length / 2); return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

export interface AnalogHorizon {
  days: number;
  /** Episodes with enough data after them to look this far ahead. */
  n: number;
  shareUp: number | null;
  medianReturnPct: number | null;
  /** Median of the worst point reached before the horizon, as % from the entry close (a negative number). */
  medianWorstDipPct: number | null;
  /** The same two numbers over every day in the history, for comparison. */
  allDaysShareUp: number | null;
  allDaysMedianReturnPct: number | null;
}
export interface Analogs {
  /** Times the stop would have fired (the confirm count was first reached). */
  episodes: number;
  firstDate: string | null;
  /** Share of those whose close was back on or above the 200-day average within 21 trading days (the stop whipsawed). */
  reversedWithin21Share: number | null;
  horizons: AnalogHorizon[];
}

/** What the 1x fund did after past stop signals. `closes` oldest first; `dates` the YYYY-MM-DD of each close. */
export function analogEpisodes(closes: readonly number[], dates: readonly string[], bufferPct: number, confirmCloses: number): Analogs {
  const n = closes.length;
  const avg: Array<number | null> = new Array(n).fill(null);
  let run = 0;
  for (let i = 0; i < n; i += 1) { run += closes[i]; if (i >= SMA_DAYS) run -= closes[i - SMA_DAYS]; if (i >= SMA_DAYS - 1) avg[i] = run / SMA_DAYS; }
  const entries: number[] = [];
  let streak = 0;
  for (let i = 0; i < n; i += 1) {
    const a = avg[i];
    if (a != null && closes[i] < a * (1 - bufferPct / 100)) { streak += 1; if (streak === confirmCloses) entries.push(i); } else streak = 0;
  }
  let reversed = 0;
  for (const i of entries) {
    for (let j = i + 1; j <= Math.min(n - 1, i + 21); j += 1) { const a = avg[j]; if (a != null && closes[j] >= a) { reversed += 1; break; } }
  }
  const horizons: AnalogHorizon[] = HORIZON_DAYS.map(h => {
    const ret: number[] = []; const dip: number[] = [];
    for (const i of entries) {
      if (i + h >= n) continue;
      ret.push((closes[i + h] / closes[i] - 1) * 100);
      let low = Infinity; for (let j = i + 1; j <= i + h; j += 1) low = Math.min(low, closes[j]);
      dip.push((low / closes[i] - 1) * 100);
    }
    const all: number[] = []; for (let i = SMA_DAYS - 1; i + h < n; i += 1) all.push((closes[i + h] / closes[i] - 1) * 100);
    const up = (v: number[]) => (v.length ? v.filter(x => x > 0).length / v.length : null);
    return { days: h, n: ret.length, shareUp: up(ret), medianReturnPct: median(ret), medianWorstDipPct: median(dip), allDaysShareUp: up(all), allDaysMedianReturnPct: median(all) };
  });
  return { episodes: entries.length, firstDate: entries.length ? dates[entries[0]] ?? null : null, reversedWithin21Share: entries.length ? reversed / entries.length : null, horizons };
}

export interface KeyLevel { label: string; price: number; distancePct: number }
/** Context levels and how far today's close is from each (positive = the level is above the close). */
export function keyLevels(closes: readonly number[]): KeyLevel[] {
  if (closes.length === 0) return [];
  const last = closes[closes.length - 1];
  const out: KeyLevel[] = [];
  const add = (label: string, price: number | null) => { if (price != null && Number.isFinite(price) && price > 0) out.push({ label, price, distancePct: Math.round((price / last - 1) * 1000) / 10 }); };
  add('200-day average', sma(closes, 200));
  add('50-day average', sma(closes, 50));
  const tail = (k: number) => closes.slice(-k);
  if (closes.length >= 20) add('20-day low', Math.min(...tail(20)));
  if (closes.length >= 60) { add('60-day low', Math.min(...tail(60))); add('60-day high', Math.max(...tail(60))); }
  if (closes.length >= YEAR) { add('52-week low', Math.min(...tail(YEAR))); add('52-week high', Math.max(...tail(YEAR))); }
  return out.sort((a, b) => b.price - a.price);
}

export type DriftCase = 'none' | 'history';

export interface HoldRotateRow { days: number; holdBackAtCost: number; rotateBackAtCost: number; holdAbove: number; rotateAbove: number; holdMedian: number; rotateMedian: number; holdMean: number; rotateMean: number; holdDown25: number; rotateDown25: number }

export interface Outlook {
  base: string;
  leveraged: string;
  multiple: number;
  asOf: string;
  volPct: number;
  historyDriftPct: number | null;
  value: number;
  paid: number;
  /** The 1x rise needed to be back at what you paid, holding the leveraged fund and rotating. */
  needHoldPct: number;
  needRotatePct: number;
  years: number;
  moves: Array<{ movePct: number; label: string; byHorizon: Record<DriftCase, number[]> }>;
  compare: Record<DriftCase, HoldRotateRow[]>;
  analogs: Analogs;
  levels: KeyLevel[];
  read: string;
}

export interface OutlookInput { base: string; leveraged: string; multiple: number; value: number; paid: number; bufferPct: number; confirmCloses: number; stop: boolean }

const r1 = (n: number) => Math.round(n * 10) / 10;
const pctText = (x: number) => `${Math.round(x * 100)}%`;

/** A plain-language read of what the history says next to the stop. Never a buy or sell instruction. */
export function readHistory(a: Analogs, stop: boolean): string {
  const h = a.horizons.find(x => x.days === 63);
  if (!h || h.n < 6 || h.shareUp == null || h.medianReturnPct == null) {
    return `Only ${h?.n ?? 0} past episodes with three months of data after them. That is too few to lean on. The volatility math above is the better guide.`;
  }
  const k = Math.round(h.shareUp * h.n);
  const dip = h.medianWorstDipPct != null ? ` Before that, the typical low was ${r1(h.medianWorstDipPct)}% from the signal.` : '';
  if (h.shareUp >= 0.6 && h.medianReturnPct > 0) return `${stop ? 'The stop and the history disagree. ' : ''}In ${k} of ${h.n} past episodes the 1x fund was higher three months later (median ${r1(h.medianReturnPct)}%). History leans toward a bounce, so selling here risked selling near a low.${dip} The stop protects you in the episodes that kept falling.`;
  if (h.shareUp <= 0.4) return `${stop ? 'The stop and the history agree. ' : ''}In only ${k} of ${h.n} past episodes was the 1x fund higher three months later (median ${r1(h.medianReturnPct)}%). History leans toward more weakness.${dip}`;
  return `History is mixed: the 1x fund was higher three months later in ${k} of ${h.n} past episodes (median ${r1(h.medianReturnPct)}%).${dip} It does not settle the question either way.`;
}

export function buildOutlook(input: OutlookInput, closes: readonly number[], dates: readonly string[], years: number): Outlook | null {
  if (closes.length < 260 || closes.length !== dates.length || !(input.value > 0) || !(input.paid > 0) || !(input.multiple > 1)) return null;
  const tail = closes.slice(-61);
  let sumSq = 0; let m = 0; let sum = 0; const rets: number[] = [];
  for (let i = 1; i < tail.length; i += 1) { if (!(tail[i] > 0) || !(tail[i - 1] > 0)) return null; rets.push(Math.log(tail[i] / tail[i - 1])); }
  sum = rets.reduce((a, b) => a + b, 0); m = sum / rets.length; sumSq = rets.reduce((a, b) => a + (b - m) ** 2, 0);
  const volPct = Math.sqrt(sumSq / (rets.length - 1)) * Math.sqrt(YEAR) * 100;
  if (!(volPct > 0)) return null;
  const histDrift = historicalDriftPctPerYear(closes);
  const gap = input.paid / input.value - 1;
  const needHoldPct = r1((gap * 100) / input.multiple);
  const needRotatePct = r1(gap * 100);
  const driftFor = (c: DriftCase) => (c === 'none' ? 0 : histDrift ?? 0);
  const cases: DriftCase[] = ['none', 'history'];
  const grid: Array<{ movePct: number; label: string }> = [...MOVE_GRID_PCT.map(x => ({ movePct: x as number, label: `${x > 0 ? '+' : ''}${x}%` }))];
  if (gap > 0) { grid.push({ movePct: needHoldPct, label: `+${needHoldPct}% (back to cost if you hold)` }); grid.push({ movePct: needRotatePct, label: `+${needRotatePct}% (back to cost if you rotate)` }); }
  grid.sort((a, b) => a.movePct - b.movePct);
  const moves = grid.map(g => ({ ...g, byHorizon: Object.fromEntries(cases.map(c => [c, HORIZON_DAYS.map(d => probEndBeyond(g.movePct, volPct, driftFor(c), d))])) as Record<DriftCase, number[]> }));
  const compare = Object.fromEntries(cases.map(c => [c, HORIZON_DAYS.map((d): HoldRotateRow => {
    const dr = driftFor(c); const cost = input.paid / input.value;
    return {
      days: d,
      holdBackAtCost: probFundAtLeast(cost, input.multiple, volPct, dr, d), rotateBackAtCost: probFundAtLeast(cost, 1, volPct, dr, d),
      holdAbove: probFundAtLeast(1, input.multiple, volPct, dr, d), rotateAbove: probFundAtLeast(1, 1, volPct, dr, d),
      holdMedian: Math.round(input.value * medianRatio(input.multiple, volPct, dr, d)), rotateMedian: Math.round(input.value * medianRatio(1, volPct, dr, d)),
      holdMean: Math.round(input.value * meanRatio(input.multiple, dr, d)), rotateMean: Math.round(input.value * meanRatio(1, dr, d)),
      holdDown25: 1 - probFundAtLeast(0.75, input.multiple, volPct, dr, d), rotateDown25: 1 - probFundAtLeast(0.75, 1, volPct, dr, d),
    };
  })])) as Record<DriftCase, HoldRotateRow[]>;
  const analogs = analogEpisodes(closes, dates, input.bufferPct, input.confirmCloses);
  return {
    base: input.base, leveraged: input.leveraged, multiple: input.multiple, asOf: dates[dates.length - 1], volPct: r1(volPct), historyDriftPct: histDrift == null ? null : r1(histDrift),
    value: input.value, paid: input.paid, needHoldPct, needRotatePct, years, moves, compare, analogs, levels: keyLevels(closes), read: readHistory(analogs, input.stop),
  };
}

export { pctText };
