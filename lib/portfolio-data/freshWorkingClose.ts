// lib/portfolio-data/freshWorkingClose.ts
//
// ORDER-FRESH-0001: anything that cancels or replaces a working close order re-reads that order from TastyTrade at the
// click, and never trusts the price or id captured when the page loaded.

import { ttFetch } from '@/lib/tastytrade/client';
import { fetchAllComplexOrders, fetchGtcOrders, findProfitGtcOrder } from './acquisition';
import type { Position } from './types';

export type FreshWorkingClose = Pick<Position, 'hasGtc' | 'gtcOrderId' | 'gtcOrderPrice'> & { gtcComplexOrderId: string | null };

/** The position's working close order as TastyTrade has it now. Throws when either order list cannot be read. */
export async function readWorkingCloseNow(pos: Pick<Position, 'accountNumber' | 'legs'>, token: string): Promise<FreshWorkingClose> {
  let live: any, complex: any;
  try {
    [live, complex] = await Promise.all([
      ttFetch(`/accounts/${pos.accountNumber}/orders/live`, token),
      fetchAllComplexOrders(pos.accountNumber, token),
    ]);
  } catch (error) {
    throw new Error(`Could not re-read your working orders from TastyTrade (${error instanceof Error ? error.message : 'unknown error'}). Nothing was cancelled.`);
  }
  const orders = await fetchGtcOrders(pos.accountNumber, token, { rawLiveOrders: live?.data?.items ?? [], rawComplexOrders: complex?.data?.items ?? [] });
  const match = findProfitGtcOrder(pos.legs, orders);
  return {
    hasGtc: match != null,
    gtcOrderId: match?.id ?? null,
    gtcComplexOrderId: match?.complexOrderId ?? null,
    gtcOrderPrice: match ? parseFloat(match.price) || null : null,
  };
}
