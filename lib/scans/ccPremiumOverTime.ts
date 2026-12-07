// lib/scans/ccPremiumOverTime.ts

// CC-VISIBILITY-0001 item 1f. Pure; no I/O. What a covered call pays for ONE sale and what repeating it adds up to. An estimate
// by assumption: every sale pays today's mid, the stock stays near today's price and the call is not exercised. It never replaces
// the if-called result. Unknown inputs return null, never a guess.

export interface CcPremiumStep {
  /** Number of sales in a row (1-based). */
  sales: number;
  /** Total premium collected across the sales, in dollars (contracts x 100 x mid x sales). */
  totalPremium: number;
  /** Cost basis per share after the premium: cost minus cumulative premium per share. */
  costBasisAfter: number;
  /** Dollars still under water at the current price: (basis after - price) x shares, never below 0. */
  stillUnderWater: number;
  /** True once the basis after is at or below the current price. */
  recovered: boolean;
}

export interface CcPremiumOverTime {
  /** Premium for one sale, in dollars (mid x shares). */
  premiumPerSale: number;
  /** Premium per day: premiumPerSale / dte. */
  perDay: number;
  /** Sales needed to bring the cost basis down to the price: (cost - price) / mid. Null when nothing to recover (price at or above cost). */
  salesToRecover: number | null;
  /** salesToRecover x dte / 30. Null when nothing to recover. */
  monthsToRecover: number | null;
  steps: CcPremiumStep[];
}

const r2 = (n: number) => Math.round(n * 100) / 100;
const r1 = (n: number) => Math.round(n * 10) / 10;
const pos = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n > 0;

export function premiumOverTime(i: { cost: number | null | undefined; price: number | null | undefined; mid: number | null | undefined; dte: number | null | undefined; shares?: number; maxSales?: number }): CcPremiumOverTime | null {
  const shares = i.shares ?? 100;
  const maxSales = i.maxSales ?? 6;
  if (!pos(i.cost) || !pos(i.price) || !pos(i.mid) || !pos(i.dte) || !pos(shares) || !Number.isInteger(maxSales) || maxSales < 1) return null;
  const gap = i.cost - i.price;
  const steps: CcPremiumStep[] = [];
  for (let n = 1; n <= maxSales; n++) {
    const basis = i.cost - i.mid * n;
    steps.push({
      sales: n,
      totalPremium: r2(i.mid * shares * n),
      costBasisAfter: r2(basis),
      stillUnderWater: Math.max(0, Math.round((basis - i.price) * shares)),
      recovered: basis <= i.price + 1e-9,
    });
  }
  const sales = gap > 0 ? gap / i.mid : null;
  return {
    premiumPerSale: r2(i.mid * shares),
    perDay: r2((i.mid * shares) / i.dte),
    salesToRecover: sales === null ? null : r1(sales),
    monthsToRecover: sales === null ? null : r1((sales * i.dte) / 30),
    steps,
  };
}
