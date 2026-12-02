// lib/rotation/rotationBacktest.ts
//
// ROTATION-0007 -- replay the rotation rules over the real price history of a pair (for example QQQ and TQQQ).
// The leveraged fund's own closes are used, so its real decay is in the result. The TradeEdge rule is replayed with the SAME verdict
// code the Rotation tab runs (evaluateRotationVerdict + applyRotation), not a lookalike. A signal seen at one close is traded at the
// NEXT close, so nothing here trades on a price it could not have acted on. Cash taken out sits idle (no interest) and counts in the total.
// A backtest shows what the rules would have done in the past, over a few market regimes. It is not a forecast and not advice.

import { applyRotation, createRotation, nyDateOf, ROTATION_GUARDRAIL_DEFAULTS, type Rotation } from './rotationEngine';
import { evaluateRotationVerdict } from './rotationVerdict';
import { realizedVolPct, type Bar, type RotationContext } from './rotationSignals';

export const SMA_DAYS = 200;
export const DEFAULT_COST_PCT = 0.05; // per trade, each way: spread and commission
export const START_CAPITAL = 10_000;

export interface Pair { dates: string[]; base: number[]; lev: number[] }

/** Both series on the dates they share, oldest first. Null when fewer than 260 shared days. */
export function alignPair(baseBars: readonly Bar[], levBars: readonly Bar[]): Pair | null {
  const lev = new Map<string, number>();
  for (const b of levBars) lev.set(nyDateOf(b.t * 1000), b.c);
  const out: Pair = { dates: [], base: [], lev: [] };
  let last = '';
  for (const b of baseBars) {
    const d = nyDateOf(b.t * 1000);
    const l = lev.get(d);
    if (l != null && d !== last && b.c > 0 && l > 0) { out.dates.push(d); out.base.push(b.c); out.lev.push(l); last = d; }
  }
  return out.dates.length >= 260 ? out : null;
}

export interface Equity { dates: string[]; value: number[] }

export interface StrategyParams {
  bufferPct: number;
  confirmCloses: number;
  stopFloorPct: number;
  rallyPct: number;
  dipPct: number;
  maxRelevers: number;
  trendStop: boolean;
  /** ROTATION-0008: return to the leveraged fund when the trend is back. Missing means on. */
  trendReentry?: boolean;
  costPct: number;
}
export const DEFAULT_PARAMS: StrategyParams = { bufferPct: ROTATION_GUARDRAIL_DEFAULTS.stopBufferPct, confirmCloses: ROTATION_GUARDRAIL_DEFAULTS.confirmCloses, stopFloorPct: ROTATION_GUARDRAIL_DEFAULTS.stopFloorPct, rallyPct: 30, dipPct: 10, maxRelevers: ROTATION_GUARDRAIL_DEFAULTS.maxRelevers, trendStop: true, trendReentry: true, costPct: DEFAULT_COST_PCT };

export interface Trade { signalDate: string; tradeDate: string; to: 'base' | 'leveraged'; reason: string }
export interface Run { name: string; equity: Equity; trades: Trade[]; rotations: number; daysInLeveraged: number; totalDays: number; cashTaken: number; reentries: number }

/** Rolling 200-day average at every index (null before 200 closes). */
export function smaSeries(closes: readonly number[]): Array<number | null> {
  const out: Array<number | null> = new Array(closes.length).fill(null);
  let run = 0;
  for (let i = 0; i < closes.length; i += 1) { run += closes[i]; if (i >= SMA_DAYS) run -= closes[i - SMA_DAYS]; if (i >= SMA_DAYS - 1) out[i] = run / SMA_DAYS; }
  return out;
}
/** How many closes in a row (up to 5) sit at least bufferPct under that day's average, at every index. */
export function belowStreakSeries(closes: readonly number[], avg: ReadonlyArray<number | null>, bufferPct: number): number[] {
  const out: number[] = []; let s = 0;
  for (let i = 0; i < closes.length; i += 1) { const a = avg[i]; s = a != null && closes[i] < a * (1 - bufferPct / 100) ? s + 1 : 0; out.push(Math.min(5, s)); }
  return out;
}
const volAt = (closes: readonly number[], i: number): number | null => (i >= 60 ? realizedVolPct(closes.slice(i - 60, i + 1)) : null);

export function holdRun(name: string, pair: Pair, which: 'base' | 'lev', startIdx: number, costPct: number): Run {
  const px = pair[which]; const units = (START_CAPITAL * (1 - costPct / 100)) / px[startIdx];
  const value = px.slice(startIdx).map(p => units * p);
  return { name, equity: { dates: pair.dates.slice(startIdx), value }, trades: [], rotations: 0, daysInLeveraged: which === 'lev' ? value.length : 0, totalDays: value.length, cashTaken: 0, reentries: 0 };
}

/** The TradeEdge rule, replayed with the real verdict code, one rotation of START_CAPITAL that keeps its cost as the base. */
/** How many closes in a row (up to 5) sit at least bufferPct ABOVE that day's average, at every index. */
export function aboveStreakSeries(closes: readonly number[], avg: ReadonlyArray<number | null>, bufferPct: number): number[] {
  const out: number[] = []; let s = 0;
  for (let i = 0; i < closes.length; i += 1) { const a = avg[i]; s = a != null && closes[i] > a * (1 + bufferPct / 100) ? s + 1 : 0; out.push(Math.min(5, s)); }
  return out;
}

export function appRuleRun(name: string, pair: Pair, p: StrategyParams): Run | null {
  const n = pair.dates.length;
  const avg = smaSeries(pair.base);
  const startIdx = avg.findIndex(a => a != null);
  if (startIdx < 0 || startIdx >= n - 2) return null;
  const streak = belowStreakSeries(pair.base, avg, p.bufferPct);
  const up = aboveStreakSeries(pair.base, avg, p.bufferPct);
  const brokeCum: number[] = []; { let c = 0; for (let i = 0; i < n; i += 1) { if (streak[i] >= p.confirmCloses) c += 1; brokeCum.push(c); } }
  let exitIdx = -1;
  const cost = p.costPct / 100;
  const shares0 = (START_CAPITAL * (1 - cost)) / pair.lev[startIdx];
  let rot: Rotation = {
    ...createRotation({ base: 'BASE', leveraged: 'LEV', leg: 'leveraged', shares: shares0, entryPrice: pair.lev[startIdx], baseAmount: START_CAPITAL, date: pair.dates[startIdx] }),
    rallyPct: p.rallyPct, dipPct: p.dipPct, stopFloorPct: p.stopFloorPct, maxRelevers: p.maxRelevers, trendStop: p.trendStop, stopBufferPct: p.bufferPct, confirmCloses: p.confirmCloses, trendReentry: p.trendReentry ?? true,
  };
  let cashTaken = 0; let reentries = 0; let stoppedOnce = false; let daysInLev = 0;
  const trades: Trade[] = []; const value: number[] = []; const dates: string[] = [];
  let pending: { keep: number; toBase: boolean; signalDate: string; reason: string } | null = null;

  for (let t = startIdx; t < n; t += 1) {
    if (pending) {
      const sellPx = pending.toBase ? pair.lev[t] : pair.base[t]; const buyPx = pending.toBase ? pair.base[t] : pair.lev[t];
      const proceeds = rot.shares * sellPx * (1 - cost);
      const keep = Math.min(pending.keep, proceeds);
      const boughtShares = ((proceeds - keep) * (1 - cost)) / buyPx;
      if (boughtShares > 0) {
        rot = applyRotation(rot, { date: pair.dates[t], soldPrice: sellPx, boughtPrice: buyPx, boughtShares });
        cashTaken += keep;
        trades.push({ signalDate: pending.signalDate, tradeDate: pair.dates[t], to: pending.toBase ? 'base' : 'leveraged', reason: pending.reason });
        if (pending.toBase) exitIdx = t;
        if (pending.toBase && pending.reason.includes('stop')) stoppedOnce = true;
        if (!pending.toBase && (stoppedOnce || exitIdx >= 0)) reentries += 1;
      }
      pending = null;
    }
    const held = rot.leg === 'leveraged' ? pair.lev[t] : pair.base[t];
    if (rot.leg === 'leveraged') daysInLev += 1;
    value.push(rot.shares * held + cashTaken); dates.push(pair.dates[t]);
    if (t + 1 < n) {
      const a = avg[t];
      const ctx: RotationContext = {
        asOf: pair.dates[t], baseClose: pair.base[t], baseSma200: a, baseAboveSma200: a == null ? null : pair.base[t] >= a, baseBelowSmaStreak: streak[t], baseAboveSmaStreak: up[t],
        baseBrokeTrendSinceExit: rot.leg === 'base' && exitIdx >= 0 ? brokeCum[t] - (brokeCum[Math.max(0, exitIdx - 6)] ?? 0) > 0 : null,
        baseRsi: { daily: null, weekly: null, monthly: null }, baseVolPct: volAt(pair.base, t), levVolPct: null, decay: null, expectedDragPctPerYear: null,
      };
      const v = evaluateRotationVerdict(rot, { base: pair.base[t], leveraged: pair.lev[t] }, ctx);
      if (v.kind === 'ROTATE_NOW') pending = { keep: v.advice.cashOut ?? 0, toBase: rot.leg === 'leveraged', signalDate: pair.dates[t], reason: v.stop ? (v.stopKind === 'trend' ? 'trend stop' : 'stop floor') : rot.leg === 'leveraged' ? 'rally' : v.headline.startsWith('Return') ? 're-entry' : 're-lever' };
    }
  }
  return { name, equity: { dates, value }, trades, rotations: trades.length, daysInLeveraged: daysInLev, totalDays: value.length, cashTaken, reentries };
}

/** A plain trend switch: leave for the 1x fund after the confirmed stop, return to the leveraged fund after the same confirmation above the average. */
export function trendSwitchRun(name: string, pair: Pair, bufferPct: number, confirmCloses: number, costPct: number): Run | null {
  const n = pair.dates.length; const avg = smaSeries(pair.base);
  const startIdx = avg.findIndex(a => a != null);
  if (startIdx < 0 || startIdx >= n - 2) return null;
  const below = belowStreakSeries(pair.base, avg, bufferPct);
  const above: number[] = []; let s = 0;
  for (let i = 0; i < n; i += 1) { const a = avg[i]; s = a != null && pair.base[i] > a * (1 + bufferPct / 100) ? s + 1 : 0; above.push(Math.min(5, s)); }
  const cost = costPct / 100;
  let inLev = true; let units = (START_CAPITAL * (1 - cost)) / pair.lev[startIdx];
  let pending: 'toBase' | 'toLev' | null = null; let pendingDate = '';
  const trades: Trade[] = []; const value: number[] = []; const dates: string[] = []; let daysInLev = 0;
  for (let t = startIdx; t < n; t += 1) {
    if (pending) {
      const from = inLev ? pair.lev[t] : pair.base[t]; const to = inLev ? pair.base[t] : pair.lev[t];
      units = (units * from * (1 - cost) * (1 - cost)) / to; inLev = !inLev;
      trades.push({ signalDate: pendingDate, tradeDate: pair.dates[t], to: inLev ? 'leveraged' : 'base', reason: inLev ? 're-entry' : 'trend stop' }); pending = null;
    }
    if (inLev) daysInLev += 1;
    value.push(units * (inLev ? pair.lev[t] : pair.base[t])); dates.push(pair.dates[t]);
    if (inLev && below[t] >= confirmCloses) { pending = 'toBase'; pendingDate = pair.dates[t]; }
    else if (!inLev && above[t] >= confirmCloses) { pending = 'toLev'; pendingDate = pair.dates[t]; }
  }
  return { name, equity: { dates, value }, trades, rotations: trades.length, daysInLeveraged: daysInLev, totalDays: value.length, cashTaken: 0, reentries: trades.filter(x => x.reason === 're-entry').length };
}

export interface Stats { finalValue: number; totalReturnPct: number; cagrPct: number; maxDrawdownPct: number }
/** Final value, CAGR and worst peak-to-trough drop of an equity curve, optionally restricted to a date window and re-based to the start of it. */
export function statsFor(eq: Equity, from?: string, to?: string): Stats | null {
  const idx = eq.dates.map((d, i) => i).filter(i => (!from || eq.dates[i] >= from) && (!to || eq.dates[i] <= to));
  if (idx.length < 2) return null;
  const v = idx.map(i => eq.value[i]); const base = v[0];
  let peak = v[0]; let dd = 0;
  for (const x of v) { peak = Math.max(peak, x); dd = Math.min(dd, x / peak - 1); }
  const years = Math.max(1 / 252, (idx.length - 1) / 252);
  const ratio = v[v.length - 1] / base;
  return { finalValue: ratio * START_CAPITAL, totalReturnPct: (ratio - 1) * 100, cagrPct: (Math.pow(ratio, 1 / years) - 1) * 100, maxDrawdownPct: dd * 100 };
}

export interface SliceDef { label: string; from: string; to?: string }
export const SLICES: SliceDef[] = [{ label: '2022 bear market', from: '2022-01-01', to: '2022-12-31' }, { label: 'Last 3 years', from: '' }];

export interface GridCell { bufferPct: number; confirmCloses: number; stats: Stats; rotations: number }
export const GRID_BUFFERS = [0, 1, 2, 3] as const;
export const GRID_CONFIRMS = [1, 2, 3] as const;

export interface Backtest {
  base: string; leveraged: string; from: string; to: string; years: number; params: StrategyParams;
  runs: Run[];
  stats: Record<string, Stats>;
  slices: Array<{ label: string; stats: Record<string, Stats | null> }>;
  grid: GridCell[];
  read: string[];
  readMore: string[];
}

const money = (n: number) => `$${Math.round(n).toLocaleString('en-US')}`;
const pc = (n: number) => `${n >= 0 ? '+' : ''}${Math.round(n)}%`;

export function backtestRead(bt: Pick<Backtest, 'leveraged' | 'base' | 'runs' | 'stats' | 'grid' | 'slices'>): string[] {
  const out: string[] = [];
  const app = bt.stats['TradeEdge rule']; const hold = bt.stats[`Hold ${bt.leveraged}`]; const holdBase = bt.stats[`Hold ${bt.base}`];
  const appRun = bt.runs.find(r => r.name === 'TradeEdge rule');
  if (app && hold) out.push(`Your rules turned $10,000 into ${money(app.finalValue)} with a worst drop of ${Math.round(app.maxDrawdownPct)}%. Never selling ${bt.leveraged} gave ${money(hold.finalValue)} with a worst drop of ${Math.round(hold.maxDrawdownPct)}%.`);
  if (app && hold && holdBase) {
    const less: string[] = [];
    if (app.finalValue < hold.finalValue) less.push(`never selling ${bt.leveraged}`);
    if (app.finalValue < holdBase.finalValue) less.push(`just owning ${bt.base}`);
    const smallerDrop = app.maxDrawdownPct > hold.maxDrawdownPct && app.maxDrawdownPct > holdBase.maxDrawdownPct;
    out.push(`Just owning ${bt.base} gave ${money(holdBase.finalValue)} with a worst drop of ${Math.round(holdBase.maxDrawdownPct)}%. ${less.length ? `Your rules ended with less money than ${less.join(' and ')}${smallerDrop ? `, so what they bought you here was a smaller worst drop, not more money` : ''}.` : `Your rules ended with more money than never selling and than just owning ${bt.base}${smallerDrop ? `, with a smaller worst drop` : ''}.`}`);
  }
  if (appRun) {
    const outPct = Math.round((1 - appRun.daysInLeveraged / appRun.totalDays) * 100);
    out.push(appRun.reentries === 0 && appRun.trades.length > 0
      ? `The rule left ${bt.leveraged} and never returned in this history. It spent ${outPct}% of the time out of ${bt.leveraged}, so in practice it behaved like holding ${bt.base}.`
      : `The rule made ${appRun.rotations} rotation${appRun.rotations === 1 ? '' : 's'}, returned to ${bt.leveraged} ${appRun.reentries} time${appRun.reentries === 1 ? '' : 's'}, and spent ${outPct}% of the time out of ${bt.leveraged}. It took ${money(appRun.cashTaken)} out as cash.`);
  }
  const finals = bt.grid.map(g => g.stats.finalValue);
  if (finals.length) {
    const lo = Math.min(...finals); const hi = Math.max(...finals);
    out.push(hi - lo < 1 ? `Every setting gave the same result, because the stop never came into play. This grid says nothing about the settings.` : hi / lo > 1.25 ? `Small changes to the buffer and closes-in-a-row move the result a lot (${money(lo)} to ${money(hi)}). Do not trust any single number here; treat the dollar result as rough.` : `Across nearby buffer and closes-in-a-row settings the result stayed between ${money(lo)} and ${money(hi)}.`);
  }
  const bear = bt.slices.find(s => s.label.includes('2022'));
  if (bear?.stats['TradeEdge rule'] && bear.stats[`Hold ${bt.leveraged}`]) out.push(`In 2022 your rules returned ${pc(bear.stats['TradeEdge rule']!.totalReturnPct)} against ${pc(bear.stats[`Hold ${bt.leveraged}`]!.totalReturnPct)} for never selling ${bt.leveraged}.`);
  else out.push(`This history has no market crash for ${bt.leveraged} in it, so how your rules behave in one is not tested here.`);
  out.push('A backtest shows the past over a few market regimes. It does not predict the next one, and a stop that helped in this history can hurt in another.');
  return out;
}

/** The two simpler variations, kept out of the main read: they exist only to show what each part of your rules adds. */
export function backtestReadMore(bt: Pick<Backtest, 'leveraged' | 'base' | 'runs' | 'stats'>): string[] {
  const out: string[] = [];
  const app = bt.stats['TradeEdge rule']; const sw = bt.stats['Trend switch'];
  const noReturn = bt.runs.find(r => r.name === 'Rule without return');
  if (noReturn && app && bt.stats['Rule without return']) out.push(`Without the way back in, the same rule ended at ${money(bt.stats['Rule without return'].finalValue)} with ${noReturn.rotations} rotation${noReturn.rotations === 1 ? '' : 's'}.`);
  if (sw && app) out.push(`A plain trend switch (leave on the confirmed stop, return on the same confirmation) ended at ${money(sw.finalValue)} with a worst drop of ${Math.round(sw.maxDrawdownPct)}%.`);
  return out;
}

export function runBacktest(base: string, leveraged: string, pair: Pair, params: StrategyParams = DEFAULT_PARAMS): Backtest | null {
  const startIdx = smaSeries(pair.base).findIndex(a => a != null);
  if (startIdx < 0) return null;
  const app = appRuleRun('TradeEdge rule', pair, params);
  const sw = trendSwitchRun('Trend switch', pair, params.bufferPct, params.confirmCloses, params.costPct);
  if (!app || !sw) return null;
  const noReturn = appRuleRun('Rule without return', pair, { ...params, trendReentry: false });
  const runs = [holdRun(`Hold ${leveraged}`, pair, 'lev', startIdx, params.costPct), holdRun(`Hold ${base}`, pair, 'base', startIdx, params.costPct), sw, ...(noReturn ? [noReturn] : []), app];
  const stats: Record<string, Stats> = {};
  for (const r of runs) { const s = statsFor(r.equity); if (s) stats[r.name] = s; }
  const last3 = (() => { const d = pair.dates[pair.dates.length - 1]; return `${Number(d.slice(0, 4)) - 3}${d.slice(4)}`; })();
  const slices = SLICES.map(sl => ({ label: sl.label, stats: Object.fromEntries(runs.map(r => [r.name, statsFor(r.equity, sl.from || last3, sl.to)])) as Record<string, Stats | null> }));
  const grid: GridCell[] = [];
  for (const b of GRID_BUFFERS) for (const c of GRID_CONFIRMS) {
    const r = appRuleRun('grid', pair, { ...params, bufferPct: b, confirmCloses: c }); const s = r ? statsFor(r.equity) : null;
    if (r && s) grid.push({ bufferPct: b, confirmCloses: c, stats: s, rotations: r.rotations });
  }
  const partial = { leveraged, base, runs, stats, grid, slices };
  return { base, leveraged, from: pair.dates[startIdx], to: pair.dates[pair.dates.length - 1], years: Math.round(((pair.dates.length - startIdx) / 252) * 10) / 10, params, runs, stats, slices, grid, read: backtestRead(partial), readMore: backtestReadMore(partial) };
}
