import { describe, expect, it } from 'vitest';
import { GLOSSARY, plainSummary, type PlainInput } from '../rotationPlain';

const base: PlainInput = {
  base: 'NVDA', leveraged: 'NVDL', multiple: 2, stopFloorPct: 35, stopKind: 'both', down: true, lossPct: 49.5, paid: 2800, floorIn: false, hasHalf: true,
  odds: { sellAll: 0.06, hold: 0.12, holdStopped: 0 }, risk: { holdDown25: 0.61, rotateDown25: 0.4 }, history: { n: 8, higher: 5 },
};
const text = (o: Partial<PlainInput> = {}) => plainSummary({ ...base, ...o }).join(' ');

describe('ROTATION-0016 plain summary', () => {
  it('names which sell rule fired, in plain words', () => {
    expect(text({ stopKind: 'trend' })).toContain('NVDA has been under its 200-day average (its long-term trend line)');
    expect(text({ stopKind: 'floor' })).toContain('NVDL is more than 35% under what you paid, which is your loss limit');
    expect(text({ stopKind: 'both' })).toContain('Both of your sell rules fired');
    expect(text({ stopKind: null })).toContain('Neither of your sell rules has fired');
  });
  it('explains why the floor fired at once when the position was already down, and not otherwise', () => {
    expect(text({ stopKind: 'both', floorIn: false })).toContain('already down when you started tracking it');
    expect(text({ stopKind: 'trend', floorIn: false })).not.toContain('already down when you started tracking it');
    expect(text({ stopKind: 'floor', floorIn: true })).not.toContain('already down when you started tracking it');
  });
  it('compares hold and sell with the same chances the table shows', () => {
    const t = text();
    expect(t).toContain('holding NVDL has about a 12% chance of getting back to your $2,800');
    expect(t).toContain('about a 61% chance of losing another 25% or more');
    expect(t).toContain('Selling to NVDA: about 6% to get back, and about 40% to lose another 25% or more');
  });
  it('with the floor still in force it says how often the floor sells you, not the no-floor risk', () => {
    const t = text({ floorIn: true, stopKind: 'trend', odds: { sellAll: 0.03, hold: 0.05, holdStopped: 0.95 } });
    expect(t).toContain('your floor would sell you out in about 95% of cases');
    expect(t).not.toContain('losing another 25%');
  });
  it('waits for the odds instead of guessing, and still says the rest', () => {
    const t = text({ odds: null, risk: null, history: null });
    expect(t).not.toContain('Over the next 6 months');
    expect(t).toContain('Both of your sell rules fired');
    expect(t).toContain('not a forecast');
  });
  it('calls past stops a small sample, and the half sale the in-between', () => {
    const t = text();
    expect(t).toContain('In 8 past stops on NVDA, it was higher 6 months later in 5 of them');
    expect(t).toContain('small sample');
    expect(t).toContain('Selling half is the in-between');
    expect(text({ hasHalf: false })).not.toContain('Selling half');
  });
  it('always ends on math and history, not a forecast', () => {
    expect(text({ odds: null, risk: null, history: null, hasHalf: false })).toMatch(/math and history, not a forecast/);
  });
  it('the glossary defines every term the page leans on', () => {
    for (const t of ['200-day average', 'Trend stop', 'Floor (loss limit)', 'Decay', 'Volatility', 'Back to cost', 'Typical vs average', 'Worst drop']) expect(GLOSSARY.some(g => g.term === t && g.meaning.length > 30)).toBe(true);
  });
});
