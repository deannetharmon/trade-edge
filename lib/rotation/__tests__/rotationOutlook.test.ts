import { describe, expect, it } from 'vitest';
import { analogEpisodes, buildOutlook, fundLogMoments, historicalDriftPctPerYear, keyLevels, meanRatio, medianRatio, normCdf, probEndBeyond, probFundAtLeast, readHistory } from '../rotationOutlook';

const near = (a: number, b: number, tol = 0.005) => expect(Math.abs(a - b)).toBeLessThan(tol);
const flat = (n: number, v: number) => Array.from({ length: n }, () => v);
const dates = (n: number) => Array.from({ length: n }, (_, i) => `d${i}`);

describe('probabilities', () => {
  it('normal CDF', () => { near(normCdf(0), 0.5, 1e-6); near(normCdf(1), 0.8413, 1e-4); near(normCdf(-1.96), 0.025, 1e-4); });
  it('chance QQQ is +16.7% higher in 6 months at 32% vol and no drift is about 21%', () => {
    near(probEndBeyond(16.69, 32, 0, 126), 0.213);
  });
  it('rises mean at or above and falls mean at or below, and bigger moves are less likely', () => {
    near(probEndBeyond(0, 20, 0, 63) + probEndBeyond(-0.0001, 20, 0, 63), 1, 0.001);
    expect(probEndBeyond(-10, 32, 0, 126)).toBeGreaterThan(probEndBeyond(-20, 32, 0, 126));
    expect(probEndBeyond(5, 32, 0, 126)).toBeGreaterThan(probEndBeyond(10, 32, 0, 126));
  });
  it('a higher drift makes rises likelier and falls less likely', () => {
    expect(probEndBeyond(10, 32, 15, 126)).toBeGreaterThan(probEndBeyond(10, 32, 0, 126));
    expect(probEndBeyond(-10, 32, 15, 126)).toBeLessThan(probEndBeyond(-10, 32, 0, 126));
  });
  it('3x fund: much likelier than 1x to be far from today, and decay drags the typical outcome below the average', () => {
    const cost = 15750 / 10496;
    near(probFundAtLeast(cost, 3, 32, 0, 126), 0.18, 0.02);
    near(probFundAtLeast(cost, 1, 32, 0, 126), 0.03, 0.01);
    expect(medianRatio(3, 32, 0, 126)).toBeLessThan(1); // typical 3x outcome loses value at zero drift
    near(meanRatio(3, 0, 126), 1, 1e-9); // the average stays flat at zero drift
    expect(fundLogMoments(3, 32, 0, 126).sd).toBeCloseTo(3 * 0.32 * Math.sqrt(0.5), 6);
  });
  it('historical drift is the average daily return annualized', () => {
    near(historicalDriftPctPerYear([100, 101, 102.01])!, 0.01 * 252 * 100, 0.01);
    expect(historicalDriftPctPerYear([100])).toBeNull();
  });
});

describe('past episodes', () => {
  // 220 closes at 100, a 5-day drop to 90 (under the 200-day by more than 2%), then a climb back to 120.
  const closes = [...flat(220, 100), 95, 92, 90, 90, 90, ...Array.from({ length: 140 }, (_, i) => 90 + (30 * (i + 1)) / 140)];
  it('finds the signal when the confirm count is first reached, and what came next', () => {
    const a = analogEpisodes(closes, dates(closes.length), 2, 2);
    expect(a.episodes).toBe(1);
    const h63 = a.horizons.find(h => h.days === 63)!;
    expect(h63).toMatchObject({ n: 1, shareUp: 1 });
    expect(h63.medianReturnPct!).toBeGreaterThan(0);
    expect(h63.medianWorstDipPct!).toBeLessThan(0); // it dipped from 92 to 90 first
  });
  it('episodes with no data a horizon ahead are left out of that horizon', () => {
    const a = analogEpisodes(closes.slice(0, 240), dates(240), 2, 2);
    expect(a.episodes).toBe(1);
    expect(a.horizons.find(h => h.days === 126)!.n).toBe(0);
    expect(a.horizons.find(h => h.days === 126)!.shareUp).toBeNull();
  });
  it('counts a whipsaw when the close is back above the average within 21 days', () => {
    const whip = [...flat(220, 100), 95, 94, 101, 101, 101];
    const a = analogEpisodes(whip, dates(whip.length), 2, 2);
    expect(a.episodes).toBe(1);
    expect(a.reversedWithin21Share).toBe(1);
  });
  it('no signal when the series never goes under the line by the buffer', () => {
    const calm = flat(260, 100);
    expect(analogEpisodes(calm, dates(260), 2, 2).episodes).toBe(0);
  });
  it('needs 200 closes before it can see a signal', () => {
    expect(analogEpisodes([...flat(100, 100), 50, 50, 50], dates(103), 2, 2).episodes).toBe(0);
  });
});

describe('levels and the read', () => {
  it('lists the averages, lows and highs with their distance from the last close', () => {
    const closes = Array.from({ length: 300 }, (_, i) => 100 + i * 0.1);
    const lv = keyLevels(closes);
    const labels = lv.map(l => l.label);
    expect(labels).toEqual(expect.arrayContaining(['200-day average', '50-day average', '52-week low', '52-week high', '60-day low']));
    expect(lv[0].price).toBeGreaterThanOrEqual(lv[lv.length - 1].price);
    const high = lv.find(l => l.label === '52-week high')!;
    expect(high.distancePct).toBe(0);
  });
  it('the read refuses to lean on too few episodes', () => {
    expect(readHistory({ episodes: 3, firstDate: 'x', reversedWithin21Share: 0, horizons: [{ days: 63, n: 3, shareUp: 1, medianReturnPct: 5, medianWorstDipPct: -2, allDaysShareUp: 0.6, allDaysMedianReturnPct: 2 }] }, true)).toContain('too few');
  });
  it('the read says the stop and history disagree when most past episodes bounced', () => {
    const a = { episodes: 10, firstDate: 'x', reversedWithin21Share: 0.3, horizons: [{ days: 63, n: 10, shareUp: 0.8, medianReturnPct: 6.2, medianWorstDipPct: -4, allDaysShareUp: 0.7, allDaysMedianReturnPct: 3 }] };
    const t = readHistory(a, true);
    expect(t).toContain('disagree'); expect(t).toContain('8 of 10');
    expect(readHistory(a, false)).not.toContain('disagree');
  });
  it('the read says they agree when most past episodes kept falling', () => {
    const a = { episodes: 10, firstDate: 'x', reversedWithin21Share: 0.3, horizons: [{ days: 63, n: 10, shareUp: 0.3, medianReturnPct: -3, medianWorstDipPct: -8, allDaysShareUp: 0.7, allDaysMedianReturnPct: 3 }] };
    expect(readHistory(a, true)).toContain('agree');
  });
});

describe('buildOutlook', () => {
  const closes = Array.from({ length: 400 }, (_, i) => 100 * Math.exp(0.0004 * i + 0.01 * Math.sin(i / 3)));
  const input = { base: 'QQQ', leveraged: 'TQQQ', multiple: 3, value: 10496, paid: 15750, bufferPct: 2, confirmCloses: 2, stop: true };
  it('builds the tables with the two cost-recovery rows and both drift cases', () => {
    const o = buildOutlook(input, closes, dates(400), 10)!;
    expect(o.needHoldPct).toBe(16.7); expect(o.needRotatePct).toBe(50.1);
    expect(o.moves.some(m => m.label.includes('back to cost if you hold'))).toBe(true);
    expect(o.moves.every(m => m.byHorizon.none.length === 3 && m.byHorizon.history.length === 3)).toBe(true);
    const sorted = o.moves.map(m => m.movePct); expect(sorted).toEqual([...sorted].sort((a, b) => a - b));
    expect(o.compare.none[2].holdBackAtCost).toBeGreaterThan(o.compare.none[2].rotateBackAtCost);
    expect(o.compare.none[2].holdMedian).toBeLessThan(o.compare.none[2].holdMean);
  });
  it('is null without enough history, a value, or a real multiple', () => {
    expect(buildOutlook(input, closes.slice(0, 100), dates(100), 10)).toBeNull();
    expect(buildOutlook({ ...input, value: 0 }, closes, dates(400), 10)).toBeNull();
    expect(buildOutlook({ ...input, multiple: 1 }, closes, dates(400), 10)).toBeNull();
  });
  it('a position ahead of its cost has no recovery rows', () => {
    const o = buildOutlook({ ...input, paid: 8000 }, closes, dates(400), 10)!;
    expect(o.moves.some(m => m.label.includes('back to cost'))).toBe(false);
  });
});
