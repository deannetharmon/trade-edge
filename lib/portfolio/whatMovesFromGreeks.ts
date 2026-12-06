// lib/portfolio/whatMovesFromGreeks.ts
//
// The Portfolio Greeks card's "What moves my P/L" rows, from the SAME broker Greeks the card's four tiles already sum
// (Position.netDelta / gamma / theta / netVega, signed by long/short in aggregateBrokerPositionGreeks, x100 for dollars),
// so the rows reconcile with the tiles. Estimates: delta plus the second-order gamma term for the stock move, vega for
// one IV point, theta for one day. Each stock row moves every underlying by the same percent. Fail closed: a stock row
// is null unless EVERY position has a stock price, delta and gamma; IV and day rows use the tiles' own sum rule.

import type { MoveRow } from '@/lib/trademap/whatMoves';

export interface GreekPosition {
  stockPrice: number | null;
  netDelta: number | null;
  gamma: number | null;
  theta: number | null;
  netVega: number | null;
}

const MULT = 100;
export const PORTFOLIO_MOVE_PCT = 1.5;

const sumTiles = (ps: GreekPosition[], pick: (p: GreekPosition) => number | null): number | null => {
  let total = 0, any = false;
  for (const p of ps) { const v = pick(p); if (v == null || !Number.isFinite(v)) continue; total += v; any = true; }
  return any ? total * MULT : null;
};

function stockMove(ps: GreekPosition[], pct: number): number | null {
  if (ps.length === 0) return null;
  let total = 0;
  for (const p of ps) {
    if (p.stockPrice == null || p.netDelta == null || p.gamma == null || !(p.stockPrice > 0)) return null;
    if (![p.stockPrice, p.netDelta, p.gamma].every(Number.isFinite)) return null;
    const ds = p.stockPrice * (pct / 100);
    total += MULT * p.netDelta * ds + 0.5 * MULT * p.gamma * ds * ds;
  }
  return total;
}

export function portfolioWhatMoves(positions: GreekPosition[], pct = PORTFOLIO_MOVE_PCT): MoveRow[] {
  const p = pct.toFixed(1).replace(/\.0$/, '');
  return [
    { key: 'stockUp', label: `Stocks +${p}%`, change: stockMove(positions, pct) },
    { key: 'stockDown', label: `Stocks -${p}%`, change: stockMove(positions, -pct) },
    { key: 'iv', label: 'IV +1 pt', change: sumTiles(positions, (x) => x.netVega) },
    { key: 'day', label: '1 day later', change: sumTiles(positions, (x) => x.theta) },
  ];
}
