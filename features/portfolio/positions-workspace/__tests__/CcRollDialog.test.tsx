// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { CcRollDialog, type CcRollDeps } from '../CcRollDialog';

const row = (strike: number, bid: number, ask: number) => ({ strikePrice: strike, optionType: 'C', expirationDate: '2099-12-18', bid, ask, delta: 0.3, openInterest: 100, iv: 0.5, occSymbol: `NEW${strike}` });

function makeDeps(over: Partial<CcRollDeps['order']> = {}) {
  const quotes: Record<string, { bid: number; ask: number }> = { OLD: { bid: 1.4, ask: 1.5 }, NEW87: { bid: 1.9, ask: 2.0 }, NEW84: { bid: 1.25, ask: 1.35 } };
  const order = {
    isMarketOpen: () => true,
    fetchQuote: vi.fn(async (s: string) => (quotes[s] ? { ...quotes[s], ageSeconds: 1 } : null)),
    readCoverage: vi.fn(), dryRun: vi.fn(), place: vi.fn(), now: () => 1000,
    dryRunOrder: vi.fn(async () => ({})), placeOrder: vi.fn(async () => ({ orderId: '777' })),
    ...over,
  } as any;
  const lookup = {
    getToken: async () => 't',
    getListedExpirations: async () => ['2099-12-18'],
    fetchChain: async () => ({ classification: 'stock', chains: { '2099-12-18': [row(84, 1.25, 1.35), row(87, 1.9, 2.0)] } }),
  } as any;
  return { order, lookup } as CcRollDeps;
}
const props = { symbol: 'TQQQ', oldOcc: 'OLD', oldStrike: 84, oldExpiry: '2099-12-04', contracts: 1, hasWorkingOrder: false, cost: 70, onClose: () => {} };

afterEach(cleanup);

describe('CcRollDialog', () => {
  it('credit roll: pick, check (dry run), place as one two-leg order', async () => {
    const deps = makeDeps();
    render(<CcRollDialog {...props} deps={deps} />);
    fireEvent.click(await screen.findByTestId('cc-roll-choice-87'));
    expect(screen.getByTestId('cc-roll-net').textContent).toBe('+$0.50');
    fireEvent.click(screen.getByTestId('cc-roll-check'));
    await waitFor(() => expect(deps.order.dryRunOrder).toHaveBeenCalledTimes(1));
    const payload = (deps.order.dryRunOrder as any).mock.calls[0][0];
    expect(payload.legs.map((l: any) => `${l.action}:${l.symbol}`)).toEqual(['Buy to Close:OLD', 'Sell to Open:NEW87']);
    expect(payload['price-effect']).toBe('Credit');
    await waitFor(() => expect((screen.getByTestId('cc-roll-place') as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByTestId('cc-roll-place'));
    await waitFor(() => expect(screen.getByTestId('cc-roll-done').textContent).toContain('777'));
    expect(deps.order.placeOrder).toHaveBeenCalledTimes(1);
  });

  it('debit roll says Poor and why, the button names the cost', async () => {
    render(<CcRollDialog {...props} deps={makeDeps()} />);
    fireEvent.click(await screen.findByTestId('cc-roll-choice-84'));
    expect(screen.getByTestId('cc-roll-debit').textContent).toContain('$0.15');
    expect(screen.getByTestId('cc-roll-place').textContent).toBe('Roll anyway for −$0.15');
  });

  it('place is disabled until the order check passes', async () => {
    render(<CcRollDialog {...props} deps={makeDeps()} />);
    fireEvent.click(await screen.findByTestId('cc-roll-choice-87'));
    expect((screen.getByTestId('cc-roll-place') as HTMLButtonElement).disabled).toBe(true);
  });

  it('a working buy-to-close blocks the roll and nothing is loaded to place', async () => {
    const deps = makeDeps();
    render(<CcRollDialog {...props} hasWorkingOrder deps={deps} />);
    expect(screen.getByTestId('cc-roll-blocked')).toBeTruthy();
    expect(screen.queryByTestId('cc-roll-review')).toBeNull();
  });

  it('market closed: the check refuses and no order check is sent', async () => {
    const deps = makeDeps({ isMarketOpen: () => false });
    render(<CcRollDialog {...props} deps={deps} />);
    fireEvent.click(await screen.findByTestId('cc-roll-choice-87'));
    fireEvent.click(screen.getByTestId('cc-roll-check'));
    await waitFor(() => expect(screen.getByTestId('cc-roll-error').textContent).toContain('Market is closed'));
    expect(deps.order.dryRunOrder).not.toHaveBeenCalled();
  });

  it('stale quote: refused', async () => {
    const deps = makeDeps({ fetchQuote: vi.fn(async (s: string) => ({ bid: 1.4, ask: 1.5, ageSeconds: s === 'OLD' ? 1 : 60 })) as any });
    render(<CcRollDialog {...props} deps={deps} />);
    fireEvent.click(await screen.findByTestId('cc-roll-choice-87'));
    fireEvent.click(screen.getByTestId('cc-roll-check'));
    await waitFor(() => expect(screen.getByTestId('cc-roll-error').textContent).toContain('older than 15 seconds'));
    expect(deps.order.dryRunOrder).not.toHaveBeenCalled();
  });
});
