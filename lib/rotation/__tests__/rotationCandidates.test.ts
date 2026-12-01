import { describe, expect, it } from 'vitest';
import { coveredSharesBySymbol, findRotationCandidates, reconcileWithAccount, rotationInputFromCandidate, heldBySymbol } from '../rotationCandidates';
import { createRotation } from '../rotationEngine';

const eq = (symbol: string, quantity: number, avg: number | null) => ({ 'instrument-type': 'Equity', symbol, 'underlying-symbol': symbol, quantity, 'quantity-direction': 'Long', 'average-open-price': avg });
const shortCall = (under: string, qty: number) => ({ 'instrument-type': 'Equity Option', symbol: `${under}  261218C00020000`, 'underlying-symbol': under, quantity: qty, 'quantity-direction': 'Short' });

describe('findRotationCandidates', () => {
  const raw = [eq('SOXL', 5000, 20), eq('NVDA', 100, 150), eq('KO', 50, 60), eq('SOXS', 100, 10), eq('TQQQ', 10, null), shortCall('SOXL', 10)];
  const found = findRotationCandidates(raw, []);

  it('lists a held leveraged fund as a leveraged-leg candidate with its 1x partner', () => {
    const soxl = found.find(c => c.heldSymbol === 'SOXL')!;
    expect(soxl).toMatchObject({ base: 'SOXX', leveraged: 'SOXL', leg: 'leveraged', shares: 5000, avgCost: 20, coveredShares: 1000 });
  });
  it('lists a held 1x stock that has a leveraged partner as a 1x-leg candidate', () => {
    expect(found.find(c => c.heldSymbol === 'NVDA')).toMatchObject({ base: 'NVDA', leveraged: 'NVDL', leg: 'base' });
  });
  it('ignores plain stocks with no partner and inverse funds', () => {
    expect(found.some(c => c.heldSymbol === 'KO')).toBe(false);
    expect(found.some(c => c.heldSymbol === 'SOXS')).toBe(false);
  });
  it('keeps a fund with no broker cost but marks the cost unknown', () => {
    expect(found.find(c => c.heldSymbol === 'TQQQ')?.avgCost).toBeNull();
  });
  it('puts leveraged funds first and skips ones already tracked', () => {
    expect(found[0].leg).toBe('leveraged');
    expect(findRotationCandidates(raw, [{ base: 'SOXX', leveraged: 'SOXL' }]).some(c => c.heldSymbol === 'SOXL')).toBe(false);
  });
  it('builds a rotation that keeps the position cost in play', () => {
    expect(rotationInputFromCandidate(found[0])).toMatchObject({ baseAmount: 100000, entryPrice: 20, shares: 5000, rallyPct: 30, dipPct: 10 });
  });
});

describe('coveredSharesBySymbol', () => {
  it('counts 100 shares per short call and ignores puts and long calls', () => {
    const put = { ...shortCall('AAA', 2), symbol: 'AAA  261218P00020000' };
    const longCall = { ...shortCall('AAA', 3), 'quantity-direction': 'Long' };
    expect(coveredSharesBySymbol([shortCall('AAA', 2), put, longCall])).toEqual({ AAA: 200 });
  });
});

describe('reconcileWithAccount', () => {
  const rot = createRotation({ base: 'SOXX', leveraged: 'SOXL', leg: 'leveraged', shares: 5000, entryPrice: 20 });
  it('matches when the account holds the tracked shares', () => {
    expect(reconcileWithAccount(rot, heldBySymbol([eq('SOXL', 5000, 20)])).status).toBe('match');
  });
  it('notices you already rotated in the broker', () => {
    const s = reconcileWithAccount(rot, heldBySymbol([eq('SOXX', 455, 220)]));
    expect(s).toMatchObject({ status: 'rotated', shares: 455, price: 220 });
  });
  it('flags a different share count and an empty account', () => {
    expect(reconcileWithAccount(rot, heldBySymbol([eq('SOXL', 3000, 20)])).status).toBe('differs');
    expect(reconcileWithAccount(rot, {}).status).toBe('not-held');
  });
});
