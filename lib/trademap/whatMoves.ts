// lib/trademap/whatMoves.ts
//
// OPTMAP-0001 S4b: "What moves my P/L". The Greeks restated as dollar outcomes: reprice the WHOLE position with the
// grid's own model (positionAt) for a stock move up, a stock move down, one more IV point, and one more day, and
// report the change in P/L against the scenario itself. Repricing (not a delta/gamma approximation) keeps the rows
// exact and shows the cap on a short call as a real asymmetry. Pure; a row is null when it cannot be priced (never a
// guess): no valid down price, a day past expiration, or any leg that cannot be valued.

import { positionAt, type PricingParams } from './gridModel';
import { isoToUtcMs, utcMsToIso } from './pricing';
import { expirationsOf, type TradeLeg } from './strategyLegs';

export interface MoveRow {
  key: 'stockUp' | 'stockDown' | 'iv' | 'day';
  /** Short label, three words or fewer. */
  label: string;
  /** Change in P/L in dollars versus the scenario; null when it cannot be priced. */
  change: number | null;
}

export type WhatMoves = MoveRow[];

const STEPS = [1, 2, 5, 10, 20, 50, 100];
const MS_PER_DAY = 86_400_000;

/** Whole-dollar stock step near 1.5% of the price ($10 near $730, $1 near $47), so the move is meaningful at any price. */
export function stockStep(price: number): number {
  const target = price * 0.015;
  let best = STEPS[0];
  for (const s of STEPS) if (Math.abs(s - target) < Math.abs(best - target)) best = s;
  return best;
}

export function whatMoves(legs: TradeLeg[], price: number, dateIso: string, params: PricingParams): WhatMoves | null {
  const base = positionAt(legs, price, dateIso, params);
  if (!base || !(price > 0)) return null;
  const step = stockStep(price);
  const diff = (c: { pl: number } | null): number | null => (c ? c.pl - base.pl : null);

  const up = diff(positionAt(legs, price + step, dateIso, params));
  const down = price - step > 0 ? diff(positionAt(legs, price - step, dateIso, params)) : null;

  // +1 IV point on every option leg as the grid sees it (leg IV x multiplier), so divide the point by the multiplier.
  const bumped = legs.map((l) => (l.right === 'S' ? l : { ...l, iv: l.iv + 0.01 / params.ivMultiplier }));
  const iv = diff(positionAt(bumped, price, dateIso, params));

  const ms = isoToUtcMs(dateIso);
  const next = ms == null ? null : utcMsToIso(ms + MS_PER_DAY);
  const earliest = expirationsOf(legs)[0];
  const day = next && earliest && next <= earliest ? diff(positionAt(legs, price, next, params)) : null;

  return [
    { key: 'stockUp', label: `Stock +$${step}`, change: up },
    { key: 'stockDown', label: `Stock -$${step}`, change: down },
    { key: 'iv', label: 'IV +1 pt', change: iv },
    { key: 'day', label: '1 day later', change: day },
  ];
}
