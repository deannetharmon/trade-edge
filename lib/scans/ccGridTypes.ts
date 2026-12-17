// lib/scans/ccGridTypes.ts
// CC-WHEEL-0001 S4 -- the covered-call strike grid: every call that passes the safety gates, by expiration and strike.

export interface CcGridCell {
  expiration: string;
  dte: number;
  strike: number;
  /** Absolute delta. */
  delta: number;
  bid: number;
  ask: number;
  premiumPerShare: number;
  openInterest: number;
  occSymbol: string;
  /** The bid/ask spread is wider than the width rule. Shown, tagged; never hidden. */
  wide: boolean;
  /** Open interest is below the preference. Shown, tagged. */
  thinOi: boolean;
  /** If called away: (strike - basis) x 100 x contracts + premium. Null when the basis is unknown. */
  calledAwayTotal: number | null;
  /** The same as a percent of the cost of the shares. */
  calledAwayPct: number | null;
  /** If not called: the premium kept, and the cost basis per share it lowers to. */
  premiumTotal: number;
  notCalledBasis: number | null;
}

/** CC-COST-STRIKE-0001: the first listed strike at or above cost in one expiration, kept even when a list filter drops it. */
export interface CcCostStrike {
  expiration: string;
  dte: number;
  strike: number;
  /** Absolute delta; null when the broker gave none. */
  delta: number | null;
  /** The call itself when it can be sold; null when it cannot. */
  cell: CcGridCell | null;
  /** Plain words: why it cannot be sold, or why it was outside the normal list. Null for an ordinary listed call. */
  reason: string | null;
}

export interface CcGrid {
  /** The cost basis (or entry price) the totals are measured against; null means totals are unavailable. */
  basis: number | null;
  /** What was paid per share, set only when `basis` is that cost after put premium. */
  paidBasis?: number | null;
  /** max(stock price, basis), the strike floor; null when it cannot be known. */
  floor: number | null;
  stockPrice: number | null;
  contracts: number;
  /** The open-interest minimum the scan used; a call under it is tagged with its own open interest. */
  oiMin?: number;
  expirations: Array<{ expiration: string; dte: number }>;
  cells: CcGridCell[];
  /** Set only when the stock is under the cost basis. Display only: goal picks never read it. */
  costStrikes?: CcCostStrike[];
  /** Calls left out of the grid, with the reason, so nothing disappears without a count. */
  left: { inTheMoney: number; belowCost: number; unusableQuote: number; earnings: number; farOtm: number; truncated: number };
}
