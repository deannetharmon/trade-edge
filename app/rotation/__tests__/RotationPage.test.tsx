import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('@/components/nav/AppHeader', () => ({ AppHeader: () => <div /> }));
vi.mock('@/lib/auth/tastytradeToken', () => ({ getAccessToken: async () => 'tok' }));
vi.mock('@/lib/wheel/chainSearch', () => ({ getWheelQuote: async (s: string) => ({ SOXL: 26, SOXX: 220 } as Record<string, number>)[s] ?? null }));
const positions = [
  { 'instrument-type': 'Equity', symbol: 'SOXL', 'underlying-symbol': 'SOXL', quantity: 5000, 'quantity-direction': 'Long', 'average-open-price': 20 },
  { 'instrument-type': 'Equity', symbol: 'KO', 'underlying-symbol': 'KO', quantity: 10, 'quantity-direction': 'Long', 'average-open-price': 60 },
];
vi.mock('@/lib/scans/tastytrade-client', () => ({ getBrokerPositionsRaw: async () => positions }));

import RotationPage from '../page';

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
    await userEvent.click(await screen.findByRole('button', { name: 'Track this' }));
    await waitFor(() => expect(saved?.rotations).toHaveLength(1));
    expect(saved.rotations[0]).toMatchObject({ base: 'SOXX', leveraged: 'SOXL', leg: 'leveraged', shares: 5000, baseAmount: 100000 });
    expect((await screen.findByTestId('rotation-headline'))).toHaveTextContent('Rotate SOXL → SOXX');
  });
});
