// lib/rotation/rotationOrders.ts
//
// ROTATION-0005a -- the orders behind a rotation: sell one fund, then buy the other. Pure: builders, the plan, and the checks that
// must pass before anything is sent. Nothing here talks to the broker (rotationBroker.ts does), and nothing runs without the
// trader pressing each step. Limits sit slightly through the market so the order fills; a limit never lets a spike fill at any price.

import { currentSymbol, type Rotation } from './rotationEngine';
import type { RotationVerdict } from './rotationVerdict';

/** How far through the market the limit sits (sell below, buy above), in %. */
export const ROTATION_LIMIT_THROUGH_PCT = 0.3;
/** If the price has moved more than this since the preview, the preview is stale and must be redone. */
export const ROTATION_MAX_DRIFT_PCT = 1;

export type RotationOrderSide = 'sell' | 'buy';

export interface RotationStockOrder {
  'time-in-force': 'Day';
  'order-type': 'Limit';
  price: string;
  legs: [{ symbol: string; quantity: number; action: 'Sell to Close' | 'Buy to Open'; 'order-leg-type': 'Equity' }];
}

const cents = (n: number) => Math.round(n * 100) / 100;

/** The limit price for a side: sells go a little under the price, buys a little over, to the cent. */
export function limitThroughMarket(side: RotationOrderSide, price: number): number {
  const f = ROTATION_LIMIT_THROUGH_PCT / 100;
  return side === 'sell' ? Math.max(0.01, Math.floor(price * (1 - f) * 100) / 100) : Math.ceil(price * (1 + f) * 100) / 100;
}

export function buildRotationStockOrder(side: RotationOrderSide, symbol: string, quantity: number, limitPrice: number): { ok: true; order: RotationStockOrder } | { ok: false; reason: string } {
  if (!/^[A-Z.]{1,8}$/.test(symbol)) return { ok: false, reason: 'A valid symbol is required.' };
  if (!Number.isInteger(quantity) || quantity <= 0) return { ok: false, reason: 'Quantity must be a positive whole number of shares.' };
  if (!Number.isFinite(limitPrice) || limitPrice <= 0) return { ok: false, reason: 'Limit price must be a positive number.' };
  return { ok: true, order: { 'time-in-force': 'Day', 'order-type': 'Limit', price: limitPrice.toFixed(2), legs: [{ symbol, quantity, action: side === 'sell' ? 'Sell to Close' : 'Buy to Open', 'order-leg-type': 'Equity' }] } };
}

export interface RotationOrderPlan {
  sell: { symbol: string; quantity: number; refPrice: number; limit: number };
  buy: { symbol: string; refPrice: number; limit: number; quantityEstimate: number };
  /** Cash that stays out of the new position (the cash taken out of a rally or stop). Taken from the plan, never recomputed. */
  keepCash: number;
  proceedsEstimate: number;
  realizedLoss: number;
  lossLock: boolean;
  preparedAt: number;
}

export type RotationPlanResult = { ok: true; plan: RotationOrderPlan } | { ok: false; reason: string };

/** Only a ROTATE NOW verdict produces a plan. `sellable` is the shares the account really has free to sell (not tied up in covered calls). */
export function planRotationOrders(rot: Rotation, verdict: RotationVerdict, prices: { base: number | null; leveraged: number | null }, sellable: number | null, now: number = Date.now()): RotationPlanResult {
  if (verdict.kind !== 'ROTATE_NOW') return { ok: false, reason: 'The rule does not say rotate right now, so no orders can be prepared.' };
  const toBase = rot.leg === 'leveraged';
  const sellSymbol = currentSymbol(rot);
  const buySymbol = toBase ? rot.base : rot.leveraged;
  const sellPrice = toBase ? prices.leveraged : prices.base;
  const buyPrice = toBase ? prices.base : prices.leveraged;
  if (!(sellPrice && sellPrice > 0) || !(buyPrice && buyPrice > 0)) return { ok: false, reason: `No usable price for ${sellSymbol} or ${buySymbol} yet.` };
  if (sellable == null) return { ok: false, reason: `Could not confirm how many ${sellSymbol} shares your account has free to sell. Nothing was prepared.` };
  if (sellable < rot.shares) return { ok: false, reason: `Your account has ${sellable} ${sellSymbol} shares free to sell, but this rotation tracks ${rot.shares}. Shares tied up in covered calls cannot be sold. Fix the difference first.` };
  const sellLimit = limitThroughMarket('sell', sellPrice);
  const buyLimit = limitThroughMarket('buy', buyPrice);
  const proceedsEstimate = cents(rot.shares * sellLimit);
  const keepCash = toBase ? (verdict.advice.cashOut ?? 0) : 0;
  const quantityEstimate = Math.max(0, Math.floor((proceedsEstimate - keepCash) / buyLimit));
  if (quantityEstimate <= 0) return { ok: false, reason: `The sale would not buy even one ${buySymbol} share.` };
  return { ok: true, plan: { sell: { symbol: sellSymbol, quantity: rot.shares, refPrice: sellPrice, limit: sellLimit }, buy: { symbol: buySymbol, refPrice: buyPrice, limit: buyLimit, quantityEstimate }, keepCash, proceedsEstimate, realizedLoss: verdict.realizedLoss, lossLock: verdict.lossLock, preparedAt: now } };
}

/** Whole shares to buy from what the sale really brought in. Never more than that cash can pay for at the buy limit. */
export function buyQuantityFromProceeds(proceeds: number, keepCash: number, buyLimit: number): number {
  if (!(proceeds > 0) || !(buyLimit > 0)) return 0;
  return Math.max(0, Math.floor((proceeds - keepCash) / buyLimit));
}

/** True when the live price has moved more than the allowed % from the preview price. A missing price counts as moved. */
export function priceDrifted(previewPrice: number, livePrice: number | null, maxPct: number = ROTATION_MAX_DRIFT_PCT): boolean {
  if (!(livePrice && livePrice > 0) || !(previewPrice > 0)) return true;
  return Math.abs(livePrice / previewPrice - 1) * 100 > maxPct;
}

const NY = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false });
/** Regular US stock hours, Monday to Friday 9:30 to 16:00 New York. Market holidays are not known here: the broker's dry run refuses those. */
export function isRegularMarketHours(nowMs: number): boolean {
  const parts = Object.fromEntries(NY.formatToParts(new Date(nowMs)).map(p => [p.type, p.value]));
  if (parts.weekday === 'Sat' || parts.weekday === 'Sun') return false;
  const minutes = (Number(parts.hour) % 24) * 60 + Number(parts.minute);
  return minutes >= 9 * 60 + 30 && minutes < 16 * 60;
}

export type OrderState = 'filled' | 'working' | 'rejected' | 'cancelled' | 'unknown';
export interface ParsedOrderStatus { state: OrderState; rawStatus: string; filledQuantity: number; avgFillPrice: number | null }

/** Reads a broker order response without trusting its shape. Anything unclear is 'unknown', never 'filled'. */
export function parseOrderStatus(body: any): ParsedOrderStatus {
  const data = body?.data?.order ?? body?.data ?? {};
  const rawStatus = typeof data.status === 'string' ? data.status : '';
  let qty = 0; let notional = 0;
  for (const leg of Array.isArray(data.legs) ? data.legs : []) {
    for (const f of Array.isArray(leg?.fills) ? leg.fills : []) {
      const q = Number(f?.quantity); const p = Number(f?.['fill-price']);
      if (Number.isFinite(q) && q > 0 && Number.isFinite(p) && p > 0) { qty += q; notional += q * p; }
    }
  }
  const status = rawStatus.toLowerCase();
  const state: OrderState = status === 'filled' ? 'filled'
    : status === 'rejected' ? 'rejected'
    : status === 'cancelled' || status === 'canceled' || status === 'expired' ? 'cancelled'
    : ['received', 'routed', 'in flight', 'live', 'contingent', 'cancel requested', 'replace requested', 'partially removed'].includes(status) ? 'working'
    : 'unknown';
  return { state, rawStatus, filledQuantity: qty, avgFillPrice: qty > 0 ? Math.round((notional / qty) * 10000) / 10000 : null };
}
