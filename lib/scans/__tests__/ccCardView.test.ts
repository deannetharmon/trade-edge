import { describe, it, expect } from 'vitest';
import type { CcGrid, CcGridCell } from '../ccGridTypes';
import { buildCcCardModel, buildCcStartHere, ccExpiryResults, ccSellAgain, ccStartSentence } from '../ccCardView';

const mk = (expiration: string, dte: number, strike: number, bid: number, ask: number, delta: number, basis = 26.94): CcGridCell => {
  const mid = Math.floor(((bid + ask) / 2) * 100 + 1e-9) / 100;
  const prem = Math.round(mid * 100 * 100) / 100;
  return { expiration, dte, strike, delta, bid, ask, premiumPerShare: mid, openInterest: 500, occSymbol: `X${strike}`, wide: false, thinOi: false,
    calledAwayTotal: Math.round(((strike - basis) * 100 + prem) * 100) / 100, calledAwayPct: null, premiumTotal: prem, notCalledBasis: null };
};
const grid: CcGrid = {
  basis: 26.94, floor: 26.94, stockPrice: 23.45, contracts: 1,
  expirations: [{ expiration: '2026-12-18', dte: 11 }, { expiration: '2026-12-24', dte: 17 }],
  cells: [
    mk('2026-12-18', 11, 27, 0.40, 0.50, 0.23), mk('2026-12-18', 11, 28, 0.25, 0.35, 0.17), mk('2026-12-18', 11, 30, 0.05, 0.30, 0.09),
    mk('2026-12-18', 11, 26, 0.65, 0.70, 0.30), mk('2026-12-18', 11, 25, 0.85, 1.15, 0.39), mk('2026-12-18', 11, 24, 1.35, 1.45, 0.48),
    mk('2026-12-24', 17, 25, 1.10, 1.40, 0.43),
  ],
  left: { inTheMoney: 0, belowCost: 0, unusableQuote: 21, earnings: 0, farOtm: 0, truncated: 0 },
};

describe('ccCardView METU fixtures', () => {
  const m = buildCcCardModel(grid);
  it('groups by net if called', () => {
    expect(m.ahead.map(r => r.strike)).toEqual([27, 28, 30]);
    expect(m.loss.map(r => r.net)).toEqual([-27, -94, -154, -69]);
  });
  it('row figures belong to the row', () => {
    const r = (s: number, e = '2026-12-18') => [...m.ahead, ...m.loss].find(x => x.strike === s && x.expiration === e)!;
    expect([r(27).collect, r(27).net]).toEqual([45, 51]);
    expect([r(28).collect, r(28).net]).toEqual([30, 136]);
    expect([r(30).collect, r(30).net]).toEqual([17, 323]);
    expect([r(26).collect, r(26).net]).toEqual([67, -27]);
    expect([r(25).collect, r(25).net]).toEqual([100, -94]);
    expect([r(24).collect, r(24).net]).toEqual([140, -154]);
    expect([r(25, '2026-12-24').collect, r(25, '2026-12-24').net]).toEqual([125, -69]);
  });
  it('chance is the delta; Bid-Mid cost is the premium minus the bid, in dollars', () => {
    const r27 = m.ahead.find(x => x.strike === 27)!;
    expect(r27.chance).toBe(0.23);
    expect(r27.oneIn).toBe(4);
    // bid 0.40, mid 0.45: 5 cents a share x 100.
    expect(r27.bidMidCost).toBe(5);
    expect(r27.headsUp).toContain('gives up about $5');
    expect(r27.headsUp).not.toMatch(/Poor|Good|OK/);
    // bid 0.65, mid 0.67: 2 cents a share.
    expect(m.loss.find(x => x.strike === 26)!.bidMidCost).toBe(2);
  });
  it('shows paid cost and cost after put premium, and whole sales to recover', () => {
    const s = buildCcStartHere(m, { symbol: 'METU', shares: 100, basis: 26.94, paidBasis: 28.5, price: 23.46 });
    expect(s.holding).toBe('You own 100 METU: $28.50 paid, $26.94 after put premium, now $23.46, down $348.');
    const a = ccSellAgain({ today: '2026-12-07', cost: 26.94, price: 23.46, mid: 0.97, dte: 17 })!;
    expect(a.sentence).toContain('About 4 sales (68 days)');
  });

  it('start here sentence', () => {
    const s = buildCcStartHere(m, { symbol: 'METU', shares: 100, basis: 26.94, price: 23.45, pick: { expiration: '2026-12-18', strike: 27 } });
    expect(s.holding).toBe('You own 100 METU at $26.94, now $23.45, down $349.');
    expect(s.pickKey).toBe('2026-12-18|27');
    expect(s.lines[0]).toBe('$27 call: pays $45 (expires Dec 18, 11 days); if called you net $51 profit; roughly 1 in 4 chance it is called.');
    expect(s.lines[s.lines.length - 1]).toContain('loses money if called');
    expect(ccStartSentence(m.loss.find(x => x.strike === 26)!)).toContain('you lose $27');
  });
  it('expiry results for $27', () => {
    const r = ccExpiryResults({ strike: 27, premiumPerShare: 0.45, basis: 26.94, shares: 100, prices: [30, 28, 27, 25, 24, 22] });
    expect(r.map(x => x.net)).toEqual([51, 51, 51, -149, -249, -449]);
  });
  it('sell again for $27 and $26', () => {
    const a = ccSellAgain({ today: '2026-12-07', cost: 26.94, price: 23.45, mid: 0.45, dte: 11 })!;
    expect(a.rows.map(x => x.endsOn)).toEqual(['2026-12-18', '2026-12-29', '2027-01-09', '2027-01-20', '2027-01-31', '2027-02-11']);
    expect(a.rows.map(x => x.totalPremium)).toEqual([45, 90, 135, 180, 225, 270]);
    expect(a.rows.map(x => x.costBasisAfter)).toEqual([26.49, 26.04, 25.59, 25.14, 24.69, 24.24]);
    expect(a.rows.map(x => x.stillUnderWater)).toEqual([304, 259, 214, 169, 124, 79]);
    const b = ccSellAgain({ today: '2026-12-07', cost: 26.94, price: 23.45, mid: 0.67, dte: 11 })!;
    expect(b.rows[5].totalPremium).toBe(402);
    expect(b.rows.findIndex(x => x.recovered)).toBe(5);
  });
  it('fails closed without cost', () => {
    const g2 = { ...grid, basis: null };
    const m2 = buildCcCardModel(g2);
    expect(m2.unknownCost.length).toBe(7);
    expect(m2.unknownCost[0].net).toBeNull();
    expect(ccSellAgain({ today: '2026-12-07', cost: null, price: 23.45, mid: 0.45, dte: 11 })).toBeNull();
  });
});

import { ccGoalRecommendation } from '../ccCardView';
describe('goal recommendation (METU)', () => {
  const m = buildCcCardModel(grid);
  it('one call per goal, with income, stock and total', () => {
    const up = ccGoalRecommendation(m, grid, 'upside', 100)!;
    expect(up.row.strike).toBe(28);
    expect([up.income, up.stock, up.total]).toEqual([30, 106, 136]);
    const bal = ccGoalRecommendation(m, grid, 'balanced', 100)!;
    expect(bal.row.strike).toBe(26);
    expect([bal.income, bal.stock, bal.total]).toEqual([67, -94, -27]);
  });
  it('fails closed with no calls and no cost', () => {
    expect(ccGoalRecommendation(buildCcCardModel({ ...grid, cells: [] }), { ...grid, cells: [] }, 'balanced', 100)).toBeNull();
    const g2 = { ...grid, basis: null };
    const r = ccGoalRecommendation(buildCcCardModel(g2), g2, 'balanced', 100)!;
    expect(r.stock).toBeNull();
    expect(r.total).toBeNull();
  });
});

import { ccCardExpirations } from '../ccCardView';
describe('goal picks stay inside the selected expiration', () => {
  const m = buildCcCardModel(grid);
  it('expirations soonest first; picks restricted to one', () => {
    expect(ccCardExpirations(m)).toEqual([{ expiration: '2026-12-18', dte: 11 }, { expiration: '2026-12-24', dte: 17 }]);
    const d24 = ccGoalRecommendation(m, grid, 'balanced', 100, '2026-12-24')!;
    expect([d24.row.expiration, d24.row.strike]).toEqual(['2026-12-24', 25]);
    expect(ccGoalRecommendation(m, grid, 'upside', 100, '2026-12-18')!.row.strike).toBe(28);
  });
});

describe('why this pick', () => {
  it('explains the goal range and the call chance', () => {
    const m = buildCcCardModel(grid);
    const r = ccGoalRecommendation(m, grid, 'balanced', 100, '2026-12-18')!;
    expect(r.why).toMatch(/^Why this one: Balanced looks for calls with a 20%-35% chance of being called\. This one is \d+%/);
  });
});

describe('Recover my cost goal', () => {
  const m = buildCcCardModel(grid);
  it('picks the highest premium among calls that are even or ahead if called', () => {
    const r = ccGoalRecommendation(m, grid, 'recover', 100)!;
    expect(r.row.net).not.toBeNull();
    expect(r.row.net!).toBeGreaterThanOrEqual(0);
    expect(r.row.collect).toBe(Math.max(...m.ahead.map(x => x.collect)));
    expect(r.label).toBe('Recover my cost');
  });
  it('returns null when nothing is even or ahead in the expiration', () => {
    expect(ccGoalRecommendation({ ...m, ahead: [] }, grid, 'recover', 100)).toBeNull();
  });
});

describe('goal picks prefer well-traded calls', () => {
  const thin = (c: CcGridCell): CcGridCell => ({ ...c, openInterest: 21, thinOi: true });
  // Balanced range is 20-35% called. 27 (23%) and 26 (30%) are in range; 26 is nearer the middle (27.5%).
  const g1: CcGrid = { ...grid, oiMin: 100, cells: grid.cells.map(c => (c.strike === 26 && c.dte === 11 ? thin(c) : c)) };
  it('skips a thin call in range when a well-traded one is in range', () => {
    const rec = ccGoalRecommendation(buildCcCardModel(g1), g1, 'balanced', 100)!;
    expect(rec.row.strike).toBe(27);
    expect(rec.why).toContain('Skipped 1 thinly traded call.');
  });
  it('picks a thin call, and says so, when every call in range is thin', () => {
    const g2: CcGrid = { ...grid, oiMin: 100, cells: grid.cells.map(c => (c.dte === 11 && (c.strike === 26 || c.strike === 27) ? thin(c) : c)) };
    const rec = ccGoalRecommendation(buildCcCardModel(g2), g2, 'balanced', 100)!;
    expect(rec.row.strike).toBe(26);
    expect(rec.why).toContain('Every call in this range is thinly traded.');
    expect(rec.row.oiNote).toBe('Open interest is 21, under your 100 minimum: few traders hold this call, so fills can be harder.');
  });
  it('Recover my cost skips thin calls too', () => {
    // Ahead calls on Dec 18: 27 ($45), 28 ($30), 30 ($17). Make the best payer (27) thin.
    const g3: CcGrid = { ...grid, oiMin: 100, cells: grid.cells.map(c => (c.strike === 27 && c.dte === 11 ? thin(c) : c)) };
    const rec = ccGoalRecommendation(buildCcCardModel(g3), g3, 'recover', 100, '2026-12-18')!;
    expect(rec.row.strike).toBe(28);
    expect(rec.why).toContain('Skipped 1 thinly traded call.');
  });
});
