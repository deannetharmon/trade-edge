// lib/scans/ccVerdict.ts

// CC-VERDICT-0001 slice 1 -- the ONE covered-call verdict. Pure; no I/O.
//
// Every call is shown and graded Good / OK / Poor (the worst of its checks) with plain-word chips (CC-VERDICT-MODEL-0001,
// CC-SIGNOFF-0001 A1/A4/A7). A grade never hides or blocks a call. Hard stops are the only things that cannot be sold:
// no usable two-sided quote, and no free shares. Blocks with override (RSI wait, weekly cloud) arrive in slice 2; the
// `block` field is reserved for them and is always null here.
//
// Spread rule (Dean 2026-11-30): percent of the mid, never dollars. Good <= 5%, OK > 5% to 10%, Poor > 10%.

import { ccEffectiveMinPay } from './ccGuidance';

export type CcGrade = 'good' | 'ok' | 'poor';
export type CcChipGrade = 'ok' | 'poor';

export interface CcVerdictChip {
  id: 'spread' | 'below_cost' | 'under_minimum';
  /** 3 to 4 words, plain. */
  text: string;
  grade: CcChipGrade;
  /** One short sentence for the "?" popover. */
  why: string;
}

export interface CcVerdictHardStop {
  id: 'no_quote' | 'no_free_shares';
  text: string;
}

export interface CcVerdict {
  /** The worst check; null when a hard stop applies (nothing to grade). */
  grade: CcGrade | null;
  chips: CcVerdictChip[];
  hardStop: CcVerdictHardStop | null;
  /** Slice 2 (RSI wait, weekly cloud). Always null in slice 1. */
  block: null;
}

export interface CcVerdictInput {
  bid: number | null;
  ask: number | null;
  /** Dollars collected for one contract at the mid; null with no quote. */
  collect: number | null;
  /** The strike is under the cost; null when the cost is unknown. */
  belowCost: boolean | null;
  /** Result if called on the shares the broker delivers first, premium included, in dollars (negative = loss); null when the lots are not proven. */
  resultIfCalled: number | null;
  /** The user's minimum pay setting (chip value). The app floor applies on top (ccEffectiveMinPay). */
  minPayChip: number;
  /** Contracts you can still cover with free shares; null = unknown (no stop). 0 = a hard stop. */
  freeContracts: number | null;
}

export const CC_SPREAD_GOOD_MAX_PCT = 5;
export const CC_SPREAD_OK_MAX_PCT = 10;

const usd0 = (n: number) => '$' + Math.round(Math.abs(n)).toLocaleString('en-US');

/** Bid-ask gap as a percent of the true midpoint; null without a usable two-sided quote. */
export function ccSpreadPct(bid: number | null, ask: number | null): number | null {
  if (bid === null || ask === null || !(bid > 0) || !(ask > 0) || ask < bid) return null;
  const mid = (bid + ask) / 2;
  return ((ask - bid) / mid) * 100;
}

export function ccVerdict(i: CcVerdictInput): CcVerdict {
  if (i.freeContracts !== null && i.freeContracts <= 0) {
    return { grade: null, chips: [], hardStop: { id: 'no_free_shares', text: 'No free shares to cover this call' }, block: null };
  }
  const pct = ccSpreadPct(i.bid, i.ask);
  if (pct === null) {
    // CC-ALLCALLS-0002: say "No bid" when an ask is there but nobody is bidding (Tastytrade shows the same 0.00 bid).
    const noBidOnly = (i.bid === null || i.bid <= 0) && i.ask !== null && i.ask > 0;
    return { grade: null, chips: [], hardStop: { id: 'no_quote', text: noBidOnly ? 'No bid' : 'No usable price' }, block: null };
  }

  const chips: CcVerdictChip[] = [];
  const shown = Math.round(pct * 10) / 10;
  // 1e-9: a spread exactly at an edge belongs to the better grade, whatever the float noise.
  if (pct > CC_SPREAD_OK_MAX_PCT + 1e-9) {
    chips.push({ id: 'spread', text: `Wide spread ${shown}%`, grade: 'poor', why: 'The gap between bid and ask is over 10% of the midpoint, so the fill may cost you.' });
  } else if (pct > CC_SPREAD_GOOD_MAX_PCT + 1e-9) {
    chips.push({ id: 'spread', text: `Spread ${shown}%`, grade: 'ok', why: 'The gap between bid and ask is 5% to 10% of the midpoint.' });
  }

  if (i.belowCost === true) {
    if (i.resultIfCalled !== null && i.resultIfCalled < 0) {
      chips.push({ id: 'below_cost', text: `Below your cost: −${usd0(i.resultIfCalled)}`, grade: 'poor', why: `If called you sell your oldest shares for a ${usd0(i.resultIfCalled)} loss, premium included.` });
    } else if (i.resultIfCalled !== null) {
      chips.push({ id: 'below_cost', text: 'Below your highest cost', grade: 'ok', why: 'The strike is under one of your lots, but the shares delivered first still make money.' });
    } else {
      chips.push({ id: 'below_cost', text: 'Below your cost', grade: 'poor', why: 'The strike is under your cost. Your lots could not be read, so the dollar loss is not shown.' });
    }
  }

  const minimum = ccEffectiveMinPay(i.minPayChip);
  if (i.collect !== null && i.collect < minimum) {
    chips.push({ id: 'under_minimum', text: `Under your $${minimum} minimum`, grade: 'poor', why: `This call pays about ${usd0(i.collect)} for the order, less than your $${minimum} minimum.` });
  }

  const grade: CcGrade = chips.some(c => c.grade === 'poor') ? 'poor' : chips.length > 0 ? 'ok' : 'good';
  return { grade, chips, hardStop: null, block: null };
}
