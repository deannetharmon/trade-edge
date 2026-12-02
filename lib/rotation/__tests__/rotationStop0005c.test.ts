// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { createRotation } from '../rotationEngine';
import { buildFloorStopOrder, floorTriggerPrice, loadFloorStop, planFloorStop, saveFloorStop, stopMismatch } from '../rotationStop';

const rot = createRotation({ base: 'QQQ', leveraged: 'TQQQ', leg: 'leveraged', shares: 200, entryPrice: 80, baseAmount: 15000, now: new Date('2026-12-01T12:00:00Z') });
beforeEach(() => window.localStorage.clear());

describe('ROTATION-0005c floor stop', () => {
  it('puts the trigger at the stop floor % under what you paid and the limit 3% under that', () => {
    expect(floorTriggerPrice(rot)).toBe(52); // 35% floor on $80
    const r = planFloorStop(rot, 60, 200);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.plan).toMatchObject({ symbol: 'TQQQ', quantity: 200, trigger: 52, limit: 50.44, valueAtTrigger: 10400 });
    expect(r.plan.distancePct).toBeCloseTo(13.3, 1);
  });
  it('refuses when the price is already at or under the floor, the shares are short, or the position is on the 1x fund', () => {
    expect(planFloorStop(rot, 52, 200).ok).toBe(false);
    expect(planFloorStop(rot, 50, 200).ok).toBe(false);
    expect(planFloorStop(rot, 60, 150).ok).toBe(false);
    expect(planFloorStop(rot, 60, null).ok).toBe(false);
    expect(planFloorStop(rot, null, 200).ok).toBe(false);
    expect(planFloorStop({ ...rot, leg: 'base' }, 60, 200).ok).toBe(false);
  });
  it('builds a good-til-cancelled sell stop-limit', () => {
    const o = buildFloorStopOrder('TQQQ', 200, 52, 50.44);
    expect(o.ok).toBe(true);
    if (!o.ok) return;
    expect(o.order).toMatchObject({ 'time-in-force': 'GTC', 'order-type': 'Stop Limit', 'stop-trigger': '52.00', price: '50.44' });
    expect(o.order.legs[0]).toMatchObject({ symbol: 'TQQQ', quantity: 200, action: 'Sell to Close' });
    expect(buildFloorStopOrder('TQQQ', 1.5, 52, 50).ok).toBe(false);
    expect(buildFloorStopOrder('TQQQ', 200, 50, 52).ok).toBe(false);
  });
  it('keeps and reloads its record, and flags a stop that no longer matches the position', () => {
    saveFloorStop(rot.id, { stage: 'working', orderId: 'X1', symbol: 'TQQQ', quantity: 200, trigger: 52, limit: 50.44, placedAt: 1 });
    const s = loadFloorStop(rot.id)!;
    expect(s.orderId).toBe('X1');
    expect(stopMismatch(rot, s)).toBeNull();
    expect(stopMismatch({ ...rot, shares: 100 }, s)).toMatch(/100/);
    expect(stopMismatch({ ...rot, stopFloorPct: 40 }, s)).toMatch(/48\.00/);
    saveFloorStop(rot.id, null);
    expect(loadFloorStop(rot.id)).toBeNull();
  });
});
