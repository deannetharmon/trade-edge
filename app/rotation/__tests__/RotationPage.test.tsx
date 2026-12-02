import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('@/components/nav/AppHeader', () => ({ AppHeader: () => <div /> }));
vi.mock('@/components/portfolio-mode/PortfolioModeProvider', () => ({ usePortfolioMode: () => ({ status: 'ready', mode: 'LIVE', rawInvalidValue: null, setMode: () => {} }) }));
vi.mock('@/lib/auth/tastytradeToken', () => ({ getAccessToken: async () => 'tok' }));
const DEFAULT_QUOTES: Record<string, number> = { SOXL: 26, SOXX: 220, NVDA: 130, NVDL: 20, TQQQ: 50, QQQ: 640 };
let quoteMap: Record<string, number> = { ...DEFAULT_QUOTES };
vi.mock('@/lib/wheel/chainSearch', () => ({ getWheelQuote: async (s: string) => quoteMap[s] ?? null }));
const DEFAULT_POSITIONS = [
  { 'instrument-type': 'Equity', symbol: 'SOXL', 'underlying-symbol': 'SOXL', quantity: 5000, 'quantity-direction': 'Long', 'average-open-price': 20 },
  { 'instrument-type': 'Equity', symbol: 'NVDA', 'underlying-symbol': 'NVDA', quantity: 100, 'quantity-direction': 'Long', 'average-open-price': 150 },
  { 'instrument-type': 'Equity', symbol: 'KO', 'underlying-symbol': 'KO', quantity: 10, 'quantity-direction': 'Long', 'average-open-price': 60 },
];
let positions: any[] = DEFAULT_POSITIONS;
vi.mock('@/lib/scans/tastytrade-client', () => ({ getBrokerPositionsRaw: async () => positions }));

import RotationPage from '../page';
import { createRotation } from '@/lib/rotation/rotationEngine';

let saved: any = null;
import { within } from '@testing-library/react';
/** The Track button inside the card that holds the given text (the page lists the leveraged funds and the 1x funds, so "the first button" is not stable). */
const trackIn = async (holding: string) => {
  const card = (await screen.findByText(holding)).closest('section') as HTMLElement;
  await userEvent.click(within(card).getByRole('button', { name: 'Track this' }));
};
beforeEach(() => {
  saved = null; positions = DEFAULT_POSITIONS; quoteMap = { ...DEFAULT_QUOTES };
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
    if (init?.method === 'POST') { saved = JSON.parse(String(init.body)); return { ok: true, json: async () => ({ ok: true }) }; }
    return { ok: true, json: async () => ({ rotations: [] }) };
  }));
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('ROTATION-0002 page', () => {
  it('lists a held leveraged fund from the account and what the rule says today', async () => {
    render(<RotationPage />);
    // 0012: a held fund is a full card straight away, with the decision view, and a Track button
    expect(await screen.findByText(/Rotate SOXL → SOXX/)).toBeInTheDocument();
    expect(screen.getAllByTestId('rotation-untracked').length).toBeGreaterThan(0);
    expect(document.body).toHaveTextContent('Holding 5,000 SOXL');
    expect(document.body).not.toHaveTextContent('KO');
  });

  it('tracks it with one click and saves it', async () => {
    render(<RotationPage />);
    await trackIn('Holding 5,000 SOXL');
    await waitFor(() => expect(saved?.rotations).toHaveLength(1));
    expect(saved.rotations[0]).toMatchObject({ base: 'SOXX', leveraged: 'SOXL', leg: 'leveraged', shares: 5000, baseAmount: 100000 });
    await waitFor(() => expect(screen.getAllByTestId('rotation-headline').some(h => /Rotate SOXL → SOXX/.test(h.textContent ?? ''))).toBe(true));
    expect(screen.getByRole('button', { name: 'I rotated: record it' })).toBeInTheDocument(); // the tracked card has its tools
  });

  it('never tells you to re-leverage a 1x holding when its trend cannot be confirmed', async () => {
    render(<RotationPage />);
    // NVDA is 13% under its cost (dip rule met) but no price history loaded in this test, so it must not say rotate.
    await waitFor(() => expect(screen.getAllByTestId('rotation-verdict').some(v => v.textContent === 'WAIT')).toBe(true));
    expect(document.body).not.toHaveTextContent('Rotate NVDA → NVDL');
  });

  it('shows the verdict chip and the context strip, and lets you change the rules', async () => {
    render(<RotationPage />);
    await trackIn('Holding 5,000 SOXL');
    await waitFor(() => expect(screen.getAllByTestId('rotation-verdict')[0]).toHaveTextContent('ROTATE NOW'));
    expect(screen.getAllByTestId('rotation-context')[0]).toBeInTheDocument();
    await userEvent.click(screen.getByText('Rules and guardrails'));
    const stop = screen.getByLabelText('Stop floor percent');
    await userEvent.clear(stop); await userEvent.type(stop, '30');
    await userEvent.click(screen.getByRole('button', { name: 'Save rules' }));
    await waitFor(() => expect(saved.rotations[0].stopFloorPct).toBe(30));
  });

  it('0004c: a floor stop on a losing position shows hold vs rotate and needs an explicit OK before it records', async () => {
    positions = [];
    const rot = createRotation({ base: 'QQQ', leveraged: 'TQQQ', leg: 'leveraged', shares: 200, entryPrice: 78.75, baseAmount: 15750 });
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method === 'POST') { saved = JSON.parse(String(init.body)); return { ok: true, json: async () => ({ ok: true }) }; }
      return { ok: true, json: async () => ({ rotations: [rot] }) };
    }));
    render(<RotationPage />);
    expect(await screen.findByText('Sell TQQQ, buy QQQ: TQQQ is past your loss limit')).toBeInTheDocument();
    const panel = await screen.findByTestId('rotation-plain');
    expect(panel).toHaveTextContent('already down when you started tracking it');
    expect(panel).toHaveTextContent('has to rise about');
    expect(screen.getByTestId('rotation-decision')).toHaveTextContent('leave out decay on the way');
    expect(screen.queryByTestId('rotation-scenarios')).toBeNull();
    expect(screen.getByTestId('rotation-headline').closest('section')).toHaveTextContent('keep $10,000 in (all you hold)');
    await userEvent.click(screen.getByRole('button', { name: 'I rotated: record it' }));
    const save = screen.getByRole('button', { name: 'Save' });
    expect(save).toBeDisabled();
    await userEvent.click(screen.getByLabelText('I understand this sells at a loss'));
    expect(save).toBeEnabled();
    await userEvent.click(save);
    await waitFor(() => expect(saved.rotations[0].leg).toBe('base'));
  });

  const eq = (symbol: string, quantity: number, cost: number) => ({ 'instrument-type': 'Equity', symbol, 'underlying-symbol': symbol, quantity, 'quantity-direction': 'Long', 'average-open-price': cost });

  it('0004d: says 3x for a 3x fund and 2x for a 2x fund, never "3x/2x"', async () => {
    positions = [eq('SOXL', 100, 20), eq('NVDL', 100, 28)];
    render(<RotationPage />);
    await waitFor(() => expect(document.body).toHaveTextContent('SOXL ↔ SOXX'));
    expect(document.body).toHaveTextContent('NVDL ↔ NVDA');
    expect(document.body).not.toHaveTextContent('3x/2x');
  });

  it('0004d: a holding covered by short calls is PAUSED, not ROTATE NOW', async () => {
    quoteMap = { ...DEFAULT_QUOTES, NVDL: 40 }; // up 43% on its cost: the rally rule says rotate
    positions = [eq('NVDL', 100, 28), { 'instrument-type': 'Equity Option', symbol: 'NVDL  261218C00030000', 'underlying-symbol': 'NVDL', quantity: 1, 'quantity-direction': 'Short' }];
    render(<RotationPage />);
    await waitFor(() => expect(screen.getByTestId('rotation-verdict')).toHaveTextContent('PAUSED'));
    expect(screen.getByTestId('rotation-untracked')).toHaveTextContent('covered by short calls');
    expect(document.body).not.toHaveTextContent('ROTATE NOW');
  });

  it('0004d: two stops at once are called out as one signal', async () => {
    positions = [eq('SOXL', 100, 50), eq('NVDL', 100, 60)]; // both far under the 35% floor at today\'s prices
    render(<RotationPage />);
    const note = await screen.findByTestId('rotation-stops-together');
    expect(note).toHaveTextContent('2 of your leveraged holdings');
    expect(note).toHaveTextContent('one signal');
  });

  it('0004d: before the floor it still shows the hard line price', async () => {
    quoteMap = { ...DEFAULT_QUOTES, TQQQ: 53 };
    const rot = createRotation({ base: 'QQQ', leveraged: 'TQQQ', leg: 'leveraged', shares: 200, entryPrice: 78.75, baseAmount: 15750 });
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ rotations: [rot] }) })));
    render(<RotationPage />);
    const box = await screen.findByTestId('rotation-plain');
    expect(box).toHaveTextContent('Your loss limit is $51.19 for TQQQ');
    expect(box).not.toHaveTextContent('already down when you started tracking it');
  });

  it('0008: says which price did not come back instead of waiting silently, and saves the return setting', async () => {
    quoteMap = { ...DEFAULT_QUOTES, TQQQ: null as any };
    const rot = createRotation({ base: 'QQQ', leveraged: 'TQQQ', leg: 'leveraged', shares: 200, entryPrice: 78.75, baseAmount: 15750 });
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method === 'POST') { saved = JSON.parse(String(init.body)); return { ok: true, json: async () => ({ ok: true }) }; }
      return { ok: true, json: async () => ({ rotations: [rot] }) };
    }));
    render(<RotationPage />);
    expect(await screen.findByText(/Tastytrade returned no price for TQQQ/)).toBeInTheDocument();
    await userEvent.click(screen.getByText('Rules and guardrails'));
    const box = screen.getByLabelText('Trend return');
    expect(box).toBeChecked();
    await userEvent.click(box);
    await userEvent.click(screen.getByRole('button', { name: 'Save rules' }));
    await waitFor(() => expect(saved.rotations[0].trendReentry).toBe(false));
  });

  it('0009: a position under water shows the loss and three choices up front, with the reasons, odds and backtest collapsed under Details', async () => {
    positions = [];
    const rot = createRotation({ base: 'QQQ', leveraged: 'TQQQ', leg: 'leveraged', shares: 200, entryPrice: 78.75, baseAmount: 15750 });
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ rotations: [rot] }) })));
    render(<RotationPage />);
    const loss = await screen.findByTestId('rotation-decision-loss');
    const details = screen.getByTestId('rotation-details') as HTMLDetailsElement;
    expect(details.open).toBe(false);
    expect(details.contains(loss)).toBe(false);
    for (const id of ['sell-all', 'sell-half', 'hold']) expect(details.contains(screen.getByTestId(`rotation-choice-${id}`))).toBe(false);
    expect(screen.queryByTestId('rotation-scenarios')).toBeNull(); // 0017: the duplicate hold-vs-rotate panel is gone; its recovery line lives in the plain box
    expect(details.contains(screen.getByTestId('rotation-plain'))).toBe(false);
    expect(details.contains(screen.getByTestId('rotation-backtest-section'))).toBe(true);
    expect(details.contains(screen.getByTestId('rotation-outlook-section'))).toBe(true);
    expect(screen.getByTestId('rotation-headline')).toHaveTextContent('Sell TQQQ, buy QQQ');
  });

  it('0012: every leveraged holding is one card with the decision view, and the Preview buttons wait for tracking', async () => {
    quoteMap = { ...DEFAULT_QUOTES, NVDL: 15 }; // far under its cost: a stop
    positions = [eq('NVDL', 100, 28)];
    render(<RotationPage />);
    const panel = await screen.findByTestId('rotation-decision');
    expect(panel).toHaveTextContent('You are down');
    expect(screen.getByTestId('rotation-choice-sell-all')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Preview sell/ })).toBeNull();
    expect(screen.getByTestId('rotation-untracked')).toHaveTextContent('Not tracked yet');
    expect(screen.queryByText('Preview a floor stop')).toBeNull();
    expect(screen.queryByTestId('rotation-candidates')).toBeNull();
  });

  it('0015: a tracked position with covered calls is PAUSED, the sale it blocks is greyed out and the reason says to close the calls', async () => {
    positions = [eq('TQQQ', 200, 78.75), { 'instrument-type': 'Equity Option', symbol: 'TQQQ  261218C00060000', 'underlying-symbol': 'TQQQ', quantity: 1, 'quantity-direction': 'Short' }];
    const rot = createRotation({ base: 'QQQ', leveraged: 'TQQQ', leg: 'leveraged', shares: 200, entryPrice: 78.75, baseAmount: 15750 });
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ rotations: [rot] }) })));
    render(<RotationPage />);
    expect(await screen.findByTestId('rotation-call-block')).toHaveTextContent('100 of your 200 TQQQ shares are covered by short calls');
    expect(screen.getByTestId('rotation-verdict')).toHaveTextContent('PAUSED');
    expect(screen.getByTestId('rotation-headline')).toHaveTextContent('Paused: covered call open on 100 TQQQ');
    expect(screen.getByRole('button', { name: 'Preview sell all orders' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Preview sell half orders' })).toBeEnabled(); // 100 free shares cover the 100 half
  });

  it('0015: the rules editor saves the covered-call warning size', async () => {
    positions = [];
    const rot = createRotation({ base: 'QQQ', leveraged: 'TQQQ', leg: 'leveraged', shares: 200, entryPrice: 78.75, baseAmount: 15750 });
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method === 'POST') { saved = JSON.parse(String(init.body)); return { ok: true, json: async () => ({ ok: true }) }; }
      return { ok: true, json: async () => ({ rotations: [rot] }) };
    }));
    render(<RotationPage />);
    await userEvent.click(await screen.findByText('Rules and guardrails'));
    const min = screen.getByLabelText('Minimum shares');
    expect(min).toHaveValue('100');
    await userEvent.clear(min); await userEvent.type(min, '0');
    await userEvent.click(screen.getByRole('button', { name: 'Save rules' }));
    await waitFor(() => expect(saved.rotations[0].minLeveragedShares).toBe(0));
  });

  it('0015: a covered-call position drops out of the stops-together banner', async () => {
    positions = [eq('SOXL', 100, 50), eq('NVDL', 100, 60), { 'instrument-type': 'Equity Option', symbol: 'NVDL  261218C00060000', 'underlying-symbol': 'NVDL', quantity: 1, 'quantity-direction': 'Short' }];
    render(<RotationPage />);
    await waitFor(() => expect(document.body).toHaveTextContent('Paused: covered call open on 100 NVDL'));
    expect(screen.queryByTestId('rotation-stops-together')).toBeNull(); // only SOXL has a live stop now
  });
});
