// lib/__tests__/whatMovesPortfolio.test.ts
//
// Portfolio "What moves my P/L" rows come from the card's own broker Greeks (signed by long/short, x100) and reconcile
// with its tiles; they fail closed when a position lacks the data.

import { describe, it, expect } from 'vitest';
import { portfolioWhatMoves, type GreekPosition } from '@/lib/portfolio/whatMovesFromGreeks';

const row = (rows: ReturnType<typeof portfolioWhatMoves>, key: string) => rows.find((r) => r.key === key)!.change;
// two long positions like the card: positive delta/gamma/vega, negative theta
const longs: GreekPosition[] = [
  { stockPrice: 100, netDelta: 0.53, gamma: 0.016, theta: -0.02, netVega: 0.23 },
  { stockPrice: 200, netDelta: 0.38, gamma: 0.017, theta: -0.01, netVega: 0.19 },
];
// a covered-call-like short-gamma, short-vega, positive-theta position
const shorts: GreekPosition[] = [{ stockPrice: 728, netDelta: 0.39, gamma: -0.0124, theta: 0.2478, netVega: -0.8119 }];

describe('portfolioWhatMoves', () => {
  it('IV and day rows equal the tiles (vega and theta sums x100)', () => {
    const r = portfolioWhatMoves(longs);
    expect(row(r, 'iv')).toBeCloseTo(42, 6);
    expect(row(r, 'day')).toBeCloseTo(-3, 6);
  });
  it('long gamma: the up row beats the down row; short gamma: the down row loses more than the up row gains', () => {
    const l = portfolioWhatMoves(longs);
    expect(row(l, 'stockUp')!).toBeGreaterThan(Math.abs(row(l, 'stockDown')!));
    const s = portfolioWhatMoves(shorts);
    expect(Math.abs(row(s, 'stockDown')!)).toBeGreaterThan(row(s, 'stockUp')!);
    expect(row(s, 'iv')!).toBeLessThan(0);
    expect(row(s, 'day')!).toBeGreaterThan(0);
  });
  it('fails closed: a position missing stock price or gamma nulls the stock rows, not the tile-based rows', () => {
    const r = portfolioWhatMoves([...longs, { stockPrice: null, netDelta: 0.1, gamma: 0.01, theta: -0.01, netVega: 0.05 }]);
    expect(row(r, 'stockUp')).toBeNull();
    expect(row(r, 'stockDown')).toBeNull();
    expect(row(r, 'iv')).not.toBeNull();
    expect(row(portfolioWhatMoves([]), 'iv')).toBeNull();
  });
  it('labels are three words or fewer', () => {
    for (const r of portfolioWhatMoves(longs)) expect(r.label.split(' ').length).toBeLessThanOrEqual(3);
  });
});
