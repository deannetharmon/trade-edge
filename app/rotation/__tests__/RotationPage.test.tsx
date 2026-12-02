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
    const box = await screen.findByTestId('rotation-candidates');
    expect(box).toHaveTextContent('5,000 SOXL @ 20.00');
    await waitFor(() => expect(box).toHaveTextContent('Rotate SOXL → SOXX'));
    expect(box).not.toHaveTextContent('KO');
  });

  it('tracks it with one click and saves it', async () => {
    render(<RotationPage />);
    await userEvent.click((await screen.findAllByRole('button', { name: 'Track this' }))[0]); // the leveraged fund is listed first
    await waitFor(() => expect(saved?.rotations).toHaveLength(1));
    expect(saved.rotations[0]).toMatchObject({ base: 'SOXX', leveraged: 'SOXL', leg: 'leveraged', shares: 5000, baseAmount: 100000 });
    expect((await screen.findByTestId('rotation-headline'))).toHaveTextContent('Rotate SOXL → SOXX');
  });

  it('never tells you to re-leverage a 1x holding when its trend cannot be confirmed', async () => {
    render(<RotationPage />);
    const box = await screen.findByTestId('rotation-candidates');
    // NVDA is 13% under its cost (dip rule met) but no price history loaded in this test, so it must not say rotate.
    await waitFor(() => expect(box).toHaveTextContent('WAIT'));
    expect(box).not.toHaveTextContent('ROTATE NOW: Rotate NVDA');
  });

  it('shows the verdict chip and the context strip, and lets you change the rules', async () => {
    render(<RotationPage />);
    const buttons = await screen.findAllByRole('button', { name: 'Track this' });
    await userEvent.click(buttons[0]);
    expect(await screen.findByTestId('rotation-verdict')).toHaveTextContent('ROTATE NOW');
    expect(screen.getByTestId('rotation-context')).toBeInTheDocument();
    await userEvent.click(screen.getByText('Rules and guardrails'));
    const stop = screen.getByLabelText('Stop floor percent');
    await userEvent.clear(stop); await userEvent.type(stop, '30');
    await userEvent.click(screen.getByRole('button', { name: 'Save rules' }));
    await waitFor(() => expect(saved.rotations[0].stopFloorPct).toBe(30));
  });

  it('0004c: a floor stop on a losing position shows hold vs rotate and needs an explicit OK before it records', async () => {
    const rot = createRotation({ base: 'QQQ', leveraged: 'TQQQ', leg: 'leveraged', shares: 200, entryPrice: 78.75, baseAmount: 15750 });
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method === 'POST') { saved = JSON.parse(String(init.body)); return { ok: true, json: async () => ({ ok: true }) }; }
      return { ok: true, json: async () => ({ rotations: [rot] }) };
    }));
    render(<RotationPage />);
    expect(await screen.findByText('Exit TQQQ → QQQ: stop floor')).toBeInTheDocument();
    const panel = await screen.findByTestId('rotation-scenarios');
    expect(panel).toHaveTextContent('Already past your stop floor of $51.19');
    expect(panel).toHaveTextContent('Estimates');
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
    const box = await screen.findByTestId('rotation-candidates');
    expect(box).toHaveTextContent('3x fund, 1x is SOXX');
    expect(box).toHaveTextContent('2x fund, 1x is NVDA');
    expect(box).not.toHaveTextContent('3x/2x');
  });

  it('0004d: a holding covered by short calls is BLOCKED, not ROTATE NOW', async () => {
    quoteMap = { ...DEFAULT_QUOTES, NVDL: 40 }; // up 43% on its cost: the rally rule says rotate
    positions = [eq('NVDL', 100, 28), { 'instrument-type': 'Equity Option', symbol: 'NVDL  261218C00030000', 'underlying-symbol': 'NVDL', quantity: 1, 'quantity-direction': 'Short' }];
    render(<RotationPage />);
    const box = await screen.findByTestId('rotation-candidates');
    await waitFor(() => expect(box).toHaveTextContent('BLOCKED'));
    expect(box).toHaveTextContent('covered by short calls cannot be sold');
    expect(box).not.toHaveTextContent('ROTATE NOW');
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
    expect(await screen.findByTestId('rotation-scenarios')).toHaveTextContent('Hard line: if TQQQ closes below $51.19');
    expect(screen.queryByTestId('rotation-floor-passed')).toBeNull();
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
    const rot = createRotation({ base: 'QQQ', leveraged: 'TQQQ', leg: 'leveraged', shares: 200, entryPrice: 78.75, baseAmount: 15750 });
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ rotations: [rot] }) })));
    render(<RotationPage />);
    const loss = await screen.findByTestId('rotation-decision-loss');
    const details = screen.getByTestId('rotation-details') as HTMLDetailsElement;
    expect(details.open).toBe(false);
    expect(details.contains(loss)).toBe(false);
    for (const id of ['sell-all', 'sell-half', 'hold']) expect(details.contains(screen.getByTestId(`rotation-choice-${id}`))).toBe(false);
    expect(details.contains(screen.getByTestId('rotation-scenarios'))).toBe(true);
    expect(details.contains(screen.getByTestId('rotation-backtest-section'))).toBe(true);
    expect(details.contains(screen.getByTestId('rotation-outlook-section'))).toBe(true);
    expect(screen.getByTestId('rotation-headline')).toHaveTextContent('Exit TQQQ → QQQ');
  });
});
