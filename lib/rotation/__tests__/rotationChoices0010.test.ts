import { describe, expect, it } from 'vitest';
import { simulateChoices } from '../rotationChoices';
import { probBaseAtLeast, probFundAtLeast } from '../rotationOutlook';

const base = { multiple: 3, volPct: 32, days: 126, target: 1.52 };

describe('ROTATION-0010 choice odds with the floor in force', () => {
  it('without a floor it agrees with the closed-form model within a point or two', () => {
    const o = simulateChoices({ ...base, floorRatio: null })!;
    expect(Math.abs(o.hold - probFundAtLeast(1.52, 3, 32, 0, 126))).toBeLessThan(0.02);
    expect(Math.abs(o.sellAll - probBaseAtLeast(1.52, 32, 0, 126))).toBeLessThan(0.015);
    expect(o.holdStopped).toBe(0);
  });
  it('a floor close to today sells most paths and lowers the chance of getting back to cost', () => {
    const free = simulateChoices({ ...base, floorRatio: null })!;
    const near = simulateChoices({ ...base, floorRatio: 0.98 })!;
    const far = simulateChoices({ ...base, floorRatio: 0.6 })!;
    expect(near.holdStopped).toBeGreaterThan(0.8);
    expect(near.hold).toBeLessThan(far.hold);
    expect(far.hold).toBeLessThan(free.hold);
    expect(far.holdStopped).toBeGreaterThan(0.1);
    expect(far.holdStopped).toBeLessThan(near.holdStopped);
  });
  it('the 1x choice does not depend on the floor, and half sits between the others when the target is today\'s value', () => {
    const a = simulateChoices({ ...base, target: 1, floorRatio: 0.98 })!;
    const b = simulateChoices({ ...base, target: 1, floorRatio: null })!;
    expect(a.sellAll).toBe(b.sellAll);
    expect(a.sellHalf).toBeGreaterThan(0.2); expect(a.sellHalf).toBeLessThan(0.6);
  });
  it('gives the same numbers every time and says no to inputs it cannot use', () => {
    expect(simulateChoices({ ...base, floorRatio: 0.9 })).toEqual(simulateChoices({ ...base, floorRatio: 0.9 }));
    expect(simulateChoices({ ...base, volPct: 0, floorRatio: null })).toBeNull();
    expect(simulateChoices({ ...base, multiple: 1, floorRatio: null })).toBeNull();
    expect(simulateChoices({ ...base, target: 0, floorRatio: null })).toBeNull();
  });
});
