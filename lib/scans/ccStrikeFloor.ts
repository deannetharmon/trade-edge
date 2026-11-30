// lib/scans/ccStrikeFloor.ts
// CC-WHEEL-0001 S1 / CC-FLOOR-0001 -- the covered-call strike floor.
//
// A covered call may never be offered in the money: the floor is the stock price. CC-FLOOR-0001 removed the cost-basis
// part of the floor (it was max(stock price, cost basis)); a below-cost strike is now judged by the called-away ceiling
// in ccPickRule.ts. The check still needs BOTH numbers: with the stock price or the cost basis missing the floor is
// unknown and the caller must return no candidates (fail closed), because without a basis there is no loss figure to
// show for a below-cost call.

export type CcStrikeFloorMissing = 'NO_COST_BASIS' | 'NO_STOCK_PRICE';

export type CcStrikeFloor =
  | { floor: number; missing: null }
  | { floor: null; missing: CcStrikeFloorMissing };

function isPositive(n: number | null | undefined): n is number {
  return typeof n === 'number' && Number.isFinite(n) && n > 0;
}

export function ccStrikeFloor(
  stockPrice: number | null | undefined,
  costBasis: number | null | undefined,
): CcStrikeFloor {
  if (!isPositive(stockPrice)) return { floor: null, missing: 'NO_STOCK_PRICE' };
  if (!isPositive(costBasis)) return { floor: null, missing: 'NO_COST_BASIS' };
  return { floor: stockPrice, missing: null };
}

export function ccStrikeFloorMessage(missing: CcStrikeFloorMissing): string {
  return missing === 'NO_COST_BASIS'
    ? 'Cost basis unavailable or incomplete — no covered call is offered until a cost basis is known'
    : 'Stock price unavailable — no covered call is offered without a current price';
}
