import { describe, expect, it } from 'vitest';
import { allBelowCost, balancedPickStrike, buildCcAllRows, gapTone, rowChips, sortCcAllRows, ccDaysLabel, noBidRows, ccNoPickReason, noBidWord } from '../ccAllCalls';
import type { ChainRow } from '@/lib/tradeLookup/lookupTypes';

const row = (strike: number, bid: number | null, ask: number | null, delta: number | null, oi: number | null = 500, right: 'C' | 'P' = 'C'): ChainRow => ({
  strike, right, expiration: '2026-12-11', bid, ask, delta, openInterest: oi, iv: null, occSymbol: `TQQQ  261211C${strike}`, quoteUpdatedAt: null,
});
const lots = [{ shares: 100, price: 82, day: '2026-01-05' }, { shares: 100, price: 75.5, day: '2026-11-04' }];
const base = { dte: 14, stockPrice: 48.01, floorBasis: 82, lots, minPayChip: 25 };

describe('buildCcAllRows', () => {
  it('keeps every call and drops puts', () => {
    const rows = buildCcAllRows({ ...base, rows: [row(53, 1.4, 1.54, 0.2), row(55, 0.88, 0.94, 0.15), row(55, 0.5, 0.6, -0.2, 500, 'P')] });
    expect(rows.map(r => r.strike)).toEqual([53, 55]);
  });

  it('CC-FLOOR-0001: a below-cost call inside the ceiling is tagged, not blocked, and carries the lot loss line', () => {
    const rows = buildCcAllRows({ ...base, rows: [row(55, 0.88, 0.94, 0.15)] });
    expect(rows[0].belowCost).toBe(true);
    expect(rows[0].reasons).toEqual([]);
    expect(rows[0].isPick).toBe(true);
    expect(rows[0].collect).toBe(91);
    expect(rows[0].popPct).toBe(85);
    expect(rows[0].lotLossLine).toContain('you lose $2,609 on your oldest shares');
  });

  it('CC-FLOOR-0001: a below-cost call over the called-away ceiling is blocked as too_likely_called; delta exactly at the ceiling is a pick', () => {
    const rows = buildCcAllRows({ ...base, belowCostMaxDelta: 0.25, rows: [row(53, 1.4, 1.54, 0.2), row(52, 1.9, 2.0, 0.26), row(51, 2.2, 2.3, 0.25)] });
    // With no ceiling set (the default) nothing is refused for being likely to be called.
    expect(buildCcAllRows({ ...base, rows: [row(52, 1.9, 2.0, 0.26)] })[0].reasons).toEqual([]);
    expect(rows.find(r => r.strike === 53)?.isPick).toBe(true);
    const over = rows.find(r => r.strike === 52)!;
    expect(over.reasons).toEqual(['too_likely_called']);
    expect(over.isPick).toBe(false);
    expect(over.belowCost).toBe(true);
    expect(rows.find(r => r.strike === 51)?.isPick).toBe(true);
    const tight = buildCcAllRows({ ...base, belowCostMaxDelta: 0.15, rows: [row(53, 1.4, 1.54, 0.2)] });
    expect(tight[0].reasons).toEqual(['too_likely_called']);
  });

  it('CC-FLOOR-0001: missing delta is never a pick', () => {
    const rows = buildCcAllRows({ ...base, floorBasis: 40, rows: [row(55, 0.88, 0.94, null)] });
    expect(rows[0].delta).toBeNull();
    expect(rows[0].reasons).toContain('no_delta');
    expect(rows[0].isPick).toBe(false);
  });

  it('shows the shared tag once when all rows are below cost', () => {
    const rows = buildCcAllRows({ ...base, rows: [row(53, 1.4, 1.54, 0.2), row(55, 0.88, 0.94, 0.15)] });
    expect(allBelowCost(rows)).toBe(true);
    expect(rowChips(rows[0], 25, true)).toEqual([]);
    expect(rowChips(rows[0], 25, false)).toEqual(['Below your cost']);
  });

  it('is a pick only with no reasons', () => {
    const rows = buildCcAllRows({ ...base, floorBasis: 40, stockPrice: 48.01, rows: [row(55, 0.88, 0.94, 0.15)] });
    expect(rows[0].reasons).toEqual([]);
    expect(rows[0].isPick).toBe(true);
    expect(rows[0].lotLossLine).toBeNull();
  });

  it('flags a strike under the stock price, a thin payout and no quote; open interest is a number, not a reason', () => {
    const rows = buildCcAllRows({ ...base, floorBasis: 40, rows: [row(47, 2, 2.1, 0.6), row(60, 0.1, 0.12, 0.05), row(62, 0.2, 0.25, 0.04, 0), row(64, null, null, null)] });
    expect(rows.find(r => r.strike === 47)?.reasons).toContain('in_the_money');
    expect(rowChips(rows.find(r => r.strike === 60)!, 25, false)).toContain('Pays under $25');
    expect(rows.find(r => r.strike === 62)?.reasons).not.toContain('no_oi' as never);
    expect(rows.find(r => r.strike === 62)?.openInterest).toBe(0);
    const nq = rows.find(r => r.strike === 64)!;
    expect(nq.reasons).toContain('no_quote');
    expect(nq.collect).toBeNull();
    expect(nq.popPct).toBeNull();
  });

  it('flags a price gap that is too big', () => {
    const rows = buildCcAllRows({ ...base, floorBasis: 40, rows: [row(60, 0.1, 0.4, 0.1)] });
    expect(rows[0].reasons).toContain('wide');
    expect(gapTone(rows[0])).toBe('red');
    expect(rowChips(rows[0], 25, false)).not.toContain('Price gap too big');
  });

  it('does not call it below cost when the cost is unknown', () => {
    const rows = buildCcAllRows({ ...base, floorBasis: null, lots: null, rows: [row(55, 0.88, 0.94, 0.15)] });
    expect(rows[0].belowCost).toBe(false);
  });

  it('separates real premium from stock value on a call under the stock price', () => {
    const rows = buildCcAllRows({ ...base, stockPrice: 48.69, floorBasis: 40, rows: [row(27, 19.5, 23.55, 0.99), row(55, 0.88, 0.94, 0.15)] });
    const itm = rows.find(r => r.strike === 27)!;
    expect(itm.collect).toBe(2152);
    expect(itm.timeValue).toBe(0);
    const otm = rows.find(r => r.strike === 55)!;
    expect(otm.timeValue).toBe(91);
  });
});

describe('balancedPickStrike', () => {
  const rows = (floor: number) => buildCcAllRows({ ...base, belowCostMaxDelta: 0.25, floorBasis: floor, rows: [row(52, 1.5, 1.55, 0.35), row(54, 1.0, 1.05, 0.27), row(56, 0.6, 0.65, 0.12), row(51, 2, 2.05, 0.5)] });
  it('picks the pick whose keep-shares chance is closest to the middle of 65 to 80%', () => {
    expect(balancedPickStrike(rows(40))).toBe(54);
  });
  it('is null when nothing is a pick (the ceiling blocks the strikes in range; the quiet one keeps 88% of shares)', () => {
    expect(balancedPickStrike(rows(82))).toBeNull();
  });
});

describe('sortCcAllRows', () => {
  const rows = buildCcAllRows({ ...base, floorBasis: 40, rows: [row(52, 1.5, 1.55, 0.35, 900), row(54, 1.0, 1.05, 0.27, 50), row(56, 0.6, 0.65, 0.12, null), row(64, null, null, null, 10)] });
  it('sorts by a column either way and keeps missing values last', () => {
    expect(sortCcAllRows(rows, 'oi', 'desc').map(r => r.strike)).toEqual([52, 54, 64, 56]);
    expect(sortCcAllRows(rows, 'oi', 'asc').map(r => r.strike)).toEqual([64, 54, 52, 56]);
    expect(sortCcAllRows(rows, 'premium', 'desc').map(r => r.strike)).toEqual([52, 54, 56, 64]);
    expect(sortCcAllRows(rows, 'keep', 'asc').map(r => r.strike)).toEqual([52, 54, 56, 64]);
  });
  it('does not change the original order', () => {
    const before = rows.map(r => r.strike);
    sortCcAllRows(rows, 'strike', 'desc');
    expect(rows.map(r => r.strike)).toEqual(before);
  });
});

describe('gapTone', () => {
  it('is green for a tight spread, yellow for an ok one, red when too big, none with no quote', () => {
    const rows = buildCcAllRows({ ...base, floorBasis: 40, rows: [row(55, 1.0, 1.02, 0.15), row(56, 1.0, 1.08, 0.15), row(57, 0.1, 0.4, 0.1), row(58, null, null, null)] });
    const t = (k: number) => gapTone(rows.find(r => r.strike === k)!);
    expect(t(55)).toBe('green');
    expect(t(56)).toBe('yellow');
    expect(t(57)).toBe('red');
    expect(t(58)).toBeNull();
  });
});

describe('CC-ALLCALLS-0001', () => {
  it('says "1 day" and "8 days"', () => {
    expect(ccDaysLabel(1)).toBe('1 day');
    expect(ccDaysLabel(8)).toBe('8 days');
    expect(ccDaysLabel(0)).toBe('0 days');
  });

  it('noBidRows picks only the calls with no two-sided price', () => {
    const rows = buildCcAllRows({ ...base, floorBasis: 20, lots: null, stockPrice: 22.88, rows: [row(26, 0.1, 0.3, 0.2), row(29, null, 0.3, 0.1), row(30, 0, 0, 0.05)] });
    expect(noBidRows(rows).map(r => r.strike)).toEqual([29, 30]);
  });

  it('the no-pick reason names what stopped the calls in the 65 to 80% range: below cost and wide spreads', () => {
    const g = { ...base, stockPrice: 22.88, floorBasis: 26.94, lots: null, belowCostMaxDelta: 0.9 };
    // strike 24, 25: below cost, POP 70%. Strike 28: above cost, POP 72%, wide (bid .05 ask .55).
    const rows = buildCcAllRows({ ...g, rows: [row(24, 0.9, 0.95, 0.3), row(25, 0.7, 0.75, 0.3), row(28, 0.05, 0.55, 0.28), row(31, 0.5, 0.52, 0.05)] });
    expect(ccNoPickReason(rows)).toBe('3 calls have a POP of 65 to 80%: 2 are below your cost and 1 has a spread too wide.');
  });

  it('the no-pick reason says so when no call is in the POP range, and stays out of the way when it has nothing to add', () => {
    const g = { ...base, stockPrice: 22.88, floorBasis: 20, lots: null };
    const none = buildCcAllRows({ ...g, rows: [row(31, 0.5, 0.52, 0.05)] });
    expect(ccNoPickReason(none)).toBe('No call has a POP of 65 to 80% (chance of keeping your shares) on this date.');
    const fine = buildCcAllRows({ ...g, rows: [row(25, 0.7, 0.72, 0.3)] });
    expect(ccNoPickReason(fine)).toBeNull();
  });

  it('CC-ALLCALLS-0002: "no bid" when every folded call has an ask but no bid; otherwise "no price"', () => {
    const g = { ...base, floorBasis: 20, lots: null, stockPrice: 22.88 };
    const noBidOnly = noBidRows(buildCcAllRows({ ...g, rows: [row(29, 0, 0.5, 0.1), row(30, null, 0.3, 0.05)] }));
    expect(noBidWord(noBidOnly)).toBe('no bid');
    const mixed = noBidRows(buildCcAllRows({ ...g, rows: [row(29, 0, 0.5, 0.1), row(30, 0, 0, 0.05)] }));
    expect(noBidWord(mixed)).toBe('no price');
  });

  it('CC-ALLCALLS-0002: the no-pick line also explains the priced calls above your cost, and says the below-cost ones are hidden', () => {
    const g = { ...base, stockPrice: 22.79, floorBasis: 26.94, lots: null, belowCostMaxDelta: 0.9 };
    // METU Dec 18: 24 and 25 below cost with POP 70; 27 and 28 above cost, POP 85 and 92, both wide.
    const rows = buildCcAllRows({ ...g, rows: [row(24, 0.9, 0.95, 0.3), row(25, 0.7, 0.75, 0.3), row(27, 0.25, 0.5, 0.15), row(28, 0.05, 0.3, 0.08)] });
    expect(ccNoPickReason(rows, { belowHidden: true })).toBe('2 calls have a POP of 65 to 80%: 2 are below your cost (hidden above). The 2 calls above your cost have a POP over 80% and wide spreads.');
    expect(ccNoPickReason(rows)).toBe('2 calls have a POP of 65 to 80%: 2 are below your cost. The 2 calls above your cost have a POP over 80% and wide spreads.');
  });
});
