// lib/__tests__/multiExpiry.test.ts
//
// OPTMAP-0001 S4e (Alan): golden checks for the two-expiration summary and the longExpiry link parameter.

import { describe, expect, it } from 'vitest';
import { multiExpiryMetrics } from '../trademap/multiExpiry';
import { DEFAULT_PRICING_PARAMS, positionAt } from '../trademap/gridModel';
import type { TradeLeg } from '../trademap/strategyLegs';
import { buildTradeMapUrl, parseTradeMapParams } from '../trademap/deepLink';

const ASOF = '2026-12-07';
const longLeg = (over: Partial<TradeLeg> = {}): TradeLeg => ({ right: 'C', side: 'long', strike: 55, expiration: '2028-01-21', quantity: 1, entryPrice: 17, iv: 0.38, ...over });
const shortLeg = (over: Partial<TradeLeg> = {}): TradeLeg => ({ right: 'C', side: 'short', strike: 75, expiration: '2027-01-15', quantity: 1, entryPrice: 1.3, iv: 0.38, ...over });
const SPOT = 68.68;

describe('multiExpiryMetrics (PMCC)', () => {
  const m = multiExpiryMetrics([longLeg(), shortLeg()], SPOT, ASOF, DEFAULT_PRICING_PARAMS, 0.38);

  it('values the position on the short call expiration', () => {
    expect(m).not.toBeNull();
    expect(m!.onDate).toBe('2027-01-15');
    expect(m!.netDebit).toBeCloseTo(1570, 6);
  });

  it('max loss is positive and cannot exceed the net debit', () => {
    expect(m!.maxLoss).toBeGreaterThan(0);
    expect(m!.maxLoss).toBeLessThanOrEqual(m!.netDebit + 1e-6);
  });

  it('max profit sits near the short strike and equals the grid value at that price', () => {
    expect(Math.abs(m!.maxProfitAt - 75)).toBeLessThan(5);
    const cell = positionAt([longLeg(), shortLeg()], m!.maxProfitAt, m!.onDate, DEFAULT_PRICING_PARAMS);
    expect(cell!.pl).toBeCloseTo(m!.maxProfit, 6);
  });

  it('the curve does not keep rising far above the short strike', () => {
    const far = positionAt([longLeg(), shortLeg()], 75 * 1.5, m!.onDate, DEFAULT_PRICING_PARAMS)!.pl;
    expect(far).toBeLessThanOrEqual(m!.maxProfit + 1e-6);
  });

  it('every breakeven is a zero of the grid value', () => {
    expect(m!.breakevens.length).toBeGreaterThanOrEqual(1);
    for (const be of m!.breakevens) {
      expect(Math.abs(positionAt([longLeg(), shortLeg()], be, m!.onDate, DEFAULT_PRICING_PARAMS)!.pl)).toBeLessThan(2);
    }
  });

  it('chance of profit is a probability and rises with a lower breakeven', () => {
    expect(m!.pop).toBeGreaterThan(0.3);
    expect(m!.pop).toBeLessThan(0.9);
    const cheaper = multiExpiryMetrics([longLeg({ entryPrice: 15 }), shortLeg()], SPOT, ASOF, DEFAULT_PRICING_PARAMS, 0.38)!;
    expect(cheaper.pop!).toBeGreaterThan(m!.pop!);
  });

  it('pop is null without an expiration IV', () => {
    expect(multiExpiryMetrics([longLeg(), shortLeg()], SPOT, ASOF, DEFAULT_PRICING_PARAMS, null)!.pop).toBeNull();
  });

  it('fails closed: one expiration, a credit, bad spot, expired short', () => {
    expect(multiExpiryMetrics([longLeg({ expiration: '2027-01-15' }), shortLeg()], SPOT, ASOF, DEFAULT_PRICING_PARAMS, 0.38)).toBeNull();
    expect(multiExpiryMetrics([longLeg({ entryPrice: 1 }), shortLeg({ entryPrice: 5 })], SPOT, ASOF, DEFAULT_PRICING_PARAMS, 0.38)).toBeNull();
    expect(multiExpiryMetrics([longLeg(), shortLeg()], 0, ASOF, DEFAULT_PRICING_PARAMS, 0.38)).toBeNull();
    expect(multiExpiryMetrics([longLeg(), shortLeg()], SPOT, '2027-01-15', DEFAULT_PRICING_PARAMS, 0.38)).toBeNull();
  });
});

describe('deep link longExpiry', () => {
  it('round-trips and drops malformed values', () => {
    const url = buildTradeMapUrl({ symbol: 'UBER', expiry: '2027-01-15', strike: 75, longExpiry: '2028-01-21', longStrike: 55 });
    expect(url).toContain('longExpiry=2028-01-21');
    expect(parseTradeMapParams(url.split('?')[1])).toMatchObject({ symbol: 'UBER', expiry: '2027-01-15', strike: 75, longExpiry: '2028-01-21', longStrike: 55 });
    expect(parseTradeMapParams('symbol=UBER&longExpiry=soon').longExpiry).toBeUndefined();
  });
});
