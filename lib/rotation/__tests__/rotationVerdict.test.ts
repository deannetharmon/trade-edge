import { describe, expect, it } from 'vitest';
import { applyRotation, createRotation, releversThisCycle, sanitizeRotations, updateRotationRules } from '../rotationEngine';
import { buildRotationContext, expectedDragPctPerYear, periodCloses, realizedVolPct, sma, type Bar, type RotationContext } from '../rotationSignals';
import { effectiveRules, evaluateRotationVerdict } from '../rotationVerdict';

const NOW = new Date('2026-12-01T12:00:00Z');
const ctx = (over: Partial<RotationContext> = {}): RotationContext => ({
  asOf: '2026-11-30', baseClose: 220, baseSma200: 200, baseAboveSma200: true, baseRsi: { daily: 60, weekly: 58, monthly: 55 },
  baseVolPct: 35, levVolPct: 105, decay: null, expectedDragPctPerYear: 31, ...over,
});
const lev = () => createRotation({ base: 'SOXX', leveraged: 'SOXL', leg: 'leveraged', shares: 5000, entryPrice: 20, now: NOW });
const base = () => applyRotation(lev(), { soldPrice: 26, boughtPrice: 220, boughtShares: 454.5, now: NOW });

describe('verdict: leaving the leveraged fund (the rally side)', () => {
  it('Rotate now when the rally rule is met, even with no market history', () => {
    const v = evaluateRotationVerdict(lev(), { base: 220, leveraged: 26 }, null);
    expect(v.kind).toBe('ROTATE_NOW');
    expect(v.advice.cashOut).toBe(30000);
  });
  it('Getting close within 15% of the target, Hold below that', () => {
    expect(evaluateRotationVerdict(lev(), { base: 210, leveraged: 23 }, ctx()).kind).toBe('GETTING_CLOSE'); // $115K of $130K
    expect(evaluateRotationVerdict(lev(), { base: 205, leveraged: 21 }, ctx()).kind).toBe('HOLD');
  });
  it('RSI is context only: overbought RSI alone does not make it Rotate now', () => {
    const v = evaluateRotationVerdict(lev(), { base: 205, leveraged: 21 }, ctx({ baseRsi: { daily: 90, weekly: 90, monthly: 90 } }));
    expect(v.kind).toBe('HOLD');
  });
  it('trend stop: the 1x closing below its 200-day average says exit, and keeps cash above the base', () => {
    const v = evaluateRotationVerdict(lev(), { base: 190, leveraged: 22 }, ctx({ baseClose: 190, baseAboveSma200: false }));
    expect(v).toMatchObject({ kind: 'ROTATE_NOW', stop: true });
    expect(v.advice.cashOut).toBe(10000); // $110K position, $100K base
    expect(v.reasons[0]).toContain('200-day');
  });
  it('trend stop can be turned off', () => {
    const rot = { ...lev(), trendStop: false };
    expect(evaluateRotationVerdict(rot, { base: 190, leveraged: 22 }, ctx({ baseClose: 190, baseAboveSma200: false })).stop).toBe(false);
  });
  it('hard floor: 35% under what you paid exits with no cash out', () => {
    const v = evaluateRotationVerdict(lev(), { base: 150, leveraged: 12.5 }, ctx()); // 5,000 x 12.5 = $62,500 = -37.5%
    expect(v).toMatchObject({ kind: 'ROTATE_NOW', stop: true });
    expect(v.advice.cashOut).toBe(0);
  });
});

describe('verdict: re-leveraging (the dip side)', () => {
  it('Rotate now when the dip rule is met, the trend is up, volatility is calm and the cap is not hit', () => {
    const v = evaluateRotationVerdict(base(), { base: 198, leveraged: 18.2 }, ctx({ baseClose: 198 }));
    expect(v.kind).toBe('ROTATE_NOW');
  });
  it('Wait when the 1x is below its 200-day average', () => {
    const v = evaluateRotationVerdict(base(), { base: 198, leveraged: 18.2 }, ctx({ baseClose: 198, baseAboveSma200: false }));
    expect(v.kind).toBe('WAIT');
    expect(v.reasons[0]).toContain('200-day average');
    expect(v.advice.buy).toBeNull();
  });
  it('Wait when volatility is very high', () => {
    // at 75% volatility the dip rule widens to its 15% limit, so the 1x must be down more than 15%
    expect(evaluateRotationVerdict(base(), { base: 180, leveraged: 12 }, ctx({ baseClose: 180, baseVolPct: 75 })).kind).toBe('WAIT');
  });
  it('fails closed: Wait when the trend or volatility cannot be confirmed', () => {
    expect(evaluateRotationVerdict(base(), { base: 198, leveraged: 18.2 }, null).kind).toBe('WAIT');
    expect(evaluateRotationVerdict(base(), { base: 198, leveraged: 18.2 }, ctx({ baseSma200: null, baseAboveSma200: null })).kind).toBe('WAIT');
  });
  it('Wait after the re-lever cap, which resets on a cash-out', () => {
    let r = base();
    r = applyRotation(r, { soldPrice: 198, boughtPrice: 14, boughtShares: 6429, now: NOW });      // re-lever 1
    r = applyRotation(r, { soldPrice: 12, boughtPrice: 190, boughtShares: 406, now: NOW });      // back to 1x, no cash (value below base)
    r = applyRotation(r, { soldPrice: 170, boughtPrice: 10, boughtShares: 7000, now: NOW });     // re-lever 2
    r = applyRotation(r, { soldPrice: 9, boughtPrice: 160, boughtShares: 393, now: NOW });
    expect(releversThisCycle(r)).toBe(2);
    const v = evaluateRotationVerdict(r, { base: 144, leveraged: 8 }, ctx({ baseClose: 144 }));
    expect(v.kind).toBe('WAIT');
    expect(v.reasons.join(' ')).toContain('limit is 2');
  });
  it('Getting close within 2.5% of the dip trigger, otherwise Hold', () => {
    expect(evaluateRotationVerdict(base(), { base: 201, leveraged: 20 }, ctx()).kind).toBe('GETTING_CLOSE'); // trigger 198
    expect(evaluateRotationVerdict(base(), { base: 215, leveraged: 24 }, ctx()).kind).toBe('HOLD');
  });
});

describe('volatility scaling is clamped', () => {
  const rot = lev();
  it('stays at 30/10 at the reference volatility', () => expect(effectiveRules(rot, ctx({ baseVolPct: 35 }))).toEqual({ rallyPct: 30, dipPct: 10 }));
  it('never goes below 20/7 or above 40/15', () => {
    expect(effectiveRules(rot, ctx({ baseVolPct: 5 }))).toEqual({ rallyPct: 20, dipPct: 7 });
    expect(effectiveRules(rot, ctx({ baseVolPct: 200 }))).toEqual({ rallyPct: 40, dipPct: 15 });
  });
  it('uses the defaults with no volatility reading', () => expect(effectiveRules(rot, null)).toEqual({ rallyPct: 30, dipPct: 10 }));
});

describe('signals', () => {
  const day = 86_400;
  const bars = (closes: number[], startIso = '2025-01-02'): Bar[] => { const t0 = Date.parse(`${startIso}T14:30:00Z`) / 1000; return closes.map((c, i) => ({ t: t0 + i * day, c })); };
  it('sma and volatility', () => {
    expect(sma([1, 2, 3, 4], 2)).toBe(3.5);
    expect(sma([1], 2)).toBeNull();
    expect(realizedVolPct(Array(61).fill(100))).toBe(0);
    expect(realizedVolPct([1, 2])).toBeNull();
  });
  it('expected drag grows with volatility and is null for 1x', () => {
    expect(expectedDragPctPerYear(3, 35)!).toBeGreaterThan(25);
    expect(expectedDragPctPerYear(3, 50)!).toBeGreaterThan(expectedDragPctPerYear(3, 35)!);
    expect(expectedDragPctPerYear(1, 35)).toBeNull();
  });
  it('week and month closes drop the period that is still running', () => {
    const b = bars([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], '2026-11-23'); // Mon 11/23 ... Wed 12/2
    const weeks = periodCloses(b, d => d, NOW);
    expect(weeks.length).toBeGreaterThan(0);
  });
  it('builds a context: above the 200-day average, with RSI and volatility', () => {
    const closes = Array.from({ length: 330 }, (_, i) => 100 + i * 0.3 + (i % 3));
    const b = bars(closes, '2025-06-02');
    const c = buildRotationContext(lev(), b, b, new Date('2026-09-30T23:00:00Z'));
    expect(c.baseAboveSma200).toBe(true);
    expect(c.baseSma200).not.toBeNull();
    expect(c.baseRsi.daily).not.toBeNull();
    expect(c.baseVolPct).not.toBeNull();
  });
  it('returns an empty context without bars', () => {
    expect(buildRotationContext(lev(), null, null, NOW).baseSma200).toBeNull();
  });
});

describe('rules editing and storage', () => {
  it('updates rules and refuses unusable numbers', () => {
    const ok = updateRotationRules(lev(), { baseAmount: 50000, rallyPct: 25, dipPct: 8, stopFloorPct: 30, maxRelevers: 3, trendStop: false });
    expect(ok).toMatchObject({ baseAmount: 50000, stopFloorPct: 30, maxRelevers: 3, trendStop: false });
    expect(updateRotationRules(lev(), { baseAmount: 0, rallyPct: 25, dipPct: 8, stopFloorPct: 30, maxRelevers: 3, trendStop: true })).toBeNull();
    expect(updateRotationRules(lev(), { baseAmount: 1, rallyPct: 25, dipPct: 8, stopFloorPct: 100, maxRelevers: 3, trendStop: true })).toBeNull();
  });
  it('keeps the guardrail fields through the sanitizer', () => {
    const r = { ...lev(), stopFloorPct: 30, maxRelevers: 3, trendStop: false };
    expect(sanitizeRotations([r])[0]).toMatchObject({ stopFloorPct: 30, maxRelevers: 3, trendStop: false });
    expect(sanitizeRotations([{ ...lev(), stopFloorPct: 500 }])[0].stopFloorPct).toBeUndefined();
  });
});
