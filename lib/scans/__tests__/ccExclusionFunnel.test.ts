// lib/scans/__tests__/ccExclusionFunnel.test.ts
// CC-WHEEL-0001 -- the "why did nothing qualify" report counts exactly what the real gate removes.
import { describe, it, expect } from 'vitest';
import { diagnoseCcExclusions, formatCcExclusionSummary, findBestCoveredCall } from '../covered-call-finder';
import { computeCoveredCallCapacity } from '../covered-call-capacity';
import type { CcRulesType } from '../constants';
import type { WheelChainLeg } from '@/lib/wheel/chainSearch';

const RULES: CcRulesType = { DELTA_MIN: 0.10, DELTA_MAX: 0.60, DTE_MIN: 14, DTE_MAX: 60, OI_MIN: 100, WIDTH_PCT_MAX: 10, WIDTH_CEILING: 0.50 };

function expIn(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

function leg(exp: string, strike: number, delta: number, bid: number, ask: number, type: 'C' | 'P' = 'C'): WheelChainLeg {
  return { strikePrice: strike, expirationDate: exp, optionType: type, delta: type === 'P' ? -delta : delta, openInterest: 500, bid, ask, mid: (bid + ask) / 2, occSymbol: `T${type}${strike}` } as unknown as WheelChainLeg;
}

const NEAR = expIn(30);
const FAR = expIn(120); // outside DTE 14-60
const chain = {
  expirations: [NEAR, FAR],
  chains: {
    [NEAR]: [
      leg(NEAR, 64, 0.45, 2.0, 2.1),   // under the $82 cost and delta .45 > the .25 ceiling (CC-FLOOR-0001)
      leg(NEAR, 60, 0.55, 3.0, 3.1),   // under the stock price ($62.85): in the money
      leg(NEAR, 85, 0.08, 0.2, 0.25),  // delta outside 0.10-0.60
      leg(NEAR, 90, 0.12, 0.5, 0.55),  // eligible
      leg(NEAR, 95, 0.15, 0, 0.3),     // no usable quote
      leg(NEAR, 100, 0.20, 0.1, 0.9),  // too wide
      leg(NEAR, 70, 0.3, 1, 1.1, 'P'), // a put: never counted
    ],
    [FAR]: [leg(FAR, 90, 0.2, 1, 1.05)],
  },
};

const capacity = computeCoveredCallCapacity(100, 0, 0, 82);
const params = { rules: RULES, capacity, stockPrice: 62.85, belowCostMaxDelta: 0.25 }; // a 0.25 ceiling set; the default is none

describe('diagnoseCcExclusions', () => {
  const r = diagnoseCcExclusions(chain, params);
  it('counts calls, ignores puts, separates DTE from the other rules', () => {
    expect(r.callsTotal).toBe(7);
    expect(r.outsideDte).toBe(1);
    expect(r.inWindow).toBe(6);
  });
  it('counts the first rule that removed each leg', () => {
    expect(r.floor).toBe(62.85);                 // CC-FLOOR-0001: the floor is the stock price, not max(price, cost)
    expect(r.rejected.BELOW_FLOOR).toBe(1);
    expect(r.rejected.TOO_LIKELY_CALLED).toBe(1);
    expect(r.rejected.DELTA_WINDOW).toBe(1);
    expect(r.rejected.BAD_QUOTE).toBe(1);
    expect(r.rejected.WIDTH).toBe(1);
    expect(r.eligible).toBe(1);
  });
  it('agrees with the real finder: eligible > 0 exactly when a candidate exists', () => {
    expect(findBestCoveredCall(chain, params)?.shortStrike).toBe(90);
    const none = { ...chain, chains: { ...chain.chains, [NEAR]: chain.chains[NEAR].filter((l) => l.strikePrice !== 90) } };
    expect(diagnoseCcExclusions(none, params).eligible).toBe(0);
    expect(findBestCoveredCall(none, params)).toBeNull();
  });
  it('reports the highest delta at or above the floor (the stock price), ignoring the delta window', () => {
    // CC-FLOOR-0001: the floor is the stock price, so the $64 call (.45, under the cost but over the price) now counts.
    expect(r.bestDeltaAtFloor).toEqual({ delta: 0.45, strike: 64, expiration: NEAR });
  });
  it('a widened delta and DTE window cannot rescue an in-the-money strike, nor a below-cost strike over the ceiling', () => {
    const wide = diagnoseCcExclusions(chain, { ...params, rules: { ...RULES, DELTA_MIN: 0, DELTA_MAX: 1, DTE_MIN: 0, DTE_MAX: 365 } });
    expect(wide.rejected.BELOW_FLOOR).toBe(1);
    expect(wide.rejected.TOO_LIKELY_CALLED).toBeGreaterThanOrEqual(1);
  });
  it('CC-FLOOR-0001: a below-cost strike inside the ceiling is eligible; a tighter setting removes it and counts it', () => {
    const one = { expirations: [NEAR], chains: { [NEAR]: [leg(NEAR, 80, 0.12, 0.5, 0.55)] } }; // $80 is under the $82 cost, delta .12
    expect(diagnoseCcExclusions(one, params).eligible).toBe(1);
    expect(findBestCoveredCall(one, params)?.shortStrike).toBe(80);
    const tight = { ...params, belowCostMaxDelta: 0.10 };
    expect(diagnoseCcExclusions(one, tight).rejected.TOO_LIKELY_CALLED).toBe(1);
    expect(findBestCoveredCall(one, tight)).toBeNull();
    const atCeiling = { ...params, belowCostMaxDelta: 0.12 };
    expect(findBestCoveredCall(one, atCeiling)?.shortStrike).toBe(80); // delta exactly at the ceiling is eligible
  });
  it('earnings: an expiry too close to earnings is counted separately', () => {
    const e = diagnoseCcExclusions(chain, { ...params, earningsDate: expIn(33) });
    expect(e.eligible).toBe(0);
    expect(e.removedByEarnings).toBe(1);
  });
});

describe('rule order', () => {
  it('a leg under the stock price AND outside the delta window counts as under the stock price', () => {
    const both = { expirations: [NEAR], chains: { [NEAR]: [leg(NEAR, 60, 0.9, 3, 3.1)] } };
    const r = diagnoseCcExclusions(both, params);
    expect(r.rejected.BELOW_FLOOR).toBe(1);
    expect(r.rejected.DELTA_WINDOW).toBe(0);
  });
});

describe('formatCcExclusionSummary', () => {
  it('names each rule and the best delta at the floor in one line', () => {
    const text = formatCcExclusionSummary(diagnoseCcExclusions(chain, params), RULES);
    expect(text).toContain('7 calls: 1 outside DTE 14-60');
    expect(text).toContain('strike under the $62.85 stock price 1');
    expect(text).toContain('under your cost and too likely to be called 1');
    expect(text).toContain('delta outside 0.1-0.6 1');
    expect(text).toContain('no usable quote 1');
    expect(text).toContain('bid/ask too wide 1');
    expect(text).toContain('Highest delta at or above the floor: 0.45 (strike $64');
  });
  it('handles an empty chain', () => {
    expect(formatCcExclusionSummary(diagnoseCcExclusions({ expirations: [], chains: {} }, params), RULES)).toBe('The chain returned no calls.');
  });
});
