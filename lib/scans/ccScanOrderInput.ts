// lib/scans/ccScanOrderInput.ts

// CC-ORDERS-0001E: turns a Covered Call scan result into what the covered-call order dialog takes. Pure.
// The scan already priced the call at the live mid and sized it to the coverage it found, but the dialog does NOT trust
// that: it reads coverage from the broker again at open, before the dry run and inside the submit gate.

import type { CcOrderInput } from '@/features/screener/components/CcTradeModal';
import type { ScreenResult } from './types';

/** The dialog input for this scan result, or null when the result is not an orderable covered call (no symbol, no price). */
export function ccOrderInputFromScanResult(result: ScreenResult): CcOrderInput | null {
  const c = result.bestCandidate;
  if (!c || c.strategy !== 'CC') return null;
  if (c.ccResearch) return null; // research scans carry no coverage proof and can never become an order
  const mid = c.ccPremiumPerShare;
  if (typeof mid !== 'number' || !Number.isFinite(mid) || mid <= 0) return null;
  if (!c.shortOccSymbol || !(c.shortStrike > 0) || !c.expiration) return null;
  // The card showed the premium for N contracts: credit is total dollars, ccPremiumPerShare is per share.
  const contracts = Math.max(1, Math.round(c.credit / (mid * 100)));
  return {
    symbol: result.symbol,
    occSymbol: c.shortOccSymbol,
    strike: c.shortStrike,
    expiration: c.expiration,
    dte: c.dte,
    delta: Number.isFinite(c.shortDelta) ? Math.abs(c.shortDelta) : null,
    midPerShare: parseFloat(mid.toFixed(2)),
    isIndex: result.underlyingType === 'index',
    initialQuantity: contracts,
    stockPrice: typeof result.price === 'number' && result.price > 0 ? result.price : null,
    ...ccQuoteForOrder(result, c.shortOccSymbol),
    typedBasis: (c.ccBasisSource === 'typed' || c.ccBasisSource === 'adjusted') && typeof c.ccCostBasis === 'number' && c.ccCostBasis > 0 ? c.ccCostBasis : null,
    basisSource: c.ccBasisSource === 'typed' || c.ccBasisSource === 'adjusted' ? c.ccBasisSource : null,
  };
}

/** The quote and wide flag for this call, taken from the scan's own grid cell so the dialog and the grid agree. */
function ccQuoteForOrder(result: ScreenResult, occSymbol: string | undefined): { bidPerShare?: number; askPerShare?: number; wide?: boolean } {
  const cell = result.ccGrid?.cells.find(x => x.occSymbol === occSymbol);
  if (!cell) return {};
  return { bidPerShare: cell.bid, askPerShare: cell.ask, wide: cell.wide };
}

/**
 * CC-VISIBILITY-0001: the dialog input for ANY call on the card, with or without a scan candidate (a "disqualified" row has none).
 * Quantity is the contracts the scan found free; the dialog still re-proves coverage from the broker before anything is sent.
 */
export function ccOrderInputFromCell(result: ScreenResult, cell: import('./ccGridTypes').CcGridCell): CcOrderInput | null {
  const grid = result.ccGrid;
  if (!grid || !cell.occSymbol || !(cell.strike > 0) || !cell.expiration) return null;
  const mid = cell.premiumPerShare;
  if (typeof mid !== 'number' || !Number.isFinite(mid) || mid <= 0) return null;
  const c = result.bestCandidate;
  const basisInfo = result.ccBasis;
  const typed = basisInfo && (basisInfo.source === 'typed' || basisInfo.source === 'adjusted') && typeof basisInfo.basis === 'number' && basisInfo.basis > 0 ? basisInfo.basis
    : c && (c.ccBasisSource === 'typed' || c.ccBasisSource === 'adjusted') && typeof c.ccCostBasis === 'number' && c.ccCostBasis > 0 ? c.ccCostBasis : null;
  return {
    symbol: result.symbol,
    occSymbol: cell.occSymbol,
    strike: cell.strike,
    expiration: cell.expiration,
    dte: cell.dte,
    delta: Number.isFinite(cell.delta) ? Math.abs(cell.delta) : null,
    midPerShare: parseFloat(mid.toFixed(2)),
    isIndex: result.underlyingType === 'index',
    initialQuantity: Math.max(1, grid.contracts),
    stockPrice: typeof result.price === 'number' && result.price > 0 ? result.price : null,
    typedBasis: typed,
    basisSource: typed === null ? null : (basisInfo && (basisInfo.source === 'typed' || basisInfo.source === 'adjusted') ? basisInfo.source : c && (c.ccBasisSource === 'typed' || c.ccBasisSource === 'adjusted') ? c.ccBasisSource : null),
    bidPerShare: cell.bid,
    askPerShare: cell.ask,
    wide: cell.wide,
  };
}
