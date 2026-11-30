// lib/scans/preTradeChecksBrowser.ts

// PRETRADE-CHECKS-0001 -- the real, browser-side reads behind runPreTradeChecks. Tastytrade calls must run in the browser (Vercel IPs are blocked).

import { getAccessToken, getExecutableOptionQuotes, getMarketMetrics } from '@/lib/scans/tastytrade-client';
import type { FmpEventResponse, PreTradeDeps } from '@/lib/scans/preTradeChecks';

export const browserPreTradeDeps: PreTradeDeps = {
  getQuotes: async occSymbols => {
    const token = await getAccessToken();
    const quotes = await getExecutableOptionQuotes(occSymbols, token);
    return quotes.map(q => ({ symbol: q.symbol, bid: q.bid, ask: q.ask, ageSeconds: q.ageSeconds, tradingHalted: q.tradingHalted ?? null }));
  },
  fetchEventCalendar: async (symbol, from, to) => {
    const response = await fetch(`/api/event-risk?symbol=${encodeURIComponent(symbol)}&from=${from}&to=${to}`);
    if (!response.ok) {
      const body = await response.json().catch(() => null);
      throw new Error(typeof body?.error === 'string' ? body.error : `Event calendar request failed (${response.status})`);
    }
    return (await response.json()) as FmpEventResponse;
  },
  getMetricsEvents: async symbol => {
    const token = await getAccessToken();
    const [item] = await getMarketMetrics([symbol], token);
    return item ? { earningsDate: item.earningsExpectedDate ?? null, exDividendDate: item.dividendExDate ?? null } : null;
  },
  now: () => new Date(),
};
