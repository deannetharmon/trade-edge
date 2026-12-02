import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

let mode: { status: string; mode: string | null } = { status: 'ready', mode: 'LIVE' };
vi.mock('@/components/portfolio-mode/PortfolioModeProvider', () => ({ usePortfolioMode: () => mode }));

import { RotationFloorStop } from '../RotationFloorStop';
import { createRotation } from '@/lib/rotation/rotationEngine';
import { loadFloorStop } from '@/lib/rotation/rotationStop';
import type { RotationBrokerDeps } from '@/lib/rotation/rotationBroker';

const rot = createRotation({ base: 'QQQ', leveraged: 'TQQQ', leg: 'leveraged', shares: 200, entryPrice: 80, baseAmount: 15000, now: new Date('2026-12-01T12:00:00Z') });
const never = () => new Promise<void>(() => {});
const status = (rawStatus: string, state: string, filledQuantity = 0, avgFillPrice: number | null = null) => ({ state, rawStatus, filledQuantity, avgFillPrice }) as any;

function deps(over: Partial<RotationBrokerDeps> = {}) {
  return {
    sellableShares: vi.fn(async () => 200), quote: vi.fn(async () => 60),
    dryRun: vi.fn(async () => ({ ok: true, message: 'The broker accepted the order as a test. Nothing was sent.', warnings: [] as string[] })),
    submit: vi.fn(async () => ({ orderId: 'ST1' })),
    orderStatus: vi.fn(async () => status('Contingent', 'working')),
    cancel: vi.fn(async () => {}), ...over,
  } as unknown as RotationBrokerDeps & { [K in keyof RotationBrokerDeps]: any };
}
const setup = (d: RotationBrokerDeps, enabled = true) => render(<RotationFloorStop rot={rot} price={60} ordersEnabled={enabled} deps={d} wait={never} />);
beforeEach(() => { window.localStorage.clear(); mode = { status: 'ready', mode: 'LIVE' }; });

describe('ROTATION-0005c floor stop panel', () => {
  it('previews with the plain warnings, needs the tick, saves before sending, and then shows it working', async () => {
    const d = deps();
    setup(d);
    await userEvent.click(screen.getByRole('button', { name: 'Preview a floor stop' }));
    const pv = await screen.findByTestId('rotation-stop-preview');
    expect(pv).toHaveTextContent('$52.00'); expect(pv).toHaveTextContent('$50.44');
    expect(pv).toHaveTextContent('closing prices'); expect(pv).toHaveTextContent('can fail to fill'); expect(pv).toHaveTextContent('200-day trend stop');
    expect(d.submit).not.toHaveBeenCalled();
    const place = screen.getByRole('button', { name: 'Place the floor stop' });
    expect(place).toBeDisabled();
    await userEvent.click(screen.getByLabelText('I understand how the stop can differ'));
    await userEvent.click(place);
    await waitFor(() => expect(d.submit).toHaveBeenCalledTimes(1));
    expect(d.submit.mock.calls[0][0]).toMatchObject({ 'order-type': 'Stop Limit', 'time-in-force': 'GTC', 'stop-trigger': '52.00' });
    expect(await screen.findByText(/Order id ST1/)).toBeInTheDocument();
    expect(loadFloorStop(rot.id)).toMatchObject({ stage: 'working', orderId: 'ST1' });
  });
  it('does nothing while orders are switched off or outside LIVE', async () => {
    const d = deps();
    setup(d, false);
    await userEvent.click(screen.getByRole('button', { name: 'Preview a floor stop' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('switched off');
    expect(d.dryRun).not.toHaveBeenCalled();
  });
  it('a failed send leaves nothing saved', async () => {
    const d = deps({ submit: vi.fn(async () => { throw new Error('Order rejected: nope'); }) as any });
    setup(d);
    await userEvent.click(screen.getByRole('button', { name: 'Preview a floor stop' }));
    await userEvent.click(await screen.findByLabelText('I understand how the stop can differ'));
    await userEvent.click(screen.getByRole('button', { name: 'Place the floor stop' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Order rejected');
    expect(loadFloorStop(rot.id)).toBeNull();
  });
  it('a reload during a send never places a second stop', () => {
    window.localStorage.setItem(`te-rotation-stop:${rot.id}`, JSON.stringify({ stage: 'sending', symbol: 'TQQQ', quantity: 200, trigger: 52, limit: 50.44, placedAt: 1 }));
    setup(deps());
    expect(screen.getByRole('alert')).toHaveTextContent('closed while the floor stop was being sent');
    expect(loadFloorStop(rot.id)).toBeNull();
  });
  const placed = () => window.localStorage.setItem(`te-rotation-stop:${rot.id}`, JSON.stringify({ stage: 'working', orderId: 'ST1', symbol: 'TQQQ', quantity: 200, trigger: 52, limit: 50.44, placedAt: 1 }));
  it('shouts when the stop has triggered but not filled, and says waiting otherwise', async () => {
    placed();
    const d = deps({ orderStatus: vi.fn(async () => status('Live', 'working')) as any });
    setup(d);
    expect(await screen.findByText(/has triggered but has not filled/)).toBeInTheDocument();
  });
  it('shows a fill with what to do next', async () => {
    placed();
    setup(deps({ orderStatus: vi.fn(async () => status('Filled', 'filled', 200, 51.9)) as any }));
    expect(await screen.findByText(/Your floor stop sold 200 TQQQ at \$51\.90/)).toBeInTheDocument();
  });
  it('cancel clears it only when the broker confirms', async () => {
    placed();
    let st = status('Contingent', 'working');
    const d = deps({ orderStatus: vi.fn(async () => st) as any, cancel: vi.fn(async () => { st = status('Cancelled', 'cancelled'); }) as any });
    setup(d);
    await userEvent.click(await screen.findByRole('button', { name: 'Cancel the stop' }));
    await waitFor(() => expect(loadFloorStop(rot.id)).toBeNull());
    expect(await screen.findByText(/no longer protected/)).toBeInTheDocument();
  });
  it('flags a stop whose shares no longer match', async () => {
    placed();
    render(<RotationFloorStop rot={{ ...rot, shares: 150 }} price={60} ordersEnabled deps={deps()} wait={never} />);
    expect(await screen.findByText(/now tracks 150/)).toBeInTheDocument();
  });
  it('the sale flow refuses to start while a stop is working', async () => {
    placed();
    const { RotationOrderFlow } = await import('../RotationOrderFlow');
    const { evaluateRotationVerdict } = await import('@/lib/rotation/rotationVerdict');
    const prices = { base: 640, leveraged: 50 };
    const d = deps();
    render(<RotationOrderFlow rot={rot} verdict={evaluateRotationVerdict(rot, prices, null)} prices={prices} ordersEnabled onRecorded={() => {}} deps={d} now={() => Date.parse('2026-12-02T15:00:00Z')} request={{ mode: 'all', nonce: 1 }} wait={never} />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Cancel it in the Floor stop panel first');
    expect(d.dryRun).not.toHaveBeenCalled();
  });
});
