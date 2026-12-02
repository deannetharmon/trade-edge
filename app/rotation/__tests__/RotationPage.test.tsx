import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('@/components/nav/AppHeader', () => ({ AppHeader: () => <div /> }));
vi.mock('@/components/portfolio-mode/PortfolioModeProvider', () => ({ usePortfolioMode: () => ({ status: 'ready', mode: 'LIVE', rawInvalidValue: null, setMode: () => {} }) }));
vi.mock('@/lib/auth/tastytradeToken', () => ({ getAccessToken: async () => 'tok' }));
vi.mock('@/lib/wheel/chainSearch', () => ({ getWheelQuote: async (s: string) => ({ SOXL: 26, SOXX: 220, NVDA: 130, NVDL: 20, TQQQ: 50, QQQ: 640 } as Record<string, number>)[s] ?? null }));
const positions = [
  { 'instrument-type': 'Equity', symbol: 'SOXL', 'underlying-symbol': 'SOXL', quantity: 5000, 'quantity-direction': 'Long', 'average-open-price': 20 },
  { 'instrument-type': 'Equity', symbol: 'NVDA', 'underlying-symbol': 'NVDA', quantity: 100, 'quantity-direction': 'Long', 'average-open-price': 150 },
  { 'instrument-type': 'Equity', symbol: 'KO', 'underlying-symbol': 'KO', quantity: 10, 'quantity-direction': 'Long', 'average-open-price': 60 },
];
vi.mock('@/lib/scans/tastytrade-client', () => ({ getBrokerPositionsRaw: async () => positions }));

import RotationPage from '../page';
import { createRotation } from '@/lib/rotation/rotationEngine';

let saved: any = null;
beforeEach(() => {
  saved = null;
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
    expect(panel).toHaveTextContent('Hard line');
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
});
