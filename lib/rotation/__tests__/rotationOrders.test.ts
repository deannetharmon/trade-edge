import { describe, expect, it } from 'vitest';
import { createRotation, applyRotation, type Rotation } from '../rotationEngine';
import { evaluateRotationVerdict } from '../rotationVerdict';
import { buildRotationStockOrder, buyQuantityFromProceeds, isRegularMarketHours, limitThroughMarket, parseOrderStatus, planRotationOrders, priceDrifted } from '../rotationOrders';

const NOW = new Date('2026-12-01T12:00:00Z');
const tqqq = (): Rotation => createRotation({ base: 'QQQ', leveraged: 'TQQQ', leg: 'leveraged', shares: 200, entryPrice: 78.75, baseAmount: 15750, now: NOW });
const stopPrices = { base: 640, leveraged: 50 }; // 200 x 50 = $10,000, 36% under what was paid: the hard floor
const stop = () => evaluateRotationVerdict(tqqq(), stopPrices, null);

describe('limits and order bodies', () => {
  it('sells a little under the price and buys a little over, to the cent', () => {
    expect(limitThroughMarket('sell', 50)).toBe(49.85);
    expect(limitThroughMarket('buy', 640)).toBe(641.92);
  });
  it('builds a Day limit equity order, Sell to Close or Buy to Open', () => {
    expect(buildRotationStockOrder('sell', 'TQQQ', 200, 49.85)).toEqual({ ok: true, order: { 'time-in-force': 'Day', 'order-type': 'Limit', price: '49.85', legs: [{ symbol: 'TQQQ', quantity: 200, action: 'Sell to Close', 'order-leg-type': 'Equity' }] } });
    const buy = buildRotationStockOrder('buy', 'QQQ', 15, 641.92);
    expect(buy.ok && buy.order.legs[0].action).toBe('Buy to Open');
  });
  it('refuses bad symbols, fractional or zero shares, and bad prices', () => {
    expect(buildRotationStockOrder('sell', 'tqqq', 1, 5).ok).toBe(false);
    expect(buildRotationStockOrder('sell', 'TQQQ', 1.5, 5).ok).toBe(false);
    expect(buildRotationStockOrder('sell', 'TQQQ', 0, 5).ok).toBe(false);
    expect(buildRotationStockOrder('buy', 'QQQ', 1, NaN).ok).toBe(false);
  });
});

describe('the plan', () => {
  it('a stop plans to sell every share and buy the 1x with the proceeds, flagging the loss', () => {
    const r = planRotationOrders(tqqq(), stop(), stopPrices, 200, 1);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.plan.sell).toMatchObject({ symbol: 'TQQQ', quantity: 200, limit: 49.85 });
    expect(r.plan.buy).toMatchObject({ symbol: 'QQQ', limit: 641.92, quantityEstimate: 15 });
    expect(r.plan).toMatchObject({ keepCash: 0, realizedLoss: 5750, lossLock: true });
  });
  it('a rally plans to keep the cash above the base out of the buy', () => {
    const rot = createRotation({ base: 'SOXX', leveraged: 'SOXL', leg: 'leveraged', shares: 5000, entryPrice: 20, now: NOW });
    const v = evaluateRotationVerdict(rot, { base: 220, leveraged: 26 }, null); // $130K, rally met, $30,010 cash
    const r = planRotationOrders(rot, v, { base: 220, leveraged: 26 }, 5000, 1);
    expect(r.ok && r.plan.keepCash).toBe(v.advice.cashOut);
    expect(r.ok && r.plan.buy.symbol).toBe('SOXX');
  });
  it('going back to the leveraged fund sells the 1x and buys the leveraged fund', () => {
    const back = applyRotation(createRotation({ base: 'SOXX', leveraged: 'SOXL', leg: 'leveraged', shares: 5000, entryPrice: 20, now: NOW }), { soldPrice: 26, boughtPrice: 220, boughtShares: 454.5, now: NOW });
    const v = evaluateRotationVerdict({ ...back, shares: 454, legEntryPrice: 220 }, { base: 180, leveraged: 18 }, { asOf: 'x', baseClose: 180, baseSma200: 170, baseAboveSma200: true, baseBelowSmaStreak: 0, baseRsi: { daily: 40, weekly: 40, monthly: 40 }, baseVolPct: 30, levVolPct: 90, decay: null, expectedDragPctPerYear: 20 });
    expect(v.kind).toBe('ROTATE_NOW');
    const r = planRotationOrders({ ...back, shares: 454, legEntryPrice: 220 }, v, { base: 180, leveraged: 18 }, 454, 1);
    expect(r.ok && r.plan.sell.symbol).toBe('SOXX');
    expect(r.ok && r.plan.buy.symbol).toBe('SOXL');
  });
  it('refuses unless the verdict is Rotate now', () => {
    const hold = evaluateRotationVerdict(tqqq(), { base: 700, leveraged: 80 }, null);
    expect(planRotationOrders(tqqq(), hold, { base: 700, leveraged: 80 }, 200).ok).toBe(false);
  });
  it('refuses when the account cannot be read or has fewer free shares than the rotation tracks', () => {
    expect(planRotationOrders(tqqq(), stop(), stopPrices, null)).toMatchObject({ ok: false });
    const r = planRotationOrders(tqqq(), stop(), stopPrices, 100);
    expect(r.ok).toBe(false);
    expect(!r.ok && r.reason).toContain('covered calls');
  });
  it('refuses without prices', () => {
    expect(planRotationOrders(tqqq(), stop(), { base: null, leveraged: 50 }, 200).ok).toBe(false);
  });
});

describe('sizing, drift, hours, status', () => {
  it('sizes the buy from real proceeds, never more than the cash pays for', () => {
    expect(buyQuantityFromProceeds(9980, 0, 641.92)).toBe(15);
    expect(buyQuantityFromProceeds(9980, 1000, 641.92)).toBe(13);
    expect(buyQuantityFromProceeds(0, 0, 641.92)).toBe(0);
    expect(buyQuantityFromProceeds(100, 500, 10)).toBe(0);
  });
  it('drift: more than 1% moved, or no price, counts as moved', () => {
    expect(priceDrifted(100, 100.9)).toBe(false);
    expect(priceDrifted(100, 101.1)).toBe(true);
    expect(priceDrifted(100, null)).toBe(true);
  });
  it('regular hours are 9:30 to 16:00 New York on weekdays', () => {
    expect(isRegularMarketHours(Date.parse('2026-12-02T15:00:00Z'))).toBe(true); // 10:00 NY, Wednesday
    expect(isRegularMarketHours(Date.parse('2026-12-02T14:29:00Z'))).toBe(false); // 9:29
    expect(isRegularMarketHours(Date.parse('2026-12-02T21:00:00Z'))).toBe(false); // 16:00
    expect(isRegularMarketHours(Date.parse('2026-12-05T16:00:00Z'))).toBe(false); // Saturday
  });
  it('reads fills and never calls an unclear status filled', () => {
    expect(parseOrderStatus({ data: { status: 'Filled', legs: [{ fills: [{ quantity: 100, 'fill-price': '50' }, { quantity: 100, 'fill-price': '49.8' }] }] } })).toEqual({ state: 'filled', rawStatus: 'Filled', filledQuantity: 200, avgFillPrice: 49.9 });
    expect(parseOrderStatus({ data: { order: { status: 'Live', legs: [] } } }).state).toBe('working');
    expect(parseOrderStatus({ data: { status: 'Rejected' } }).state).toBe('rejected');
    expect(parseOrderStatus({ data: { status: 'Expired' } }).state).toBe('cancelled');
    expect(parseOrderStatus({ data: { status: 'Something New' } }).state).toBe('unknown');
    expect(parseOrderStatus(null).state).toBe('unknown');
    expect(parseOrderStatus({ data: { status: 'Filled', legs: [{ fills: [{ quantity: 'x' }] }] } })).toMatchObject({ filledQuantity: 0, avgFillPrice: null });
  });
});
