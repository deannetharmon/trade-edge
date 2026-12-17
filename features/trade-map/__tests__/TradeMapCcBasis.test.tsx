// features/trade-map/__tests__/TradeMapCcBasis.test.tsx

import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

const strikes = [11.8, 12, 12.2, 12.4, 12.6, 12.8, 13];
const later = <T,>(v: T) => new Promise<T>(r => setTimeout(() => r(v), 5));
vi.mock('@/lib/trademap/chain', () => ({
  symbolKey: (s: string) => s,
  fetchNestedChain: () => later([{ date: '2099-12-18', dte: 2, strikes: strikes.map(k => ({ strike: k, call: `C${k}`, put: `P${k}` })) }]),
  fetchMetrics: () => later({ ivByExpiration: { '2099-12-18': 2.6 }, dividendYield: 0, earningsDate: null, ivRankPct: 54 }),
  fetchUnderlyingQuote: () => later({ symbol: 'MULL', price: 11.25, updatedAtMs: Date.now() }),
  fetchOptionQuotes: (_f: unknown, syms: string[]) => later(Object.fromEntries(syms.map(s => [s, { bid: 0.36, ask: 0.38, mid: 0.37, iv: 2.6, delta: 0.28, openInterest: 90, updatedAtMs: Date.now(), halted: false }]))),
}));
vi.mock('@/lib/tastytrade/client', () => ({ ttFetch: vi.fn() }));
vi.mock('@/lib/trademap/headerRsi', () => ({ fetchHeaderRsi: () => later({ daily: null, weekly: null }), formatRsi: () => '-' }));
vi.mock('@/lib/auth/tastytradeToken', () => ({ getAccessToken: () => later('t') }));
vi.mock('@/lib/scans/tastytrade-client', () => ({
  classifyUnderlying: vi.fn(),
  getCoveredCallCapacityReport: () => later({ status: 'ok', bySymbol: { MULL: { sharesOwned: 100, costBasis: 21, costBasisComplete: true } } }),
}));
vi.mock('@/features/screener/useCcBasisSettings', () => ({ fetchCcBasisSettings: () => later({}) }));
vi.mock('@/features/screener/useCcAdjustedBasis', () => ({ useCcAdjustedBasis: (_s: string, shares: number | null) => (shares ? 19.66 : null) }));

import TradeMapView from '../TradeMapView';

describe('Trade Map covered call cost', () => {
  it('uses the cost after put premium, like the card, and shows the broker figure beside it', async () => {
    render(<TradeMapView theme={'dark' as never} prefill={{ symbol: 'MULL', strategy: 'cc', expiry: '2099-12-18', strike: 12.8 }} />);
    expect(await screen.findByText(/after put premium \(broker shows \$21\.00\)/, {}, { timeout: 4000 })).toBeInTheDocument();
    expect(await screen.findByPlaceholderText('19.66')).toBeInTheDocument();
  });
});
