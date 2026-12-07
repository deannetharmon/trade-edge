// lib/scans/__tests__/ccPremiumOverTime.test.ts
// CC-VISIBILITY-0001 1f -- METU fixtures: stock $23.45, cost $26.94, 100 shares, Dec 18 = 11 DTE, Dec 24 = 17 DTE.
import { describe, it, expect } from 'vitest';
import { premiumOverTime } from '../ccPremiumOverTime';

const base = { cost: 26.94, price: 23.45 };

describe('premiumOverTime (METU)', () => {
  it.each([
    ['$27 Dec 18', 0.45, 11, 45, 4.09, 7.8, 2.8],
    ['$28 Dec 18', 0.3, 11, 30, 2.73, 11.6, 4.3],
    ['$30 Dec 18', 0.17, 11, 17, 1.55, 20.5, 7.5],
    ['$26 Dec 18', 0.67, 11, 67, 6.09, 5.2, 1.9],
    ['$25 Dec 18', 1.0, 11, 100, 9.09, 3.5, 1.3],
    ['$24 Dec 18', 1.4, 11, 140, 12.73, 2.5, 0.9],
    ['$25 Dec 24', 1.25, 17, 125, 7.35, 2.8, 1.6],
  ])('%s', (_n, mid, dte, perSale, perDay, sales, months) => {
    const p = premiumOverTime({ ...base, mid, dte })!;
    expect(p.premiumPerSale).toBe(perSale);
    expect(p.perDay).toBe(perDay);
    expect(p.salesToRecover).toBe(sales);
    expect(p.monthsToRecover).toBe(months);
  });

  it('$26 call, six sales in a row', () => {
    const p = premiumOverTime({ ...base, mid: 0.67, dte: 11 })!;
    expect(p.steps.map(s => s.totalPremium)).toEqual([67, 134, 201, 268, 335, 402]);
    expect(p.steps.map(s => s.costBasisAfter)).toEqual([26.27, 25.6, 24.93, 24.26, 23.59, 22.92]);
    expect(p.steps.map(s => s.stillUnderWater)).toEqual([282, 215, 148, 81, 14, 0]);
    expect(p.steps.map(s => s.recovered)).toEqual([false, false, false, false, false, true]);
  });

  it('nothing to recover when the price is at or above the cost: premium only, no months', () => {
    const p = premiumOverTime({ cost: 20, price: 23.45, mid: 0.5, dte: 10 })!;
    expect(p.salesToRecover).toBeNull();
    expect(p.monthsToRecover).toBeNull();
    expect(p.steps[0]).toMatchObject({ totalPremium: 50, recovered: true, stillUnderWater: 0 });
  });

  it('respects share count and maxSales', () => {
    const p = premiumOverTime({ ...base, mid: 0.67, dte: 11, shares: 300, maxSales: 2 })!;
    expect(p.premiumPerSale).toBe(201);
    expect(p.steps).toHaveLength(2);
    expect(p.steps[1].totalPremium).toBe(402);
  });

  it('unknown or invalid inputs return null, never a guess', () => {
    expect(premiumOverTime({ ...base, mid: null, dte: 11 })).toBeNull();
    expect(premiumOverTime({ cost: null, price: 23.45, mid: 0.67, dte: 11 })).toBeNull();
    expect(premiumOverTime({ ...base, mid: 0.67, dte: 0 })).toBeNull();
    expect(premiumOverTime({ ...base, mid: 0, dte: 11 })).toBeNull();
    expect(premiumOverTime({ ...base, mid: 0.67, dte: 11, shares: 0 })).toBeNull();
    expect(premiumOverTime({ ...base, mid: 0.67, dte: 11, maxSales: 0 })).toBeNull();
  });
});
