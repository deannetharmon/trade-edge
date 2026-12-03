import { describe, it, expect } from 'vitest';
import { rollNetAtMid, rollNetFloor, rollNetCeiling, rollStartingLimit, rollGrade, rollDebitReason, buildRollOrder, rollStrikeLine } from '../ccRoll';

const old = { bid: 1.40, ask: 1.50 };       // mid 1.45
const up = { bid: 1.90, ask: 2.00 };        // mid 1.95
const out = { bid: 1.25, ask: 1.35 };       // mid 1.30

describe('ccRoll', () => {
  it('net at mid matches the mock (+0.50 credit, -0.15 debit)', () => {
    expect(rollNetAtMid(old, up)).toBe(0.5);
    expect(rollNetAtMid(old, out)).toBe(-0.15);
  });
  it('floor and ceiling bound the stepper', () => {
    expect(rollNetFloor(old, up)).toBe(0.4);
    expect(rollNetCeiling(old, up)).toBe(0.6);
  });
  it('starting limit never above the mid and never below the floor', () => {
    expect(rollStartingLimit(old, up)).toBe(0.5);
    expect(rollStartingLimit({ bid: 1.4, ask: 1.5 }, { bid: 1.9, ask: 1.97 })).toBeGreaterThanOrEqual(0.4);
  });
  it('null when a side has no two-sided quote', () => {
    expect(rollNetAtMid(old, { bid: 0, ask: null })).toBeNull();
    expect(rollStartingLimit({ bid: null, ask: 1.5 }, up)).toBeNull();
  });
  it('credit is Good, debit and zero are Poor with a reason', () => {
    expect(rollGrade(0.5)).toBe('good');
    expect(rollGrade(0)).toBe('poor');
    expect(rollDebitReason(0.5, 2)).toBeNull();
    expect(rollDebitReason(-0.15, 2)).toContain('$0.15');
    expect(rollDebitReason(-0.15, 2)).toContain('2 days left');
  });
  it('order is ONE order with Buy to Close first then Sell to Open, effect from the sign', () => {
    const r = buildRollOrder({ buyOcc: 'A', sellOcc: 'B', quantity: 2, limit: 0.5, isIndex: false });
    expect(r.ok && r.payload['price-effect']).toBe('Credit');
    expect(r.ok && (r.payload.legs as any[]).map(l => l.action)).toEqual(['Buy to Close', 'Sell to Open']);
    const d = buildRollOrder({ buyOcc: 'A', sellOcc: 'B', quantity: 1, limit: -0.15, isIndex: false });
    expect(d.ok && d.payload.price).toBe('0.15');
    expect(d.ok && d.payload['price-effect']).toBe('Debit');
  });
  it('refuses bad input', () => {
    expect(buildRollOrder({ buyOcc: 'A', sellOcc: 'A', quantity: 1, limit: 0.5, isIndex: false }).ok).toBe(false);
    expect(buildRollOrder({ buyOcc: 'A', sellOcc: 'B', quantity: 0, limit: 0.5, isIndex: false }).ok).toBe(false);
    expect(buildRollOrder({ buyOcc: 'A', sellOcc: 'B', quantity: 1, limit: 0, isIndex: false }).ok).toBe(false);
  });
  it('strike line', () => {
    expect(rollStrikeLine(84, 87)).toBe('Strike moves from $84 to $87: more upside.');
    expect(rollStrikeLine(84, 84)).toBe('Same $84 strike, later date.');
  });
});
