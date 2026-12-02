// lib/rotation/rotationStop.ts
//
// ROTATION-0005c -- the hard floor as a standing order at the broker. Pure: the floor price, the plan, the order body, and the record kept in
// this browser. Nothing here talks to the broker (rotationBroker.ts does) and nothing is sent without the trader pressing each step.
//
// A stop-limit, not a plain stop: when the price touches the trigger the broker puts in a SELL LIMIT a few percent under it, so a sudden
// drop cannot sell at any price at all. The cost is that in a fast gap the limit may not fill. The panel says both, plainly.

import { ROTATION_GUARDRAIL_DEFAULTS } from './rotationEngine';
import type { Rotation } from './rotationEngine';

/** How far under the trigger the limit sits, in %. A 3x fund can move this much in minutes, so it is wider than the 0.3% used for normal orders. */
export const ROTATION_STOP_LIMIT_BELOW_PCT = 3;

export interface RotationStopOrder {
  'time-in-force': 'GTC';
  'order-type': 'Stop Limit';
  'stop-trigger': string;
  price: string;
  legs: [{ symbol: string; quantity: number; action: 'Sell to Close'; 'order-leg-type': 'Equity' }];
}

export interface FloorStopPlan { symbol: string; quantity: number; trigger: number; limit: number; refPrice: number; distancePct: number; valueAtTrigger: number }
export type FloorStopResult = { ok: true; plan: FloorStopPlan } | { ok: false; reason: string };

const cents = (n: number) => Math.round(n * 100) / 100;

/** The per-share price of the hard floor: the stop floor % under what you paid, to the cent. */
export function floorTriggerPrice(rot: Rotation): number {
  const floor = rot.stopFloorPct ?? ROTATION_GUARDRAIL_DEFAULTS.stopFloorPct;
  return cents(rot.legEntryPrice * (1 - floor / 100));
}

export function planFloorStop(rot: Rotation, price: number | null, sellable: number | null): FloorStopResult {
  if (rot.leg !== 'leveraged') return { ok: false, reason: `A floor stop protects the leveraged fund. You hold ${rot.base}, which the floor does not cover.` };
  if (!(price && price > 0)) return { ok: false, reason: `No usable price for ${rot.leveraged} yet.` };
  const trigger = floorTriggerPrice(rot);
  if (!(trigger > 0)) return { ok: false, reason: 'The floor price works out to nothing. Check the stop floor % in the rules.' };
  if (price <= trigger) return { ok: false, reason: `${rot.leveraged} is at ${price.toFixed(2)}, at or under your floor of ${trigger.toFixed(2)}. A stop under the market would fire at once. Your rule says sell: use the choices above.` };
  if (!Number.isInteger(rot.shares) || rot.shares < 1) return { ok: false, reason: 'A stop order needs a whole number of shares.' };
  if (sellable == null) return { ok: false, reason: `Could not confirm how many ${rot.leveraged} shares your account has free to sell. Nothing was prepared.` };
  if (sellable < rot.shares) return { ok: false, reason: `Your account has ${sellable} ${rot.leveraged} shares free to sell, but this rotation tracks ${rot.shares}. Shares tied up in covered calls cannot carry a stop. Fix the difference first.` };
  const limit = Math.max(0.01, Math.floor(trigger * (1 - ROTATION_STOP_LIMIT_BELOW_PCT / 100) * 100) / 100);
  return { ok: true, plan: { symbol: rot.leveraged, quantity: rot.shares, trigger, limit, refPrice: price, distancePct: Math.round(((price - trigger) / price) * 1000) / 10, valueAtTrigger: cents(rot.shares * trigger) } };
}

export function buildFloorStopOrder(symbol: string, quantity: number, trigger: number, limit: number): { ok: true; order: RotationStopOrder } | { ok: false; reason: string } {
  if (!/^[A-Z.]{1,8}$/.test(symbol)) return { ok: false, reason: 'A valid symbol is required.' };
  if (!Number.isInteger(quantity) || quantity <= 0) return { ok: false, reason: 'Quantity must be a positive whole number of shares.' };
  if (!(Number.isFinite(trigger) && trigger > 0) || !(Number.isFinite(limit) && limit > 0) || limit > trigger) return { ok: false, reason: 'The stop needs a trigger above its limit price.' };
  return { ok: true, order: { 'time-in-force': 'GTC', 'order-type': 'Stop Limit', 'stop-trigger': trigger.toFixed(2), price: limit.toFixed(2), legs: [{ symbol, quantity, action: 'Sell to Close', 'order-leg-type': 'Equity' }] } };
}

/** The record this browser keeps of a placed stop. Saved BEFORE the broker is called, so a reload can never lead to placing it twice. */
export interface StoredFloorStop {
  stage: 'sending' | 'working' | 'filled';
  orderId?: string; symbol: string; quantity: number; trigger: number; limit: number; placedAt: number;
  fill?: { qty: number; avg: number };
}
const KEY = (id: string) => `te-rotation-stop:${id}`;
export function loadFloorStop(id: string): StoredFloorStop | null {
  try {
    const raw = typeof window === 'undefined' ? null : window.localStorage.getItem(KEY(id));
    if (!raw) return null;
    const v = JSON.parse(raw);
    return v && ['sending', 'working', 'filled'].includes(v.stage) && typeof v.quantity === 'number' && typeof v.trigger === 'number' ? (v as StoredFloorStop) : null;
  } catch { return null; }
}
export function saveFloorStop(id: string, v: StoredFloorStop | null): void {
  try { if (typeof window === 'undefined') return; if (v) window.localStorage.setItem(KEY(id), JSON.stringify(v)); else window.localStorage.removeItem(KEY(id)); } catch { /* storage unavailable: the broker still has the order */ }
}

/** Why a saved stop no longer matches the position (shares or floor changed since it was placed), or null when it still does. */
export function stopMismatch(rot: Rotation, s: StoredFloorStop): string | null {
  if (s.quantity !== rot.shares) return `The stop covers ${s.quantity} shares but this rotation now tracks ${rot.shares}.`;
  if (Math.abs(s.trigger - floorTriggerPrice(rot)) > 0.005) return `The stop triggers at ${s.trigger.toFixed(2)} but your floor is now ${floorTriggerPrice(rot).toFixed(2)}.`;
  return null;
}
