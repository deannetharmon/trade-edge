// lib/__tests__/whatMoves.test.ts
//
// OPTMAP-0001 S4b (Quinn's matrix): the dollar what-ifs have the right sign on a covered call, a long call, a short put
// and a spread, reconcile with the Greeks tiles to first order, and fail closed (null rows, never a guess).

import { describe, it, expect } from 'vitest';
import { whatMoves, stockStep } from '@/lib/trademap/whatMoves';
import { positionGreeksAt } from '@/lib/trademap/greeks';
import { DEFAULT_PRICING_PARAMS } from '@/lib/trademap/gridModel';
import { shareLeg, type TradeLeg } from '@/lib/trademap/strategyLegs';

const P = DEFAULT_PRICING_PARAMS;
const EXP = '2027-01-08';
const TODAY = '2026-12-11';
const opt = (right: 'C' | 'P', side: 'long' | 'short', strike: number, entryPrice: number, iv = 0.4): TradeLeg =>
  ({ right, side, strike, expiration: EXP, quantity: 1, entryPrice, iv });
const row = (legs: TradeLeg[], price: number, date = TODAY) => {
  const r = whatMoves(legs, price, date, P)!;
  return Object.fromEntries(r.map((m) => [m.key, m.change]));
};

describe('stockStep', () => {
  it('is a whole-dollar step near 1.5% of the price', () => {
    expect(stockStep(728)).toBe(10);
    expect(stockStep(46.76)).toBe(1);
    expect(stockStep(250)).toBe(5);
  });
});

describe('whatMoves signs by position type', () => {
  it('covered call (own shares, short call): theta helps, IV rise hurts, up is capped below down', () => {
    const r = row([shareLeg(700, EXP), opt('C', 'short', 757, 20, 0.35)], 728);
    expect(r.day!).toBeGreaterThan(0);
    expect(r.iv!).toBeLessThan(0);
    expect(r.stockUp!).toBeGreaterThan(0);
    expect(r.stockDown!).toBeLessThan(0);
    expect(Math.abs(r.stockDown!)).toBeGreaterThan(r.stockUp!); // negative gamma: loses more going down than it gains going up
  });
  it('long call: time hurts, IV rise helps, up beats down', () => {
    const r = row([opt('C', 'long', 100, 4)], 100);
    expect(r.day!).toBeLessThan(0);
    expect(r.iv!).toBeGreaterThan(0);
    expect(r.stockUp!).toBeGreaterThan(0);
    expect(r.stockDown!).toBeLessThan(0);
    expect(r.stockUp!).toBeGreaterThan(Math.abs(r.stockDown!)); // positive gamma
  });
  it('short put: time helps, IV rise hurts, stock down hurts', () => {
    const r = row([opt('P', 'short', 100, 4)], 100);
    expect(r.day!).toBeGreaterThan(0);
    expect(r.iv!).toBeLessThan(0);
    expect(r.stockUp!).toBeGreaterThan(0);
    expect(r.stockDown!).toBeLessThan(0);
  });
  it('put credit spread: small theta gain, stock down hurts', () => {
    const r = row([opt('P', 'short', 100, 4), opt('P', 'long', 95, 2)], 104);
    expect(r.day!).toBeGreaterThan(0);
    expect(r.stockDown!).toBeLessThan(0);
    expect(r.stockUp!).toBeGreaterThan(0);
  });
});

describe('whatMoves reconciles with the Greeks tiles and the grid model', () => {
  const legs = [shareLeg(700, EXP), opt('C', 'short', 757, 20, 0.35)];
  it('IV row is about the vega tile, day row about the theta tile', () => {
    const g = positionGreeksAt(legs, 728, TODAY, P)!;
    const r = row(legs, 728);
    expect(r.iv!).toBeCloseTo(g.vega, 0);
    expect(r.day!).toBeCloseTo(g.theta, 0);
  });
  it('the IV point is taken on the grid IV, so a multiplier scales the bump', () => {
    const p2 = { ...P, ivMultiplier: 1.5 };
    const g = positionGreeksAt(legs, 728, TODAY, p2)!;
    const r = Object.fromEntries(whatMoves(legs, 728, TODAY, p2)!.map((m) => [m.key, m.change]));
    expect(r.iv!).toBeCloseTo(g.vega, 0);
  });
});

describe('whatMoves fails closed', () => {
  it('no day row on expiration day, no down row when the price would reach zero', () => {
    const legs = [opt('C', 'long', 100, 4)];
    expect(row(legs, 100, EXP).day).toBeNull();
    expect(row(legs, 1).stockDown).toBeNull();
  });
  it('null when the position cannot be priced', () => {
    expect(whatMoves([opt('C', 'long', 100, 4)], 100, '2027-02-01', P)).toBeNull(); // after expiration
    expect(whatMoves([], 100, TODAY, P)).toBeNull();
  });
});
