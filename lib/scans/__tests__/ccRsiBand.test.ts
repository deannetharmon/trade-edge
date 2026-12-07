// lib/scans/__tests__/ccRsiBand.test.ts
// CC-VISIBILITY-0001 P3 -- Dean's final RSI rule: bands, floor, exit at strike, breakout check.
import { describe, it, expect } from 'vitest';
import { ccRsiBand, ccBreakoutCheck, type CcBreakoutBar } from '../ccRsiBand';

describe('ccRsiBand (default floor 50)', () => {
  it.each([
    [25, 'wait', null], [35, 'wait', 'Bounce zone'], [30, 'wait', 'Bounce zone'], [40, 'wait', 'Bounce zone'],
    [47, 'wait', null], [49.99, 'wait', null],
    [50, 'none', null], [54, 'none', null], [59.99, 'none', null],
    [60, 'review', null], [62, 'review', null], [69.99, 'review', null],
    [70, 'check_breakout', null], [72, 'check_breakout', null], [95, 'check_breakout', null],
  ])('RSI %s -> %s', (rsi, band, sub) => {
    const b = ccRsiBand({ rsi });
    expect(b.band).toBe(band);
    expect(b.subLabel).toBe(sub);
    expect(b.blocksSell).toBe(false);
  });
  it('METU at 47 is Wait (not a gap between 40 and 50); TQQQ at 40 is Wait with Bounce zone', () => {
    expect(ccRsiBand({ rsi: 47 })).toMatchObject({ band: 'wait', label: 'Wait', subLabel: null });
    expect(ccRsiBand({ rsi: 40 })).toMatchObject({ band: 'wait', label: 'Wait', subLabel: 'Bounce zone' });
  });
  it('labels', () => {
    expect(ccRsiBand({ rsi: 54 }).label).toBeNull();
    expect(ccRsiBand({ rsi: 62 }).label).toBe('Review');
    expect(ccRsiBand({ rsi: 72 }).label).toBe('Check for breakout');
  });
  it('unknown RSI is Wait, still never blocks', () => {
    for (const rsi of [null, undefined, NaN]) expect(ccRsiBand({ rsi })).toMatchObject({ band: 'wait', blocksSell: false });
  });
  it('names the completed bar when given', () => {
    expect(ccRsiBand({ rsi: 47, asOf: 'Fri 12/4' }).reason).toContain("close of Fri 12/4");
  });
});

describe('ccRsiBand with a custom floor', () => {
  it('floor 55 moves Wait up; floor 65 leaves Review above it', () => {
    expect(ccRsiBand({ rsi: 52, floor: 55 }).band).toBe('wait');
    expect(ccRsiBand({ rsi: 55, floor: 55 }).band).toBe('none');
    expect(ccRsiBand({ rsi: 62, floor: 65 }).band).toBe('wait');
    expect(ccRsiBand({ rsi: 66, floor: 65 }).band).toBe('review');
  });
  it('an invalid floor falls back to 50', () => {
    expect(ccRsiBand({ rsi: 49, floor: 0 }).band).toBe('wait');
    expect(ccRsiBand({ rsi: 50, floor: 150 }).band).toBe('none');
  });
});

describe('exit at strike', () => {
  it('bypasses RSI timing at every RSI, with no chip', () => {
    for (const rsi of [25, 47, 62, 72, null]) expect(ccRsiBand({ rsi, exitAtStrike: true })).toMatchObject({ band: 'exit_at_strike', label: null, blocksSell: false });
  });
});

const flat = (n: number, h: number, c: number): CcBreakoutBar[] => Array.from({ length: n }, () => ({ h, c }));

describe('ccBreakoutCheck', () => {
  it('yes: latest close above the highest high of the preceding 20 sessions, both numbers returned', () => {
    const bars = [...flat(19, 10, 9.5), { h: 10.5, c: 10 }, { h: 11.2, c: 11.1 }];
    expect(ccBreakoutCheck(bars)).toEqual({ breakout: true, close: 11.1, priorHigh: 10.5, sessions: 20 });
  });
  it('no: close below the prior 20-session high', () => {
    const bars = [...flat(19, 10, 9.5), { h: 12, c: 10 }, { h: 11.2, c: 11.1 }];
    expect(ccBreakoutCheck(bars)).toMatchObject({ breakout: false, close: 11.1, priorHigh: 12 });
  });
  it('the signal day is excluded: its own high cannot be the bar to beat', () => {
    const bars = [...flat(20, 10, 9.5), { h: 20, c: 11 }];
    expect(ccBreakoutCheck(bars)).toMatchObject({ breakout: true, priorHigh: 10 });
  });
  it('only the 20 sessions before the signal day count; an older high is ignored', () => {
    const bars = [{ h: 50, c: 9 }, ...flat(20, 10, 9.5), { h: 11, c: 10.5 }];
    expect(ccBreakoutCheck(bars)).toMatchObject({ breakout: true, priorHigh: 10 });
  });
  it('a close equal to the prior high is not a breakout', () => {
    expect(ccBreakoutCheck([...flat(20, 10, 9), { h: 10, c: 10 }])).toMatchObject({ breakout: false });
  });
  it('fewer than 21 bars or bad numbers returns null, never a guess', () => {
    expect(ccBreakoutCheck(flat(20, 10, 9))).toBeNull();
    expect(ccBreakoutCheck([...flat(20, 10, 9), { h: 10, c: NaN }])).toBeNull();
    expect(ccBreakoutCheck([{ h: NaN, c: 9 }, ...flat(19, 10, 9), { h: 11, c: 11 }])).toBeNull();
  });
});
