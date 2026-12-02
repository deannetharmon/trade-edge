import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { RotationDecisionPanel } from '../RotationDecisionPanel';
import { createRotation } from '@/lib/rotation/rotationEngine';
import { evaluateRotationVerdict } from '@/lib/rotation/rotationVerdict';
import type { Bar, RotationContext } from '@/lib/rotation/rotationSignals';

const NOW = Date.parse('2026-12-02T15:00:00Z');
const rot = createRotation({ base: 'QQQ', leveraged: 'TQQQ', leg: 'leveraged', shares: 200, entryPrice: 78.75, baseAmount: 15750, now: new Date('2026-12-01T12:00:00Z') });
const ctx = (over: Partial<RotationContext> = {}): RotationContext => ({ asOf: '2026-12-01', baseClose: 670, baseSma200: 684, baseAboveSma200: false, baseBelowSmaStreak: 5, baseRsi: { daily: 50, weekly: 43, monthly: 58 }, baseVolPct: 32, levVolPct: 90, decay: null, expectedDragPctPerYear: 26, ...over });
const prices = { base: 664.63, leveraged: 51.875 };

function bars(): Bar[] {
  const out: Bar[] = []; const start = Date.parse('2017-01-03T21:00:00Z') / 1000; let price = 100;
  for (let i = 0; i < 2400; i += 1) { price *= 1 + 0.0004 + 0.015 * Math.sin(i / 5) + 0.01 * Math.sin(i * 1.3); out.push({ t: start + i * 86400, c: price }); }
  return out;
}

describe('ROTATION-0009 decision panel', () => {
  const verdict = evaluateRotationVerdict(rot, prices, ctx());

  it('shows the loss line and three choices with the numbers that matter, none highlighted', async () => {
    render(<RotationDecisionPanel rot={rot} prices={prices} verdict={verdict} fetchBars={async () => bars()} now={() => NOW} />);
    expect(screen.getByTestId('rotation-decision-loss')).toHaveTextContent('You are down 34.13% ($5,375) on TQQQ. Selling it locks that loss in.');
    const all = screen.getByTestId('rotation-choice-sell-all'); const half = screen.getByTestId('rotation-choice-sell-half'); const hold = screen.getByTestId('rotation-choice-hold');
    expect(all).toHaveTextContent('Sell 200 TQQQ, buy about 15 QQQ');
    expect(half).toHaveTextContent('Sell 100 TQQQ'); expect(half).toHaveTextContent('keep 100 TQQQ');
    expect(hold).toHaveTextContent('Hold TQQQ, floor stays');
    expect(hold).toHaveTextContent('Your floor sells it at $51.19, 1.32% from today');
    // dollars at -10% / +10%: hold is the 3x move, but the floor sells at $51.19 (x 200) and the money then follows the 1x fund, rotate the 1x move, half is in between
    expect(hold).toHaveTextContent('$9,255'); expect(hold).not.toHaveTextContent('$7,262'); expect(hold).toHaveTextContent('$13,488');
    expect(all).toHaveTextContent('$9,338'); expect(all).toHaveTextContent('$11,413');
    expect(half).toHaveTextContent('$9,296'); expect(half).toHaveTextContent('$12,451');
    for (const el of [all, half, hold]) { expect(el.className).not.toMatch(/emerald|selected|ring/); expect(el.querySelector('input,button')).toBeNull(); }
    // the chance of being back at cost fills in once the history loads; the 3x fund has the better chance, half sits between
    await waitFor(() => expect(within(hold).queryByText('…')).toBeNull());
    const pct = (el: HTMLElement) => { const t = el.querySelectorAll('td')[3].textContent ?? ''; return t.startsWith('<') ? 0 : parseInt(t, 10); };
    await waitFor(() => expect(hold).toHaveTextContent('The floor sells you in about'));
    expect(screen.getByTestId('rotation-decision')).toHaveTextContent(/Decay: about \d+% a year/);
    expect(screen.getByTestId('rotation-decision')).toHaveTextContent('in the chances, not the dollar columns');
    const sold = Number((hold.textContent ?? '').match(/sells you in about (\d+)%/)?.[1]);
    expect(sold).toBeGreaterThan(80); // a floor 1.3% away sells almost every path within six months
    const h = pct(hold); const m = pct(half); const a = pct(all);
    expect(h).toBeLessThan(10); expect(m).toBeLessThan(10); expect(a).toBeLessThan(10);
  });

  it('ROTATION-0016: opens with a plain "What this means" box, the trend rule in words, and fills in the chances once the history loads', async () => {
    render(<RotationDecisionPanel rot={rot} prices={prices} verdict={verdict} fetchBars={async () => bars()} now={() => NOW} />);
    const box = screen.getByTestId('rotation-plain');
    expect(box).toHaveTextContent('WHAT THIS MEANS');
    expect(box).toHaveTextContent('QQQ has been under its 200-day average (its long-term trend line)');
    expect(box).toHaveTextContent('not a forecast');
    expect(screen.getByTestId('rotation-howto')).toHaveTextContent('what your $10,375 becomes if you pick it');
    await waitFor(() => expect(screen.getByTestId('rotation-plain')).toHaveTextContent('your floor sells you out in about'));
    expect(screen.getByTestId('rotation-plain-lead')).toHaveTextContent('Next 6 months');
    expect(screen.getByTestId('rotation-plain-lead')).not.toHaveTextContent('has to rise about'); // 0019: the working is under More
    expect(screen.getByTestId('rotation-plain-more')).toHaveTextContent('has to rise about');
    expect((screen.getByTestId('rotation-plain-more') as HTMLDetailsElement).open).toBe(false);
    expect((screen.getByTestId('rotation-howmade') as HTMLDetailsElement).open).toBe(false);
    expect(screen.getByTestId('rotation-howmade')).toHaveTextContent('treat TQQQ as exactly 3× QQQ');
  });

  it('ROTATION-0017: a hold-verdict card counts shares from the price (not "buy about 0"), and a missing quote says so', async () => {
    const calm = evaluateRotationVerdict(rot, { base: 664.63, leveraged: 60 }, ctx({ baseAboveSma200: true, baseBelowSmaStreak: 0 }));
    expect(calm.kind).not.toBe('ROTATE_NOW');
    const { unmount } = render(<RotationDecisionPanel rot={rot} prices={{ base: 664.63, leveraged: 60 }} verdict={calm} fetchBars={async () => null} now={() => NOW} />);
    expect(screen.getByTestId('rotation-choice-sell-all')).toHaveTextContent('Sell 200 TQQQ, buy about 18 QQQ');
    expect(screen.queryByTestId('rotation-no-quote')).toBeNull();
    unmount();
    const noQuote = { base: null, leveraged: 51.875 };
    render(<RotationDecisionPanel rot={rot} prices={noQuote} verdict={evaluateRotationVerdict(rot, noQuote, ctx())} fetchBars={async () => null} now={() => NOW} />);
    expect(screen.getByTestId('rotation-no-quote')).toHaveTextContent('QQQ price unavailable right now');
    expect(screen.getByTestId('rotation-choice-sell-all')).toHaveTextContent('QQQ (price unavailable right now)');
    expect(screen.getByTestId('rotation-decision')).not.toHaveTextContent('buy about 0');
  });

  it('ROTATION-0017: a position paused by covered calls says so at the top of the plain box', () => {
    render(<RotationDecisionPanel rot={rot} prices={prices} verdict={verdict} fetchBars={async () => null} now={() => NOW} pausedShares={200} />);
    expect(screen.getByTestId('rotation-plain')).toHaveTextContent('Paused: 200 of these shares are covered by short calls');
  });

  it('ROTATION-0016: the glossary is one tap away and defines decay and the 200-day average', async () => {
    render(<RotationDecisionPanel rot={rot} prices={prices} verdict={verdict} fetchBars={async () => null} now={() => NOW} />);
    const g = screen.getByTestId('rotation-glossary');
    expect(g).toHaveTextContent('What do these words mean?');
    expect(g).toHaveTextContent('Decay:'); expect(g).toHaveTextContent('200-day average:');
  });

  it('says the odds are math, not a forecast, and what the app can send', () => {
    render(<RotationDecisionPanel rot={rot} prices={prices} verdict={verdict} fetchBars={async () => bars()} now={() => NOW} />);
    const note = screen.getByTestId('rotation-decision');
    expect(note).toHaveTextContent('Not a forecast');
    expect(note).toHaveTextContent('nothing is sent until you confirm each step');
  });

  it('shows a dash for the chance when the history cannot be loaded, and the rest still shows', async () => {
    render(<RotationDecisionPanel rot={rot} prices={prices} verdict={verdict} fetchBars={async () => null} now={() => NOW} />);
    await waitFor(() => expect(within(screen.getByTestId('rotation-choice-hold')).getByText('—')).toBeInTheDocument());
    expect(screen.getByTestId('rotation-choice-hold')).toHaveTextContent('$9,255');
  });

  it('a stop on a position that is ahead has no loss line, and compares the chance of staying above today', async () => {
    const ahead = { ...rot, legEntryPrice: 40 };
    const v = evaluateRotationVerdict(ahead, prices, ctx());
    render(<RotationDecisionPanel rot={ahead} prices={prices} verdict={v} fetchBars={async () => bars()} now={() => NOW} />);
    expect(screen.queryByTestId('rotation-decision-loss')).toBeNull();
    expect(screen.getByTestId('rotation-decision')).toHaveTextContent('You are ahead on TQQQ');
    expect(screen.getByTestId('rotation-decision')).toHaveTextContent('Above today in 6 months');
  });

  it('draws nothing when there is no hold-vs-rotate comparison (a plain Hold in profit)', () => {
    const fine = { ...rot, legEntryPrice: 40 };
    const v = evaluateRotationVerdict(fine, { base: 700, leveraged: 60 }, ctx({ baseAboveSma200: true, baseBelowSmaStreak: 0 }));
    expect(v.scenario).toBeNull();
    const { container } = render(<RotationDecisionPanel rot={fine} prices={{ base: 700, leveraged: 60 }} verdict={v} fetchBars={async () => bars()} now={() => NOW} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('fetches the history once for the position, not on every redraw', async () => {
    const fetchBars = vi.fn(async () => bars());
    const { rerender } = render(<RotationDecisionPanel rot={rot} prices={prices} verdict={verdict} fetchBars={fetchBars} now={() => NOW} />);
    await waitFor(() => expect(fetchBars).toHaveBeenCalledTimes(1));
    rerender(<RotationDecisionPanel rot={rot} prices={prices} verdict={verdict} fetchBars={fetchBars} now={() => NOW + 1000} />);
    expect(fetchBars).toHaveBeenCalledTimes(1);
  });

  it('a position already past its floor labels Hold as against the rule, with no cap and no floor-sale chance', async () => {
    const past = { base: 664.63, leveraged: 40 };
    const v = evaluateRotationVerdict(rot, past, ctx());
    render(<RotationDecisionPanel rot={rot} prices={past} verdict={v} fetchBars={async () => bars()} now={() => NOW} />);
    const hold = screen.getByTestId('rotation-choice-hold');
    expect(hold).toHaveTextContent('Hold TQQQ, against your rule');
    expect(hold).toHaveTextContent('your rule says sell');
    await waitFor(() => expect(within(hold).queryByText('…')).toBeNull());
    expect(hold).not.toHaveTextContent('The floor sells you');
    expect(screen.getByTestId('rotation-decision')).not.toHaveTextContent('assumes your floor sells');
  });

  it('shows a Preview button on Sell all and Sell half only, and pressing it asks for that preview without choosing for you', async () => {
    const onPreview = vi.fn();
    render(<RotationDecisionPanel rot={rot} prices={prices} verdict={verdict} fetchBars={async () => bars()} now={() => NOW} onPreview={onPreview} />);
    expect(within(screen.getByTestId('rotation-choice-hold')).queryByRole('button')).toBeNull();
    await userEvent.click(within(screen.getByTestId('rotation-choice-sell-half')).getByRole('button', { name: /Preview/ }));
    expect(onPreview).toHaveBeenLastCalledWith('half');
    await userEvent.click(within(screen.getByTestId('rotation-choice-sell-all')).getByRole('button', { name: /Preview/ }));
    expect(onPreview).toHaveBeenLastCalledWith('all');
  });
});
