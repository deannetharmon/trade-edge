// lib/scans/__tests__/ccConfigTruthfulness.test.ts
//
// SCREENER-CONFIG-0001B (Alan) -- the covered-call scan-configuration registry states, for each
// control, what the engine does with it. This file proves each claim against the engine itself, so a
// label cannot promise behavior the engine does not perform. Covered calls differ from cash-secured
// puts (delta is a hard limit here) and from PMCC (OI is advisory here), and the registry says so.
//
// If the engine policy changes, the registry lifecycle, the receipt copy, and the matching test here
// must change together.

import { describe, it, expect } from 'vitest';
import { findBestCoveredCall, selectAllEligibleCcContracts } from '../covered-call-finder';
import { computeCoveredCallCapacity } from '../covered-call-capacity';
import type { CcRulesType } from '../constants';
import { CC_CRITERIA } from '@/lib/screener/scanConfig/ccRegistry';

const RULES: CcRulesType = { DELTA_MIN: 0.2, DELTA_MAX: 0.35, DTE_MIN: 21, DTE_MAX: 45, OI_MIN: 100, WIDTH_PCT_MAX: 10, WIDTH_CEILING: 0.5 };

function isoDate(daysOut: number): string {
  const d = new Date();
  d.setDate(d.getDate() + daysOut);
  return d.toISOString().slice(0, 10);
}

interface Call { strike: number; delta: number; bid: number; ask: number; oi: number }

function chainOf(byDte: Array<{ dte: number; calls: Call[] }>) {
  const expirations: string[] = [];
  const chains: Record<string, any[]> = {};
  for (const { dte, calls } of byDte) {
    const exp = isoDate(dte);
    expirations.push(exp);
    chains[exp] = calls.map((c, i) => ({
      strikePrice: c.strike, expirationDate: exp, optionType: 'C' as const, delta: c.delta, bid: c.bid, ask: c.ask,
      mid: (c.bid + c.ask) / 2, openInterest: c.oi, occSymbol: `T_${exp}_${c.strike}_${i}`,
    }));
  }
  return { expirations, chains };
}

const good = (strike: number, over: Partial<Call> = {}): Call => ({ strike, delta: 0.28, bid: 1.2, ask: 1.3, oi: 500, ...over });
const eligible = (chain: ReturnType<typeof chainOf>, over: Partial<Parameters<typeof selectAllEligibleCcContracts>[1]> = {}) =>
  selectAllEligibleCcContracts(chain, {
    deltaTarget: { min: RULES.DELTA_MIN, max: RULES.DELTA_MAX }, dteTarget: { min: RULES.DTE_MIN, max: RULES.DTE_MAX },
    minStrike: 100, oiMin: RULES.OI_MIN, widthPctMax: RULES.WIDTH_PCT_MAX, widthCeiling: RULES.WIDTH_CEILING, ...over,
  });
const capacity = computeCoveredCallCapacity(500, 0, 0, 90);
const find = (chain: ReturnType<typeof chainOf>, over: Record<string, unknown> = {}) =>
  findBestCoveredCall(chain, { rules: RULES, capacity, stockPrice: 100, ...over } as any);

describe('registry lifecycles match the engine: the pinned map', () => {
  it('pins which criteria are search limits, advisory, read-only, and result filters', () => {
    const ids = (lifecycle: string) => CC_CRITERIA.filter((c) => c.lifecycle === lifecycle).map((c) => c.id).sort();
    expect(ids('fetch')).toEqual(['delta', 'dte', 'earnings', 'minStrike', 'quoteValidity', 'width', 'widthCeiling']);
    expect(ids('advisory')).toEqual(['oi']);
    expect(ids('read-only')).toEqual(['capacity']);
    expect(ids('result-filter')).toEqual(['resultChips']);
    // Covered calls have no gate that leaves a near-miss, and no rank-only preference.
    expect(ids('gate')).toEqual([]);
    expect(ids('rank')).toEqual([]);
  });

  it('the fixed criteria are exactly the ones the trader cannot change', () => {
    expect(CC_CRITERIA.filter((c) => c.fixed).map((c) => c.id).sort()).toEqual(['capacity', 'earnings', 'minStrike', 'quoteValidity', 'resultChips']);
  });
});

describe('DTE is a search range', () => {
  it('an expiration outside the window is never considered', () => {
    const chain = chainOf([{ dte: 10, calls: [good(105)] }, { dte: 30, calls: [good(110)] }]);
    expect(eligible(chain).map((c) => c.strikePrice)).toEqual([110]);
  });
});

describe('delta is a hard limit for covered calls (unlike cash-secured puts)', () => {
  it('a call outside the delta range is never a candidate', () => {
    const chain = chainOf([{ dte: 30, calls: [good(105, { delta: 0.1 }), good(106, { delta: 0.28 }), good(107, { delta: 0.5 })] }]);
    expect(eligible(chain).map((c) => c.strikePrice)).toEqual([106]);
  });

  it('with every call outside the range there is no candidate at all', () => {
    const chain = chainOf([{ dte: 30, calls: [good(105, { delta: 0.1 })] }]);
    expect(find(chain)).toBeNull();
  });
});

// SCAN-ALIGN-0001C2: the old absolute $0.20 cap is gone. Width is max($0.05, pct% of mid) plus an
// absolute ceiling. 1.0/1.2 (w 20, S 220: 400 > 220) and 1.0/1.21 and 1.0/1.4 all reject now.
describe('max bid/ask width is a hybrid percent-of-mid rule with a dollar ceiling', () => {
  it('excludes a call wider than max(10% of mid, $0.05) and keeps one inside it', () => {
    const chain = chainOf([{ dte: 30, calls: [good(105, { bid: 1.0, ask: 1.21 }), good(106, { bid: 1.0, ask: 1.2 }), good(107, { bid: 1.0, ask: 1.1 })] }]);
    expect(eligible(chain).map((c) => c.strikePrice)).toEqual([107]);
  });

  it('changing the percent changes the outcome (it is honored, unlike the CSP width)', () => {
    const chain = chainOf([{ dte: 30, calls: [good(105, { bid: 1.0, ask: 1.4 })] }]);
    expect(eligible(chain, { widthPctMax: 10 })).toHaveLength(0);
    expect(eligible(chain, { widthPctMax: 50 })).toHaveLength(1);
  });

  it('changing the ceiling changes the outcome on a wide-percent-safe row ($20 mid, $2.00 width)', () => {
    const chain = chainOf([{ dte: 30, calls: [good(105, { bid: 19, ask: 21 })] }]);
    expect(eligible(chain, { widthCeiling: 0.5 })).toHaveLength(0);
    expect(eligible(chain, { widthCeiling: 2.0 })).toHaveLength(1);
  });
});

describe('minimum strike is fixed: at or above the stock price; under the cost basis only inside the called-away ceiling (CC-FLOOR-0001)', () => {
  it('never offers an in-the-money call, and an at-the-money strike is allowed', () => {
    const chain = chainOf([{ dte: 30, calls: [good(95), good(100)] }]);
    expect(find(chain)?.shortStrike).toBe(100);
  });

  it('CC-FLOOR-0001: a call under a known cost basis is offered only when its delta is within the ceiling', () => {
    const highBasis = computeCoveredCallCapacity(500, 0, 0, 110);
    const over = chainOf([{ dte: 30, calls: [good(105, { delta: 0.28 }), good(112)] }]);       // $105 is under the $110 cost and .28 > .25
    expect(find(over, { capacity: highBasis, belowCostMaxDelta: 0.25 })?.shortStrike).toBe(112);
    expect(find(over, { capacity: highBasis })?.shortStrike).toBe(105); // no ceiling by default
    const inside = chainOf([{ dte: 30, calls: [good(105, { delta: 0.24 }), good(112, { delta: 0.2 })] }]);
    expect(find(inside, { capacity: highBasis, belowCostMaxDelta: 0.25 })?.shortStrike).toBeDefined();
    const only105 = chainOf([{ dte: 30, calls: [good(105, { delta: 0.25 })] }]);
    expect(find(only105, { capacity: highBasis })?.shortStrike).toBe(105);                     // delta exactly at the ceiling is offered
    expect(find(only105, { capacity: highBasis, belowCostMaxDelta: 0.2 })).toBeNull();         // a tighter setting removes it
  });

  it('with an unknown cost basis, nothing is offered (fail closed, CC-WHEEL-0001 S1)', () => {
    const chain = chainOf([{ dte: 30, calls: [good(105)] }]);
    const unknownBasis = computeCoveredCallCapacity(500, 0, 0, null);
    expect(find(chain, { capacity: unknownBasis })).toBeNull();
  });
});

describe('quote validity is fixed', () => {
  it('excludes one-sided, crossed, and non-finite quotes', () => {
    const chain = chainOf([{ dte: 30, calls: [
      good(105, { bid: 0, ask: 1.2 }), good(106, { bid: 1.3, ask: 1.2 }), good(107, { bid: Number.NaN, ask: 1.2 }), good(108),
    ] }]);
    expect(eligible(chain).map((c) => c.strikePrice)).toEqual([108]);
  });
});

describe('earnings excludes a call that expires on or after the earnings date', () => {
  const chain = () => chainOf([{ dte: 30, calls: [good(105)] }]);

  it('a call that expires before earnings qualifies', () => {
    expect(find(chain(), { earningsDate: isoDate(40) })?.shortStrike).toBe(105);
  });

  it('a call that expires after earnings, or on the earnings date, is excluded', () => {
    expect(find(chain(), { earningsDate: isoDate(10) })).toBeNull();
    expect(find(chain(), { earningsDate: isoDate(30) })).toBeNull();
  });

  it('earnings that already happened do not exclude', () => {
    expect(find(chain(), { earningsDate: isoDate(-5) })?.shortStrike).toBe(105);
  });

  it('excludes only the calls that span earnings or fall inside the 10-day buffer, not the whole symbol', () => {
    const two = chainOf([{ dte: 25, calls: [good(105)] }, { dte: 40, calls: [good(110)] }]);
    expect(find(two, { earningsDate: isoDate(37) })?.shortStrike).toBe(105);
  });

  it('a call that expires 1 to 9 days before earnings is inside the 10-day buffer and excluded', () => {
    expect(find(chain(), { earningsDate: isoDate(31) })).toBeNull();
    expect(find(chain(), { earningsDate: isoDate(39) })).toBeNull();
  });

  it('PINNED CURRENT BEHAVIOR: with no earnings date on file the check cannot apply, so the call qualifies', () => {
    expect(find(chain(), { earningsDate: null })?.shortStrike).toBe(105);
    expect(find(chain(), { earningsDate: undefined })?.shortStrike).toBe(105);
  });
});

describe('open interest is advisory for covered calls (unlike PMCC)', () => {
  it('low open interest is kept, with a warning, never excluded', () => {
    const chain = chainOf([{ dte: 30, calls: [good(105, { oi: 40 })] }]);
    expect(eligible(chain)).toHaveLength(1);
    const candidate = find(chain);
    expect(candidate?.shortStrike).toBe(105);
    expect(candidate?.ccLiquidityWarning).not.toBeNull();
  });

  it('zero open interest has no market, so it removes the call from the search (LIQUIDITY-SYNC-0001)', () => {
    expect(eligible(chainOf([{ dte: 30, calls: [good(105, { oi: 0 })] }]))).toHaveLength(0);
  });
});

describe('share capacity limits the quantity and can rule out a symbol', () => {
  it('no available covered contracts means no candidate', () => {
    const none = computeCoveredCallCapacity(50, 0, 0, 90);
    expect(find(chainOf([{ dte: 30, calls: [good(105)] }]), { capacity: none })).toBeNull();
  });

  it('the quantity never exceeds the available covered contracts', () => {
    const three = computeCoveredCallCapacity(300, 0, 0, 90);
    expect(find(chainOf([{ dte: 30, calls: [good(105)] }]), { capacity: three })?.ccAvailableCoveredContracts).toBe(3);
  });
});
