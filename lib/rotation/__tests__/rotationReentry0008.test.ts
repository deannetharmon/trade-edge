import { describe, expect, it } from 'vitest';
import { applyRotation, createRotation, sanitizeRotations, updateRotationRules, type Rotation } from '../rotationEngine';
import { type RotationContext } from '../rotationSignals';
import { evaluateRotationVerdict } from '../rotationVerdict';

const NOW = new Date('2026-12-01T12:00:00Z');
const ctx = (over: Partial<RotationContext> = {}): RotationContext => ({
  asOf: '2026-12-01', baseClose: 700, baseSma200: 680, baseAboveSma200: true, baseBelowSmaStreak: 0, baseAboveSmaStreak: 2, baseBrokeTrendSinceExit: true,
  baseRsi: { daily: 55, weekly: 50, monthly: 58 }, baseVolPct: 30, levVolPct: 90, decay: null, expectedDragPctPerYear: 20, ...over,
});
// Sold TQQQ at the stop, now holding 150 QQQ bought at 650.
const inBase = (over: Partial<Rotation> = {}): Rotation => {
  const open = createRotation({ base: 'QQQ', leveraged: 'TQQQ', leg: 'leveraged', shares: 200, entryPrice: 60, baseAmount: 10000, now: NOW });
  const out = applyRotation(open, { date: '2026-11-20', soldPrice: 50, boughtPrice: 650, boughtShares: 15 });
  return { ...out, ...over };
};
const px = { base: 700, leveraged: 62 };

describe('0008: the way back into the leveraged fund', () => {
  it('returns once the trend broke and has been back above the line for the confirmed closes', () => {
    const v = evaluateRotationVerdict(inBase(), px, ctx());
    expect(v).toMatchObject({ kind: 'ROTATE_NOW', stop: false });
    expect(v.headline).toBe('Return QQQ → TQQQ: trend is back');
    expect(v.advice).toMatchObject({ action: 'ROTATE_TO_LEVERAGED', buy: { symbol: 'TQQQ', shares: 169 } }); // 15 x 700 = 10,500 / 62
    expect(v.reasons.join(' ')).toContain('Sell all of QQQ');
  });
  it('waits for the confirmed closes above the line', () => {
    expect(evaluateRotationVerdict(inBase(), px, ctx({ baseAboveSmaStreak: 1 })).kind).not.toBe('ROTATE_NOW');
  });
  it('does not return when the trend never broke since the exit (a rally cash-out in a steady uptrend)', () => {
    expect(evaluateRotationVerdict(inBase(), px, ctx({ baseBrokeTrendSinceExit: false })).kind).not.toBe('ROTATE_NOW');
    expect(evaluateRotationVerdict(inBase(), px, ctx({ baseBrokeTrendSinceExit: null })).kind).not.toBe('ROTATE_NOW');
  });
  it('is off when the rule is switched off, and on when the setting is missing', () => {
    expect(evaluateRotationVerdict(inBase({ trendReentry: false }), px, ctx()).kind).not.toBe('ROTATE_NOW');
    expect(evaluateRotationVerdict(inBase({ trendReentry: undefined }), px, ctx()).kind).toBe('ROTATE_NOW');
  });
  it('still waits when volatility is above the limit', () => {
    const v = evaluateRotationVerdict(inBase(), px, ctx({ baseVolPct: 75 }));
    expect(v.kind).toBe('WAIT');
    expect(v.reasons[0]).toContain('75%');
  });
  it('is not held back by the re-lever cap, which guards buying dips', () => {
    const r = inBase();
    const two = { ...r, ledger: [...r.ledger, { ...r.ledger[0], kind: 'to-leveraged' as const }, { ...r.ledger[0], kind: 'to-leveraged' as const }] };
    expect(evaluateRotationVerdict({ ...two, ledger: [...two.ledger, r.ledger[r.ledger.length - 1]] }, px, ctx()).kind).toBe('ROTATE_NOW');
  });
  it('waits without a leveraged price rather than guess a share count', () => {
    expect(evaluateRotationVerdict(inBase(), { base: 700, leveraged: null }, ctx()).kind).not.toBe('ROTATE_NOW');
  });
  it('the setting saves, is kept when loaded back, and bad values are ignored', () => {
    const r = inBase();
    const saved = updateRotationRules(r, { baseAmount: 10000, rallyPct: 30, dipPct: 10, stopFloorPct: 35, maxRelevers: 2, trendStop: true, trendReentry: false })!;
    expect(saved.trendReentry).toBe(false);
    expect(sanitizeRotations([saved])[0].trendReentry).toBe(false);
    expect(sanitizeRotations([{ ...saved, trendReentry: 'no' }])[0].trendReentry).toBeUndefined();
  });
});
