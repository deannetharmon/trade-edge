// lib/portfolio/ccManage.ts
// CC-MANAGE-0001 (mock ManageCCV2): the plain state of one OPEN covered call. Pure; display only (no order logic).
// HOLD = nothing to do; DECIDE = in the money; below your cost = HOLD with the locked loss shown. No RSI (RSI only gates opening a call).

export type CcManageState = 'hold' | 'decide' | 'locked';

export interface CcManageInput {
  strike: number;
  stockPrice: number | null;
  /** Your cost per share (one resolver: typed > after put premium > broker). Null when unknown. */
  cost: number | null;
  contracts: number;
  /** Premium collected per share when the call was sold. */
  creditPerShare: number | null;
  /** What it costs to buy the call back now, per share (mark). */
  buybackPerShare: number | null;
}

export interface CcManageView {
  state: CcManageState;
  /** Plain headline, e.g. "Out of the money $2.50", "In the money $0.40", "Below your cost: $264 loss if called". */
  moneyness: string | null;
  headline: string;
  /** Shares sold at the strike, all in: (strike - cost) x shares + premium kept. Null when cost or premium is unknown. */
  ifCalled: number | null;
  /** Net result of buying the call back now: premium kept minus buyback. Null when either is unknown. */
  buyBackNet: number | null;
}

const usd0 = (v: number) => `${v < 0 ? '−' : ''}$${Math.round(Math.abs(v)).toLocaleString('en-US')}`;
const usd2 = (v: number) => `$${Math.abs(v).toFixed(2)}`;

export function ccManageView(i: CcManageInput): CcManageView {
  const shares = i.contracts * 100;
  const price = i.stockPrice != null && Number.isFinite(i.stockPrice) ? i.stockPrice : null;
  const cost = i.cost != null && i.cost > 0 ? i.cost : null;
  const credit = i.creditPerShare != null && Number.isFinite(i.creditPerShare) ? i.creditPerShare : null;
  const ifCalled = cost != null && credit != null ? Math.round(((i.strike - cost) + credit) * shares) : null;
  const buyBackNet = credit != null && i.buybackPerShare != null && Number.isFinite(i.buybackPerShare) ? Math.round((credit - i.buybackPerShare) * shares) : null;
  const itm = price != null && price > i.strike;
  const below = cost != null && i.strike < cost;
  const moneyness = price == null ? null : itm ? `In the money ${usd2(price - i.strike)}` : `Out of the money ${usd2(i.strike - price)}`;
  if (below && ifCalled != null && ifCalled < 0) {
    return { state: 'locked', moneyness: `Below your cost: ${usd0(Math.abs(ifCalled))} loss if called`, headline: `Strike ${usd2(i.strike)} is below your cost ${usd2(cost!)}. If called: ${usd0(Math.abs(ifCalled))} loss.`, ifCalled, buyBackNet };
  }
  if (itm) {
    return { state: 'decide', moneyness, headline: `Stock ${usd2(price!)}, above your ${usd2(i.strike)} strike.`, ifCalled, buyBackNet };
  }
  return { state: 'hold', moneyness, headline: price != null ? `Stock ${usd2(price)}, strike ${usd2(i.strike)}. Nothing to do now.` : 'Nothing to do now.', ifCalled, buyBackNet };
}
