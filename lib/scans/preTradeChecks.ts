// lib/scans/preTradeChecks.ts

// PRETRADE-CHECKS-0001 -- the live checks behind the PMCC short-call order dialogs (held-LEAP "Sell Short Call" and the new-entry PMCC ticket).
// Pure: every network read is injected, so the rules are testable without a browser or a broker.
//
// Why this exists (Dean, 2026-11-30, UBER): the dialogs graded the quote age the SCAN had, never refreshed it, so the gate could not clear once the
// scan was more than 15 s old; halt status was only ever read when the event calendar call succeeded; and when that call failed (FMP legacy v3
// endpoints) the dialog said "unavailable" with no reason and no way to retry. This module:
//   1. re-reads the exact option quotes (and their halt flag) when the dialog opens, on Retry, and again right before a dry run or submit;
//   2. reads earnings and ex-dividend dates from the FMP calendar, and falls back to Tastytrade market-metrics when FMP fails;
//   3. returns a plain reason for every check that did not pass.
//
// Policy (Ian): quote age limit is 60 s per leg for these dialogs, the OPTMAP-0001 gate v2 number (the 2026-11-17 spike saw near-the-money UBER legs
// at 29 s in a live market, so 15 s blocks good data). Fail closed: a missing quote, a missing halt flag, or no event source still blocks.

import { evaluateEventRisk, type EventRiskPolicy, type EventRiskResult } from './eventRisk';

export const PRE_TRADE_POLICY: EventRiskPolicy = { version: 'event-risk-v1', quoteMaxAgeSeconds: 60, eventMaxAgeMinutes: 15 };

export interface PreTradeQuote {
  symbol: string;
  bid: number | null;
  ask: number | null;
  ageSeconds: number | null;
  tradingHalted: boolean | null;
}

export interface PreTradeEvents {
  checkedAt: string;
  earningsDate: string | null;
  exDividendDate: string | null;
  splitOrSymbolChangeDate: string | null;
  source: 'fmp' | 'tastytrade';
  /** False when the source has no split / symbol-change data (Tastytrade market-metrics). Shown as a caution, never as a pass. */
  splitChecked: boolean;
}

export interface FmpEventResponse {
  verified?: boolean;
  events?: { checkedAt?: string | null; earningsDate?: string | null; exDividendDate?: string | null; splitOrSymbolChangeDate?: string | null } | null;
}

export interface PreTradeDeps {
  /** Exact option quotes, in any order. Throws with a readable message when the broker read fails. */
  getQuotes: (occSymbols: string[]) => Promise<PreTradeQuote[]>;
  /** The FMP-backed /api/event-risk response. Throws with a readable message on a non-OK response. */
  fetchEventCalendar: (symbol: string, from: string, to: string) => Promise<FmpEventResponse | null>;
  /** Tastytrade market-metrics earnings and ex-dividend dates for the underlying. Null when the provider returns no item. */
  getMetricsEvents: (symbol: string) => Promise<{ earningsDate: string | null; exDividendDate: string | null } | null>;
  now: () => Date;
}

export interface PreTradeCheckResult {
  checkedAt: string;
  occSymbols: string[];
  quotes: PreTradeQuote[];
  /** Why the quote read failed, or null. */
  quoteNote: string | null;
  events: PreTradeEvents | null;
  /** Why no event source worked, or null. */
  eventNote: string | null;
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const message = (e: unknown, fallback: string) => (e instanceof Error && e.message ? e.message : fallback);

/** A usable upcoming date: well-formed, not the provider's 1970 "none" placeholder, and not in the past. */
export function upcomingDate(value: unknown, today: string): string | null {
  if (typeof value !== 'string' || !ISO_DATE.test(value) || value.startsWith('1970-')) return null;
  return value >= today ? value : null;
}

/** Today's date on the US market calendar (New York), so an evening in Utah does not roll the date a day early. */
const localIsoDate = (d: Date) => d.toLocaleDateString('en-CA', { timeZone: 'America/New_York' });

export async function runPreTradeChecks(args: { symbol: string; occSymbols: string[]; shortExpiration: string; deps: PreTradeDeps }): Promise<PreTradeCheckResult> {
  const { symbol, occSymbols, shortExpiration, deps } = args;
  const now = deps.now();
  const today = localIsoDate(now);

  const quotesPromise = deps.getQuotes(occSymbols).then(
    quotes => ({ quotes, note: null as string | null }),
    (e: unknown) => ({ quotes: [] as PreTradeQuote[], note: `Quote refresh failed: ${message(e, 'Tastytrade did not answer')}` }),
  );

  const eventsPromise = (async (): Promise<{ events: PreTradeEvents | null; note: string | null }> => {
    let fmpReason = '';
    try {
      const data = await deps.fetchEventCalendar(symbol, today, shortExpiration);
      if (data?.verified && data.events) {
        const e = data.events;
        return {
          events: {
            checkedAt: e.checkedAt ?? now.toISOString(),
            earningsDate: e.earningsDate ?? null,
            exDividendDate: e.exDividendDate ?? null,
            splitOrSymbolChangeDate: e.splitOrSymbolChangeDate ?? null,
            source: 'fmp', splitChecked: true,
          },
          note: null,
        };
      }
      fmpReason = 'the calendar returned data this app does not recognize';
    } catch (e) {
      fmpReason = message(e, 'the calendar request failed');
    }
    try {
      const m = await deps.getMetricsEvents(symbol);
      if (m) {
        return {
          events: {
            checkedAt: now.toISOString(),
            earningsDate: upcomingDate(m.earningsDate, today),
            exDividendDate: upcomingDate(m.exDividendDate, today),
            splitOrSymbolChangeDate: null,
            source: 'tastytrade', splitChecked: false,
          },
          note: null,
        };
      }
      return { events: null, note: `Event calendar unavailable (${fmpReason}); Tastytrade returned no market data for ${symbol}.` };
    } catch (e) {
      return { events: null, note: `Event calendar unavailable (${fmpReason}); Tastytrade fallback failed: ${message(e, 'no answer')}.` };
    }
  })();

  const [q, ev] = await Promise.all([quotesPromise, eventsPromise]);
  return { checkedAt: now.toISOString(), occSymbols, quotes: q.quotes, quoteNote: q.note, events: ev.events, eventNote: ev.note };
}

export interface PreTradeRow { id: 'quote' | 'halt' | 'events' | 'occ'; ok: boolean; text: string }

export interface PreTradeEvaluation {
  eventRisk: EventRiskResult;
  rows: PreTradeRow[];
  cautions: string[];
  /** True only when every check passed, the OCC review is acknowledged, and the short leg's live bid is positive. */
  clear: boolean;
}

const money = (n: number) => `$${n.toFixed(2)}`;

/**
 * Grades a check result. `requiredOcc` are the legs that must have a fresh two-sided quote (the short call; the new-entry ticket adds the long).
 * The short leg's bid must be positive: selling a call for nothing is not an order.
 */
export function evaluatePreTrade(args: {
  check: PreTradeCheckResult | null;
  shortOcc: string;
  requiredOcc: string[];
  shortExpiration: string;
  longExpiration: string;
  shortIsItmOrNearItm: boolean;
  occAcknowledgedAt: string | null;
  now: Date;
  policy?: EventRiskPolicy;
}): PreTradeEvaluation {
  const policy = args.policy ?? PRE_TRADE_POLICY;
  const { check } = args;
  const rows: PreTradeRow[] = [];
  const cautions: string[] = [];

  // Quote and halt.
  const required = check ? args.requiredOcc.map(sym => check.quotes.find(q => q.symbol === sym) ?? null) : [];
  const quoteProblems: string[] = [];
  if (!check) quoteProblems.push('Checking the live quote…');
  else if (check.quoteNote) quoteProblems.push(check.quoteNote);
  else {
    args.requiredOcc.forEach((sym, i) => {
      const q = required[i];
      if (!q) { quoteProblems.push(`Tastytrade returned no quote for ${sym.trim()}.`); return; }
      if (q.bid == null || q.ask == null || q.ask < q.bid || (sym === args.shortOcc && !(q.bid > 0))) { quoteProblems.push(`No two-sided quote for ${sym.trim()} (bid ${q.bid ?? '—'}, ask ${q.ask ?? '—'}).`); return; }
      if (q.ageSeconds == null) { quoteProblems.push(`Tastytrade did not timestamp the ${sym.trim()} quote.`); return; }
      if (q.ageSeconds > policy.quoteMaxAgeSeconds) quoteProblems.push(`The ${sym.trim()} quote is ${Math.round(q.ageSeconds)}s old (limit ${policy.quoteMaxAgeSeconds}s).`);
    });
  }
  const quoteOk = quoteProblems.length === 0;
  const shortQuote = check?.quotes.find(q => q.symbol === args.shortOcc) ?? null;
  rows.push({
    id: 'quote', ok: quoteOk,
    text: quoteOk && shortQuote
      ? `Live quote: bid ${money(shortQuote.bid as number)} / ask ${money(shortQuote.ask as number)}, ${Math.round(shortQuote.ageSeconds as number)}s old`
      : quoteProblems.join(' '),
  });

  const haltValues = required.filter((q): q is PreTradeQuote => q != null).map(q => q.tradingHalted);
  const anyHalted = haltValues.some(h => h === true);
  const haltKnown = check != null && !check.quoteNote && haltValues.length === args.requiredOcc.length && haltValues.every(h => h === false);
  rows.push({
    id: 'halt', ok: haltKnown,
    text: haltKnown ? 'Trading status: trading' : anyHalted ? 'Trading is halted on this option.' : !check ? 'Checking trading status…' : check.quoteNote ? 'Trading status unknown because the quote refresh failed.' : 'Tastytrade did not report trading status for this option.',
  });

  // Events.
  const events = check?.events ?? null;
  const ageSeconds = quoteOk ? Math.max(...required.map(q => (q as PreTradeQuote).ageSeconds as number)) : null;
  const eventRisk = evaluateEventRisk({
    now: args.now.toISOString(), shortExpiration: args.shortExpiration, longExpiration: args.longExpiration,
    quoteAgeSeconds: ageSeconds,
    tradingHalted: !check || check.quoteNote || haltValues.length !== args.requiredOcc.length ? null : anyHalted ? true : haltValues.every(h => h === false) ? false : null,
    eventCheckedAt: events?.checkedAt ?? null,
    earningsDate: events?.earningsDate ?? null, exDividendDate: events?.exDividendDate ?? null,
    splitOrSymbolChangeDate: events?.splitOrSymbolChangeDate ?? null,
    shortIsItmOrNearItm: args.shortIsItmOrNearItm,
    standardContract: null, occAcknowledgedAt: args.occAcknowledgedAt,
  }, policy);

  const eventBlockers = eventRisk.blockers.filter(b => /^(Event data|Earnings|Ex-dividend|Split)/.test(b));
  const eventsOk = events != null && eventBlockers.length === 0;
  rows.push({
    id: 'events', ok: eventsOk,
    text: !check ? 'Checking earnings and dividend dates…'
      : events == null ? (check.eventNote ?? 'Earnings and dividend dates are unavailable.')
      : eventBlockers.length > 0 ? eventBlockers.join(' · ')
      : `No earnings or ex-dividend date before ${args.shortExpiration} (${events.source === 'fmp' ? 'FMP calendar' : 'Tastytrade market data'}).`,
  });
  if (events && !events.splitChecked) cautions.push('Split and symbol-change dates were not checked (this data source does not provide them).');
  for (const c of eventRisk.cautions) if (!/OCC contract review acknowledged/.test(c)) cautions.push(c);

  const occOk = Boolean(args.occAcknowledgedAt);
  rows.push({ id: 'occ', ok: occOk, text: occOk ? 'OCC contract review acknowledged.' : 'Tick the OCC contract review box below.' });

  return { eventRisk, rows, cautions, clear: rows.every(r => r.ok) && eventRisk.status === 'CLEAR' };
}
