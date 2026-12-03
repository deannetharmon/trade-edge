// lib/portfolio/ccRoll.ts
// CC-MANAGE-0001 slice 4b: rolling one open covered call as ONE two-leg order (Buy to Close the old call, Sell to Open the new one,
// one net price). Both legs fill or neither, so the shares are never left with no call. Pure; no broker, no DOM.
// Prices are per share, the broker's units. Net is positive for a credit, negative for a debit.

export type RollGrade = 'good' | 'poor';

const cents = (n: number) => Math.round(n * 100) / 100;

export interface RollQuote { bid: number | null; ask: number | null }

export const mid = (q: RollQuote): number | null =>
  q.bid != null && q.ask != null && q.bid >= 0 && q.ask > 0 && q.ask >= q.bid ? (q.bid + q.ask) / 2 : null;

/** Net at the middle prices: sell the new call at its mid, buy the old one back at its mid. Null when either has no two-sided quote. */
export function rollNetAtMid(buyBack: RollQuote, sellNew: RollQuote): number | null {
  const b = mid(buyBack); const s = mid(sellNew);
  return b == null || s == null ? null : cents(s - b);
}

/** Worst realistic net: sell at the new call's bid, buy back at the old call's ask. The lowest limit the stepper allows. */
export function rollNetFloor(buyBack: RollQuote, sellNew: RollQuote): number | null {
  return buyBack.ask == null || sellNew.bid == null ? null : cents(sellNew.bid - buyBack.ask);
}

/** Best possible net: sell at the new ask, buy at the old bid. A limit above this cannot fill and is refused. */
export function rollNetCeiling(buyBack: RollQuote, sellNew: RollQuote): number | null {
  return buyBack.bid == null || sellNew.ask == null ? null : cents(sellNew.ask - buyBack.bid);
}

/** The limit the dialog starts at: the mid net, rounded down to the cent (never better for you than the mid), never below the floor. */
export function rollStartingLimit(buyBack: RollQuote, sellNew: RollQuote): number | null {
  const m = rollNetAtMid(buyBack, sellNew); const floor = rollNetFloor(buyBack, sellNew);
  if (m == null || floor == null) return null;
  return cents(Math.max(Math.floor(m * 100 + 1e-9) / 100, floor));
}

/** A credit roll is Good. A debit roll is Poor, never blocked (Ian, A6). Zero counts as a debit: no credit, so no Good. */
export function rollGrade(net: number): RollGrade { return net >= 0.01 ? 'good' : 'poor'; }

export function rollDebitReason(net: number, dteLeft: number): string | null {
  if (net >= 0.01) return null;
  const owe = `$${Math.abs(net).toFixed(2)}`;
  return `Rolling costs ${owe} per share ($${Math.round(Math.abs(net) * 100)} on 1 contract). The course rolls inside 7 days only for a net credit.${dteLeft <= 7 ? ` Your call has ${dteLeft} day${dteLeft === 1 ? '' : 's'} left.` : ''}`;
}

export interface RollOrderInput {
  buyOcc: string;
  sellOcc: string;
  quantity: number;
  /** Signed net per share: positive = credit. */
  limit: number;
  isIndex: boolean;
}

export type RollOrderResult = { ok: true; payload: Record<string, unknown> } | { ok: false; reason: string };

export function buildRollOrder(i: RollOrderInput): RollOrderResult {
  if (!i.buyOcc || !i.sellOcc) return { ok: false, reason: 'The option symbols are not available. Reopen the roll.' };
  if (i.buyOcc === i.sellOcc) return { ok: false, reason: 'The new call is the same contract as the open one.' };
  if (!Number.isInteger(i.quantity) || i.quantity < 1) return { ok: false, reason: 'Quantity must be a positive whole number.' };
  if (!Number.isFinite(i.limit) || Math.abs(i.limit) < 0.01) return { ok: false, reason: 'The net price must be at least one cent.' };
  const type = i.isIndex ? 'Index Option' : 'Equity Option';
  return {
    ok: true,
    payload: {
      'time-in-force': 'Day',
      'order-type': 'Limit',
      price: Math.abs(i.limit).toFixed(2),
      'price-effect': i.limit > 0 ? 'Credit' : 'Debit',
      legs: [
        { 'instrument-type': type, symbol: i.buyOcc, quantity: i.quantity, action: 'Buy to Close' },
        { 'instrument-type': type, symbol: i.sellOcc, quantity: i.quantity, action: 'Sell to Open' },
      ],
    },
  };
}

/** Plain strike line: "Strike moves from $84 to $87: more upside." */
export function rollStrikeLine(oldStrike: number, newStrike: number): string {
  const f = (n: number) => `$${Number.isInteger(n) ? n : n.toFixed(2)}`;
  if (newStrike > oldStrike) return `Strike moves from ${f(oldStrike)} to ${f(newStrike)}: more upside.`;
  if (newStrike < oldStrike) return `Strike moves from ${f(oldStrike)} to ${f(newStrike)}: less upside, more likely to be called.`;
  return `Same ${f(newStrike)} strike, later date.`;
}
