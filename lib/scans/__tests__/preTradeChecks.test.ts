// lib/scans/__tests__/preTradeChecks.test.ts

import { describe, expect, it, vi } from 'vitest';
import { evaluatePreTrade, runPreTradeChecks, upcomingDate, type PreTradeDeps, type PreTradeQuote } from '../preTradeChecks';

const NOW = new Date('2026-11-30T15:30:00.000Z'); // 10:30 ET
const SHORT = 'UBER  261211C00071000';
const LONG = 'UBER  270917C00067500';
const quote = (over: Partial<PreTradeQuote> = {}): PreTradeQuote => ({ symbol: SHORT, bid: 0.23, ask: 0.26, ageSeconds: 4, tradingHalted: false, ...over });

function deps(over: Partial<PreTradeDeps> = {}): PreTradeDeps {
  return {
    getQuotes: vi.fn(async () => [quote()]),
    fetchEventCalendar: vi.fn(async () => { throw new Error('FMP earning_calendar failed (403)'); }),
    getMetricsEvents: vi.fn(async () => ({ earningsDate: '2027-02-04', exDividendDate: null })),
    now: () => NOW,
    ...over,
  };
}
const run = (d: PreTradeDeps) => runPreTradeChecks({ symbol: 'UBER', occSymbols: [SHORT], shortExpiration: '2026-12-11', deps: d });
const grade = (check: Awaited<ReturnType<typeof run>> | null, over: Record<string, unknown> = {}) =>
  evaluatePreTrade({ check, shortOcc: SHORT, requiredOcc: [SHORT], shortExpiration: '2026-12-11', longExpiration: '2027-09-17', shortIsItmOrNearItm: false, occAcknowledgedAt: '2026-11-30T15:31:00.000Z', now: NOW, ...over });

describe('runPreTradeChecks', () => {
  it('falls back to Tastytrade market data when the FMP calendar fails, and says splits were not checked', async () => {
    const check = await run(deps());
    expect(check.events?.source).toBe('tastytrade');
    expect(check.events?.splitChecked).toBe(false);
    expect(check.eventNote).toBeNull();
    const v = grade(check);
    expect(v.clear).toBe(true);
    expect(v.cautions.join(' ')).toMatch(/Split and symbol-change dates were not checked/);
  });

  it('uses FMP when it verifies', async () => {
    const check = await run(deps({ fetchEventCalendar: async () => ({ verified: true, events: { checkedAt: NOW.toISOString(), earningsDate: null, exDividendDate: null, splitOrSymbolChangeDate: null } }) }));
    expect(check.events?.source).toBe('fmp');
    expect(grade(check).clear).toBe(true);
  });

  it('falls back when FMP returns unrecognized data', async () => {
    const check = await run(deps({ fetchEventCalendar: async () => ({ verified: false, events: null }) }));
    expect(check.events?.source).toBe('tastytrade');
  });

  it('fails closed with both reasons when no event source works', async () => {
    const check = await run(deps({ getMetricsEvents: async () => { throw new Error('market-metrics (401)'); } }));
    expect(check.events).toBeNull();
    expect(check.eventNote).toMatch(/403/);
    expect(check.eventNote).toMatch(/401/);
    const v = grade(check);
    expect(v.clear).toBe(false);
    expect(v.rows.find(r => r.id === 'events')?.text).toMatch(/403/);
  });

  it('reports a quote read failure with its reason and does not read the halt flag as false', async () => {
    const check = await run(deps({ getQuotes: async () => { throw new Error('Tastytrade API error (401)'); } }));
    const v = grade(check);
    expect(v.rows.find(r => r.id === 'quote')?.text).toMatch(/Quote refresh failed: Tastytrade API error \(401\)/);
    expect(v.rows.find(r => r.id === 'halt')?.ok).toBe(false);
    expect(v.clear).toBe(false);
  });

  it('drops past and 1970 placeholder dates from the fallback', async () => {
    const check = await run(deps({ getMetricsEvents: async () => ({ earningsDate: '2026-10-29', exDividendDate: '1970-01-01' }) }));
    expect(check.events?.earningsDate).toBeNull();
    expect(check.events?.exDividendDate).toBeNull();
    expect(grade(check).clear).toBe(true);
    expect(upcomingDate('2026-11-30', '2026-11-30')).toBe('2026-11-30');
    expect(upcomingDate('2026-11-29', '2026-11-30')).toBeNull();
  });
});

describe('evaluatePreTrade', () => {
  it('passes a fresh, two-sided, not-halted quote at 29 seconds old (the 60 second policy)', async () => {
    const check = await run(deps({ getQuotes: async () => [quote({ ageSeconds: 29 })] }));
    expect(grade(check).clear).toBe(true);
  });

  it('blocks a quote older than 60 seconds and says how old', async () => {
    const check = await run(deps({ getQuotes: async () => [quote({ ageSeconds: 95 })] }));
    const v = grade(check);
    expect(v.clear).toBe(false);
    expect(v.rows.find(r => r.id === 'quote')?.text).toMatch(/95s old \(limit 60s\)/);
  });

  it('blocks a halted option and a missing halt flag', async () => {
    const halted = grade(await run(deps({ getQuotes: async () => [quote({ tradingHalted: true })] })));
    expect(halted.clear).toBe(false);
    expect(halted.rows.find(r => r.id === 'halt')?.text).toMatch(/halted/);
    const unknown = grade(await run(deps({ getQuotes: async () => [quote({ tradingHalted: null })] })));
    expect(unknown.clear).toBe(false);
    expect(unknown.rows.find(r => r.id === 'halt')?.text).toMatch(/did not report/);
  });

  it('blocks a zero bid on the short call and a crossed or one-sided quote', async () => {
    expect(grade(await run(deps({ getQuotes: async () => [quote({ bid: 0 })] }))).clear).toBe(false);
    expect(grade(await run(deps({ getQuotes: async () => [quote({ bid: null })] }))).clear).toBe(false);
    expect(grade(await run(deps({ getQuotes: async () => [quote({ bid: 0.3, ask: 0.2 })] }))).clear).toBe(false);
  });

  it('blocks when the broker returns no quote for the symbol', async () => {
    const v = grade(await run(deps({ getQuotes: async () => [] })));
    expect(v.rows.find(r => r.id === 'quote')?.text).toMatch(/no quote/);
    expect(v.clear).toBe(false);
  });

  it('requires the OCC acknowledgment', async () => {
    const v = grade(await run(deps()), { occAcknowledgedAt: null });
    expect(v.clear).toBe(false);
    expect(v.rows.find(r => r.id === 'occ')?.ok).toBe(false);
  });

  it('blocks earnings on or before the short expiration, with the reason on the events row', async () => {
    const check = await run(deps({ getMetricsEvents: async () => ({ earningsDate: '2026-12-09', exDividendDate: null }) }));
    const v = grade(check);
    expect(v.clear).toBe(false);
    expect(v.rows.find(r => r.id === 'events')?.text).toMatch(/Earnings fall on or before/);
  });

  it('requires both legs for a new entry', async () => {
    const check = await runPreTradeChecks({ symbol: 'UBER', occSymbols: [LONG, SHORT], shortExpiration: '2026-12-11', deps: deps({ getQuotes: async () => [quote()] }) });
    const v = grade(check, { requiredOcc: [LONG, SHORT] });
    expect(v.clear).toBe(false);
    expect(v.rows.find(r => r.id === 'quote')?.text).toMatch(/no quote for UBER\s+270917C00067500/);
  });

  it('shows a checking state, not a pass, before any result', () => {
    const v = grade(null);
    expect(v.clear).toBe(false);
    expect(v.rows.every(r => r.id === 'occ' || !r.ok)).toBe(true);
  });

  it('treats event data older than the 15 minute limit as stale', async () => {
    const check = await run(deps());
    const v = grade(check, { now: new Date(NOW.getTime() + 16 * 60_000) });
    expect(v.clear).toBe(false);
    expect(v.rows.find(r => r.id === 'events')?.text).toMatch(/Event data is unavailable or stale/);
  });
});
