import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { CcGrid, CcGridCell } from '@/lib/scans/ccGridTypes';

import { CcCallsCard } from '../CcCallsCard';

const mk = (dte: number, expiration: string, strike: number, bid: number, ask: number, delta: number): CcGridCell => {
  const mid = Math.floor(((bid + ask) / 2) * 100 + 1e-9) / 100;
  const prem = Math.round(mid * 10000) / 100;
  return { expiration, dte, strike, delta, bid, ask, premiumPerShare: mid, openInterest: 500, occSymbol: `X${strike}`, wide: false, thinOi: false,
    calledAwayTotal: Math.round(((strike - 26.94) * 100 + prem) * 100) / 100, calledAwayPct: null, premiumTotal: prem, notCalledBasis: null };
};
const grid: CcGrid = {
  basis: 26.94, floor: 26.94, stockPrice: 23.45, contracts: 1, expirations: [{ expiration: '2026-12-18', dte: 11 }],
  cells: [mk(11, '2026-12-18', 27, 0.4, 0.5, 0.23), mk(11, '2026-12-18', 28, 0.25, 0.35, 0.17), mk(11, '2026-12-18', 26, 0.65, 0.7, 0.3)],
  left: { inTheMoney: 0, belowCost: 0, unusableQuote: 0, earnings: 0, farOtm: 0, truncated: 0 },
};
const th = { border: 'b', text: 't', textMuted: 'm', textFaint: 'f' };
const blocked = { calls: [{ expiration: '2026-12-18', dte: 11, strike: 29, bid: 0, ask: 0.05, openInterest: 0, reason: 'no-market' as const }], total: 21 };

describe('CcCallsCard (METU)', () => {
  it('answers first: holding, a goal picker and one recommended call with income, shares and total', async () => {
    render(<CcCallsCard grid={grid} blocked={blocked} symbol="METU" shares={100} th={th} themeName="dark" pick={{ expiration: '2026-12-18', strike: 27 }} />);
    const s = screen.getByTestId('cc-start-here');
    expect(s).toHaveTextContent('You own 100 METU at $26.94, now $23.45, down $349.');
    const rec = screen.getByTestId('cc-recommendation');
    expect(rec).toHaveTextContent('Balanced: sell the $26 call expiring Dec 18 (11 days)');
    expect(rec).toHaveTextContent('$67');
    expect(rec).toHaveTextContent('-$94');
    expect(rec).toHaveTextContent('-$27');
    await userEvent.click(screen.getByTestId('cc-goal-upside'));
    expect(screen.getByTestId('cc-recommendation')).toHaveTextContent('Keep more upside: sell the $28 call expiring Dec 18 (11 days)');
    expect(screen.getByTestId('cc-recommendation')).toHaveTextContent('+$136 profit');
    expect(within(screen.getAllByTestId('cc-card-row').find(r => r.textContent!.includes('$28'))!).getByTestId('cc-card-recommended')).toBeInTheDocument();
  });
  it('expiration tabs: the recommendation stays inside the selected expiration', async () => {
    const g = { ...grid, expirations: [{ expiration: '2026-12-18', dte: 11 }, { expiration: '2026-12-24', dte: 17 }], cells: [...grid.cells, mk(17, '2026-12-24', 25, 1.1, 1.4, 0.43)] };
    render(<CcCallsCard grid={g} blocked={null} symbol="METU" shares={100} th={th} themeName="dark" />);
    expect(screen.getByTestId('cc-recommendation')).toHaveTextContent('Dec 18');
    await userEvent.click(screen.getByTestId('cc-expiry-2026-12-24'));
    expect(screen.getByTestId('cc-recommendation')).toHaveTextContent('$25 call expiring Dec 24 (17 days)');
  });
  it('Recover my cost goal recommends a call that is never a loss if called', async () => {
    render(<CcCallsCard grid={grid} blocked={null} symbol="METU" shares={100} th={th} themeName="dark" />);
    await userEvent.click(screen.getByTestId('cc-goal-recover'));
    expect(screen.getByTestId('cc-recommendation')).toHaveTextContent('Recover my cost');
    expect(screen.getByTestId('cc-recommendation')).toHaveTextContent('profit');
  });
  it('shows both outcomes, likelier first, and the rise needed', () => {
    render(<CcCallsCard grid={grid} blocked={null} symbol="METU" shares={100} th={th} themeName="dark" />);
    expect(screen.getByTestId('cc-rec-outcomes')).toHaveTextContent(/Most likely: (not called|called)/);
    expect(screen.getByTestId('cc-rec-outcomes')).toHaveTextContent(/Less likely: (not called|called)/);
    expect(screen.getAllByTestId('cc-card-row')[0]).toHaveTextContent(/\+\d+(\.\d)?%/);
  });
  it('groups every call; the pick is tagged; figures stay with their strike', () => {
    render(<CcCallsCard grid={grid} blocked={blocked} symbol="METU" shares={100} th={th} themeName="dark" pick={{ expiration: '2026-12-18', strike: 27 }} />);
    const ahead = within(screen.getByTestId('cc-group-ahead')).getAllByTestId('cc-card-row');
    expect(ahead).toHaveLength(2);
    expect(ahead[0]).toHaveTextContent('$27');
    expect(ahead[0]).toHaveTextContent('$45');
    expect(ahead[0]).toHaveTextContent('+$51');
    expect(within(ahead[0]).getByTestId('cc-card-pick')).toBeInTheDocument();
    const loss = within(screen.getByTestId('cc-group-loss')).getAllByTestId('cc-card-row');
    expect(loss[0]).toHaveTextContent('$26');
    expect(loss[0]).toHaveTextContent('-$27');
  });
  it('cannot-be-sold group shows the count and the reason on demand', async () => {
    render(<CcCallsCard grid={grid} blocked={blocked} symbol="METU" shares={100} th={th} themeName="dark" />);
    expect(screen.getByTestId('cc-group-blocked')).toHaveTextContent('Cannot be sold: 21 calls');
    await userEvent.click(screen.getByText(/show why/));
    expect(screen.getByTestId('cc-group-blocked')).toHaveTextContent('$29 call, Dec 18 (11 days): Nobody trades this call');
  });
  it('Details opens inside the card with a Trade Map link for that strike; Sell hands over that call', async () => {
    const onSell = vi.fn();
    render(<CcCallsCard grid={grid} blocked={null} symbol="METU" shares={100} th={th} themeName="dark" onSell={onSell} />);
    const rows = screen.getAllByTestId('cc-card-row');
    await userEvent.click(within(rows[0]).getByTestId('cc-card-details-btn'));
    expect(screen.getByTestId('cc-card-trademap')).toHaveAttribute('href', '/trade-map?symbol=METU&strategy=cc&expiry=2026-12-18&strike=27');
    const d = screen.getByTestId('cc-card-details');
    expect(d).toHaveTextContent('-$149 loss');
    expect(d).toHaveTextContent('$26.49');
    await userEvent.click(within(rows[0]).getByTestId('cc-card-sell'));
    expect(onSell).toHaveBeenCalledWith(expect.objectContaining({ strike: 27 }));
    await userEvent.click(within(rows[0]).getByTestId('cc-card-details-btn'));
    expect(screen.queryByTestId('cc-card-details')).toBeNull();
  });
  it('shows an RSI advisory line and never removes Sell', () => {
    render(<CcCallsCard grid={grid} blocked={null} symbol="METU" shares={100} th={th} themeName="dark" rsiLine="Timing: Wait." onSell={vi.fn()} />);
    expect(screen.getByTestId('cc-start-rsi')).toHaveTextContent('Timing: Wait.');
    expect(screen.getAllByTestId('cc-card-sell')).toHaveLength(3);
  });
  it('tags a thin call with its own open interest, and nothing on a liquid one', () => {
    const thin = { ...grid, oiMin: 500, cells: [{ ...grid.cells[0], openInterest: 212, thinOi: true }, grid.cells[1], grid.cells[2]] };
    render(<CcCallsCard grid={thin} blocked={null} symbol="METU" shares={100} th={th} themeName="dark" />);
    const tags = screen.getAllByTestId('cc-card-thin');
    expect(tags).toHaveLength(1);
    expect(tags[0]).toHaveTextContent('OI 212');
    expect(tags[0]).toHaveAttribute('title', 'Open interest 212, under your 500 minimum');
  });
  it('shows the Bid-Mid cost in dollars, gray, with no Good/OK/Poor tag', () => {
    render(<CcCallsCard grid={grid} blocked={null} symbol="METU" shares={100} th={th} themeName="dark" />);
    expect(screen.queryAllByTestId('cc-card-gap')).toHaveLength(0);
    const costs = screen.getAllByTestId('cc-card-bidmid').map(e => e.textContent);
    // $27 bid 0.40 mid 0.45 -> $5; $28 bid 0.25 mid 0.30 -> $5; $26 bid 0.65 mid 0.67 -> $2.
    expect(costs).toEqual(expect.arrayContaining(['$5', '$2']));
    expect(screen.getByTestId('cc-rec-bidmid').textContent).toMatch(/^\$\d+$/);
    expect(document.body.textContent).not.toMatch(/Poor|Price gap/);
  });
});

describe('CcCallsCard cost strike (CC-COST-STRIKE-0001)', () => {
  const cell = grid.cells[0]!; // $27, first strike above the $26.94 cost
  const base = { expiration: '2026-12-18', dte: 11, strike: 27, delta: 0.23 };
  it('labels that strike in green, listed once', () => {
    const g: CcGrid = { ...grid, costStrikes: [{ ...base, cell, reason: null }] };
    render(<CcCallsCard grid={g} blocked={null} symbol="METU" shares={100} th={th} themeName="dark" />);
    const marks = screen.getAllByTestId('cc-card-cost-strike');
    expect(marks).toHaveLength(1);
    expect(marks[0]).toHaveTextContent('At or above your cost $26.94');
    expect(marks[0]).toHaveClass('text-green-500');
    expect(screen.getAllByTestId('cc-card-row')).toHaveLength(3);
  });
  it('keeps an unsellable one in the table with the reason, no Sell, and leaves the pick alone', () => {
    const g: CcGrid = { ...grid, cells: grid.cells.filter(c => c.strike === 26), costStrikes: [{ ...base, cell: null, reason: 'No buyer right now' }] };
    render(<CcCallsCard grid={g} blocked={null} symbol="METU" shares={100} th={th} themeName="dark" onSell={vi.fn()} />);
    const r = screen.getByTestId('cc-card-cost-unsellable');
    expect(r).toHaveTextContent('$27');
    expect(r).toHaveTextContent('No buyer right now');
    expect(within(r).queryByRole('button')).toBeNull();
    expect(screen.getByTestId('cc-recommendation')).toHaveTextContent('$26 call');
  });
});
