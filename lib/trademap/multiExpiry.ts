// lib/trademap/multiExpiry.ts
//
// OPTMAP-0001 S4e (Alan's spec): summary numbers for a strategy whose legs span two
// expirations, such as a PMCC (long LEAP call, short call that expires first).
// expiryMetrics() and chanceOfProfit() are single-expiration only and return null
// for these, so this module values the position on the EARLIEST expiration date
// with the same model the grid uses (positionAt: Black-Scholes, each leg on its own
// IV, later legs still open and valued by the model), then reads the numbers off
// that curve. Model estimates, not forecasts. Fail closed: null for anything that
// is not a valid debit position with at least two expirations.
//
// The curve above the short strike can flatten and then fall slightly (the short
// call's delta passes the long call's), so max profit is the highest point found,
// reported with the stock price where it occurs.

import { positionAt, validateParams, type PricingParams } from './gridModel';
import { daysBetween, DAYS_PER_YEAR, normCdf } from './pricing';
import { expirationsOf, netDebit as netDebitOf, validateLegs, type TradeLeg } from './strategyLegs';

const STEPS = 4000;

export interface MultiExpiryMetrics {
  /** The earliest expiration: every number below is the position's value on this date. */
  onDate: string;
  /** Dollars paid to open. Positive; a credit position returns null. */
  netDebit: number;
  /** Worst result on the date, a positive dollar amount. */
  maxLoss: number;
  /** Best result on the date, dollars. */
  maxProfit: number;
  /** Stock price where the best result occurs. */
  maxProfitAt: number;
  /** Stock prices where the result crosses zero, ascending. */
  breakevens: number[];
  /** Model chance of finishing profitable on the date; null when the inputs cannot support it. */
  pop: number | null;
}

export function multiExpiryMetrics(
  legs: TradeLeg[],
  spot: number,
  asOf: string,
  params: PricingParams,
  expirationIv: number | null,
): MultiExpiryMetrics | null {
  if (validateLegs(legs) != null || !validateParams(params)) return null;
  if (!Number.isFinite(spot) || spot <= 0) return null;
  const expirations = expirationsOf(legs);
  if (expirations.length < 2) return null;
  const debit = netDebitOf(legs);
  if (debit == null || debit <= 0) return null;
  const onDate = expirations[0];
  const days = daysBetween(asOf, onDate);
  if (days == null || days <= 0) return null;

  const topStrike = Math.max(...legs.map(l => l.strike));
  const hi = Math.max(spot, topStrike) * 4;
  const step = hi / STEPS;
  const xs: number[] = [];
  const pls: number[] = [];
  for (let i = 1; i <= STEPS; i += 1) {
    const x = i * step;
    const cell = positionAt(legs, x, onDate, params);
    if (cell == null) return null;
    xs.push(x);
    pls.push(cell.pl);
  }

  let best = -Infinity;
  let bestAt = xs[0];
  let worst = Infinity;
  for (let i = 0; i < xs.length; i += 1) {
    if (pls[i] > best) { best = pls[i]; bestAt = xs[i]; }
    if (pls[i] < worst) worst = pls[i];
  }
  const breakevens: number[] = [];
  for (let i = 0; i + 1 < xs.length; i += 1) {
    if (pls[i] === 0) breakevens.push(xs[i]);
    else if (pls[i] * pls[i + 1] < 0) breakevens.push(xs[i] + (-pls[i] * (xs[i + 1] - xs[i])) / (pls[i + 1] - pls[i]));
  }

  let pop: number | null = null;
  if (expirationIv != null && Number.isFinite(expirationIv) && expirationIv > 0) {
    const t = days / DAYS_PER_YEAR;
    const sigma = expirationIv * params.ivMultiplier;
    const sd = sigma * Math.sqrt(t);
    const mean = Math.log(spot) + (params.riskFreeRate - params.dividendYield - (sigma * sigma) / 2) * t;
    const cdf = (x: number) => (x <= 0 ? 0 : normCdf((Math.log(x) - mean) / sd));
    let p = pls[0] > 0 ? cdf(xs[0]) : 0;
    for (let i = 0; i + 1 < xs.length; i += 1) {
      if ((pls[i] + pls[i + 1]) / 2 > 0) p += cdf(xs[i + 1]) - cdf(xs[i]);
    }
    if (pls[pls.length - 1] > 0) p += 1 - cdf(xs[xs.length - 1]);
    pop = Math.min(1, Math.max(0, p));
  }

  return { onDate, netDebit: debit, maxLoss: Math.max(0, -worst), maxProfit: best, maxProfitAt: bestAt, breakevens, pop };
}
