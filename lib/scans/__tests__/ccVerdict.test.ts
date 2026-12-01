// lib/scans/__tests__/ccVerdict.test.ts
// CC-VERDICT-0001 slice 1 -- the one verdict: spread as percent of mid, below cost, minimum pay, hard stops.
import { describe, it, expect } from 'vitest';
import { ccVerdict, ccSpreadPct, type CcVerdictInput } from '../ccVerdict';

const base: CcVerdictInput = { bid: 1.2, ask: 1.26, collect: 123, belowCost: false, resultIfCalled: null, minPayChip: 25, freeContracts: 2 };

describe('ccSpreadPct', () => {
  it('is the gap over the true midpoint', () => {
    expect(ccSpreadPct(1.2, 1.26)).toBeCloseTo((0.06 / 1.23) * 100, 6);
    expect(ccSpreadPct(0.13, 0.14)).toBeCloseTo(7.4074, 3);
  });
  it('is null without a usable two-sided quote', () => {
    expect(ccSpreadPct(null, 1)).toBeNull();
    expect(ccSpreadPct(0, 1)).toBeNull();
    expect(ccSpreadPct(1.3, 1.2)).toBeNull();
  });
});

describe('ccVerdict grade', () => {
  it('Good when every check passes', () => {
    expect(ccVerdict(base)).toMatchObject({ grade: 'good', chips: [], hardStop: null, block: null });
  });
  it('spread edges: 5% is Good, just over is OK, 10% is OK, just over is Poor', () => {
    const at = (pct: number) => { const mid = 1; const gap = (pct / 100) * mid; return ccVerdict({ ...base, bid: mid - gap / 2, ask: mid + gap / 2 }); };
    expect(at(5).grade).toBe('good');
    expect(at(5.1)).toMatchObject({ grade: 'ok', chips: [{ id: 'spread', grade: 'ok' }] });
    expect(at(10).grade).toBe('ok');
    const poor = at(10.1);
    expect(poor.grade).toBe('poor');
    expect(poor.chips[0].text).toMatch(/^Wide spread 10\.1%$/);
  });
  it('a 1-cent gap on a $0.14 option is OK, not Poor (percent rule, no dollar floor)', () => {
    expect(ccVerdict({ ...base, bid: 0.13, ask: 0.14, collect: 13 + 0.5, minPayChip: 0 }).chips.find(c => c.id === 'spread')?.grade).toBe('ok');
  });
  it('below cost with a proven loss is Poor and names the dollars', () => {
    const v = ccVerdict({ ...base, belowCost: true, resultIfCalled: -2609 });
    expect(v.grade).toBe('poor');
    expect(v.chips).toContainEqual(expect.objectContaining({ id: 'below_cost', text: 'Below your cost: −$2,609', grade: 'poor' }));
  });
  it('below the highest lot but still a gain on the first lot is OK, never a loss claim', () => {
    const v = ccVerdict({ ...base, belowCost: true, resultIfCalled: 529 });
    expect(v.grade).toBe('ok');
    expect(v.chips[0].text).toBe('Below your highest cost');
  });
  it('below cost with unproven lots is Poor without inventing a number', () => {
    const v = ccVerdict({ ...base, belowCost: true, resultIfCalled: null });
    expect(v.chips[0]).toMatchObject({ text: 'Below your cost', grade: 'poor' });
  });
  it('an unknown cost adds no chip', () => {
    expect(ccVerdict({ ...base, belowCost: null }).chips).toEqual([]);
  });
  it('under the minimum is Poor; the app floor of $10 applies when the chip is lower', () => {
    expect(ccVerdict({ ...base, collect: 20 }).chips).toContainEqual(expect.objectContaining({ id: 'under_minimum', text: 'Under your $25 minimum' }));
    expect(ccVerdict({ ...base, collect: 12, minPayChip: 0 }).chips.some(c => c.id === 'under_minimum')).toBe(false);
    expect(ccVerdict({ ...base, collect: 8, minPayChip: 0 }).chips).toContainEqual(expect.objectContaining({ text: 'Under your $10 minimum' }));
  });
  it('grade is the worst check', () => {
    const v = ccVerdict({ ...base, bid: 0.92, ask: 1.0, collect: 95, belowCost: true, resultIfCalled: 100 });
    expect(v.chips.map(c => c.grade).sort()).toEqual(['ok', 'ok']);
    expect(v.grade).toBe('ok');
    expect(ccVerdict({ ...base, bid: 0.92, ask: 1.0, collect: 10 }).grade).toBe('poor');
  });
});

describe('ccVerdict hard stops', () => {
  it('no usable quote is a stop with no grade', () => {
    expect(ccVerdict({ ...base, bid: null, ask: null })).toMatchObject({ grade: null, hardStop: { id: 'no_quote' } });
    expect(ccVerdict({ ...base, bid: 0, ask: 0.1 })).toMatchObject({ grade: null, hardStop: { id: 'no_quote' } });
  });
  it('no free shares is a stop, and it wins over a good quote', () => {
    expect(ccVerdict({ ...base, freeContracts: 0 })).toMatchObject({ grade: null, hardStop: { id: 'no_free_shares', text: 'No free shares to cover this call' } });
  });
  it('unknown coverage is not a stop', () => {
    expect(ccVerdict({ ...base, freeContracts: null }).hardStop).toBeNull();
  });
});
