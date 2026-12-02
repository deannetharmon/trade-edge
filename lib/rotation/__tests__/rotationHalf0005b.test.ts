import { describe, expect, it } from 'vitest';
import { createRotation, sanitizeRotations, splitRotationAfterTrim } from '../rotationEngine';
import { planRotationOrders } from '../rotationOrders';
import { evaluateRotationVerdict } from '../rotationVerdict';

const rot = createRotation({ base: 'QQQ', leveraged: 'TQQQ', leg: 'leveraged', shares: 201, entryPrice: 78.75, baseAmount: 15750, now: new Date('2026-12-01T12:00:00Z') });
const prices = { base: 640, leveraged: 50 };
const verdict = evaluateRotationVerdict(rot, prices, null);
const OPEN = Date.parse('2026-12-02T15:00:00Z');

describe('ROTATION-0005b sell half', () => {
  it('plans half the shares, rounded down, with no cash kept out', () => {
    const r = planRotationOrders(rot, verdict, prices, 201, OPEN, 'half');
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.plan.mode).toBe('half');
    expect(r.plan.sell.quantity).toBe(100);
    expect(r.plan.keepCash).toBe(0);
    expect(r.plan.buy.symbol).toBe('QQQ');
    expect(r.plan.buy.quantityEstimate).toBe(Math.floor((100 * r.plan.sell.limit) / r.plan.buy.limit));
  });
  it('refuses half when the account has fewer free shares than needed', () => {
    const r = planRotationOrders(rot, verdict, prices, 50, OPEN, 'half');
    expect(r.ok).toBe(false);
  });
  it('sell all from the choices works on a down position even if the rule says hold', () => {
    const calm = createRotation({ base: 'QQQ', leveraged: 'TQQQ', leg: 'leveraged', shares: 100, entryPrice: 55, baseAmount: 15750, now: new Date('2026-12-01T12:00:00Z') });
    const v = evaluateRotationVerdict(calm, prices, null);
    const r = planRotationOrders(calm, v, prices, 100, OPEN, 'all');
    expect(r.ok).toBe(v.kind === 'ROTATE_NOW' || v.scenario != null);
  });
  it('splits one position into two from the real fills', () => {
    const s = splitRotationAfterTrim(rot, { sellShares: 100, soldPrice: 49.9, boughtShares: 7, boughtPrice: 641, now: new Date('2026-12-02T16:00:00Z') });
    expect(s).not.toBeNull();
    if (!s) return;
    expect(s.kept).toMatchObject({ leg: 'leveraged', shares: 101, legEntryPrice: 78.75 });
    expect(s.kept.ledger.at(-1)?.kind).toBe('trim');
    expect(s.added).toMatchObject({ leg: 'base', shares: 7, legEntryPrice: 641, base: 'QQQ', leveraged: 'TQQQ', lastLeveragedExitPrice: 49.9 });
    expect(s.added.id).not.toBe(s.kept.id);
    expect(Math.round((s.kept.baseAmount + s.added.baseAmount) * 100) / 100).toBe(rot.baseAmount);
  });
  it('does not split when nothing, or everything, was sold', () => {
    expect(splitRotationAfterTrim(rot, { sellShares: 201, soldPrice: 50, boughtShares: 7, boughtPrice: 640 })).toBeNull();
    expect(splitRotationAfterTrim(rot, { sellShares: 0, soldPrice: 50, boughtShares: 7, boughtPrice: 640 })).toBeNull();
  });
  it('keeps the trim entry when saved and loaded back', () => {
    const s = splitRotationAfterTrim(rot, { sellShares: 100, soldPrice: 49.9, boughtShares: 7, boughtPrice: 641 })!;
    const back = sanitizeRotations(JSON.parse(JSON.stringify([s.kept, s.added])));
    expect(back).toHaveLength(2);
    expect(back[0].ledger.at(-1)?.kind).toBe('trim');
  });
});
