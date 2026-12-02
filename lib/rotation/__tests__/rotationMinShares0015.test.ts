import { describe, expect, it } from 'vitest';
import { applyRotation, createRotation, sanitizeRotations, updateRotationRules, type Rotation } from '../rotationEngine';
import { type RotationContext } from '../rotationSignals';
import { evaluateRotationVerdict } from '../rotationVerdict';

const NOW = new Date('2026-12-01T12:00:00Z');
const ctx = (over: Partial<RotationContext> = {}): RotationContext => ({
  asOf: '2026-12-01', baseClose: 700, baseSma200: 680, baseAboveSma200: true, baseBelowSmaStreak: 0, baseAboveSmaStreak: 2, baseBrokeTrendSinceExit: true,
  baseRsi: { daily: 55, weekly: 50, monthly: 58 }, baseVolPct: 30, levVolPct: 90, decay: null, expectedDragPctPerYear: 20, ...over,
});
const inBase = (boughtShares: number, over: Partial<Rotation> = {}): Rotation => {
  const open = createRotation({ base: 'QQQ', leveraged: 'TQQQ', leg: 'leveraged', shares: 200, entryPrice: 60, baseAmount: 10000, now: NOW });
  return { ...applyRotation(open, { date: '2026-11-20', soldPrice: 50, boughtPrice: 650, boughtShares }), ...over };
};

describe('ROTATION-0015: a re-lever under the covered-call minimum is a warning, never a block', () => {
  it('still returns when the money buys fewer than 100 TQQQ, and says what it would take to write calls', () => {
    // 5 QQQ x 700 = 3,500 buys 56 TQQQ at 62
    const v = evaluateRotationVerdict(inBase(5), { base: 700, leveraged: 62 }, ctx());
    expect(v.kind).toBe('ROTATE_NOW');
    expect(v.advice.buy).toMatchObject({ symbol: 'TQQQ', shares: 56 });
    expect(v.reasons.join(' ')).toMatch(/Heads up: this buys only 56 TQQQ shares/);
    expect(v.reasons.join(' ')).toMatch(/\$6,200/);
  });
  it('says nothing once the money buys at least 100', () => {
    const v = evaluateRotationVerdict(inBase(9), { base: 700, leveraged: 62 }, ctx()); // 6,300 / 62 = 101
    expect(v.kind).toBe('ROTATE_NOW');
    expect(v.reasons.join(' ')).not.toMatch(/Heads up/);
  });
  it('warns on a dip re-lever too, and does not block it', () => {
    const rot = inBase(5, { legEntryPrice: 800, lastLeveragedExitPrice: 50 }); // QQQ 700 is 12.5% under 800: dip met
    const v = evaluateRotationVerdict(rot, { base: 700, leveraged: 62 }, ctx({ baseBrokeTrendSinceExit: false }));
    expect(v.kind).toBe('ROTATE_NOW');
    expect(v.reasons.join(' ')).toMatch(/Heads up: this buys only 56 TQQQ shares/);
  });
  it('is off at 0, set per rotation, and the default is 100 when missing', () => {
    const warns = (over: Partial<Rotation>) => /Heads up/.test(evaluateRotationVerdict(inBase(5, over), { base: 700, leveraged: 62 }, ctx()).reasons.join(' '));
    expect(warns({ minLeveragedShares: 0 })).toBe(false);
    expect(warns({ minLeveragedShares: 60 })).toBe(true);
    expect(warns({ minLeveragedShares: 50 })).toBe(false); // 56 is over a 50 minimum
    expect(warns({ minLeveragedShares: undefined })).toBe(true);
  });
  it('never warns on a sale out of the leveraged fund', () => {
    const rot = createRotation({ base: 'QQQ', leveraged: 'TQQQ', leg: 'leveraged', shares: 20, entryPrice: 80, baseAmount: 1000, now: NOW });
    expect(evaluateRotationVerdict(rot, { base: 600, leveraged: 40 }, ctx({ baseAboveSma200: false, baseClose: 600, baseBelowSmaStreak: 5 })).kind).toBe('ROTATE_NOW');
  });
  it('saves and reloads the setting, and refuses a bad one', () => {
    const rot = createRotation({ base: 'QQQ', leveraged: 'TQQQ', leg: 'leveraged', shares: 200, entryPrice: 60, baseAmount: 10000, now: NOW });
    const rules = { baseAmount: 10000, rallyPct: 30, dipPct: 10, stopFloorPct: 35, maxRelevers: 2, trendStop: true };
    const next = updateRotationRules(rot, { ...rules, minLeveragedShares: 0 })!;
    expect(next.minLeveragedShares).toBe(0);
    expect(sanitizeRotations(JSON.parse(JSON.stringify([next])))[0].minLeveragedShares).toBe(0);
    expect(updateRotationRules(rot, { ...rules, minLeveragedShares: -1 })).toBeNull();
    expect(updateRotationRules(rot, { ...rules, minLeveragedShares: 1.5 })).toBeNull();
  });
});
