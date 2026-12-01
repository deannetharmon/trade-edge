// lib/scans/ccPickRule.ts

// CC-FLOOR-0001 slice A -- the ONE covered-call pick-eligibility rule. Pure; no I/O.
//
// Replaces the hard "never below cost" strike floor (CC-PMCC-GUIDANCE-0001 R1). Cost basis is sunk; the question is how
// likely the call is to be assigned. A call is a pick only when ALL hold:
//   1. The stock price and a verified cost basis are known (fail closed; without a basis there is no loss figure to show).
//   2. The strike is at or above the stock price (no in-the-money calls).
//   3. The delta is present (a missing delta is never a pick).
//   4. If the strike is below cost: the delta is at or under the "called away" ceiling (default: none, 1).
// The scan, the strike grid, Show all calls, Trade Lookup and the Recovery panel all decide through this function, so
// no screen can disagree with another about the same call.

// Dean 2026-12-01: no ceiling by default. A below-cost call is tagged and graded, never refused for being likely to be called
// (CC-VERDICT-MODEL-0001). 1 = no call can exceed it. A user may still set a ceiling inside the range below.
export const CC_BELOW_COST_MAX_DELTA_DEFAULT = 1;
/** The setting is clamped to this range so a bad stored value can neither disable the rule nor block everything. */
export const CC_BELOW_COST_MAX_DELTA_RANGE = { min: 0.05, max: 0.5 } as const;

/** The stored setting as a usable ceiling: finite and inside the range, else the default. */
export function normalizeBelowCostMaxDelta(v: unknown): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) return CC_BELOW_COST_MAX_DELTA_DEFAULT;
  if (v < CC_BELOW_COST_MAX_DELTA_RANGE.min || v > CC_BELOW_COST_MAX_DELTA_RANGE.max) return CC_BELOW_COST_MAX_DELTA_DEFAULT;
  return v;
}

export type CcPickBlock = 'NO_STOCK_PRICE' | 'NO_COST_BASIS' | 'IN_THE_MONEY' | 'NO_DELTA' | 'TOO_LIKELY_CALLED';

export interface CcPickRuleInput {
  strike: number;
  /** Absolute or signed; null/NaN = unknown. */
  delta: number | null | undefined;
  stockPrice: number | null | undefined;
  /** The cost the strike is judged against (highest lot when known, else the verified basis); null = unknown. */
  costBasis: number | null | undefined;
  /** The "called away" ceiling for below-cost strikes; null/undefined = the default. */
  belowCostMaxDelta?: number | null;
}

export interface CcPickRuleResult {
  /** True when the rule lets this call be a pick. */
  ok: boolean;
  /** The first rule that blocked the call, else null. */
  block: CcPickBlock | null;
  /** The strike sits under the cost. A tag, never a block on its own. Null when the cost is unknown. */
  belowCost: boolean | null;
  /** The ceiling that was applied. */
  ceiling: number;
}

function isPositive(n: number | null | undefined): n is number {
  return typeof n === 'number' && Number.isFinite(n) && n > 0;
}

/** True when the strike is under the cost. Null when the cost is unknown (never guessed). */
export function isBelowCost(strike: number, costBasis: number | null | undefined): boolean | null {
  return isPositive(costBasis) && Number.isFinite(strike) ? strike < costBasis : null;
}

export function evaluateCcPickRule(i: CcPickRuleInput): CcPickRuleResult {
  const ceiling = normalizeBelowCostMaxDelta(i.belowCostMaxDelta);
  const belowCost = isBelowCost(i.strike, i.costBasis);
  const done = (block: CcPickBlock | null): CcPickRuleResult => ({ ok: block === null, block, belowCost, ceiling });
  if (!isPositive(i.stockPrice)) return done('NO_STOCK_PRICE');
  if (!isPositive(i.costBasis)) return done('NO_COST_BASIS');
  if (!Number.isFinite(i.strike) || i.strike < i.stockPrice) return done('IN_THE_MONEY');
  if (typeof i.delta !== 'number' || !Number.isFinite(i.delta)) return done('NO_DELTA');
  // 1e-9: a delta exactly at the ceiling is a pick, whatever the float noise.
  if (belowCost && Math.abs(i.delta) > ceiling + 1e-9) return done('TOO_LIKELY_CALLED');
  return done(null);
}
