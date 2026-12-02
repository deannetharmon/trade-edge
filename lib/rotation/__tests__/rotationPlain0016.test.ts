import { describe, expect, it } from 'vitest';
import { GLOSSARY, plainSections, plainSummary, type PlainInput } from '../rotationPlain';

const base: PlainInput = {
  base: 'NVDA', leveraged: 'NVDL', multiple: 2, stopFloorPct: 35, stopKind: 'both', down: true, lossPct: 49.5, paid: 2800, floorIn: false, hasHalf: true, floorPrice: 18.2, floorDistancePct: 0, needBasePctHold: 49, needBasePctRotate: 98,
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
    expect(t).toContain('Hold NVDL: about 12% to get back to $2,800, about 61% to lose another 25% or more. Sell to NVDA: about 6% to get back, about 40% to lose another 25% or more.');
    expect(t).not.toMatch(/about an? \d/); // "a 11%" read wrong
  });
  it('with the floor still in force it says how often the floor sells you, not the no-floor risk', () => {
    const t = text({ floorIn: true, stopKind: 'trend', odds: { sellAll: 0.03, hold: 0.05, holdStopped: 0.95 } });
    expect(t).toContain('your floor sells you out in about 95% of cases');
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
    expect(t).toContain('In 8 past stops on NVDA, it was higher 6 months later in 5.');
    expect(t).toContain('That is a small sample');
    const many = text({ history: { n: 21, higher: 15 } });
    expect(many).toContain('In 21 past stops'); expect(many).not.toContain('small sample'); expect(many).toContain('often overlap in time');
    expect(t).toContain('Selling half is the in-between');
    expect(text({ hasHalf: false })).not.toContain('Selling half');
  });
  it('ROTATION-0017: says how far the 1x fund must rise to get back to cost, and that selling makes it slower', () => {
    const t = text();
    expect(t).toContain('NVDA has to rise about 49% if you hold NVDL, but about 98% if you sell to NVDA. Selling makes the recovery roughly 2× slower.');
    expect(text({ down: false })).not.toContain('has to rise about');
  });
  it('ROTATION-0017: while the floor can still sell you, says where it is and how far away', () => {
    expect(text({ floorIn: true, floorPrice: 51.19, floorDistancePct: 1.44, stopKind: 'trend' })).toContain('Your loss limit is $51.19 for NVDL, 1.44% under today');
    expect(text({ floorIn: false })).not.toContain('Your loss limit is $');
  });
  it('ROTATION-0017: a paused position says so first', () => {
    const lines = plainSummary({ ...base, pausedShares: 100 });
    expect(lines[0]).toContain('Paused: 100 of these shares are covered by short calls');
    expect(text()).not.toContain('Paused:');
  });
  it('ROTATION-0018: the recovery line rounds to one decimal and does not point at "above"', () => {
    expect(text({ needBasePctHold: 17.5123, needBasePctRotate: 52.5234 })).toContain('about 17.5% if you hold NVDL, but about 52.5% if you sell to NVDA');
    expect(text()).not.toContain('rule above');
  });
  it('ROTATION-0019: the card shows a short lead and keeps the working under More', () => {
    const { lead, more } = plainSections(base);
    expect(lead.length).toBeLessThanOrEqual(5);
    expect(lead.join(' ')).toContain('Both of your sell rules fired');
    expect(lead.join(' ')).toContain('Hold NVDL: about 12%');
    expect(lead[lead.length - 1]).toContain('not a forecast');
    expect(lead.join(' ')).not.toContain('has to rise about'); // the recovery maths is working, not the decision
    expect(more.join(' ')).toContain('has to rise about'); expect(more.join(' ')).toContain('already down when you started tracking it'); expect(more.join(' ')).toContain('Selling half is the in-between');
    expect([...lead, ...more]).toEqual(plainSummary(base));
  });
  it('always ends on math and history, not a forecast', () => {
    expect(text({ odds: null, risk: null, history: null, hasHalf: false })).toMatch(/math and history, not a forecast/);
  });
  it('the glossary defines every term the page leans on', () => {
    for (const t of ['200-day average', 'Trend stop', 'Floor (loss limit)', 'Decay', 'Volatility', 'Back to cost', 'Typical vs average', 'Worst drop']) expect(GLOSSARY.some(g => g.term === t && g.meaning.length > 30)).toBe(true);
  });
});
