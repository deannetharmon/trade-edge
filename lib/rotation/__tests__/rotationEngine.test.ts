import { describe, expect, it } from 'vitest';
import { applyRotation, createRotation, evaluateRotation, sanitizeRotations, totalCashOut } from '../rotationEngine';

const NOW = new Date('2026-12-01T12:00:00Z');
// The worked example from the Matt Method sheet: $100K base, SOXL 5,000 @ $20, SOXX @ $200 at the start.
const start = () => createRotation({ base: 'SOXX', leveraged: 'SOXL', leg: 'leveraged', shares: 5000, entryPrice: 20, now: NOW });

describe('rotation advisor, following the sheet step by step', () => {
  it('holds while the leveraged fund has not rallied enough', () => {
    const a = evaluateRotation(start(), { base: 200, leveraged: 24 });
    expect(a.action).toBe('HOLD');
    expect(a.positionValue).toBe(120000);
    expect(a.lines.join(' ')).toContain('$130,000');
  });

  it('step 3: SOXL +30% ($130K) says rotate to SOXX and take $30K out', () => {
    const a = evaluateRotation(start(), { base: 220, leveraged: 26 });
    expect(a.action).toBe('ROTATE_TO_BASE');
    expect(a.cashOut).toBe(30000);
    expect(a.buy).toEqual({ symbol: 'SOXX', shares: 454 });
  });

  it('records the rotation with real fills and moves to the 1x fund', () => {
    const r1 = applyRotation(start(), { soldPrice: 26, boughtPrice: 220, boughtShares: 454.5, now: NOW });
    expect(r1.leg).toBe('base');
    expect(r1.shares).toBe(454.5);
    expect(r1.lastLeveragedExitPrice).toBe(26);
    expect(totalCashOut(r1)).toBe(30010); // 5,000 x $26 sold, 454.5 x $220 bought
  });

  it('steps 4-5: SOXX -10% says re-leverage, and shows the net discount versus where SOXL was sold', () => {
    const r1 = applyRotation(start(), { soldPrice: 26, boughtPrice: 220, boughtShares: 454.5, now: NOW });
    const a = evaluateRotation(r1, { base: 198, leveraged: 18.2 });
    expect(a.action).toBe('ROTATE_TO_LEVERAGED');
    expect(a.positionValue).toBe(89991); // 454.5 x $198
    expect(a.buy?.symbol).toBe('SOXL');
    expect(a.netDiscountPct).toBe(20); // SOXL 30% below its $26 exit, SOXX 10% down
  });

  it('does not re-leverage before the dip rule is met', () => {
    const r1 = applyRotation(start(), { soldPrice: 26, boughtPrice: 220, boughtShares: 454.5, now: NOW });
    const a = evaluateRotation(r1, { base: 210, leveraged: 22 });
    expect(a.action).toBe('HOLD');
    expect(a.lines.join(' ')).toContain('198.00');
  });

  it('steps 6-7: after re-leveraging, a +30% rally from $90K ($117K) takes $17K out; total $47K', () => {
    let r = applyRotation(start(), { soldPrice: 26, boughtPrice: 220, boughtShares: 454.5, now: NOW });
    r = applyRotation(r, { soldPrice: 198, boughtPrice: 14, boughtShares: 6429, now: NOW });
    expect(r.leg).toBe('leveraged');
    const a = evaluateRotation(r, { base: 220, leveraged: 18.2 });
    expect(a.action).toBe('ROTATE_TO_BASE');
    expect(a.positionValue).toBe(117007.8);
    expect(Math.round(a.cashOut!)).toBe(17008);
    r = applyRotation(r, { soldPrice: 18.2, boughtPrice: 200, boughtShares: 500, now: NOW });
    expect(Math.round(totalCashOut(r))).toBe(47003); // the sheet says $47,000; real fills differ by a few dollars
  });

  it('never rotates out for cash when the position is not above the base amount', () => {
    const r = createRotation({ base: 'SOXX', leveraged: 'SOXL', leg: 'leveraged', shares: 3000, entryPrice: 20, rallyPct: 10, now: NOW });
    expect(evaluateRotation(r, { base: 200, leveraged: 23 }).action).toBe('HOLD'); // $69K, below the $100K base
  });

  it('waits when there is no price', () => {
    expect(evaluateRotation(start(), { base: 200, leveraged: null }).headline).toBe('Waiting for a price');
  });
});

describe('sanitizeRotations', () => {
  it('keeps a good rotation, drops bad ones', () => {
    const good = start();
    const out = sanitizeRotations([good, { ...good, id: 'x', shares: -1 }, { ...good, id: 'y', leveraged: good.base }, 'junk', null]);
    expect(out).toHaveLength(1);
    expect(out[0].ledger).toHaveLength(1);
    expect(sanitizeRotations('nope')).toEqual([]);
  });
});
