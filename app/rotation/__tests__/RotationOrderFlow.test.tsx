import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

let mode: { status: string; mode: string | null } = { status: 'ready', mode: 'LIVE' };
vi.mock('@/components/portfolio-mode/PortfolioModeProvider', () => ({ usePortfolioMode: () => mode }));

import { RotationOrderFlow } from '../RotationOrderFlow';
import { createRotation } from '@/lib/rotation/rotationEngine';
import { evaluateRotationVerdict } from '@/lib/rotation/rotationVerdict';
import type { RotationBrokerDeps } from '@/lib/rotation/rotationBroker';

const OPEN = Date.parse('2026-12-02T15:00:00Z'); // Wednesday 10:00 New York
const CLOSED = Date.parse('2026-12-02T23:00:00Z');
const rot = createRotation({ base: 'QQQ', leveraged: 'TQQQ', leg: 'leveraged', shares: 200, entryPrice: 78.75, baseAmount: 15750, now: new Date('2026-12-01T12:00:00Z') });
const prices = { base: 640, leveraged: 50 }; // 200 x 50 = $10,000: 36% under what was paid, so the hard floor says exit
const verdict = evaluateRotationVerdict(rot, prices, null);

type Mocked = { [K in keyof RotationBrokerDeps]: RotationBrokerDeps[K] & ReturnType<typeof vi.fn> };
function makeDeps(over: Partial<RotationBrokerDeps> = {}): Mocked {
  let n = 0;
  const deps = {
    sellableShares: vi.fn(async () => 200),
    quote: vi.fn(async (s: string) => (s === 'TQQQ' ? 50 : 640)),
    dryRun: vi.fn(async () => ({ ok: true, message: 'The broker accepted the order as a test. Nothing was sent.', warnings: [] as string[] })),
    submit: vi.fn(async () => ({ orderId: n++ === 0 ? 'S1' : 'B1' })),
    orderStatus: vi.fn(async (id: string) => (id === 'S1'
      ? { state: 'filled' as const, rawStatus: 'Filled', filledQuantity: 200, avgFillPrice: 49.9 }
      : { state: 'filled' as const, rawStatus: 'Filled', filledQuantity: 15, avgFillPrice: 641 })),
    cancel: vi.fn(async () => {}),
    ...over,
  };
  return deps as unknown as Mocked;
}
const setup = (deps: RotationBrokerDeps, opts: { enabled?: boolean; now?: number } = {}) => {
  const onRecorded = vi.fn();
  render(<RotationOrderFlow rot={rot} verdict={verdict} prices={prices} ordersEnabled={opts.enabled ?? true} onRecorded={onRecorded} deps={deps} now={() => opts.now ?? OPEN} />);
  return onRecorded;
};

beforeEach(() => { window.localStorage.clear(); mode = { status: 'ready', mode: 'LIVE' }; });

describe('ROTATION-0005a order flow', () => {
  it('walks preview, sell, check, buy preview, buy, check, and records from the real fills', async () => {
    const deps = makeDeps();
    const onRecorded = setup(deps);
    await userEvent.click(screen.getByRole('button', { name: /Start rotation/ }));
    expect(await screen.findByTestId('rotation-preview')).toHaveTextContent('sell 200 TQQQ');
    expect(deps.dryRun).toHaveBeenCalledTimes(1);
    expect(deps.submit).not.toHaveBeenCalled();
    const send = screen.getByRole('button', { name: 'Send the sell order' });
    expect(send).toBeDisabled(); // a 36% loss needs the explicit OK first
    await userEvent.click(screen.getByLabelText('I confirm this sells at a loss'));
    await userEvent.click(send);
    await waitFor(() => expect(deps.submit).toHaveBeenCalledTimes(1));
    expect(deps.submit.mock.calls[0][0].legs[0]).toMatchObject({ symbol: 'TQQQ', quantity: 200, action: 'Sell to Close' });
    await userEvent.click(await screen.findByRole('button', { name: 'Check if it filled' }));
    expect(await screen.findByTestId('rotation-buy-preview')).toHaveTextContent('buy 15 QQQ');
    await userEvent.click(screen.getByRole('button', { name: 'Send the buy order' }));
    await waitFor(() => expect(deps.submit).toHaveBeenCalledTimes(2));
    expect(deps.submit.mock.calls[1][0].legs[0]).toMatchObject({ symbol: 'QQQ', quantity: 15, action: 'Buy to Open' });
    await userEvent.click(await screen.findByRole('button', { name: 'Check if it filled' }));
    await waitFor(() => expect(onRecorded).toHaveBeenCalledTimes(1));
    expect(onRecorded.mock.calls[0][0]).toMatchObject({ leg: 'base', shares: 15, legEntryPrice: 641, lastLeveragedExitPrice: 49.9 });
    expect(window.localStorage.getItem(`te-rotation-flow:${rot.id}`)).toBeNull();
  });

  it('does nothing while orders are switched off', async () => {
    const deps = makeDeps();
    setup(deps, { enabled: false });
    await userEvent.click(screen.getByRole('button', { name: /Start rotation/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent('switched off');
    expect(deps.dryRun).not.toHaveBeenCalled(); expect(deps.submit).not.toHaveBeenCalled();
  });

  it('is LIVE only', async () => {
    mode = { status: 'ready', mode: 'PAPER' };
    const deps = makeDeps();
    setup(deps);
    await userEvent.click(screen.getByRole('button', { name: /Start rotation/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent('LIVE');
    expect(deps.submit).not.toHaveBeenCalled();
  });

  it('previews outside market hours but will not send', async () => {
    const deps = makeDeps();
    setup(deps, { now: CLOSED });
    await userEvent.click(screen.getByRole('button', { name: /Start rotation/ }));
    await userEvent.click(await screen.findByLabelText('I confirm this sells at a loss'));
    await userEvent.click(screen.getByRole('button', { name: 'Send the sell order' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('market is closed');
    expect(deps.submit).not.toHaveBeenCalled();
  });

  it('stops when the price moved more than 1% since the preview', async () => {
    const deps = makeDeps({ quote: vi.fn(async () => 52) }); // 4% above the 50 in the preview
    setup(deps);
    await userEvent.click(screen.getByRole('button', { name: /Start rotation/ }));
    await userEvent.click(await screen.findByLabelText('I confirm this sells at a loss'));
    await userEvent.click(screen.getByRole('button', { name: 'Send the sell order' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('moved more than 1%');
    expect(deps.submit).not.toHaveBeenCalled();
  });

  it('refuses to prepare when the account has fewer free shares than tracked', async () => {
    const deps = makeDeps({ sellableShares: vi.fn(async () => 100) });
    setup(deps);
    await userEvent.click(screen.getByRole('button', { name: /Start rotation/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent('covered calls');
    expect(deps.dryRun).not.toHaveBeenCalled();
  });

  it('will not send when the broker test refuses the order', async () => {
    const deps = makeDeps({ dryRun: vi.fn(async () => ({ ok: false, message: 'Insufficient shares.', warnings: [] })) });
    setup(deps);
    await userEvent.click(screen.getByRole('button', { name: /Start rotation/ }));
    expect(await screen.findByRole('status')).toHaveTextContent('Insufficient shares.');
    await userEvent.click(screen.getByLabelText('I confirm this sells at a loss'));
    expect(screen.getByRole('button', { name: 'Send the sell order' })).toBeDisabled();
  });

  it('a failed send goes back to the preview with the error, so nothing is marked sent', async () => {
    const deps = makeDeps({ submit: vi.fn(async () => { throw new Error('Order rejected: bad price'); }) });
    setup(deps);
    await userEvent.click(screen.getByRole('button', { name: /Start rotation/ }));
    await userEvent.click(await screen.findByLabelText('I confirm this sells at a loss'));
    await userEvent.click(screen.getByRole('button', { name: 'Send the sell order' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('bad price');
    expect(screen.getByTestId('rotation-preview')).toBeInTheDocument();
  });

  it('a reload during a send never resends: it warns to check the broker', async () => {
    window.localStorage.setItem(`te-rotation-flow:${rot.id}`, JSON.stringify({ stage: 'sell-sending' }));
    const deps = makeDeps();
    setup(deps);
    expect(await screen.findByRole('alert')).toHaveTextContent('Check your broker');
    expect(deps.submit).not.toHaveBeenCalled();
    expect(window.localStorage.getItem(`te-rotation-flow:${rot.id}`)).toBeNull();
  });

  it('a sent sell survives a reload and can be checked', async () => {
    window.localStorage.setItem(`te-rotation-flow:${rot.id}`, JSON.stringify({ stage: 'sell-sent', sellOrderId: 'S1', plan: { sell: { symbol: 'TQQQ', quantity: 200, refPrice: 50, limit: 49.85 }, buy: { symbol: 'QQQ', refPrice: 640, limit: 641.92, quantityEstimate: 15 }, keepCash: 0, proceedsEstimate: 9970, realizedLoss: 5750, lossLock: true, preparedAt: 1 } }));
    const deps = makeDeps();
    setup(deps);
    expect(await screen.findByText(/Order id S1/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Check if it filled' }));
    expect(await screen.findByTestId('rotation-buy-preview')).toBeInTheDocument();
    expect(deps.submit).not.toHaveBeenCalled();
  });

  it('a rejected sell ends the flow with nothing sold and no buy', async () => {
    const deps = makeDeps({ orderStatus: vi.fn(async () => ({ state: 'rejected' as const, rawStatus: 'Rejected', filledQuantity: 0, avgFillPrice: null })) });
    setup(deps);
    await userEvent.click(screen.getByRole('button', { name: /Start rotation/ }));
    await userEvent.click(await screen.findByLabelText('I confirm this sells at a loss'));
    await userEvent.click(screen.getByRole('button', { name: 'Send the sell order' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Check if it filled' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Nothing was sold');
    expect(deps.submit).toHaveBeenCalledTimes(1);
  });

  it('a still-working sell can be cancelled', async () => {
    const deps = makeDeps({ orderStatus: vi.fn(async () => ({ state: 'working' as const, rawStatus: 'Live', filledQuantity: 0, avgFillPrice: null })) });
    setup(deps);
    await userEvent.click(screen.getByRole('button', { name: /Start rotation/ }));
    await userEvent.click(await screen.findByLabelText('I confirm this sells at a loss'));
    await userEvent.click(screen.getByRole('button', { name: 'Send the sell order' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Check if it filled' }));
    expect(await screen.findByRole('status')).toHaveTextContent('still working');
    await userEvent.click(screen.getByRole('button', { name: 'Cancel the order' }));
    await waitFor(() => expect(deps.cancel).toHaveBeenCalledWith('S1'));
  });

  it('renders nothing when the rule does not say rotate', () => {
    const hold = evaluateRotationVerdict(rot, { base: 700, leveraged: 80 }, null);
    render(<RotationOrderFlow rot={rot} verdict={hold} prices={prices} ordersEnabled onRecorded={() => {}} deps={makeDeps()} now={() => OPEN} />);
    expect(screen.queryByTestId('rotation-order-flow')).toBeNull();
  });

describe('ROTATION-0005b half, watching, reprice', () => {
  const never = () => new Promise<void>(() => {});
  const setup2 = (deps: RotationBrokerDeps, extra: Partial<React.ComponentProps<typeof RotationOrderFlow>> = {}) => {
    const onRecorded = vi.fn();
    render(<RotationOrderFlow rot={rot} verdict={verdict} prices={prices} ordersEnabled onRecorded={onRecorded} deps={deps} now={() => OPEN} wait={never} {...extra} />);
    return onRecorded;
  };

  it('a row Preview starts a half sale, and recording splits the position', async () => {
    const deps = makeDeps({
      orderStatus: vi.fn(async (id: string) => (id === 'S1'
        ? { state: 'filled' as const, rawStatus: 'Filled', filledQuantity: 100, avgFillPrice: 49.9 }
        : { state: 'filled' as const, rawStatus: 'Filled', filledQuantity: 7, avgFillPrice: 641 })),
    });
    const onRecorded = setup2(deps, { request: { mode: 'half', nonce: 1 } });
    expect(await screen.findByTestId('rotation-preview')).toHaveTextContent('sell 100 TQQQ');
    expect(deps.submit).not.toHaveBeenCalled();
    await userEvent.click(screen.getByLabelText('I confirm this sells at a loss'));
    await userEvent.click(screen.getByRole('button', { name: 'Send the sell order' }));
    await waitFor(() => expect(deps.submit).toHaveBeenCalledTimes(1));
    expect(deps.submit.mock.calls[0][0].legs[0]).toMatchObject({ symbol: 'TQQQ', quantity: 100 });
    await userEvent.click(await screen.findByRole('button', { name: 'Check if it filled' }));
    await screen.findByTestId('rotation-buy-preview');
    await userEvent.click(screen.getByRole('button', { name: 'Send the buy order' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Check if it filled' }));
    await waitFor(() => expect(onRecorded).toHaveBeenCalledTimes(1));
    const [kept, added] = onRecorded.mock.calls[0];
    expect(kept).toMatchObject({ leg: 'leveraged', shares: 100 });
    expect(added).toMatchObject({ leg: 'base', shares: 7, legEntryPrice: 641 });
  });

  it('a sent sell is watched without pressing anything', async () => {
    const deps = makeDeps();
    let release: () => void = () => {};
    let calls = 0;
    const wait = () => (calls++ === 0 ? new Promise<void>(r => { release = r; }) : never());
    setup2(deps, { wait });
    await userEvent.click(screen.getByRole('button', { name: /Start rotation/ }));
    await userEvent.click(await screen.findByLabelText('I confirm this sells at a loss'));
    await userEvent.click(screen.getByRole('button', { name: 'Send the sell order' }));
    await waitFor(() => expect(deps.submit).toHaveBeenCalledTimes(1));
    expect(deps.orderStatus).not.toHaveBeenCalled();
    release();
    expect(await screen.findByTestId('rotation-buy-preview')).toHaveTextContent('buy 15 QQQ');
    expect(deps.orderStatus).toHaveBeenCalledWith('S1');
  });

  it('cancel and re-price gives a fresh preview only after the broker confirms nothing filled', async () => {
    let state: 'working' | 'cancelled' = 'working';
    const deps = makeDeps({
      orderStatus: vi.fn(async () => ({ state, rawStatus: state, filledQuantity: 0, avgFillPrice: null })) as any,
      cancel: vi.fn(async () => { state = 'cancelled'; }),
      quote: vi.fn(async (s: string) => (s === 'TQQQ' ? 50.2 : 640)),
    });
    setup2(deps);
    await userEvent.click(screen.getByRole('button', { name: /Start rotation/ }));
    await userEvent.click(await screen.findByLabelText('I confirm this sells at a loss'));
    await userEvent.click(screen.getByRole('button', { name: 'Send the sell order' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Cancel and re-price' }));
    expect(await screen.findByTestId('rotation-preview')).toBeInTheDocument();
    expect(deps.cancel).toHaveBeenCalledTimes(1);
    expect(deps.submit).toHaveBeenCalledTimes(1); // the new order is NOT sent until confirmed again
  });

  it('will not re-price an order that has partly filled', async () => {
    const deps = makeDeps({
      orderStatus: vi.fn(async () => ({ state: 'cancelled', rawStatus: 'Cancelled', filledQuantity: 60, avgFillPrice: 50 })) as any,
    });
    setup2(deps);
    await userEvent.click(screen.getByRole('button', { name: /Start rotation/ }));
    await userEvent.click(await screen.findByLabelText('I confirm this sells at a loss'));
    await userEvent.click(screen.getByRole('button', { name: 'Send the sell order' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Cancel and re-price' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('60 shares filled');
    expect(screen.queryByTestId('rotation-preview')).toBeNull();
  });
});
});
