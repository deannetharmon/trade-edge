// lib/portfolio-data/equityChange.ts

// EQUITY-CHANGE-0001 (Dean, 2026-12-17): 1D and 1W for held stocks. Pure helpers, no I/O.
// change = value now - value at the reference close - net cash paid for shares since (buys +, sells -),
// so a trade never reads as a gain or a loss. Anything that cannot be verified is unavailable with a reason, never zero.

import { addDays, daysBetween, MAX_CLOSE_AGE_DAYS } from './nlvSparkline';
import type { BrokerTx } from './equityBackfill';

export interface EquityChange {
  day: number | null;
  dayReason: string | null;
  week: number | null;
  /** Date of the close (or first buy) the 1W figure starts from. */
  weekSince: string | null;
}

export const equityChangeKey = (holding: { accountNumber: string; symbol: string }) => `${holding.accountNumber}:${holding.symbol}`;

const round2 = (n: number) => Math.round(n * 100) / 100;
const nyDate = (ms: number) => new Date(ms).toLocaleDateString('en-CA', { timeZone: 'America/New_York' });

interface Fill { date: string; qty: number; price: number }

/** Signed share fills after `since`; null when a share movement has no buy/sell and price (split, transfer). */
function fillsAfter(transactions: readonly BrokerTx[], symbol: string, since: string): Fill[] | null {
  const out: Fill[] = [];
  for (const t of transactions) {
    if (t['instrument-type'] !== 'Equity' || t.symbol !== symbol) continue;
    const at = Date.parse(t['executed-at'] ?? '');
    const qty = Math.abs(Number(t.quantity ?? 0));
    if (!(qty > 0)) continue; // dividends and fees move no shares
    if (!Number.isFinite(at)) return null;
    const date = nyDate(at);
    if (date <= since) continue;
    const action = t.action ?? '';
    const sign = /^buy/i.test(action) ? 1 : /^sell/i.test(action) ? -1 : 0;
    const price = Number(t.price);
    if (/split/i.test(t['transaction-sub-type'] ?? '') || sign === 0 || !(price > 0)) return null;
    out.push({ date, qty: sign * qty, price });
  }
  return out;
}

function changeSince(args: {
  transactions: readonly BrokerTx[];
  symbol: string;
  closes: ReadonlyMap<string, number>;
  shares: number;
  price: number;
  /** The reference is the latest close on or before this date. */
  onOrBefore: string;
}): { value: number; since: string } | { reason: string } {
  const { transactions, symbol, closes, shares, price, onOrBefore } = args;
  const refDate = Array.from(closes.keys()).filter(d => d <= onOrBefore).sort().pop();
  if (!refDate || daysBetween(refDate, onOrBefore) > MAX_CLOSE_AGE_DAYS) return { reason: 'previous close unavailable' };
  const fills = fillsAfter(transactions, symbol, refDate);
  if (fills == null) return { reason: 'shares changed by a split or transfer' };
  const sharesThen = shares - fills.reduce((s, f) => s + f.qty, 0);
  if (Math.abs(sharesThen) > 1e-6 && Math.sign(sharesThen) !== Math.sign(shares)) return { reason: 'trade history does not match the shares held' };
  const paid = fills.reduce((s, f) => s + f.qty * f.price, 0);
  const held = Math.abs(sharesThen) > 1e-6;
  return {
    value: round2(shares * price - (held ? sharesThen * (closes.get(refDate) as number) : 0) - paid),
    since: held || fills.length === 0 ? refDate : fills.map(f => f.date).sort()[0],
  };
}

export function equityChange(args: {
  symbol: string;
  /** Signed: negative for a short holding. */
  shares: number;
  price: number | null;
  closes: ReadonlyMap<string, number>;
  transactions: readonly BrokerTx[];
  todayNy: string;
}): EquityChange {
  const { price, todayNy } = args;
  if (price == null || !Number.isFinite(price) || !(price > 0)) return { day: null, dayReason: 'current price unavailable', week: null, weekSince: null };
  const base = { ...args, price };
  const day = changeSince({ ...base, onOrBefore: addDays(todayNy, -1) });
  const week = changeSince({ ...base, onOrBefore: addDays(todayNy, -7) });
  return {
    day: 'value' in day ? day.value : null,
    dayReason: 'value' in day ? null : day.reason,
    week: 'value' in week ? week.value : null,
    weekSince: 'value' in week ? week.since : null,
  };
}
