// lib/scans/__tests__/ccPickRule.test.ts
// CC-FLOOR-0001 -- the one covered-call pick rule: price floor, delta required, below-cost ceiling, fail closed.
import { describe, it, expect } from 'vitest';
import { evaluateCcPickRule, isBelowCost, normalizeBelowCostMaxDelta, CC_BELOW_COST_MAX_DELTA_DEFAULT } from '../ccPickRule';
import { buildCcAllRows } from '../ccAllCalls';
import { buildCcGrid, findBestCoveredCall, ccLegRejection } from '../covered-call-finder';
import { computeCoveredCallCapacity } from '../covered-call-capacity';
import type { ChainRow } from '@/lib/tradeLookup/lookupTypes';
import type { CcRulesType } from '../constants';
import type { WheelChainLeg } from '@/lib/wheel/chainSearch';

const base = { strike: 15, delta: 0.2, stockPrice: 13.29, costBasis: 28 };

describe('evaluateCcPickRule', () => {
  it('no ceiling by default (1) and a bad stored value falls back to it', () => {
    expect(CC_BELOW_COST_MAX_DELTA_DEFAULT).toBe(1);
    for (const bad of [null, undefined, NaN, 0, -1, 0.9, '0.3' as unknown]) expect(normalizeBelowCostMaxDelta(bad)).toBe(1);
    expect(evaluateCcPickRule({ ...base, delta: 0.6 }).ok).toBe(true); // a below-cost call is never refused for being likely to be called
    expect(normalizeBelowCostMaxDelta(0.4)).toBe(0.4);
  });
  it('delta exactly at the ceiling is a pick; just over is not', () => {
    expect(evaluateCcPickRule({ ...base, delta: 0.25, belowCostMaxDelta: 0.25 }).ok).toBe(true);
    expect(evaluateCcPickRule({ ...base, delta: 0.2501, belowCostMaxDelta: 0.25 })).toMatchObject({ ok: false, block: 'TOO_LIKELY_CALLED', belowCost: true });
    expect(evaluateCcPickRule({ ...base, delta: -0.25, belowCostMaxDelta: 0.25 }).ok).toBe(true); // sign ignored
    expect(evaluateCcPickRule({ ...base, delta: 0.3, belowCostMaxDelta: 0.4 }).ok).toBe(true);
  });
  it('an at-or-above-cost strike is not subject to the ceiling', () => {
    expect(evaluateCcPickRule({ ...base, strike: 28, delta: 0.05 })).toMatchObject({ ok: true, belowCost: false });
    expect(evaluateCcPickRule({ ...base, strike: 30, costBasis: 28, delta: 0.45 })).toMatchObject({ ok: true, belowCost: false });
  });
  it('in the money, missing delta, missing price and missing basis all fail closed', () => {
    expect(evaluateCcPickRule({ ...base, strike: 13 }).block).toBe('IN_THE_MONEY');
    expect(evaluateCcPickRule({ ...base, delta: null }).block).toBe('NO_DELTA');
    expect(evaluateCcPickRule({ ...base, delta: NaN }).block).toBe('NO_DELTA');
    expect(evaluateCcPickRule({ ...base, stockPrice: null }).block).toBe('NO_STOCK_PRICE');
    expect(evaluateCcPickRule({ ...base, costBasis: null }).block).toBe('NO_COST_BASIS');
    expect(evaluateCcPickRule({ ...base, costBasis: 0 }).block).toBe('NO_COST_BASIS');
  });
  it('isBelowCost is null when the cost is unknown, never guessed', () => {
    expect(isBelowCost(15, 28)).toBe(true);
    expect(isBelowCost(28, 28)).toBe(false);
    expect(isBelowCost(15, null)).toBeNull();
  });
});

// GGLL-shaped fixture (CC-FLOOR-0001): basis 28, stock 13.29, 11 DTE, minimum pay Any ($10 floor). Representative rows that follow the
// shape of Dean's 2026-11-30 screenshots (the $15 call near 38% called passes the gap and pay rules; the near-the-money strikes sit
// over 25%); these are NOT a copy of the screenshot data. strike, bid, ask, delta.
const GGLL: Array<[number, number, number, number]> = [
  [13.5, 1.2, 1.5, 0.53], [14.5, 0.75, 0.95, 0.43], [15, 0.79, 0.87, 0.38], [16.5, 0.2, 0.55, 0.25], [17.5, 0.1, 0.45, 0.2], [20, 0.05, 0.3, 0.1],
];
const chainRows = (): ChainRow[] => GGLL.map(([strike, bid, ask, delta]) => ({
  strike, right: 'C', expiration: '2026-12-11', bid, ask, delta, openInterest: 500, iv: null, occSymbol: `GGLL  261211C${strike}`, quoteUpdatedAt: null,
}));

describe('GGLL-shaped fixture through the real rows', () => {
  const run = (ceiling: number | undefined = 0.25) => buildCcAllRows({ rows: chainRows(), dte: 11, stockPrice: 13.29, floorBasis: 28, lots: [{ shares: 100, price: 28, day: '2026-01-05' }], minPayChip: 0, belowCostMaxDelta: ceiling });
  it('every row is below cost and tagged; the ceiling decides what is blocked', () => {
    const rows = run();
    expect(rows.every(r => r.belowCost)).toBe(true);
    for (const r of rows.filter(x => (x.delta ?? 0) > 0.25)) expect(r.reasons).toContain('too_likely_called');
    for (const r of rows.filter(x => (x.delta ?? 1) <= 0.25)) expect(r.reasons).not.toContain('too_likely_called');
  });
  it('a 0.40 ceiling lets the $15 call through when it passes the gap and pay rules', () => {
    const pick = run(0.4).find(r => r.strike === 15)!;
    expect(pick.reasons).toEqual([]);
    expect(pick.isPick).toBe(true);
    expect(pick.lotLossLine).toContain('you lose');
  });
});

describe('parity: scan, grid and rows decide the same call the same way', () => {
  const RULES: CcRulesType = { DELTA_MIN: 0.05, DELTA_MAX: 0.6, DTE_MIN: 5, DTE_MAX: 60, OI_MIN: 100, WIDTH_PCT_MAX: 10, WIDTH_CEILING: 0.5 };
  const exp = (() => { const d = new Date(); d.setDate(d.getDate() + 11); return d.toISOString().slice(0, 10); })();
  const leg = (strike: number, delta: number, bid: number, ask: number): WheelChainLeg =>
    ({ strikePrice: strike, expirationDate: exp, optionType: 'C', delta, openInterest: 500, bid, ask, mid: (bid + ask) / 2, occSymbol: `C${strike}` } as unknown as WheelChainLeg);
  const chain = { expirations: [exp], chains: { [exp]: [leg(15, 0.38, 0.8, 0.84), leg(17, 0.2, 0.5, 0.52), leg(18, 0.12, 0.3, 0.32)] } };
  const capacity = computeCoveredCallCapacity(100, 0, 0, 28);
  it('ceiling 0.25: the scan, the grid and the rows agree that $15 is out and $17 / $18 are in', () => {
    const p = { rules: RULES, capacity, stockPrice: 13.29, belowCostMaxDelta: 0.25 };
    expect(findBestCoveredCall(chain, p)?.shortStrike).toBe(17);
    const grid = buildCcGrid(chain, p);
    expect(grid.cells.map(c => c.strike).sort()).toEqual([17, 18]);
    expect(grid.left.belowCost).toBe(1);
    const rows = buildCcAllRows({ rows: chain.chains[exp].map(l => ({ strike: l.strikePrice, right: 'C', expiration: exp, bid: l.bid, ask: l.ask, delta: l.delta, openInterest: 500, iv: null, occSymbol: l.occSymbol, quoteUpdatedAt: null }) as ChainRow), dte: 11, stockPrice: 13.29, floorBasis: 28, lots: null, minPayChip: 0, belowCostMaxDelta: 0.25 });
    expect(rows.filter(r => r.isPick).map(r => r.strike)).toEqual([17, 18]);
  });
  it('ceiling 0.40: all three are in, in all three screens', () => {
    const p = { rules: RULES, capacity, stockPrice: 13.29, belowCostMaxDelta: 0.4 };
    expect(buildCcGrid(chain, p).cells.map(c => c.strike).sort()).toEqual([15, 17, 18]);
    expect(ccLegRejection(chain.chains[exp][0] as unknown as WheelChainLeg, 11, { deltaTarget: { min: 0.05, max: 0.6 }, dteTarget: { min: 5, max: 60 }, minStrike: 13.29, costBasis: 28, belowCostMaxDelta: 0.4, oiMin: 100, widthPctMax: 10, widthCeiling: 0.5 })).toBeNull();
  });
});
