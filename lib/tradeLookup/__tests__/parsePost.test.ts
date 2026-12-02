// lib/tradeLookup/__tests__/parsePost.test.ts

// TRADE-LOOKUP-0001: golden fixtures for the pasted-post parser. Every real post Dean shared is here,
// plus the fail-closed cases from the ticket. A new group format gets a fixture before the parser changes.

import { describe, expect, it } from 'vitest';
import { parsePost } from '../parsePost';
import type { ParsedContract, ParsedExit, ParseResult } from '../types';

function contract(text: string): ParsedContract {
  const r: ParseResult = parsePost(text);
  if (r.kind !== 'contract') throw new Error('expected a contract, got ' + JSON.stringify(r));
  return r;
}

function unreadable(text: string): string {
  const r: ParseResult = parsePost(text);
  if (r.kind !== 'unreadable') throw new Error('expected unreadable, got ' + JSON.stringify(r));
  return r.reason;
}

describe('parsePost: cash-secured puts', () => {
  it('NEW CSP SOXL 11/6 $120P @ $5.47', () => {
    const c = contract('NEW CSP SOXL 11/6 $120P @ $5.47');
    expect(c.strategy).toBe('CSP');
    expect(c.ticker).toBe('SOXL');
    expect(c.right).toBe('P');
    expect(c.strike).toBe(120);
    expect(c.expiry).toEqual({ month: 11, day: 6, year: null });
    expect(c.postedPrice).toBe(5.47);
    expect(c.postedAt).toBeNull();
    expect(c.isRollLike).toBe(false);
  });

  it('NEW CSP TQQQ 75.5P 11/6 @ 3.00 (decimal strike, strike before date)', () => {
    const c = contract('NEW CSP TQQQ 75.5P 11/6 @ 3.00');
    expect(c.ticker).toBe('TQQQ');
    expect(c.strike).toBe(75.5);
    expect(c.expiry).toEqual({ month: 11, day: 6, year: null });
    expect(c.postedPrice).toBe(3);
  });

  it('NEW CSP SOXL 75P 4.00 11/13 (bare price before the date)', () => {
    const c = contract('NEW CSP SOXL 75P 4.00 11/13');
    expect(c.ticker).toBe('SOXL');
    expect(c.strike).toBe(75);
    expect(c.expiry).toEqual({ month: 11, day: 13, year: null });
    expect(c.postedPrice).toBe(4);
  });
});

describe('parsePost: covered calls', () => {
  it('ETHU 8/21 15C @ 0.9 COVERED CALLS (no NEW, strategy words at the end)', () => {
    const c = contract('ETHU 8/21 15C @ 0.9 COVERED CALLS');
    expect(c.strategy).toBe('CC');
    expect(c.ticker).toBe('ETHU');
    expect(c.right).toBe('C');
    expect(c.strike).toBe(15);
    expect(c.expiry).toEqual({ month: 8, day: 21, year: null });
    expect(c.postedPrice).toBe(0.9);
  });

  it('BITX 8/28 16C @ 0.39 COVERED CALLS', () => {
    const c = contract('BITX 8/28 16C @ 0.39 COVERED CALLS');
    expect(c.ticker).toBe('BITX');
    expect(c.strike).toBe(16);
    expect(c.expiry).toEqual({ month: 8, day: 28, year: null });
    expect(c.postedPrice).toBe(0.39);
  });

  it('NEW BITX $16C 09/18 (no price, zero-padded date)', () => {
    const c = contract('NEW BITX $16C 09/18');
    expect(c.strategy).toBe('CC');
    expect(c.ticker).toBe('BITX');
    expect(c.strike).toBe(16);
    expect(c.expiry).toEqual({ month: 9, day: 18, year: null });
    expect(c.postedPrice).toBeNull();
  });

  it('NEW BITX $20C 6/18 (a far date still parses; the resolver decides)', () => {
    const c = contract('NEW BITX $20C 6/18');
    expect(c.strike).toBe(20);
    expect(c.expiry).toEqual({ month: 6, day: 18, year: null });
  });
});

describe('parsePost: pasted Discord text', () => {
  it('uses the timestamp as the reference date and does not read it as an expiration', () => {
    const c = contract('Market.Moves.Matt  10/8/26, 9:01 AM\nNEW CSP SOXL 11/6 $120P @ $5.47');
    expect(c.postedAt).toEqual({ year: 2026, month: 10, day: 8 });
    expect(c.expiry).toEqual({ month: 11, day: 6, year: null });
    expect(c.postedPrice).toBe(5.47);
  });

  it('skips the @everyone line, emoji and reaction text', () => {
    const c = contract('Market.Moves.Matt ⚡MM 🔥 6/29/26, 11:18 AM\nETHU 8/21 15C @ 0.9 COVERED CALLS\n@everyone remember we are covering here fully ONLY fo…\n\ncover half if you want a little excitement in your life\n😂 3');
    expect(c.postedAt).toEqual({ year: 2026, month: 6, day: 29 });
    expect(c.ticker).toBe('ETHU');
    expect(c.strike).toBe(15);
    expect(c.isRollLike).toBe(false);
  });

  it('flags a roll-like body but still reads the new call', () => {
    const c = contract('NEW BITX $16C 09/18\nYou can exit the current cc and push this out to a furth…\n@everyone');
    expect(c.ticker).toBe('BITX');
    expect(c.isRollLike).toBe(true);
  });

  it('ignores a bare time such as 7:39 AM', () => {
    const c = contract('7:39 AM\nNEW CSP SOXL 75P 4.00 11/13');
    expect(c.postedAt).toBeNull();
    expect(c.postedPrice).toBe(4);
    expect(c.expiry).toEqual({ month: 11, day: 13, year: null });
  });
});

describe('parsePost: exit posts', () => {
  it('DFEN + GGLL EXIT', () => {
    const r = parsePost('DFEN + GGLL EXIT') as ParsedExit;
    expect(r.kind).toBe('exit');
    expect(r.tickers).toEqual(['DFEN', 'GGLL']);
  });

  it('reads tickers only from the EXIT line, not from the prose below it', () => {
    const r = parsePost('Market.Moves.Matt ⚡MM 🔥 10/12/26, 9:19 AM\n@everyone DFEN + GGLL EXIT\n\nMaking money when the market drops is a gift take it') as ParsedExit;
    expect(r.kind).toBe('exit');
    expect(r.tickers).toEqual(['DFEN', 'GGLL']);
  });
});

describe('parsePost: fails closed', () => {
  it('two expirations', () => {
    expect(unreadable('NEW SOXL 11/6 11/13 120P')).toMatch(/Two expirations found \(11\/6 and 11\/13\)/);
  });

  it('two strikes', () => {
    expect(unreadable('NEW CSP SOXL 11/6 120P 115P')).toMatch(/Two strikes found/);
  });

  it('no contract and no EXIT', () => {
    expect(unreadable('hello world')).toMatch(/No option contract found/);
  });

  it('empty paste', () => {
    expect(unreadable('   ')).toMatch(/Nothing was pasted/);
  });

  it('no expiration', () => {
    expect(unreadable('NEW CSP SOXL $120P @ $5.47')).toMatch(/No expiration date found/);
  });

  it('not a real month/day', () => {
    expect(unreadable('NEW CSP SOXL 13/40 120P')).toMatch(/not a real month\/day/);
  });

  it('two tickers', () => {
    expect(unreadable('NEW CSP SOXL TQQQ 11/6 120P')).toMatch(/More than one ticker found \(SOXL, TQQQ\)/);
  });

  it('lowercase ticker is not guessed', () => {
    expect(unreadable('new csp soxl 11/6 120p')).toMatch(/No ticker found/);
  });

  it('two @ prices', () => {
    expect(unreadable('NEW CSP SOXL 11/6 120P @ 5.47 @ 5.00')).toMatch(/More than one @ price/);
  });

  it('two bare prices', () => {
    expect(unreadable('NEW CSP SOXL 11/6 120P 5.47 5.00')).toMatch(/More than one price/);
  });

  it('CSP keyword with a call strike', () => {
    expect(unreadable('NEW CSP SOXL 11/6 120C')).toMatch(/says CSP but the strike is a call/);
  });

  it('covered-call keyword with a put strike', () => {
    expect(unreadable('SOXL 11/6 120P COVERED CALLS')).toMatch(/says covered call but the strike is a put/);
  });
});

describe('parsePost: loosely written posts (TRADE-LOOKUP-0003)', () => {
  it('MSFU $30 PUT · Dec 18 @ $0.85 entry', () => {
    const c = contract('MSFU $30 PUT · Dec 18 @ $0.85 entry');
    expect(c).toMatchObject({ strategy: 'CSP', ticker: 'MSFU', right: 'P', strike: 30, expiry: { month: 12, day: 18, year: null }, postedPrice: 0.85 });
  });
  it('month names in full, with ordinals and a year', () => {
    expect(contract('Sold MSFU 30 put exp December 18th 2026 for $0.85')).toMatchObject({ ticker: 'MSFU', strike: 30, expiry: { month: 12, day: 18, year: 2026 }, postedPrice: 0.85 });
    expect(contract('CC NVDA 15 call Jan 16 2027 @ $1.2 premium')).toMatchObject({ strategy: 'CC', strike: 15, expiry: { month: 1, day: 16, year: 2027 }, postedPrice: 1.2 });
  });
  it('day before month, and put/call word before the strike', () => {
    expect(contract('18 Dec $30 PUT MSFU credit $0.85')).toMatchObject({ ticker: 'MSFU', strike: 30, expiry: { month: 12, day: 18 }, postedPrice: 0.85 });
    expect(contract('Dec 18 PUT $30 MSFU $0.85 entry')).toMatchObject({ ticker: 'MSFU', strike: 30, expiry: { month: 12, day: 18 }, postedPrice: 0.85 });
  });
  it('price words: at, for, credit, premium, and a whole-dollar price before "entry"', () => {
    expect(contract('TQQQ call $75 Dec 18 at $2.10').postedPrice).toBe(2.1);
    expect(contract('MSFU $30 PUT Dec 18 $1 entry').postedPrice).toBe(1);
  });
  it('a ticker that is also a month word is still the ticker', () => {
    expect(contract('MAR $30 PUT Dec 18 @ 0.85')).toMatchObject({ ticker: 'MAR', strike: 30, expiry: { month: 12, day: 18 } });
    expect(contract('NOV 30 PUT Dec 18 @ 1.10')).toMatchObject({ ticker: 'NOV', strike: 30, expiry: { month: 12, day: 18 } });
    expect(contract('NOV 30 PUT 12/18 @ 1.10')).toMatchObject({ ticker: 'NOV', strike: 30, expiry: { month: 12, day: 18 } });
  });
  it('the same loose post with a numeric date reads the same', () => {
    expect(contract('MSFU $30 PUT · 12/18 @ $0.85 entry')).toEqual(contract('MSFU $30 PUT · Dec 18 @ $0.85 entry'));
  });
  it('still fails closed: lowercase ticker, two dates, two strikes, no date', () => {
    expect(unreadable('msfu $30 put dec 18')).toContain('No ticker found');
    expect(unreadable('MSFU $30 PUT Dec 18 or Jan 15 @ 0.85')).toContain('expiration'); // two month names: nothing is guessed
    expect(unreadable('MSFU $30 PUT 12/18 or 1/15 @ 0.85')).toContain('Two expirations');
    expect(unreadable('MSFU $30 PUT $35 PUT Dec 18 @ 0.85')).toContain('Two strikes');
    expect(unreadable('MSFU $30 PUT @ $0.85 entry')).toContain('No expiration');
  });
  it('the existing strict formats are unchanged', () => {
    expect(contract('NEW CSP SOXL 11/6 $120P @ $5.47')).toMatchObject({ ticker: 'SOXL', strike: 120, expiry: { month: 11, day: 6 }, postedPrice: 5.47 });
  });
});
