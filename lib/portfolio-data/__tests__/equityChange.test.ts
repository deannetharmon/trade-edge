// lib/portfolio-data/__tests__/equityChange.test.ts

import { describe, expect, it } from 'vitest';
import { equityChange } from '../equityChange';

// 2026-12-17 is a Thursday.
const closes = new Map([['2026-12-10', 90], ['2026-12-16', 100], ['2026-12-17', 999]]);
const tx = (action: string, quantity: number, price: number, day = '2026-12-17') => ({ 'instrument-type': 'Equity', symbol: 'ABC', action, quantity, price, 'executed-at': `${day}T15:00:00Z` });
const run = (shares: number, price: number | null, transactions: object[] = []) => equityChange({ symbol: 'ABC', shares, price, closes, transactions, todayNy: '2026-12-17' });

describe('equityChange (EQUITY-CHANGE-0001)', () => {
  it('measures from the prior close and the close a week ago, never today', () => {
    expect(run(10, 108)).toEqual({ day: 80, dayReason: null, week: 180, weekSince: '2026-12-10' });
  });
  it('counts shares bought today from their fill price', () => {
    expect(run(10, 105, [tx('Buy to Open', 10, 100)])).toMatchObject({ day: 50, week: 50, weekSince: '2026-12-17' });
  });
  it('does not read a sale as a loss', () => {
    // 5 of 15 sold at 110: 5 x 10 realised + 10 x 8 still held.
    expect(run(10, 108, [tx('Sell to Close', 5, 110)]).day).toBe(130);
  });
  it('handles a short holding', () => {
    expect(run(-10, 95).day).toBe(50);
  });
  it('is unavailable, not zero, when shares moved without a buy or sell', () => {
    const split = { ...tx('', 10, 0), 'transaction-sub-type': 'Forward Split' };
    expect(run(20, 50, [split])).toMatchObject({ day: null, dayReason: 'shares changed by a split or transfer', week: null });
  });
  it('ignores dividends and is unavailable without a price', () => {
    expect(run(10, 108, [{ 'instrument-type': 'Equity', symbol: 'ABC', 'executed-at': '2026-12-17T15:00:00Z' }]).day).toBe(80);
    expect(run(10, null).dayReason).toBe('current price unavailable');
  });
});
