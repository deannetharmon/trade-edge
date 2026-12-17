// features/portfolio/positions-workspace/useEquityChanges.ts

// EQUITY-CHANGE-0001: loads the recent stock trades and daily closes behind the Equity 1D and 1W figures.
// Refetches when a holding or its share count changes; price moves recompute from what is already loaded.

'use client';

import { useEffect, useMemo, useState } from 'react';
import type { EquityHolding } from '@/lib/portfolio-snapshot/types';
import { todayNewYork } from '@/lib/portfolio-data/balancePerformance';
import { addDays } from '@/lib/portfolio-data/nlvSparkline';
import type { BrokerTx } from '@/lib/portfolio-data/equityBackfill';
import { equityChange, equityChangeKey, type EquityChange } from '@/lib/portfolio-data/equityChange';

interface Loaded {
  signature: string;
  transactions: Map<string, BrokerTx[] | null>;
  closes: Map<string, Map<string, number> | null>;
}

const sharesOf = (h: EquityHolding) => (h.direction === 'Short' ? -Math.abs(h.quantity) : Math.abs(h.quantity));

/** null when any page fails or the list is too long to read whole: a partial list would give a wrong figure. */
async function loadTransactions(accountNumber: string, from: string): Promise<BrokerTx[] | null> {
  const all: BrokerTx[] = [];
  for (let page = 0; page < 8; page += 1) {
    const path = `/accounts/${accountNumber}/transactions?start-date=${from}&per-page=250&page-offset=${page}`;
    const res = await fetch(`/api/tastytrade/proxy?path=${encodeURIComponent(path)}`, { headers: { Accept: 'application/json' }, cache: 'no-store' });
    if (!res.ok) return null;
    const items: BrokerTx[] | undefined = (await res.json())?.data?.items;
    if (!Array.isArray(items)) return null;
    all.push(...items);
    if (items.length < 250) return all;
  }
  return null;
}

async function loadCloses(symbol: string): Promise<Map<string, number> | null> {
  const res = await fetch(`/api/chart-history?symbol=${encodeURIComponent(symbol)}&years=1`);
  if (!res.ok) return null;
  const rows = (await res.json())?.closes as Array<{ t: number; c: number }> | undefined;
  if (!Array.isArray(rows) || rows.length === 0) return null;
  return new Map(rows.map(r => [new Date(r.t * 1000).toLocaleDateString('en-CA', { timeZone: 'America/New_York' }), r.c] as [string, number]));
}

export function useEquityChanges(holdings: ReadonlyArray<EquityHolding>): Map<string, EquityChange> {
  const todayNy = todayNewYork(Date.now());
  const signature = holdings.length === 0 ? '' : `${todayNy}|${holdings.map(h => `${equityChangeKey(h)}:${sharesOf(h)}`).sort().join(',')}`;
  const [loaded, setLoaded] = useState<Loaded | null>(null);

  useEffect(() => {
    if (!signature || typeof fetch === 'undefined') return;
    let alive = true;
    (async () => {
      const transactions: Loaded['transactions'] = new Map();
      const closes: Loaded['closes'] = new Map();
      // 14 days reaches back past the 1W reference close, holidays included.
      for (const account of Array.from(new Set(holdings.map(h => h.accountNumber)))) {
        transactions.set(account, await loadTransactions(account, addDays(todayNy, -14)).catch(() => null));
      }
      await Promise.all(Array.from(new Set(holdings.map(h => h.symbol))).map(async symbol => {
        closes.set(symbol, await loadCloses(symbol).catch(() => null));
      }));
      if (alive) setLoaded({ signature, transactions, closes });
    })();
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature]);

  return useMemo(() => {
    const out = new Map<string, EquityChange>();
    const none = (reason: string): EquityChange => ({ day: null, dayReason: reason, week: null, weekSince: null });
    for (const h of holdings) {
      const key = equityChangeKey(h);
      if (loaded == null || loaded.signature !== signature) { out.set(key, none('price history still loading')); continue; }
      const transactions = loaded.transactions.get(h.accountNumber);
      const closes = loaded.closes.get(h.symbol);
      if (!transactions) out.set(key, none('broker trade history unavailable'));
      else if (!closes) out.set(key, none('price history unavailable'));
      else out.set(key, equityChange({ symbol: h.symbol, shares: sharesOf(h), price: h.currentPrice, closes, transactions, todayNy }));
    }
    return out;
  }, [holdings, loaded, signature, todayNy]);
}
