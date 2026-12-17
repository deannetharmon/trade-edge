// lib/scans/ccCardView.ts

// CC-VISIBILITY-0001 card spec (mock v5). Pure; no React, no I/O. Turns the scan's grid and blocked list into what the card shows:
// the Start here sentences, the grouped rows, and the Details numbers (expiry results, sell-again table). Every figure on a row
// comes from that row's own call; unknown inputs show as null (the view prints a dash), never a guess.

import type { CcCostStrike, CcGrid, CcGridCell } from './ccGridTypes';
import type { CcBlockedCall, CcBlockedReason } from './ccBlocked';
import { ccBucket, netIfCalledDollars } from './ccPickRule';
import { ccPriceGapPct, ccExpirationLabel } from './ccGuidance';
import { ccBidMidCost } from './ccPremium';
import { premiumOverTime, type CcPremiumOverTime } from './ccPremiumOverTime';
import { CC_GOALS, cellInGoal, pickDefaultAnchor, type CcGoal } from './ccGridView';

export interface CcCardRow {
  key: string;
  expiration: string;
  dte: number;
  strike: number;
  /** Dollars collected for the contracts at the mid. */
  collect: number;
  /** Dollars net if called away (profit positive, loss negative); null when the cost basis is unknown. */
  net: number | null;
  /** The option's own delta, 0..1. Never derived. */
  chance: number;
  /** Roughly 1 in N, from the delta. */
  oneIn: number | null;
  /** The bid/ask gap as a percent of the mid. Hover only; it never colors or chooses a call. */
  gapPct: number | null;
  /** Dollars given up by selling at the bid instead of the mid, for these contracts. Null without a usable bid. */
  bidMidCost: number | null;
  headsUp: string;
  /** Plain words about thin open interest on this call; null when it is well traded. */
  oiNote: string | null;
  cell: CcGridCell;
}

export const CC_BLOCKED_TEXT: Record<CcBlockedReason, string> = {
  'no-market': 'Nobody trades this call (no open interest).',
  'no-quote': 'No usable price (one side missing).',
  'crossed-quote': 'The price is crossed (bid above ask).',
  'no-delta': 'No chance-of-assignment figure from the broker.',
};

export interface CcCardModel {
  /** Calls that come out even or ahead if called away, best pay first. */
  ahead: CcCardRow[];
  /** Calls that lose money if called away, smallest loss first. */
  loss: CcCardRow[];
  /** Calls with no cost basis: shown, net is a dash. */
  unknownCost: CcCardRow[];
  blocked: Array<CcBlockedCall & { why: string }>;
  blockedTotal: number;
  /** CC-COST-STRIKE-0001: first strike at or above cost, per expiration. `row` is null when it cannot be sold. */
  costStrikes: Array<CcCostStrike & { key: string; row: CcCardRow | null }>;
  /** Calls the scan left out of the list, counted so nothing disappears silently. */
  leftOut: { inTheMoney: number; farOtm: number; earnings: number; truncated: number };
}

const oneInOf = (d: number) => (d > 0 && d <= 1 ? Math.max(1, Math.round(1 / d)) : null);

export function ccOiNote(r: { thinOi: boolean; openInterest?: number; oiMin?: number }): string | null {
  if (!r.thinOi) return null;
  return typeof r.openInterest === 'number' ? `Open interest is ${r.openInterest}${typeof r.oiMin === 'number' ? `, under your ${r.oiMin} minimum` : ''}: few traders hold this call, so fills can be harder.` : 'Few traders on this call.';
}

export function ccHeadsUp(r: { bidMidCost: number | null; gapPct: number | null; net: number | null; thinOi: boolean; openInterest?: number; oiMin?: number }): string {
  const bits: string[] = [];
  if (r.net !== null && r.net < 0) bits.push(`You lose $${Math.abs(Math.round(r.net))} if it is called.`);
  if (r.bidMidCost !== null) bits.push(`Selling at the bid instead of the mid gives up about $${r.bidMidCost.toLocaleString('en-US')}${r.gapPct !== null ? ` (the gap is ${Math.round(r.gapPct)}% of the mid)` : ''}.`);
  const oi = ccOiNote(r);
  if (oi) bits.push(oi);
  return bits.join(' ') || 'No notes.';
}

export function buildCcCardModel(grid: CcGrid, blocked?: { calls: CcBlockedCall[]; total: number } | null): CcCardModel {
  const shares = Math.max(1, grid.contracts) * 100;
  const ahead: CcCardRow[] = [];
  const loss: CcCardRow[] = [];
  const unknownCost: CcCardRow[] = [];
  const toRow = (cell: CcGridCell): CcCardRow => {
    const net = grid.basis === null ? null : netIfCalledDollars(cell.strike, cell.premiumPerShare, grid.basis, shares);
    const gapPct = ccPriceGapPct(cell.bid, cell.ask);
    const bidMidCost = ccBidMidCost(cell.premiumPerShare, cell.bid, Math.max(1, grid.contracts));
    const row: CcCardRow = {
      key: `${cell.expiration}|${cell.strike}`, expiration: cell.expiration, dte: cell.dte, strike: cell.strike,
      collect: cell.premiumTotal, net, chance: cell.delta, oneIn: oneInOf(cell.delta), gapPct, bidMidCost,
      headsUp: ccHeadsUp({ bidMidCost, gapPct, net, thinOi: cell.thinOi, openInterest: cell.openInterest, oiMin: grid.oiMin }),
      oiNote: ccOiNote({ thinOi: cell.thinOi, openInterest: cell.openInterest, oiMin: grid.oiMin }), cell,
    };
    return row;
  };
  for (const cell of grid.cells) {
    const row = toRow(cell);
    const bucket = ccBucket({ strike: cell.strike, bid: cell.bid, mid: cell.premiumPerShare, openInterest: cell.openInterest, costBasis: grid.basis });
    if (bucket === 'NO_LOSS') ahead.push(row);
    else if (bucket === 'LOSS') loss.push(row);
    else if (bucket === 'UNKNOWN_COST') unknownCost.push(row);
    // NOT_ORDERABLE cells are not listed as sellable; the blocked list carries those with reasons.
  }
  ahead.sort((a, b) => a.dte - b.dte || a.strike - b.strike);
  loss.sort((a, b) => a.dte - b.dte || b.strike - a.strike);
  const calls = (blocked?.calls ?? []).map(c => ({ ...c, why: CC_BLOCKED_TEXT[c.reason] }));
  const sellable = [...ahead, ...loss, ...unknownCost];
  const costStrikes = (grid.costStrikes ?? []).map(c => {
    const key = `${c.expiration}|${c.strike}`;
    return { ...c, key, row: sellable.find(r => r.key === key) ?? (c.cell ? toRow(c.cell) : null) };
  });
  return {
    ahead, loss, unknownCost, costStrikes, blocked: calls, blockedTotal: blocked?.total ?? calls.length,
    leftOut: { inTheMoney: grid.left.inTheMoney, farOtm: grid.left.farOtm, earnings: grid.left.earnings, truncated: grid.left.truncated },
  };
}

// ── Start here ──────────────────────────────────────────────────────────────────
const money = (n: number) => `$${Math.round(Math.abs(n)).toLocaleString('en-US')}`;
const strikeText = (n: number) => `$${Number.isInteger(n) ? n : n.toFixed(2)}`;
const chanceText = (r: CcCardRow) => (r.oneIn !== null ? `roughly 1 in ${r.oneIn} chance it is called` : 'chance of being called unknown');

/** One plain sentence per call: what it pays, when it expires, what you net if called. */
export function ccStartSentence(r: CcCardRow): string {
  const when = `${ccExpirationLabel(r.expiration)}, ${r.dte} days`;
  const net = r.net === null ? 'net if called: cost unknown' : r.net >= 0 ? `if called you net ${money(r.net)} profit` : `if called you lose ${money(r.net)}`;
  return `${strikeText(r.strike)} call: pays ${money(r.collect)} (expires ${when}); ${net}; ${chanceText(r)}.`;
}

export interface CcStartHere {
  holding: string;
  lines: string[];
  /** Key of the row to tag "Screener pick", when the scan's pick is in the list. */
  pickKey: string | null;
}

export function buildCcStartHere(model: CcCardModel, i: { symbol: string; shares: number; basis: number | null; paidBasis?: number | null; price: number | null; pick?: { expiration: string; strike: number } | null }): CcStartHere {
  const down = i.basis !== null && i.price !== null ? (i.price - i.basis) * i.shares : null;
  const holding = `You own ${i.shares} ${i.symbol}${i.basis === null ? '' : i.paidBasis != null ? `: $${i.paidBasis.toFixed(2)} paid, $${i.basis.toFixed(2)} after put premium` : ` at $${i.basis.toFixed(2)}`}${i.price !== null ? `, now ${'$' + i.price.toFixed(2)}` : ''}${down === null ? '' : down < 0 ? `, down ${money(down)}` : `, up ${money(down)}`}.`;
  const lines: string[] = [];
  const pickRow = i.pick ? [...model.ahead, ...model.loss, ...model.unknownCost].find(r => r.expiration === i.pick!.expiration && r.strike === i.pick!.strike) ?? null : null;
  const aheadTop = [pickRow && pickRow.net !== null && pickRow.net >= 0 ? pickRow : null, ...model.ahead].filter((r, k, a): r is CcCardRow => r !== null && a.indexOf(r) === k).slice(0, 2);
  for (const r of aheadTop) lines.push(ccStartSentence(r));
  if (aheadTop.length === 0 && model.loss.length > 0) lines.push('No call comes out even or ahead if it is called away.');
  const bestLoss = model.loss.reduce<CcCardRow | null>((b, r) => (b === null || r.collect > b.collect ? r : b), null);
  if (bestLoss) lines.push(`Pays more, but loses money if called: ${ccStartSentence(bestLoss)}`);
  if (model.ahead.length + model.loss.length + model.unknownCost.length === 0) lines.push('No call in this window can be sold.');
  return { holding, lines, pickKey: pickRow ? pickRow.key : null };
}

// ── Details ─────────────────────────────────────────────────────────────────────
export interface CcExpiryResult { price: number; called: boolean; net: number | null }

/** Where the stock ends up on expiry and what you net, for this one call. */
export function ccExpiryResults(i: { strike: number; premiumPerShare: number; basis: number | null; shares: number; prices?: number[] }): CcExpiryResult[] {
  const prices = i.prices ?? [i.strike + 3, i.strike + 1, i.strike, i.strike - 2, i.strike - 3, i.strike - 5].filter(p => p > 0);
  return prices.map(p => {
    const called = p >= i.strike;
    const stockEnd = called ? i.strike : p;
    const net = i.basis === null ? null : Math.round(((stockEnd - i.basis) * i.shares + i.premiumPerShare * i.shares) * 100) / 100;
    return { price: p, called, net };
  });
}

export interface CcSellAgainRow { sales: number; endsOn: string; totalPremium: number; costBasisAfter: number; stillUnderWater: number; recovered: boolean }
export interface CcSellAgain { summary: CcPremiumOverTime; rows: CcSellAgainRow[]; sentence: string }

const addDays = (iso: string, days: number): string => {
  const [y, m, d] = iso.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + days));
  return t.toISOString().slice(0, 10);
};

/** Sell the same call again every `dte` days. Dates are today + k x dte. An estimate: same mid, flat stock, no exercise. */
export function ccSellAgain(i: { today: string; cost: number | null; price: number | null; mid: number; dte: number; shares?: number }): CcSellAgain | null {
  const o = premiumOverTime({ cost: i.cost, price: i.price, mid: i.mid, dte: i.dte, shares: i.shares });
  if (o === null) return null;
  const rows = o.steps.map(s => ({ sales: s.sales, endsOn: addDays(i.today, s.sales * i.dte), totalPremium: s.totalPremium, costBasisAfter: s.costBasisAfter, stillUnderWater: s.stillUnderWater, recovered: s.recovered }));
  // Only whole calls can be sold, so round up from the unrounded figure.
  const wholeSales = o.salesToRecover === null ? 0 : Math.ceil((i.cost! - i.price!) / i.mid - 1e-9);
  const sentence = o.salesToRecover === null
    ? `Each sale pays ${money(o.premiumPerSale)} every ${i.dte} days (about ${money(o.perDay)} a day).`
    : `About ${wholeSales} ${wholeSales === 1 ? 'sale' : 'sales'} (${wholeSales * i.dte} days) to bring your cost down to today's price, at ${money(o.premiumPerSale)} per sale every ${i.dte} days.`;
  return { summary: o, rows, sentence };
}

// ── Goal recommendation (Dean 12/7: "tell me what I should do") ─────────────────────────────────
export type CcCardGoal = CcGoal | 'recover';
export const CC_RECOVER_LABEL = 'Recover my cost';

export interface CcGoalRecommendation {
  goal: CcCardGoal;
  label: string;
  row: CcCardRow;
  /** What the call pays now, dollars (income). */
  income: number;
  /** Stock gain or loss if called: (strike - cost) x shares. Null without a cost basis. */
  stock: number | null;
  /** Income plus stock gain or loss if called. Null without a cost basis. */
  total: number | null;
  sentence: string;
  /** Why this call was picked for the goal, in plain words. */
  why: string;
  /** Both outcomes in plain words, the likelier one first. */
  outcomes: string;
}

const usd = (n: number) => `$${Math.round(Math.abs(n)).toLocaleString('en-US')}`;
const signedUsd = (n: number) => `${n < 0 ? '-' : '+'}${usd(n)}`;

/** Two outcomes, likelier first: not called (keep the premium and the shares) and called (shares sold at the strike). Chances come from the call's delta. */
export function ccOutcomeLine(row: CcCardRow, shares: number): string {
  const called = Math.round(row.chance * 100);
  const notCalled = 100 - called;
  const keep = `Not called (${notCalled}%): you keep ${usd(row.collect)} and your ${shares} shares.`;
  const sold = `Called (${called}%): your shares sell at ${row.strike % 1 === 0 ? `$${row.strike}` : `$${row.strike.toFixed(2)}`}${row.net === null ? '.' : ` for a total of ${signedUsd(row.net)}.`}`;
  return notCalled >= called ? `Most likely, ${keep} Less likely, ${sold}`.replace('Most likely, Not', 'Most likely: not').replace('Less likely, Called', 'Less likely: called') : `Most likely, ${sold} Less likely, ${keep}`.replace('Most likely, Called', 'Most likely: called').replace('Less likely, Not', 'Less likely: not');
}

const goalWords: Record<CcCardGoal, string> = {
  recover: 'If it is called you still come out even or ahead once the premium is counted (the shares alone may sell below your cost). Pays the most among calls like that.',
  upside: 'Keeps more of the stock\'s upside: it is less likely to be called.',
  balanced: 'A middle path between income and keeping your shares.',
  income: 'Pays more now, and is more likely to be called.',
};

/** One recommended call for the goal, from every sellable call. A wide price gap does not rule a call out; it is flagged on the row. */
export function ccGoalRecommendation(model: CcCardModel, grid: CcGrid, goal: CcCardGoal, shares: number, expiration?: string | null): CcGoalRecommendation | null {
  const inExpiry = (r: CcCardRow) => !expiration || r.expiration === expiration;
  if (goal === 'recover') {
    // Strike at or above cost: being called is never a loss. Most premium wins; a lower chance of being called breaks ties.
    const aheadHere = model.ahead.filter(inExpiry);
    // Well-traded calls first; if every such call is thin, pick among them and say so.
    const liquidAhead = aheadHere.filter(r => !r.cell.thinOi);
    const best = (liquidAhead.length > 0 ? liquidAhead : aheadHere).sort((a, b) => b.collect - a.collect || a.chance - b.chance)[0];
    if (!best) return null;
    const thinAhead = aheadHere.length - liquidAhead.length;
    const stock = grid.basis === null ? null : Math.round((best.strike - grid.basis) * shares * 100) / 100;
    const chance = best.oneIn !== null ? ` Roughly 1 in ${best.oneIn} chance it is called.` : '';
    const thinNote = best.cell.thinOi ? ' Every such call is thinly traded.' : thinAhead > 0 ? ` Skipped ${thinAhead} thinly traded call${thinAhead === 1 ? '' : 's'}.` : '';
    const why = `Why this one: of the calls that never lose money if called (premium included), this pays the most (${Math.round(best.chance * 100)}% chance of being called).${thinNote}`;
    return { goal, label: CC_RECOVER_LABEL, row: best, income: best.collect, stock, total: best.net, sentence: `${goalWords.recover}`, why, outcomes: ccOutcomeLine(best, shares) };
  }
  const rows = [...model.ahead, ...model.loss, ...model.unknownCost].filter(inExpiry);
  if (rows.length === 0) return null;
  const cell = pickDefaultAnchor(rows.map(r => r.cell), goal);
  const row = cell ? rows.find(r => r.cell === cell) ?? null : null;
  if (!row) return null;
  const stock = grid.basis === null ? null : Math.round((row.strike - grid.basis) * shares * 100) / 100;
  const total = row.net;
  const chance = row.oneIn !== null ? ` Roughly 1 in ${row.oneIn} chance it is called.` : '';
  const g = CC_GOALS[goal];
  const pct = (n: number) => `${Math.round(n * 100)}%`;
  const inRange = rows.filter(r => cellInGoal(r.cell, goal)).length;
  const mine = Math.round(cell!.delta * 100);
  const thinInRange = rows.filter(r => cellInGoal(r.cell, goal) && r.cell.thinOi).length;
  const thinNote = inRange === 0 ? '' : cell!.thinOi ? ' Every call in this range is thinly traded.' : thinInRange > 0 ? ` Skipped ${thinInRange} thinly traded call${thinInRange === 1 ? '' : 's'}.` : '';
  const why = inRange > 0
    ? `Why this one: ${g.label} looks for calls with a ${pct(g.min)}-${pct(g.max)} chance of being called. This one is ${mine}%, the closest to the middle of that range${inRange > 1 ? ` of ${inRange} calls in range` : ''}.${thinNote}`
    : `Why this one: no call has a ${pct(g.min)}-${pct(g.max)} chance of being called for ${g.label}, so this is the closest (${mine}%).`;
  return { goal, label: g.label, row, income: row.collect, stock, total, sentence: `${goalWords[goal]}`, why, outcomes: ccOutcomeLine(row, shares) };
}

/** Expirations that have at least one sellable call, soonest first, with days. The first is the default for the goal picks. */
export function ccCardExpirations(model: CcCardModel): Array<{ expiration: string; dte: number }> {
  const seen = new Map<string, number>();
  for (const r of [...model.ahead, ...model.loss, ...model.unknownCost]) if (!seen.has(r.expiration)) seen.set(r.expiration, r.dte);
  return Array.from(seen, ([expiration, dte]) => ({ expiration, dte })).sort((a, b) => a.dte - b.dte);
}
