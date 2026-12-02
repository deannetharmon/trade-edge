import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { RotationBacktestSection, paramsFor } from '../RotationBacktestPanel';
import { createRotation } from '@/lib/rotation/rotationEngine';
import type { Bar } from '@/lib/rotation/rotationSignals';

const rot = createRotation({ base: 'QQQ', leveraged: 'TQQQ', leg: 'leveraged', shares: 200, entryPrice: 78.75, baseAmount: 15750, now: new Date('2026-12-01T12:00:00Z') });

function series(): { base: Bar[]; lev: Bar[] } {
  const base: Bar[] = []; const lev: Bar[] = [];
  let b = 100; let l = 50; const d = new Date(Date.UTC(2019, 0, 2)); let i = 0;
  while (base.length < 1000) {
    const w = d.getUTCDay();
    if (w !== 0 && w !== 6) {
      const r = i < 400 ? 0.00005 + 0.003 * Math.sin(i / 4) : i < 470 ? -0.006 + 0.003 * Math.sin(i / 3) : 0.0025 + 0.004 * Math.sin(i / 4);
      b *= 1 + r; l *= 1 + 3 * r; const t = d.getTime() / 1000 + 21 * 3600;
      base.push({ t, c: b }); lev.push({ t, c: l }); i += 1;
    }
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return { base, lev };
}

describe('ROTATION-0007 backtest section', () => {
  it('loads only when asked, then shows strategies, hard stretches, the settings grid, the read and the limits', async () => {
    const s = series();
    const fetchBars = vi.fn(async (sym: string) => (sym === 'QQQ' ? s.base : s.lev));
    render(<RotationBacktestSection rot={rot} fetchBars={fetchBars} />);
    expect(fetchBars).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Backtest TQQQ / QQQ' }));
    const body = await screen.findByTestId('rotation-backtest');
    expect(fetchBars).toHaveBeenCalledWith('QQQ', undefined, 10);
    expect(fetchBars).toHaveBeenCalledWith('TQQQ', undefined, 10);
    for (const name of ['Never sell (hold TQQQ)', 'Just own QQQ', 'Your rules', 'Trend switch', 'Rule without return']) expect(body).toHaveTextContent(name);
    expect(body).toHaveTextContent('2022 bear market');
    expect(body).toHaveTextContent('Last 3 years');
    expect(screen.getByTestId('rotation-backtest-grid')).toHaveTextContent('◄ yours');
    expect(screen.getByTestId('rotation-backtest-more')).toHaveTextContent('Trend switch');
    expect(body).toHaveTextContent('Worst drop: the biggest fall from a high point to a later low');
    expect(body).not.toHaveTextContent('not tuned to one setting');
    expect(screen.getByTestId('rotation-backtest-read')).toHaveTextContent('Your rules turned $10,000 into');
    expect(body).toHaveTextContent('Not a forecast and not advice');
    expect(body).toHaveTextContent('traded at the next close');
  });

  it('says so when a fund history cannot be loaded, and can retry', async () => {
    const s = series();
    let calls = 0;
    const fetchBars = vi.fn(async (sym: string): Promise<Bar[] | null> => { calls += 1; return calls <= 2 && sym === 'TQQQ' ? null : sym === 'QQQ' ? s.base : s.lev; });
    render(<RotationBacktestSection rot={rot} fetchBars={fetchBars} />);
    await userEvent.click(screen.getByRole('button', { name: 'Backtest TQQQ / QQQ' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load 10 years of history for TQQQ');
    await userEvent.click(screen.getByRole('button', { name: 'Backtest TQQQ / QQQ' }));
    await waitFor(() => expect(screen.getByTestId('rotation-backtest')).toBeInTheDocument());
  });

  it('says so when the two funds share too little history', async () => {
    const s = series();
    render(<RotationBacktestSection rot={rot} fetchBars={async (sym: string) => (sym === 'QQQ' ? s.base : s.lev.slice(0, 100))} />);
    await userEvent.click(screen.getByRole('button', { name: 'Backtest TQQQ / QQQ' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('share too little history');
  });

  it('uses the rotation\'s own rules for the replay', () => {
    expect(paramsFor({ ...rot, stopBufferPct: 3, confirmCloses: 3, stopFloorPct: 40, rallyPct: 25, dipPct: 8, maxRelevers: 1, trendStop: false })).toMatchObject({ bufferPct: 3, confirmCloses: 3, stopFloorPct: 40, rallyPct: 25, dipPct: 8, maxRelevers: 1, trendStop: false, costPct: 0.05 });
    expect(paramsFor(rot)).toMatchObject({ bufferPct: 2, confirmCloses: 2, stopFloorPct: 35, rallyPct: 30, dipPct: 10 });
  });
});
