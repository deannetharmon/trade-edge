import { describe, expect, it } from 'vitest';
import { GRID_BUFFERS, GRID_CONFIRMS, START_CAPITAL, alignPair, appRuleRun, backtestRead, belowStreakSeries, holdRun, runBacktest, smaSeries, statsFor, trendSwitchRun, DEFAULT_PARAMS, type Pair } from '../rotationBacktest';
import type { Bar } from '../rotationSignals';

// Weekday dates from 2019-01-02.
function weekdays(n: number): string[] {
  const out: string[] = []; const d = new Date(Date.UTC(2019, 0, 2));
  while (out.length < n) { const w = d.getUTCDay(); if (w !== 0 && w !== 6) out.push(d.toISOString().slice(0, 10)); d.setUTCDate(d.getUTCDate() + 1); }
  return out;
}
// A market that drifts up gently for 400 days (so no 30% rally fires), falls about 34% in 70 days, then recovers for 330 days. The leveraged fund is a true daily 3x.
function pair(): Pair {
  const rets: number[] = [];
  for (let i = 0; i < 400; i += 1) rets.push(0.00005 + 0.003 * Math.sin(i / 4));
  for (let i = 0; i < 70; i += 1) rets.push(-0.006 + 0.003 * Math.sin(i / 3));
  for (let i = 0; i < 330; i += 1) rets.push(0.0025 + 0.004 * Math.sin(i / 4));
  const base: number[] = [100]; const lev: number[] = [50];
  for (const r of rets) { base.push(base[base.length - 1] * (1 + r)); lev.push(lev[lev.length - 1] * (1 + 3 * r)); }
  const dates = weekdays(base.length);
  return { dates, base, lev };
}
const P = pair();

describe('alignPair', () => {
  const bars = (vals: number[], skip = new Set<number>()): Bar[] => vals.flatMap((c, i) => (skip.has(i) ? [] : [{ t: Date.parse(`${P.dates[i]}T21:00:00Z`) / 1000, c }]));
  it('keeps only the dates both funds share', () => {
    const a = alignPair(bars(P.base), bars(P.lev, new Set([10, 11])))!;
    expect(a.dates.length).toBe(P.dates.length - 2);
    expect(a.dates).not.toContain(P.dates[10]);
  });
  it('is null with too little shared history', () => {
    expect(alignPair(bars(P.base.slice(0, 100)), bars(P.lev.slice(0, 100)))).toBeNull();
  });
});

describe('series helpers', () => {
  it('200-day average and the below-by-buffer streak', () => {
    const closes = [...Array.from({ length: 200 }, () => 100), 97, 96, 99];
    const avg = smaSeries(closes);
    expect(avg[198]).toBeNull(); expect(avg[199]).toBe(100);
    expect(belowStreakSeries(closes, avg, 2).slice(199)).toEqual([0, 1, 2, 0]);
  });
});

describe('buy and hold', () => {
  it('hold equals the price path less one round of cost', () => {
    const start = smaSeries(P.base).findIndex(a => a != null);
    const h = holdRun('Hold L', P, 'lev', start, 0.05);
    expect(h.equity.value[0]).toBeCloseTo(START_CAPITAL * 0.9995, 6);
    expect(h.equity.value[h.equity.value.length - 1]).toBeCloseTo(START_CAPITAL * 0.9995 * (P.lev[P.lev.length - 1] / P.lev[start]), 4);
  });
});

describe('the TradeEdge rule replay', () => {
  const run = appRuleRun('TradeEdge rule', P, DEFAULT_PARAMS)!;
  const hold = holdRun('Hold L', P, 'lev', smaSeries(P.base).findIndex(a => a != null), 0.05);
  it('leaves for the 1x fund in the fall, trading the day AFTER the signal, never the same day', () => {
    expect(run.trades.length).toBeGreaterThan(0);
    const first = run.trades[0];
    expect(first.to).toBe('base');
    for (const t of run.trades) expect(t.tradeDate > t.signalDate).toBe(true);
    const idx = P.dates.indexOf(first.signalDate);
    expect(first.tradeDate).toBe(P.dates[idx + 1]);
  });
  it('has a shallower worst drop than holding the leveraged fund through the fall', () => {
    expect(run.trades.some(t => t.reason.includes('stop'))).toBe(true);
    expect(statsFor(run.equity)!.maxDrawdownPct).toBeGreaterThan(statsFor(hold.equity)!.maxDrawdownPct);
  });
  it('trading costs lower the result', () => {
    const free = appRuleRun('x', P, { ...DEFAULT_PARAMS, costPct: 0 })!; const costly = appRuleRun('x', P, { ...DEFAULT_PARAMS, costPct: 1 })!;
    expect(free.equity.value[free.equity.value.length - 1]).toBeGreaterThan(costly.equity.value[costly.equity.value.length - 1]);
  });
  it('with the trend stop off and a huge floor, nothing exits in the fall', () => {
    const off = appRuleRun('x', P, { ...DEFAULT_PARAMS, trendStop: false, stopFloorPct: 99 })!;
    expect(off.trades.filter(t => t.reason.includes('stop')).length).toBe(0);
  });
  it('is deterministic', () => {
    const again = appRuleRun('TradeEdge rule', P, DEFAULT_PARAMS)!;
    expect(again.equity.value).toEqual(run.equity.value);
  });
});

describe('trend switch', () => {
  it('leaves on the confirmed stop and comes back on the same confirmation above the line', () => {
    const sw = trendSwitchRun('Trend switch', P, 2, 2, 0.05)!;
    expect(sw.trades[0].to).toBe('base');
    expect(sw.trades.some(t => t.reason === 're-entry')).toBe(true);
    for (const t of sw.trades) expect(t.tradeDate > t.signalDate).toBe(true);
  });
});

describe('stats', () => {
  it('re-bases a window to its own start and measures its own worst drop', () => {
    const eq = { dates: ['2022-01-03', '2022-06-01', '2022-12-30', '2023-02-01'], value: [200, 100, 150, 400] };
    const s = statsFor(eq, '2022-01-01', '2022-12-31')!;
    expect(s.totalReturnPct).toBeCloseTo(-25, 6);
    expect(s.maxDrawdownPct).toBeCloseTo(-50, 6);
    expect(s.finalValue).toBeCloseTo(7500, 6);
    expect(statsFor(eq, '2030-01-01')).toBeNull();
  });
});

describe('runBacktest', () => {
  const bt = runBacktest('QQQ', 'TQQQ', P)!;
  it('runs the four strategies, the 12-cell grid and the slices', () => {
    expect(bt.runs.map(r => r.name)).toEqual(['Hold TQQQ', 'Hold QQQ', 'Trend switch', 'Rule without return', 'TradeEdge rule']);
    expect(bt.grid).toHaveLength(GRID_BUFFERS.length * GRID_CONFIRMS.length);
    expect(bt.slices).toHaveLength(2);
    expect(bt.years).toBeGreaterThan(2);
  });
  it('reads in plain language and ends with the limits', () => {
    const text = bt.read.join(' ');
    expect(text).toContain('Your rules turned $10,000 into');
    expect(text).toContain('does not predict the next one');
  });
  it('the read says whether the rule ever got back in after a stop', () => {
    const app = bt.runs.find(r => r.name === 'TradeEdge rule')!;
    const stop = { signalDate: 'a', tradeDate: 'b', to: 'base' as const, reason: 'trend stop' };
    const never = backtestRead({ ...bt, runs: bt.runs.map(r => (r === app ? { ...r, trades: [stop], reentries: 0, rotations: 1 } : r)) }).join(' ');
    expect(never).toContain('never returned');
    const back = backtestRead({ ...bt, runs: bt.runs.map(r => (r === app ? { ...r, trades: [stop], reentries: 2, rotations: 3 } : r)) }).join(' ');
    expect(back).toContain('returned to TQQQ 2 times');
  });
  it('the rule goes back into the leveraged fund after the stop once the trend is back, and without the return it stays out', () => {
    // 300 quiet days up, a 60-day fall of about 35%, then a smooth climb. The dip and rally rules are set out of reach, so only the trend can bring it back.
    const rets: number[] = [];
    for (let i = 0; i < 300; i += 1) rets.push(0.0006 + 0.0004 * Math.sin(i / 3));
    for (let i = 0; i < 60; i += 1) rets.push(-0.0075);
    for (let i = 0; i < 500; i += 1) rets.push(0.0022 + 0.0005 * Math.sin(i / 3));
    const base: number[] = [100]; const lev: number[] = [50];
    for (const r of rets) { base.push(base[base.length - 1] * (1 + r)); lev.push(lev[lev.length - 1] * (1 + 3 * r)); }
    const q = { dates: weekdays(base.length), base, lev };
    const b2 = runBacktest('QQQ', 'TQQQ', q, { ...DEFAULT_PARAMS, rallyPct: 1000, dipPct: 60 })!;
    const withReturn = b2.runs.find(r => r.name === 'TradeEdge rule')!;
    const without = b2.runs.find(r => r.name === 'Rule without return')!;
    expect(withReturn.trades.some(x => x.reason.includes('stop'))).toBe(true);
    expect(withReturn.trades.some(x => x.reason === 're-entry')).toBe(true);
    expect(withReturn.reentries).toBeGreaterThan(0);
    expect(without.trades.every(x => x.to === 'base')).toBe(true);
    expect(withReturn.daysInLeveraged).toBeGreaterThan(without.daysInLeveraged);
    expect(b2.readMore.join(' ')).toContain('Without the way back in');
  });
  it('says the grid shows nothing when every setting gave the same result', () => {
    const same = bt.grid.map(g => ({ ...g, stats: { ...g.stats, finalValue: 4000 } }));
    expect(backtestRead({ ...bt, grid: same }).join(' ')).toContain('Every setting gave the same result');
  });
  it('the read warns when nearby settings swing the result a lot', () => {
    const lines = backtestRead({ ...bt, grid: [{ bufferPct: 0, confirmCloses: 1, rotations: 1, stats: { ...bt.stats['TradeEdge rule'], finalValue: 5000 } }, { bufferPct: 3, confirmCloses: 3, rotations: 1, stats: { ...bt.stats['TradeEdge rule'], finalValue: 20000 } }] });
    expect(lines.join(' ')).toContain('Do not trust any single number');
  });
  it('ROTATION-0018: the read compares your rules with never selling AND with just owning the 1x fund', () => {
    const st = (finalValue: number, maxDrawdownPct: number) => ({ finalValue, totalReturnPct: 0, cagrPct: 0, maxDrawdownPct });
    const mk = (app: number, hold: number, base: number, ddApp = -22) => backtestRead({ ...bt, stats: { ...bt.stats, 'TradeEdge rule': st(app, ddApp), 'Hold TQQQ': st(hold, -82), 'Hold QQQ': st(base, -36) } }).join(' ');
    const both = mk(40000, 109000, 45000);
    expect(both).toContain('less money than never selling TQQQ and just owning QQQ, so what they bought you here was a smaller worst drop, not more money');
    expect(mk(50000, 109000, 45000)).toContain('less money than never selling TQQQ, so what they bought');
    expect(mk(50000, 109000, 45000)).not.toContain('just owning QQQ, so');
    expect(mk(120000, 109000, 45000)).toContain('more money than never selling and than just owning QQQ');
  });
  it('is null when there is too little history for a 200-day average', () => {
    expect(runBacktest('QQQ', 'TQQQ', { dates: P.dates.slice(0, 150), base: P.base.slice(0, 150), lev: P.lev.slice(0, 150) })).toBeNull();
  });
});
