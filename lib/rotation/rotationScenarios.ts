// lib/rotation/rotationScenarios.ts
//
// ROTATION-0004c -- "what does each choice cost me": hold the leveraged fund, rotate all of it to the 1x fund, or rotate half.
// Pure arithmetic on today's prices. These are ESTIMATES: the leveraged fund is taken as exactly the multiple times the 1x move,
// which ignores the daily-reset decay along the way (so real recovery takes a little more). Not a forecast, not advice.

import { ROTATION_GUARDRAIL_DEFAULTS, type Rotation, type RotationPrices } from './rotationEngine';
import { leveragedProduct } from '@/lib/leveragedProductMap';

export const SCENARIO_MOVES_PCT = [-10, -5, 5, 10] as const;

export interface ScenarioRow { movePct: number; holdValue: number; rotateValue: number }

export interface HoldVsRotate {
  multiple: number;
  value: number;
  paid: number;
  /** % under what you paid (positive = down). Negative when you are ahead. */
  lossPct: number;
  /** Leveraged price at which the hard floor says exit, and how far below today that is (%). */
  floorPrice: number;
  floorDistancePct: number;
  /** How far the 1x fund must rise to get you back to what you paid, holding the leveraged fund vs the 1x fund. */
  needBasePctHold: number;
  needBasePctRotate: number;
  rows: ScenarioRow[];
  half: { sellShares: number; buyShares: number; keepShares: number };
}

const r2 = (n: number) => Math.round(n * 100) / 100;

/** Only for a leveraged position with a price and a known multiple. Null otherwise. */
export function buildHoldVsRotate(rot: Rotation, prices: RotationPrices): HoldVsRotate | null {
  if (rot.leg !== 'leveraged') return null;
  const price = prices.leveraged;
  const multiple = leveragedProduct(rot.leveraged)?.multiple ?? 0;
  if (!(price && price > 0) || !(rot.shares > 0) || !(multiple > 1)) return null;
  const value = r2(rot.shares * price);
  const paid = r2(rot.shares * rot.legEntryPrice);
  const floor = rot.stopFloorPct ?? ROTATION_GUARDRAIL_DEFAULTS.stopFloorPct;
  const floorPrice = r2(rot.legEntryPrice * (1 - floor / 100));
  const gap = paid / value - 1; // the move the held position needs to be back at what you paid
  const baseShares = (v: number) => (prices.base && prices.base > 0 ? Math.floor(v / prices.base) : 0);
  const sellHalf = Math.floor(rot.shares / 2);
  return {
    multiple, value, paid, lossPct: r2((1 - value / paid) * 100),
    floorPrice, floorDistancePct: r2((1 - floorPrice / price) * 100),
    needBasePctHold: r2((gap * 100) / multiple),
    needBasePctRotate: r2(gap * 100),
    rows: SCENARIO_MOVES_PCT.map(m => ({
      movePct: m,
      holdValue: Math.max(0, Math.round(value * (1 + (multiple * m) / 100))),
      rotateValue: Math.round(value * (1 + m / 100)),
    })),
    half: { sellShares: sellHalf, buyShares: baseShares(sellHalf * price), keepShares: rot.shares - sellHalf },
  };
}
