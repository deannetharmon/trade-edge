// lib/rotation/rotationCandidates.ts
//
// ROTATION-0002 -- finds the rotations you could run from what you already hold, and checks tracked rotations against the account.
// Pure: it reads raw broker positions. A leveraged fund you hold becomes a "leveraged leg" candidate; a 1x stock or fund that has a
// leveraged partner becomes a "1x leg" candidate. Inverse funds are never candidates.

import { normalizeEquityHoldings, type RawPositionLike } from '@/lib/scans/covered-call-capacity';
import { leveragedProduct, longLeveragedFor } from '@/lib/leveragedProductMap';
import { currentSymbol, ROTATION_DEFAULTS, type Rotation, type RotationLeg } from './rotationEngine';

export interface RotationCandidate {
  key: string;
  base: string;
  leveraged: string;
  leg: RotationLeg;
  /** The symbol you actually hold. */
  heldSymbol: string;
  shares: number;
  /** Average cost per share from the broker; null when any lot is missing a cost. */
  avgCost: number | null;
  /** Shares tied up by short calls (100 per contract). Rotating them would leave the calls uncovered. */
  coveredShares: number;
}

const CALL_OCC = /\d{6}C\d{8}\s*$/;

/** Shares of each symbol covered by short calls, 100 per contract. */
export function coveredSharesBySymbol(raw: ReadonlyArray<Record<string, any>>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const p of raw) {
    if (p['instrument-type'] !== 'Equity Option' || p['quantity-direction'] !== 'Short') continue;
    if (!CALL_OCC.test(String(p.symbol ?? ''))) continue;
    const under = String(p['underlying-symbol'] ?? '').trim().toUpperCase();
    const qty = Number(p.quantity ?? 0);
    if (!under || !(qty > 0)) continue;
    out[under] = (out[under] ?? 0) + qty * 100;
  }
  return out;
}

export function findRotationCandidates(raw: ReadonlyArray<Record<string, any>>, tracked: ReadonlyArray<Pick<Rotation, 'base' | 'leveraged'>>): RotationCandidate[] {
  const holdings = normalizeEquityHoldings(raw as RawPositionLike[]);
  const covered = coveredSharesBySymbol(raw);
  const out: RotationCandidate[] = [];
  for (const [rawSymbol, h] of Object.entries(holdings)) {
    const symbol = rawSymbol.trim().toUpperCase();
    if (!(h.sharesOwned > 0)) continue;
    const product = leveragedProduct(symbol);
    let base: string | null = null; let leveraged: string | null = null; let leg: RotationLeg = 'base';
    if (product) {
      if (product.multiple <= 1 || !product.base) continue; // inverse or volatility products are not rotation legs
      base = product.base; leveraged = symbol; leg = 'leveraged';
    } else {
      const partner = longLeveragedFor(symbol);
      if (!partner) continue;
      base = symbol; leveraged = partner.symbol; leg = 'base';
    }
    if (tracked.some(t => t.base === base && t.leveraged === leveraged)) continue;
    out.push({
      key: `${base}-${leveraged}-${leg}`, base, leveraged, leg, heldSymbol: symbol, shares: h.sharesOwned,
      avgCost: h.costBasisComplete ? h.costBasis : null, coveredShares: Math.min(covered[symbol] ?? 0, h.sharesOwned),
    });
  }
  // Leveraged funds first (they are the ones a rally rule can act on), then by dollars held.
  return out.sort((a, b) => (a.leg === b.leg ? 0 : a.leg === 'leveraged' ? -1 : 1) || (b.shares * (b.avgCost ?? 0)) - (a.shares * (a.avgCost ?? 0)));
}

/** Rotation settings from a holding: keep what the position cost you in play; everything above it is cash. */
export function rotationInputFromCandidate(c: RotationCandidate) {
  const cost = c.avgCost ?? 0;
  return {
    base: c.base, leveraged: c.leveraged, leg: c.leg, shares: c.shares, entryPrice: cost,
    baseAmount: Math.max(1, Math.round(c.shares * cost)), rallyPct: ROTATION_DEFAULTS.rallyPct, dipPct: ROTATION_DEFAULTS.dipPct,
  };
}

export interface HeldPosition { shares: number; avgCost: number | null }

export function heldBySymbol(raw: ReadonlyArray<Record<string, any>>): Record<string, HeldPosition> {
  const out: Record<string, HeldPosition> = {};
  for (const [s, h] of Object.entries(normalizeEquityHoldings(raw as RawPositionLike[]))) out[s.trim().toUpperCase()] = { shares: h.sharesOwned, avgCost: h.costBasisComplete ? h.costBasis : null };
  return out;
}

export type RotationSync =
  | { status: 'match' }
  | { status: 'rotated'; message: string; shares: number; price: number | null }
  | { status: 'differs' | 'not-held'; message: string };

/** Compares a tracked rotation with the account. Never changes anything; it only says what it sees. */
export function reconcileWithAccount(rot: Rotation, held: Record<string, HeldPosition>): RotationSync {
  const mine = currentSymbol(rot);
  const other = rot.leg === 'leveraged' ? rot.base : rot.leveraged;
  const hasMine = held[mine]?.shares ?? 0;
  const hasOther = held[other]?.shares ?? 0;
  if (hasMine > 0 && Math.abs(hasMine - rot.shares) <= Math.max(1, rot.shares * 0.005)) return { status: 'match' };
  if (hasMine <= 0 && hasOther > 0) {
    return { status: 'rotated', message: `Your account now holds ${hasOther.toLocaleString('en-US')} ${other} and no ${mine}. It looks like you already rotated.`, shares: hasOther, price: held[other].avgCost };
  }
  if (hasMine > 0) return { status: 'differs', message: `This tracks ${rot.shares.toLocaleString('en-US')} ${mine}, but your account holds ${hasMine.toLocaleString('en-US')}.` };
  return { status: 'not-held', message: `Your account holds neither ${rot.base} nor ${rot.leveraged}.` };
}
