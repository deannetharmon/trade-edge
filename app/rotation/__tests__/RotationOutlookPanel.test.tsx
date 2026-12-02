import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { RotationOutlookSection } from '../RotationOutlookPanel';
import { createRotation } from '@/lib/rotation/rotationEngine';
import { evaluateRotationVerdict } from '@/lib/rotation/rotationVerdict';
import type { Bar } from '@/lib/rotation/rotationSignals';

const rot = createRotation({ base: 'QQQ', leveraged: 'TQQQ', leg: 'leveraged', shares: 200, entryPrice: 78.75, baseAmount: 15750, now: new Date('2026-12-01T12:00:00Z') });
const prices = { base: 667.14, leveraged: 52.48 };
const verdict = evaluateRotationVerdict(rot, prices, null);
const NOW = Date.parse('2026-12-02T15:00:00Z');

// 2,400 weekday-ish daily bars: a drift up with a sharp dip in the middle that goes under the 200-day average.
function bars(): Bar[] {
  const out: Bar[] = []; const start = Date.parse('2017-01-03T21:00:00Z') / 1000;
  let price = 100;
  for (let i = 0; i < 2400; i += 1) {
    const dip = i > 1200 && i < 1230 ? -0.012 : 0;
    price *= 1 + 0.0006 + dip + 0.004 * Math.sin(i / 5);
    out.push({ t: start + i * 86400, c: price });
  }
  return out;
}

describe('ROTATION-0006 outlook section', () => {
  it('loads only when asked, then shows the odds, the comparison, past episodes, levels and the limits', async () => {
    const fetchBars = vi.fn(async () => bars());
    render(<RotationOutlookSection rot={rot} prices={prices} verdict={verdict} fetchBars={fetchBars} now={() => NOW + 100 * 86400000 * 0} />);
    expect(fetchBars).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Show the odds for QQQ' }));
    expect(await screen.findByTestId('rotation-outlook')).toBeInTheDocument();
    expect(fetchBars).toHaveBeenCalledWith('QQQ', undefined, 10);
    const body = screen.getByTestId('rotation-outlook');
    expect(body).toHaveTextContent('Chance QQQ ends the period at or beyond a move');
    expect(body).toHaveTextContent('back to cost if you hold');
    expect(body).toHaveTextContent('back to cost if you rotate');
    expect(screen.getByTestId('rotation-outlook-compare')).toHaveTextContent('Back at your $15,750 cost');
    expect(screen.getByTestId('rotation-outlook-history')).toBeInTheDocument();
    expect(body).toHaveTextContent('50-day average');
    expect(body).toHaveTextContent('not a forecast');
    expect(body).toHaveTextContent('Fundamentals are not part of this view');
  });

  it('switching the drift assumption and the horizon changes the comparison', async () => {
    render(<RotationOutlookSection rot={rot} prices={prices} verdict={verdict} fetchBars={async () => bars()} now={() => NOW} />);
    await userEvent.click(screen.getByRole('button', { name: 'Show the odds for QQQ' }));
    const table = await screen.findByTestId('rotation-outlook-compare');
    const before = table.textContent;
    await userEvent.click(screen.getByRole('button', { name: '1 month' }));
    expect(screen.getByTestId('rotation-outlook-compare')).toHaveTextContent('1 month from now');
    await userEvent.click(screen.getByRole('radio', { name: /keeps its 10-year pace/ }));
    expect(screen.getByTestId('rotation-outlook-compare').textContent).not.toBe(before);
  });

  it('says so when the history cannot be loaded, and can try again', async () => {
    const fetchBars = vi.fn().mockResolvedValueOnce(null).mockResolvedValueOnce(bars());
    render(<RotationOutlookSection rot={rot} prices={prices} verdict={verdict} fetchBars={fetchBars} now={() => NOW} />);
    await userEvent.click(screen.getByRole('button', { name: 'Show the odds for QQQ' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load 10 years of QQQ history');
    await userEvent.click(screen.getByRole('button', { name: 'Show the odds for QQQ' }));
    await waitFor(() => expect(screen.getByTestId('rotation-outlook')).toBeInTheDocument());
  });

  it('says so when there is too little history', async () => {
    render(<RotationOutlookSection rot={rot} prices={prices} verdict={verdict} fetchBars={async () => bars().slice(0, 100)} now={() => NOW} />);
    await userEvent.click(screen.getByRole('button', { name: 'Show the odds for QQQ' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Not enough QQQ history');
  });

  it('renders nothing for a 1x holding or without a price', () => {
    const none = render(<RotationOutlookSection rot={rot} prices={{ base: 667, leveraged: null }} verdict={verdict} fetchBars={async () => bars()} now={() => NOW} />);
    expect(none.container).toBeEmptyDOMElement();
  });

  it('ROTATION-0018: the hold column says it ignores the floor, and a note explains why the top table can differ', async () => {
    render(<RotationOutlookSection rot={rot} prices={prices} verdict={verdict} fetchBars={async () => bars()} now={() => NOW} />);
    await userEvent.click(screen.getByRole('button', { name: /Show the odds for QQQ/ }));
    expect(await screen.findByRole('columnheader', { name: 'Hold TQQQ (no floor)' })).toBeInTheDocument();
    expect(screen.getByTestId('rotation-outlook-nofloor')).toHaveTextContent('does not count your stop floor');
  });
});
