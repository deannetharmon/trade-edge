// lib/scans/ccAllCalls.ts

// CHAIN-ALL-0001 slice 1: the "Show all calls" list. Every call on one expiration, nothing hidden, each row tagged with the
// plain reasons it is not a pick. Open interest is a column, not a reason. Pure; the broker reads happen in CcAllCallsModal. A row is a pick only when it has no
// reasons; below-cost and in-the-money rows are never offered an order button (Dean, 2026-11-27).
//
// Reasons use the same rules as the scan: price gap (hybridSpread), minimum pay (ccEffectiveMinPay), POP = 1 - delta.

import type { ChainRow } from '@/lib/tradeLookup/lookupTypes';
import { DEFAULT_CC_RULES } from './constants';
import { CC_GAP_FLOOR_DOLLARS } from './covered-call-finder';
import { evaluateHybridSpread } from './hybridSpread';
import { ccEffectiveMinPay, ccPopPct, ccPriceGapPct } from './ccGuidance';
import { computeCcLotLoss, ccLotLossLine, type CcLot } from './ccLotLoss';
import { evaluateCcPickRule } from './ccPickRule';

// CC-FLOOR-0001: `reasons` holds only what BLOCKS a pick. Below your cost is a tag on the row (`belowCost`), not a block;
// a below-cost call blocks only as `too_likely_called` (delta over the called-away ceiling).
export type CcAllReason = 'in_the_money' | 'too_likely_called' | 'no_delta' | 'wide' | 'pays_under' | 'no_quote';

/** Price gap colour: green under 5% of the mid, yellow up to the allowed limit, red when it breaks the rule. Null with no quote. */
export type CcGapTone = 'green' | 'yellow' | 'red';
export function gapTone(row: Pick<CcAllRow, 'gapCents' | 'reasons' | 'bid' | 'ask'>): CcGapTone | null {
  if (row.gapCents === null || row.bid === null || row.ask === null) return null;
  if (row.reasons.includes('wide')) return 'red';
  const pct = ccPriceGapPct(row.bid, row.ask);
  return pct !== null && pct < 5 ? 'green' : 'yellow';
}

/** The tag chip for a call under your cost (not a reason). */
export const CC_BELOW_COST_TEXT = 'Below your cost';

export const CC_ALL_REASON_TEXT: Record<CcAllReason, string> = {
  too_likely_called: 'Too likely to be called',
  no_delta: 'No delta',
  in_the_money: 'Under the stock price',
  wide: 'Price gap too big',
  pays_under: 'Pays under',
  no_quote: 'No quote',
};

export interface CcAllRow {
  expiration: string;
  dte: number;
  strike: number;
  occSymbol: string;
  bid: number | null;
  ask: number | null;
  /** Mid per share, whole cents rounded down (same as the order dialog); null with no two-sided quote. */
  mid: number | null;
  /** Dollars collected for one contract at the mid; null with no quote. On a call under the stock price most of this is stock value, not premium. */
  collect: number | null;
  /** The real premium for one contract: collect minus what the call is worth just from the stock being above the strike. */
  timeValue: number | null;
  /** The delta as given, absolute; null when unknown. */
  delta: number | null;
  abovePricePct: number | null;
  /** Chance of keeping the shares, percent; null when the broker gave no delta. */
  popPct: number | null;
  gapCents: number | null;
  /** Open interest as given; shown as its own column, not a reason (Dean, 2026-11-27). */
  openInterest: number | null;
  /** What blocks a pick; empty = a pick. */
  reasons: CcAllReason[];
  /** CC-FLOOR-0001: the strike is under the cost. A tag, never a block on its own. False when the cost is unknown. */
  belowCost: boolean;
  isPick: boolean;
  /** The plain-words line for a below-cost row (CC-LOTS-0001), when the lots are proven. */
  lotLossLine: string | null;
  /** CC-VERDICT-0001: dollars made or lost if called, premium included, on the shares delivered first; null when the lots are not proven or the row is not below cost. */
  resultIfCalled: number | null;
}

export interface CcAllInput {
  rows: ReadonlyArray<ChainRow>;
  dte: number;
  stockPrice: number | null;
  /** The cost the strike is judged against (highest lot when known, else the basis); null = unknown. */
  floorBasis: number | null;
  lots: ReadonlyArray<CcLot> | null;
  /** The minimum-pay chip from the scan. */
  minPayChip: number;
  /** CC-FLOOR-0001: the called-away ceiling for below-cost strikes (setting ccBelowCostMaxDelta); unset = the default 0.25. */
  belowCostMaxDelta?: number | null;
}

const cents = (n: number) => Math.round(n * 100) / 100;

export function buildCcAllRows(i: CcAllInput): CcAllRow[] {
  const calls = i.rows.filter(r => r.right === 'C');
  const minPay = ccEffectiveMinPay(i.minPayChip);
  const out: CcAllRow[] = [];
  for (const r of calls) {
    const twoSided = r.bid !== null && r.ask !== null && r.bid > 0 && r.ask > 0 && r.ask >= r.bid;
    const mid = twoSided ? Math.floor((((r.bid as number) + (r.ask as number)) / 2) * 100 + 1e-9) / 100 : null;
    const collect = mid === null ? null : cents(mid * 100);
    const wide = twoSided && evaluateHybridSpread(r.bid as number, r.ask as number, { rejectPct: DEFAULT_CC_RULES.WIDTH_PCT_MAX, warnPct: 5, ceiling: DEFAULT_CC_RULES.WIDTH_CEILING, floorDollars: CC_GAP_FLOOR_DOLLARS }).reject;
    const reasons: CcAllReason[] = [];
    // One rule for every screen (ccPickRule). A missing stock price or cost cannot make a pick, but it is not a row reason here:
    // the screen already says so once (no cost basis), so only the strike and delta rules tag rows.
    const rule = evaluateCcPickRule({ strike: r.strike, delta: r.delta, stockPrice: i.stockPrice, costBasis: i.floorBasis, belowCostMaxDelta: i.belowCostMaxDelta });
    const belowCost = rule.belowCost === true;
    if (rule.block === 'IN_THE_MONEY') reasons.push('in_the_money');
    if (rule.block === 'NO_DELTA') reasons.push('no_delta'); // fail closed: a call with no delta is never a pick
    if (rule.block === 'TOO_LIKELY_CALLED') reasons.push('too_likely_called');
    if (!twoSided) reasons.push('no_quote');
    else if (wide) reasons.push('wide');
    // A wide row is judged on its bid, like the scan's grid: the middle price is not real there.
    const payTotal = wide ? cents((r.bid as number) * 100) : collect;
    if (twoSided && payTotal !== null && payTotal < minPay) reasons.push('pays_under');
    let lotLossLine: string | null = null;
    let resultIfCalled: number | null = null;
    if (belowCost && i.lots && mid !== null) {
      const l = computeCcLotLoss({ lots: i.lots, strike: r.strike, premiumPerShare: mid, contracts: 1, stockPrice: i.stockPrice });
      lotLossLine = l ? ccLotLossLine(l) : null;
      resultIfCalled = l ? l.gainWithPremium : null;
    }
    out.push({
      expiration: r.expiration, dte: i.dte, strike: r.strike, occSymbol: r.occSymbol, bid: r.bid, ask: r.ask, mid, collect,
      timeValue: collect === null ? null : cents(Math.max(0, collect - (i.stockPrice !== null ? Math.max(0, i.stockPrice - r.strike) * 100 : 0))),
      delta: r.delta === null ? null : Math.abs(r.delta),
      abovePricePct: i.stockPrice !== null && i.stockPrice > 0 ? Math.round(((r.strike - i.stockPrice) / i.stockPrice) * 1000) / 10 : null,
      popPct: r.delta === null ? null : ccPopPct(r.delta),
      gapCents: twoSided ? Math.round(((r.ask as number) - (r.bid as number)) * 100) : null,
      openInterest: typeof r.openInterest === 'number' ? r.openInterest : null,
      reasons, belowCost, isPick: reasons.length === 0, lotLossLine, resultIfCalled,
    });
  }
  return out.sort((a, b) => a.strike - b.strike);
}

/** True when every row is under your cost: the screen then says it once at the top instead of on every row. */
export function allBelowCost(rows: ReadonlyArray<CcAllRow>): boolean {
  return rows.length > 0 && rows.every(r => r.belowCost);
}

/** The chips a row shows: the below-cost tag first, then what blocks it. When allBelowCost the shared tag is dropped from the rows. */
export function rowChips(row: CcAllRow, minPayChip: number, dropBelowCost: boolean): string[] {
  // The price gap is shown by its colour in its own column, so it gets no chip.
  const chips = row.reasons
    .filter(x => x !== 'wide')
    .map(x => (x === 'pays_under' ? `Pays under $${ccEffectiveMinPay(minPayChip)}` : CC_ALL_REASON_TEXT[x]));
  return row.belowCost && !dropBelowCost ? [CC_BELOW_COST_TEXT, ...chips] : chips;
}

/** Balanced goal (CC_GOALS.balanced): keep-shares chance 65 to 80%. The balanced pick is the PICK closest to the middle of that. */
export const CC_BALANCED_POP = { lo: 65, hi: 80 } as const;

/** The strike of the balanced pick, or null. Only a pick can be one, so a below-cost or waiting-on-RSI chain has none. */
export function balancedPickStrike(rows: ReadonlyArray<CcAllRow>): number | null {
  const mid = (CC_BALANCED_POP.lo + CC_BALANCED_POP.hi) / 2;
  const pool = rows.filter(r => r.isPick && r.popPct !== null && r.popPct >= CC_BALANCED_POP.lo && r.popPct <= CC_BALANCED_POP.hi);
  if (pool.length === 0) return null;
  const best = pool.reduce((b, r) => {
    const db = Math.abs((b.popPct as number) - mid), dr = Math.abs((r.popPct as number) - mid);
    if (dr !== db) return dr < db ? r : b;
    return (r.collect ?? 0) > (b.collect ?? 0) ? r : b;
  }, pool[0]);
  return best.strike;
}

export type CcAllSortKey = 'strike' | 'premium' | 'above' | 'keep' | 'gap' | 'oi';

/** A sorted copy. A missing value always sorts last, whichever way the column goes; ties fall back to strike. */
export function sortCcAllRows(rows: ReadonlyArray<CcAllRow>, key: CcAllSortKey, dir: 'asc' | 'desc'): CcAllRow[] {
  const val = (r: CcAllRow): number | null => key === 'strike' ? r.strike : key === 'premium' ? r.timeValue : key === 'above' ? r.abovePricePct : key === 'keep' ? r.popPct : key === 'gap' ? r.gapCents : r.openInterest;
  const sign = dir === 'asc' ? 1 : -1;
  return [...rows].sort((a, b) => {
    const x = val(a), y = val(b);
    if (x === null && y === null) return a.strike - b.strike;
    if (x === null) return 1;
    if (y === null) return -1;
    return x !== y ? (x - y) * sign : a.strike - b.strike;
  });
}

/** CC-ALLCALLS-0001: "1 day", "8 days". */
export function ccDaysLabel(n: number): string {
  return `${n} day${n === 1 ? '' : 's'}`;
}

/** CC-ALLCALLS-0001: rows with no usable two-sided price. The new view folds these into one line instead of listing each. */
export function noBidRows(rows: ReadonlyArray<CcAllRow>): CcAllRow[] {
  return rows.filter(r => r.reasons.includes('no_quote') && !r.reasons.includes('in_the_money'));
}

/** CC-ALLCALLS-0002: "no bid" when every folded call has an ask but no bid; "no price" otherwise. */
export function noBidWord(rows: ReadonlyArray<CcAllRow>): 'no bid' | 'no price' {
  return rows.length > 0 && rows.every(r => (r.bid === null || r.bid <= 0) && r.ask !== null && r.ask > 0) ? 'no bid' : 'no price';
}

/**
 * CC-ALLCALLS-0001/0002: why nothing in the balanced POP range is a pick, in plain words, from the calls that ARE in that range,
 * plus what is wrong with the priced calls above your cost. `belowHidden`: the below-cost strikes are hidden on screen.
 * Null when there is nothing useful to add (the caller keeps its own wording).
 */
export function ccNoPickReason(rows: ReadonlyArray<CcAllRow>, opts: { belowHidden?: boolean } = {}): string | null {
  const inRange = rows.filter(r => !r.reasons.includes('in_the_money') && r.popPct !== null && r.popPct >= CC_BALANCED_POP.lo && r.popPct <= CC_BALANCED_POP.hi);
  const range = `${CC_BALANCED_POP.lo} to ${CC_BALANCED_POP.hi}%`;
  if (inRange.length === 0) return `No call has a POP of ${range} (chance of keeping your shares) on this date.`;
  const below = inRange.filter(r => r.belowCost).length;
  const wide = inRange.filter(r => !r.belowCost && r.reasons.includes('wide')).length;
  if (below === 0 && wide === 0) return null;
  const parts: string[] = [];
  if (below > 0) parts.push(`${below} ${below === 1 ? 'is' : 'are'} below your cost${opts.belowHidden ? ' (hidden above)' : ''}`);
  if (wide > 0) parts.push(`${wide} ${wide === 1 ? 'has a spread' : 'have spreads'} too wide`);
  let out = `${inRange.length} call${inRange.length === 1 ? ' has' : 's have'} a POP of ${range}: ${parts.join(' and ')}.`;
  // The priced calls above your cost sit outside the range: say so, so the two rows on screen are explained too.
  const above = rows.filter(r => !r.reasons.includes('in_the_money') && !r.belowCost && !r.reasons.includes('no_quote') && r.popPct !== null && r.popPct > CC_BALANCED_POP.hi);
  if (above.length > 0 && inRange.every(r => r.belowCost)) {
    const w = above.filter(r => r.reasons.includes('wide')).length;
    const n = above.length;
    out += ` The ${n === 1 ? '1 call' : `${n} calls`} above your cost ${n === 1 ? 'has' : 'have'} a POP over ${CC_BALANCED_POP.hi}%${w === 0 ? '' : w === n ? (n === 1 ? ' and a wide spread' : ' and wide spreads') : ` and ${w} ${w === 1 ? 'has a wide spread' : 'have wide spreads'}`}.`;
  }
  return out;
}
