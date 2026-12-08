// lib/scans/ccGridView.ts
// CC-WHEEL-0001 S4 (grid v2) -- what the strike grid shows. Pure.
// Goals reuse the existing delta presets (ccRegistry): Upside .10-.20, Balanced .20-.35, Income .40-.50.
// The grid is a small window: the first few expirations and a handful of strikes around the selected trade.

import type { CcGrid, CcGridCell } from './ccGridTypes';

export type CcGoal = 'upside' | 'balanced' | 'income';

export const CC_GOALS: Record<CcGoal, { label: string; min: number; max: number; pop: string }> = {
  upside: { label: 'Keep more upside', min: 0.10, max: 0.20, pop: 'POP 80–90%' },
  balanced: { label: 'Balanced', min: 0.20, max: 0.35, pop: 'POP 65–80%' },
  income: { label: 'More income', min: 0.40, max: 0.50, pop: 'POP 50–60%' },
};

export const DEFAULT_CC_GOAL: CcGoal = 'balanced';
/** Expirations shown before "more expirations", and strikes shown on each side of the selected one. */
export const CC_GRID_DEFAULT_EXPIRATIONS = 4;
export const CC_GRID_STRIKES_EACH_SIDE = 2;

export function cellInGoal(cell: Pick<CcGridCell, 'delta'>, goal: CcGoal): boolean {
  const g = CC_GOALS[goal];
  return cell.delta >= g.min && cell.delta <= g.max;
}

export interface CcGridWindowOptions {
  /** Show every expiration instead of the first few. */
  allExpirations: boolean;
  /** The selected cell, when the user clicked one. Otherwise the best cell for the goal is used. */
  selected: { expiration: string; strike: number } | null;
  extraAbove: number;
  extraBelow: number;
}

export interface CcGridWindow {
  expirations: Array<{ expiration: string; dte: number }>;
  /** Strikes to show, highest first. */
  strikes: number[];
  cell: (expiration: string, strike: number) => CcGridCell | undefined;
  /** The cell the summary describes. */
  anchor: CcGridCell | null;
  moreExpirations: number;
  moreStrikesAbove: number;
  moreStrikesBelow: number;
  /** True when at least one visible cell is in the goal's delta range. */
  anyInGoal: boolean;
}

/**
 * The numbers a cell shows. A wide bid/ask spread makes the midpoint unreliable, so a wide cell uses the BID (what you can
 * count on being paid); the midpoint stays in the cell data for the hover text and the order dialog's starting limit.
 */
export function ccCellNumbers(grid: CcGrid, cell: CcGridCell) {
  const usedBid = cell.wide;
  const perShare = usedBid ? Math.round(cell.bid * 100) / 100 : cell.premiumPerShare;
  const premiumTotal = Math.round(perShare * 100 * grid.contracts * 100) / 100;
  const basis = grid.basis;
  const calledAwayTotal = basis === null ? null : Math.round(((cell.strike - basis) * 100 * grid.contracts + premiumTotal) * 100) / 100;
  return {
    usedBid,
    premiumPerShare: perShare,
    premiumTotal,
    calledAwayTotal,
    calledAwayPct: calledAwayTotal === null || basis === null ? null : Math.round((calledAwayTotal / (basis * 100 * grid.contracts)) * 10000) / 100,
    notCalledBasis: basis === null ? null : Math.round((basis - perShare) * 100) / 100,
  };
}

/** How far the stock must rise from today's price for this strike to be reached; null when the price is unknown. */
export function ccStockMovePct(grid: CcGrid, cell: Pick<CcGridCell, 'strike'>): number | null {
  return typeof grid.stockPrice === 'number' && grid.stockPrice > 0 ? Math.round((cell.strike / grid.stockPrice - 1) * 1000) / 10 : null;
}

/**
 * Best cell to describe by default: cells in the goal's delta range first (else all), then the ones with a tight spread,
 * then the one closest to the middle of the goal's delta range, then the larger premium. The biggest total if called away
 * is NOT used: it always points at the strike furthest from the price.
 */
export function pickDefaultAnchor(cells: CcGridCell[], goal: CcGoal): CcGridCell | null {
  if (cells.length === 0) return null;
  const g = CC_GOALS[goal];
  const center = (g.min + g.max) / 2;
  const inRange = cells.filter(c => cellInGoal(c, goal));
  const base = inRange.length > 0 ? inRange : cells;
  // Prefer calls that are not thinly traded (open interest at or above the minimum). When every call in the range is thin,
  // pick among them as before; the card says so. Price gap never chooses (Dean 2026-12-08).
  const liquid = base.filter(c => !c.thinOi);
  const pool = liquid.length > 0 ? liquid : base;
  const better = (a: CcGridCell, b: CcGridCell) => {
    if (a.wide !== b.wide) return !a.wide;
    const da = Math.abs(a.delta - center);
    const db = Math.abs(b.delta - center);
    if (da !== db) return da < db;
    return a.premiumPerShare > b.premiumPerShare;
  };
  return pool.reduce((best, c) => (better(c, best) ? c : best), pool[0]);
}

export function selectCcGridWindow(grid: CcGrid, goal: CcGoal, opts: CcGridWindowOptions): CcGridWindow {
  const visible = grid.cells;
  const shownExpirations = grid.expirations.filter(e => visible.some(c => c.expiration === e.expiration));
  // The selected trade's expiration is always shown, even when it is past the first few.
  const expirations = opts.allExpirations
    ? shownExpirations
    : shownExpirations.filter((e, i) => i < CC_GRID_DEFAULT_EXPIRATIONS || e.expiration === opts.selected?.expiration);
  const moreExpirations = shownExpirations.length - expirations.length;
  const inShown = visible.filter(c => expirations.some(e => e.expiration === c.expiration));
  const byKey = new Map(inShown.map(c => [`${c.expiration}|${c.strike}`, c] as const));

  const selectedCell = opts.selected ? byKey.get(`${opts.selected.expiration}|${opts.selected.strike}`) ?? null : null;
  const anchor = selectedCell ?? pickDefaultAnchor(inShown, goal);

  const allStrikes = Array.from(new Set(inShown.map(c => c.strike))).sort((a, b) => a - b);
  let strikes: number[] = [];
  let moreStrikesAbove = 0;
  let moreStrikesBelow = 0;
  if (anchor) {
    const at = allStrikes.indexOf(anchor.strike);
    const lo = Math.max(0, at - CC_GRID_STRIKES_EACH_SIDE - Math.max(0, opts.extraBelow));
    const hi = Math.min(allStrikes.length - 1, at + CC_GRID_STRIKES_EACH_SIDE + Math.max(0, opts.extraAbove));
    strikes = allStrikes.slice(lo, hi + 1).reverse();
    moreStrikesBelow = lo;
    moreStrikesAbove = allStrikes.length - 1 - hi;
  }
  return {
    expirations, strikes, cell: (e, k) => byKey.get(`${e}|${k}`), anchor,
    moreExpirations, moreStrikesAbove, moreStrikesBelow, anyInGoal: inShown.some(c => cellInGoal(c, goal)),
  };
}

export interface CcSellPricePick {
  cell: CcGridCell | null;
  /** Plain-language note when the pick is not exactly what was typed. */
  note: string | null;
}

/**
 * "I would be happy to sell my shares at $X": the call to sell. Within one expiration (the one the trader is looking at)
 * it takes the lowest strike at or above X, which keeps the most premium for a price the trader accepts. The grid never holds
 * a strike below the cost basis (CC-PMCC-GUIDANCE-0001 R1). Pure.
 */
export function pickCellForSellPrice(
  grid: CcGrid,
  sellPrice: number,
  opts: { expiration: string },
): CcSellPricePick {
  if (!Number.isFinite(sellPrice) || sellPrice <= 0) return { cell: null, note: 'Enter a price above 0.' };
  const pool = grid.cells
    .filter(c => c.expiration === opts.expiration)
    .sort((a, b) => a.strike - b.strike);
  if (pool.length === 0) return { cell: null, note: 'No strikes are available for this expiration.' };
  const atOrAbove = pool.find(c => c.strike >= sellPrice);
  if (atOrAbove) {
    return atOrAbove.strike === sellPrice
      ? { cell: atOrAbove, note: null }
      : { cell: atOrAbove, note: `No $${sellPrice} strike. The closest at or above it is $${atOrAbove.strike}.` };
  }
  const highest = pool[pool.length - 1];
  return { cell: highest, note: `No strike reaches $${sellPrice} in this expiration. The highest is $${highest.strike}.` };
}

/** A call paying less than this in total (all contracts) is not worth picking just for being the least likely to be called. */
export const CC_QUICK_PICK_MIN_PREMIUM = 10;

export type CcQuickPickKind = 'paid' | 'called' | 'safe';

export const CC_QUICK_PICKS: Array<{ kind: CcQuickPickKind; label: string }> = [
  { kind: 'paid', label: 'Most paid now' },
  { kind: 'called', label: 'Most if called' },
  { kind: 'safe', label: 'Least likely called' },
];

/**
 * One-click picks over the whole grid. Wide-spread cells never win (their numbers use the bid and are shaky), Returns null when nothing qualifies. Pure.
 */
export function pickQuickCell(grid: CcGrid, kind: CcQuickPickKind): CcGridCell | null {
  const pool = grid.cells.filter(c => !c.wide);
  if (pool.length === 0) return null;
  const total = (c: CcGridCell) => ccCellNumbers(grid, c).premiumTotal;
  const best = (list: CcGridCell[], score: (c: CcGridCell) => number) =>
    list.reduce<CcGridCell | null>((acc, c) => (acc === null || score(c) > score(acc) ? c : acc), null);
  if (kind === 'paid') return best(pool, total);
  if (kind === 'called') {
    const withTotals = pool.filter(c => ccCellNumbers(grid, c).calledAwayTotal !== null);
    return best(withTotals, c => ccCellNumbers(grid, c).calledAwayTotal as number);
  }
  const worthIt = pool.filter(c => total(c) >= CC_QUICK_PICK_MIN_PREMIUM);
  return best(worthIt, c => -c.delta);
}

export const CC_MIN_PAY_CHOICES = [0, 10, 25, 50, 100] as const;
export const DEFAULT_CC_MIN_PAY = 25;

/** A stored or typed minimum pay, kept to the offered choices; anything else falls back to the default. */
export function sanitizeCcMinPay(raw: unknown): number {
  const n = typeof raw === 'string' ? Number(raw) : raw;
  return typeof n === 'number' && (CC_MIN_PAY_CHOICES as readonly number[]).includes(n) ? n : DEFAULT_CC_MIN_PAY;
}

export interface CcFilteredGrid {
  grid: CcGrid;
  /** Calls left out because their open interest is under the scan's minimum. */
  hiddenThinOi: number;
}

/**
 * Leaves out calls nobody can reasonably fill (open interest under the scan's minimum). CC-PMCC-GUIDANCE-0001: a call that
 * pays under Dean's minimum is no longer hidden here; the grid shows it muted and ccGuidance decides what it is. Pure.
 */
export function filterCcGrid(grid: CcGrid): CcFilteredGrid {
  let hiddenThinOi = 0;
  const cells = grid.cells.filter(c => {
    if (c.thinOi) { hiddenThinOi++; return false; }
    return true;
  });
  return { grid: { ...grid, cells }, hiddenThinOi };
}
