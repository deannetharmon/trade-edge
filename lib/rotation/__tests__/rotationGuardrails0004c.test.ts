import { describe, expect, it } from 'vitest';
import { applyRotation, createRotation, sanitizeRotations, updateRotationRules, type Rotation } from '../rotationEngine';
import { belowStreak, type RotationContext } from '../rotationSignals';
import { evaluateRotationVerdict } from '../rotationVerdict';
import { buildHoldVsRotate } from '../rotationScenarios';

const NOW = new Date('2026-12-01T12:00:00Z');
const ctx = (over: Partial<RotationContext> = {}): RotationContext => ({
  asOf: '2026-12-01', baseClose: 670.01, baseSma200: 684.32, baseAboveSma200: false, baseBelowSmaStreak: 2, baseRsi: { daily: 50, weekly: 43, monthly: 58 },
  baseVolPct: 32, levVolPct: 96, decay: null, expectedDragPctPerYear: 26, ...over,
});
// The real position: 200 TQQQ at 78.75, keeping $15,750 in.
const tqqq = (over: Partial<Rotation> = {}): Rotation => ({ ...createRotation({ base: 'QQQ', leveraged: 'TQQQ', leg: 'leveraged', shares: 200, entryPrice: 78.75, baseAmount: 15750, now: NOW }), ...over });
const px = { base: 668.27, leveraged: 52.78 };

describe('0004c: a stop on a losing position', () => {
  it('names the rule, the dollar trade and the loss, and caps the base at what you hold', () => {
    const v = evaluateRotationVerdict(tqqq(), px, ctx());
    expect(v).toMatchObject({ kind: 'ROTATE_NOW', stop: true, lossLock: true, effectiveBase: 10556 });
    expect(v.headline).toBe("Sell TQQQ, buy QQQ: QQQ's trend broke");
    expect(v.realizedLoss).toBe(5194);
    expect(v.reasons.join(' ')).toContain('loss of $5,194');
    expect(v.reasons.join(' ')).toContain('Sell 200 TQQQ');
    expect(v.reasons.join(' ')).not.toContain('hold vs rotate below'); // 0018: that panel was removed in 0017
    expect(v.reasons.join(' ')).toContain('The choices above show what each one costs you');
    expect(v.advice.cashOut).toBe(0);
  });
  it('one close under the line is not yet a stop: it is Getting close and says how many closes so far', () => {
    const v = evaluateRotationVerdict(tqqq(), px, ctx({ baseBelowSmaStreak: 1 }));
    expect(v.stop).toBe(false);
    expect(v.kind).toBe('GETTING_CLOSE');
    expect(v.reasons[0]).toContain('1 so far');
  });
  it('inside the buffer (streak 0) is not a stop', () => {
    expect(evaluateRotationVerdict(tqqq(), px, ctx({ baseBelowSmaStreak: 0 })).stop).toBe(false);
  });
  it('the hard floor still exits on its own, and is labeled stop floor', () => {
    const v = evaluateRotationVerdict(tqqq(), { base: 640, leveraged: 50 }, ctx({ baseBelowSmaStreak: 0, baseAboveSma200: true }));
    expect(v).toMatchObject({ kind: 'ROTATE_NOW', stop: true });
    expect(v.headline).toBe('Sell TQQQ, buy QQQ: TQQQ is past your loss limit');
  });
  it('a stop on a position that is ahead has no loss and no loss-lock', () => {
    const v = evaluateRotationVerdict(tqqq({ legEntryPrice: 40 }), px, ctx());
    expect(v).toMatchObject({ stop: true, realizedLoss: 0, lossLock: false });
    expect(v.advice.cashOut).toBe(0); // $10,556 is under the $15,750 base, so nothing comes out as cash
    expect(v.effectiveBase).toBe(10556);
  });
  it('a small loss needs no explicit OK', () => {
    const v = evaluateRotationVerdict(tqqq({ legEntryPrice: 60 }), px, ctx()); // $12,000 paid, $10,556 now = -12%
    expect(v).toMatchObject({ stop: true, lossLock: false });
    expect(v.realizedLoss).toBe(1444);
  });
  it('trend stop off: no trend stop even with a long streak', () => {
    expect(evaluateRotationVerdict(tqqq({ trendStop: false }), px, ctx({ baseBelowSmaStreak: 5 })).stop).toBe(false);
  });
  it('the number of closes is a rule you can set', () => {
    expect(evaluateRotationVerdict(tqqq({ confirmCloses: 3 }), px, ctx({ baseBelowSmaStreak: 2 })).stop).toBe(false);
    expect(evaluateRotationVerdict(tqqq({ confirmCloses: 1 }), px, ctx({ baseBelowSmaStreak: 1 })).stop).toBe(true);
  });
  it('without price history it never guesses a trend stop', () => {
    expect(evaluateRotationVerdict(tqqq(), px, null).stop).toBe(false);
  });
});

describe('0004c: hold vs rotate numbers', () => {
  it('recovery needed, downside rows, floor price and the half option', () => {
    const sc = buildHoldVsRotate(tqqq(), px)!;
    expect(sc).toMatchObject({ multiple: 3, value: 10556, paid: 15750, lossPct: 32.98, floorPrice: 51.19 });
    expect(sc.needBasePctRotate).toBe(49.2);
    expect(sc.needBasePctHold).toBe(16.4);
    expect(sc.rows.find(r => r.movePct === -10)).toEqual({ movePct: -10, holdValue: 7389, rotateValue: 9500 });
    expect(sc.rows.find(r => r.movePct === 10)).toEqual({ movePct: 10, holdValue: 13723, rotateValue: 11612 });
    expect(sc.floorDistancePct).toBe(3.01);
    expect(sc.half).toEqual({ sellShares: 100, buyShares: 7, keepShares: 100 });
  });
  it('is shown for a losing hold and a stop, not for a comfortable gain, and never for the 1x leg', () => {
    expect(evaluateRotationVerdict(tqqq(), px, ctx({ baseBelowSmaStreak: 0 })).scenario).not.toBeNull(); // underwater, not a stop
    expect(evaluateRotationVerdict(tqqq({ legEntryPrice: 40 }), { base: 700, leveraged: 52.78 }, ctx({ baseAboveSma200: true, baseBelowSmaStreak: 0 })).scenario).toBeNull();
    const toBase = applyRotation(tqqq(), { soldPrice: 52.78, boughtPrice: 668.27, boughtShares: 15, now: NOW });
    expect(buildHoldVsRotate(toBase, px)).toBeNull();
  });
  it('unknown multiple or missing price gives nothing rather than a guess', () => {
    expect(buildHoldVsRotate(tqqq(), { base: 668, leveraged: null })).toBeNull();
    expect(buildHoldVsRotate(tqqq({ leveraged: 'ZZZZ' }), px)).toBeNull();
  });
});

describe('0004c: below-the-line streak', () => {
  const flat = (n: number, v: number) => Array.from({ length: n }, () => v);
  it('counts closes at least the buffer under that day\'s own 200-day average', () => {
    expect(belowStreak([...flat(200, 100), 97], 2)).toBe(1);
    expect(belowStreak([...flat(200, 100), 97, 96], 2)).toBe(2);
    expect(belowStreak([...flat(200, 100), 99], 2)).toBe(0); // under the line but inside the 2% buffer
    expect(belowStreak([...flat(200, 100), 96, 101], 2)).toBe(0); // the newest close is back above
  });
  it('needs 200 closes', () => { expect(belowStreak(flat(150, 100), 2)).toBeNull(); });
});

describe('0004c: dates and rules', () => {
  it('dates a rotation made after 5pm Mountain on the New York day, not tomorrow in UTC', () => {
    const late = new Date('2026-12-02T00:11:00Z'); // 5:11pm Mountain, Dec 1
    const r = createRotation({ base: 'QQQ', leveraged: 'TQQQ', leg: 'leveraged', shares: 1, entryPrice: 50, now: late });
    expect(r.ledger[0].date).toBe('2026-12-01');
    expect(applyRotation(r, { soldPrice: 55, boughtPrice: 600, boughtShares: 1, now: late }).ledger[1].date).toBe('2026-12-01');
  });
  it('updateRotationRules validates and keeps the new fields; sanitize keeps them too', () => {
    const base = { baseAmount: 15750, rallyPct: 30, dipPct: 10, stopFloorPct: 35, maxRelevers: 2, trendStop: true };
    expect(updateRotationRules(tqqq(), { ...base, stopBufferPct: 3, confirmCloses: 3 })).toMatchObject({ stopBufferPct: 3, confirmCloses: 3 });
    expect(updateRotationRules(tqqq(), { ...base, stopBufferPct: 25 })).toBeNull();
    expect(updateRotationRules(tqqq(), { ...base, confirmCloses: 0 })).toBeNull();
    expect(updateRotationRules(tqqq(), { ...base, confirmCloses: 2.5 })).toBeNull();
    const back = sanitizeRotations([{ ...tqqq({ stopBufferPct: 3, confirmCloses: 4 }) }]);
    expect(back[0]).toMatchObject({ stopBufferPct: 3, confirmCloses: 4 });
    expect(sanitizeRotations([{ ...tqqq(), stopBufferPct: 99, confirmCloses: 99 }])[0].stopBufferPct).toBeUndefined();
  });
});

describe('0004d: streak wording', () => {
  it('says "5 or more" once the count hits the cap, and the plain number below it', () => {
    expect(evaluateRotationVerdict(tqqq(), px, ctx({ baseBelowSmaStreak: 5 })).reasons[0]).toContain('5 or more days in a row');
    expect(evaluateRotationVerdict(tqqq(), px, ctx({ baseBelowSmaStreak: 2 })).reasons[0]).toContain('2 days in a row');
  });
});
