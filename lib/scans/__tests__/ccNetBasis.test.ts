// lib/scans/__tests__/ccNetBasis.test.ts
// CC-VISIBILITY-0001 P2a -- net basis and buckets, against the METU fixtures (stock $23.45, cost $26.94, 100 shares).
import { describe, it, expect } from 'vitest';
import { netIfCalledPerShare, netIfCalledDollars, isBelowCostNet, ccBucket } from '../ccPickRule';

const COST = 26.94;

describe('net if called (METU, cost $26.94, 100 sh, mid premium)', () => {
  it.each([
    ['$27 Dec 18 mid 0.45', 27, 0.45, 51],
    ['$28 Dec 18 mid 0.30', 28, 0.3, 136],
    ['$30 Dec 18 mid 0.17', 30, 0.17, 323],
    ['$26 Dec 18 mid 0.67', 26, 0.67, -27],
    ['$25 Dec 18 mid 1.00', 25, 1.0, -94],
    ['$24 Dec 18 mid 1.40', 24, 1.4, -154],
    ['$25 Dec 24 mid 1.25', 25, 1.25, -69],
  ])('%s', (_n, strike, mid, dollars) => {
    expect(netIfCalledDollars(strike, mid, COST, 100)).toBe(dollars);
  });
  it('a strike under cost can still be no-loss once the premium is counted; exactly zero is not a loss', () => {
    expect(isBelowCostNet(26.5, 0.5, COST)).toBe(false); // 26.50 + 0.50 = 27.00 >= 26.94
    expect(isBelowCostNet(26.44, 0.5, COST)).toBe(false); // exactly 26.94
    expect(netIfCalledPerShare(26.44, 0.5, COST)).toBe(0);
    expect(isBelowCostNet(26.43, 0.5, COST)).toBe(true);
  });
  it('unknown inputs fail closed to null, never a guess', () => {
    expect(netIfCalledPerShare(27, null, COST)).toBeNull();
    expect(netIfCalledPerShare(27, 0.45, null)).toBeNull();
    expect(netIfCalledPerShare(27, 0.45, 0)).toBeNull();
    expect(netIfCalledPerShare(27, -0.1, COST)).toBeNull();
    expect(isBelowCostNet(27, undefined, COST)).toBeNull();
    expect(netIfCalledDollars(27, 0.45, COST, 0)).toBeNull();
  });
});

describe('ccBucket', () => {
  const q = (strike: number, bid: number, mid: number, openInterest = 500, costBasis: number | null = COST) => ({ strike, bid, mid, openInterest, costBasis });
  it('bucket 1: no loss if called ($27, $28, $30 are Poor-wide but still bucket 1)', () => {
    expect(ccBucket(q(27, 0.4, 0.45))).toBe('NO_LOSS');
    expect(ccBucket(q(28, 0.25, 0.3))).toBe('NO_LOSS');
    expect(ccBucket(q(30, 0.05, 0.17))).toBe('NO_LOSS');
  });
  it('bucket 2: loss if called ($26, $25, $24, Dec 24 $25)', () => {
    expect(ccBucket(q(26, 0.65, 0.67))).toBe('LOSS');
    expect(ccBucket(q(25, 0.85, 1.0))).toBe('LOSS');
    expect(ccBucket(q(24, 1.35, 1.4))).toBe('LOSS');
    expect(ccBucket(q(25, 1.1, 1.25))).toBe('LOSS');
  });
  it('bucket 3: bid 0 or no open interest is not orderable, whatever the net result', () => {
    expect(ccBucket(q(29, 0, 0.05))).toBe('NOT_ORDERABLE');
    expect(ccBucket({ ...q(31, 0.02, 0.03), openInterest: 0 })).toBe('NOT_ORDERABLE');
    expect(ccBucket({ ...q(31, 0.02, 0.03), openInterest: null })).toBe('NOT_ORDERABLE');
    expect(ccBucket({ ...q(30, 0.1, 0.12), bid: null })).toBe('NOT_ORDERABLE');
  });
  it('unknown cost basis is its own bucket, never guessed', () => {
    expect(ccBucket(q(27, 0.4, 0.45, 500, null))).toBe('UNKNOWN_COST');
    expect(ccBucket(q(27, 0.4, 0.45, 500, 0))).toBe('UNKNOWN_COST');
  });
});
