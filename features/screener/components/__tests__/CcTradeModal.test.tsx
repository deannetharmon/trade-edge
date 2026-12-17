// features/screener/components/__tests__/CcTradeModal.test.tsx

import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { CcTradeModal, type CcOrderInput } from '../CcTradeModal';
import type { CcOrderDeps } from '@/lib/scans/ccOrderDeps';
import type { CoverageReports } from '@/lib/tradeLookup/loadLookup';
import { netIfCalledDollars } from '@/lib/scans/ccPickRule';

const th = {
  bg: 'bg-[#0a0a0a]', card: 'bg-[#171717]', border: 'border-[#2c2c2c]', sidebar: 'bg-[#101010]',
  text: 'text-white', textMuted: 'text-[#e0e0e0]', textFaint: 'text-[#808080]',
  input: 'bg-[#141414]', inputBorder: 'border-[#353535]',
} as never;

const order: CcOrderInput = {
  symbol: 'BITX', occSymbol: 'BITX  261106C00016000', strike: 16, expiration: '2026-11-06', dte: 22, delta: 0.3, midPerShare: 0.4, isIndex: false,
};

function reports(over: { shares?: number; basis?: number | null } = {}): CoverageReports {
  const basis = over.basis === undefined ? 14 : over.basis;
  return {
    capacity: { status: 'ok', bySymbol: { BITX: { availableCoveredContracts: over.shares === undefined ? 2 : over.shares, costBasis: basis, costBasisComplete: basis != null } }, warnings: [] } as never,
    foundations: { status: 'ok', warnings: [], foundations: [] } as never,
  };
}

function makeDeps(over: Partial<CcOrderDeps> = {}): CcOrderDeps {
  return {
    isMarketOpen: () => true,
    fetchQuote: async () => ({ bid: 0.39, ask: 0.41, ageSeconds: 2 }),
    readCoverage: async () => reports(),
    dryRun: vi.fn(async () => ({ 'buying-power-effect': { 'change-in-buying-power': '0.00', 'change-in-buying-power-effect': 'None' } })),
    place: vi.fn(async () => ({ orderId: 'ORD-1' })),
    now: () => 1000000,
    ...over,
  };
}

async function open(deps: CcOrderDeps, o: CcOrderInput = order) {
  render(<CcTradeModal th={th} order={o} deps={deps} onClose={vi.fn()} />);
  await waitFor(() => expect(screen.getByTestId('cc-coverage').textContent).not.toMatch(/Checking/));
}

describe('CcTradeModal', () => {
  it('shows proven coverage and places exactly once after a dry run, with one Buy to Close and no stop', async () => {
    const deps = makeDeps();
    await open(deps);
    await userEvent.click(screen.getByRole('button', { name: 'DRY RUN' }));
    const place = await screen.findByRole('button', { name: /PLACE/ });
    expect(deps.dryRun).toHaveBeenCalledTimes(1);
    const payload: any = (deps.dryRun as any).mock.calls[0][0];
    expect(payload.type).toBe('OTO');
    expect(payload.orders).toHaveLength(1);
    expect(payload.orders[0].legs[0].action).toBe('Buy to Close');
    expect(payload['trigger-order'].legs[0].action).toBe('Sell to Open');
    expect(JSON.stringify(payload)).not.toMatch(/Stop/);
    await userEvent.click(place);
    await screen.findByText(/ORD-1/);
    expect(deps.place).toHaveBeenCalledTimes(1);
  });

  it('calls onPlaced exactly once after the order is submitted, and never when it is only backed out of', async () => {
    const deps = makeDeps();
    const onPlaced = vi.fn();
    render(<CcTradeModal th={th} order={order} deps={deps} onClose={vi.fn()} onPlaced={onPlaced} />);
    await waitFor(() => expect(screen.getByTestId('cc-coverage').textContent).not.toMatch(/Checking/));
    await userEvent.click(screen.getByRole('button', { name: 'DRY RUN' }));
    const place = await screen.findByRole('button', { name: /PLACE/ });
    expect(onPlaced).not.toHaveBeenCalled();
    await userEvent.click(place);
    await screen.findByText(/ORD-1/);
    expect(onPlaced).toHaveBeenCalledTimes(1);
  });

  it('never places when coverage is unknown', async () => {
    const deps = makeDeps({ readCoverage: async () => { throw new Error('boom'); } });
    await open(deps);
    await userEvent.click(screen.getByRole('button', { name: 'DRY RUN' }));
    await screen.findByRole('alert');
    expect(deps.dryRun).not.toHaveBeenCalled();
    expect(deps.place).not.toHaveBeenCalled();
  });

  it('never places when shares do not cover the quantity', async () => {
    const deps = makeDeps({ readCoverage: async () => reports({ shares: 0 }) });
    await open(deps);
    await userEvent.click(screen.getByRole('button', { name: 'DRY RUN' }));
    await screen.findByRole('alert');
    expect(deps.dryRun).not.toHaveBeenCalled();
    expect(deps.place).not.toHaveBeenCalled();
  });

  it('refuses at place time if coverage disappears after the dry run', async () => {
    let n = 0;
    const deps = makeDeps({ readCoverage: async () => (++n <= 2 ? reports() : reports({ shares: 0 })) });
    await open(deps);
    await userEvent.click(screen.getByRole('button', { name: 'DRY RUN' }));
    await userEvent.click(await screen.findByRole('button', { name: /PLACE/ }));
    await screen.findByRole('alert');
    expect(deps.place).not.toHaveBeenCalled();
  });

  it('requires acknowledgment when the strike is below cost basis', async () => {
    const deps = makeDeps({ readCoverage: async () => reports({ basis: 20 }) });
    await open(deps);
    const btn = screen.getByRole('button', { name: /ACKNOWLEDGE/ });
    expect((btn as HTMLButtonElement).disabled).toBe(true);
    await userEvent.click(screen.getByRole('checkbox'));
    expect((screen.getByRole('button', { name: 'DRY RUN' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('a LEAP-covered call shows the LEAP note and never asks about share cost basis', async () => {
    const leapReports: CoverageReports = {
      capacity: { status: 'ok', bySymbol: { BITX: { availableCoveredContracts: 0, costBasis: 20, costBasisComplete: true } }, warnings: [] } as never,
      foundations: { status: 'ok', warnings: [], foundations: [{ underlyingSymbol: 'BITX', expiration: '2027-01-15', strike: 10, availableShortCallContracts: 2 }] } as never,
    };
    await open(makeDeps({ readCoverage: async () => leapReports }));
    expect(screen.getByTestId('cc-leap-note')).toBeTruthy();
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(screen.queryByTestId('cc-vs-basis')).toBeNull();
    expect((screen.getByRole('button', { name: 'DRY RUN' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('shows no basis requirement when cost basis is unknown', async () => {
    await open(makeDeps({ readCoverage: async () => reports({ basis: null }) }));
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(screen.getByText(/cost basis is not available/)).toBeTruthy();
  });

  it('refuses a dry run when the market is closed', async () => {
    const deps = makeDeps({ isMarketOpen: () => false });
    await open(deps);
    await userEvent.click(screen.getByRole('button', { name: 'DRY RUN' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/Market is closed/);
    expect(deps.dryRun).not.toHaveBeenCalled();
  });

  it('refuses a stale quote', async () => {
    const deps = makeDeps({ fetchQuote: async () => ({ bid: 0.39, ask: 0.41, ageSeconds: 40 }) });
    await open(deps);
    await userEvent.click(screen.getByRole('button', { name: 'DRY RUN' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/older than 15 seconds/);
    expect(deps.dryRun).not.toHaveBeenCalled();
  });

  it('refuses to place when the market moved since validation', async () => {
    let bid = 0.39;
    const deps = makeDeps({ fetchQuote: async () => ({ bid, ask: bid + 0.02, ageSeconds: 1 }) });
    await open(deps);
    await userEvent.click(screen.getByRole('button', { name: 'DRY RUN' }));
    const place = await screen.findByRole('button', { name: /PLACE/ });
    bid = 0.3;
    await userEvent.click(place);
    expect((await screen.findByRole('alert')).textContent).toMatch(/Market moved/);
    expect(deps.place).not.toHaveBeenCalled();
  });

  it('refuses to place when validation expired', async () => {
    let t = 1000000;
    const deps = makeDeps({ now: () => t });
    await open(deps);
    await userEvent.click(screen.getByRole('button', { name: 'DRY RUN' }));
    const place = await screen.findByRole('button', { name: /PLACE/ });
    t += 20000;
    await userEvent.click(place);
    expect((await screen.findByRole('alert')).textContent).toMatch(/expired/);
    expect(deps.place).not.toHaveBeenCalled();
  });

  it('blocks when the option symbol is missing', async () => {
    await open(makeDeps(), { ...order, occSymbol: '' });
    expect((screen.getByRole('button', { name: 'DRY RUN' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('lists the short call already holding a contract (CC-VISIBILITY-0001)', async () => {
    const r = reports();
    (r.capacity as any).bySymbol.BITX = { ...(r.capacity as any).bySymbol.BITX, sharesOwned: 200, grossCoveredContracts: 2, availableCoveredContracts: 1 };
    (r.capacity as any).committedCallsBySymbol = { BITX: [{ status: 'filled', quantity: 1, strike: 62, expiration: '2099-11-27', premiumPerShare: 1.55, unclassified: false }] };
    await open(makeDeps({ readCoverage: async () => r }));
    expect(screen.getByTestId('cc-committed-BITX')).toHaveTextContent('1 of 2 contracts free');
    expect(screen.getByTestId('cc-committed-BITX')).toHaveTextContent('Short $62 call · Nov 27');
  });

  it('shows no contract line when the coverage read carries no share counts', async () => {
    await open(makeDeps());
    expect(screen.queryByTestId('cc-committed-BITX')).not.toBeInTheDocument();
  });
  it('judges the call on the oldest lot and gates on the highest lot, not the average (CC-LOTS-0001)', async () => {
    // Two lots, $18 (older) and $12: the broker average is $15, so a $16 strike looks fine against the average.
    const r = reports({ basis: 15 });
    (r.capacity as any).bySymbol.BITX = { ...(r.capacity as any).bySymbol.BITX, sharesOwned: 200, grossCoveredContracts: 2, availableCoveredContracts: 2 };
    const readLots = vi.fn(async () => [{ shares: 100, price: 12, day: '2026-10-01' }, { shares: 100, price: 18, day: '2026-09-01' }]);
    await open(makeDeps({ readCoverage: async () => r, readLots }));
    expect((await screen.findByTestId('cc-lot-loss')).textContent).toBe('You collect $40 · if called, you sell at $16.40 · you lose $160 on your oldest shares ($200 without the $40)');
    expect(readLots).toHaveBeenCalledWith('BITX', 200);
    // $16 is below the highest lot ($18), so the order needs the acknowledgment even though it is above the $15 average.
    expect(screen.getByRole('button', { name: /ACKNOWLEDGE/ })).toBeInTheDocument();
    expect(screen.queryByTestId('cc-vs-basis')).toBeNull();
  });

  it('falls back to the average cost basis when the lots cannot be proven', async () => {
    const r = reports({ basis: 15 });
    (r.capacity as any).bySymbol.BITX = { ...(r.capacity as any).bySymbol.BITX, sharesOwned: 200, grossCoveredContracts: 2, availableCoveredContracts: 2 };
    await open(makeDeps({ readCoverage: async () => r, readLots: async () => null }));
    expect(await screen.findByTestId('cc-vs-basis')).toBeInTheDocument();
    expect(screen.queryByTestId('cc-lot-loss')).toBeNull();
    expect(screen.queryByRole('button', { name: /ACKNOWLEDGE/ })).toBeNull();
  });
  it('will not place until the lots have been read (CC-LOTS-0001B)', async () => {
    const r = reports({ basis: 15 });
    (r.capacity as any).bySymbol.BITX = { ...(r.capacity as any).bySymbol.BITX, sharesOwned: 200, grossCoveredContracts: 2, availableCoveredContracts: 2 };
    let release: (l: Array<{ shares: number; price: number; day: string }>) => void = () => {};
    const readLots = vi.fn(() => new Promise<Array<{ shares: number; price: number; day: string }>>((res) => { release = res; }));
    await open(makeDeps({ readCoverage: async () => r, readLots }));
    expect(screen.getByTestId('cc-lots-pending')).toBeInTheDocument();
    expect((screen.getByRole('button', { name: 'DRY RUN' }) as HTMLButtonElement).disabled).toBe(true);
    release([{ shares: 100, price: 12, day: '2026-10-01' }, { shares: 100, price: 18, day: '2026-09-01' }]);
    await waitFor(() => expect(screen.queryByTestId('cc-lots-pending')).toBeNull());
    // $16 is below the $18 lot: the button now asks for the acknowledgment instead of going straight through.
    expect(screen.getByRole('button', { name: /ACKNOWLEDGE/ })).toBeInTheDocument();
  });

  it('still opens when the lot read fails, on the average basis', async () => {
    const r = reports({ basis: 15 });
    (r.capacity as any).bySymbol.BITX = { ...(r.capacity as any).bySymbol.BITX, sharesOwned: 200, grossCoveredContracts: 2, availableCoveredContracts: 2 };
    await open(makeDeps({ readCoverage: async () => r, readLots: async () => { throw new Error('history down'); } }));
    await waitFor(() => expect(screen.queryByTestId('cc-lots-pending')).toBeNull());
    expect((screen.getByRole('button', { name: 'DRY RUN' }) as HTMLButtonElement).disabled).toBe(false);
    expect(await screen.findByTestId('cc-vs-basis')).toBeInTheDocument();
  });
});

describe('CC-SLICE3 order dialog lines (New grades flag)', () => {
  const withShares = (): CoverageReports => ({
    capacity: { status: 'ok', bySymbol: { BITX: { sharesOwned: 300, availableCoveredContracts: 2, grossCoveredContracts: 1, costBasis: 14, costBasisComplete: true } }, warnings: [] } as never,
    foundations: { status: 'ok', warnings: [], foundations: [] } as never,
  });
  const quoted: CcOrderInput = { ...order, midPerShare: 0.88, bidPerShare: 0.86, askPerShare: 0.9 };

  it('OFF: neither line is shown', async () => {
    window.localStorage.removeItem('te-cc-verdict');
    await open(makeDeps({ readCoverage: async () => withShares() }), quoted);
    expect(screen.queryByTestId('cc-covers-line')).toBeNull();
    expect(screen.queryByTestId('cc-price-walk')).toBeNull();
  });

  it('ON: says how many of your free shares the order covers, and how the price steps', async () => {
    window.localStorage.setItem('te-cc-verdict', 'on');
    await open(makeDeps({ readCoverage: async () => withShares() }), quoted);
    await waitFor(() => expect(screen.getByTestId('cc-covers-line')).toBeTruthy());
    expect(screen.getByTestId('cc-covers-line').textContent).toBe('Covers 100 of your 200 free shares (300 owned)');
    expect(screen.getByTestId('cc-price-walk').textContent).toBe('Starts at $0.88 (the mid, rounded down). Each − lowers it 1¢, never below the bid, $0.86.');
    await userEvent.click(screen.getByLabelText('More contracts'));
    expect(screen.getByTestId('cc-covers-line').textContent).toBe('Covers 200 of your 200 free shares (300 owned)');
    window.localStorage.removeItem('te-cc-verdict');
  });

  it('ON: a wide spread keeps its own note and shows no walk line', async () => {
    window.localStorage.setItem('te-cc-verdict', 'on');
    await open(makeDeps({ readCoverage: async () => withShares() }), { ...quoted, wide: true });
    expect(screen.queryByTestId('cc-price-walk')).toBeNull();
    expect(screen.getByTestId('cc-wide-note')).toBeTruthy();
    window.localStorage.removeItem('te-cc-verdict');
  });
  it('leads with the card cost ($26.94 after the put premium) and shows the raw $28.50 beside it (COST-PARITY-0001)', async () => {
    const metu: CcOrderInput = { symbol: 'BITX', occSymbol: 'BITX  261218C00027000', strike: 27, expiration: '2026-12-18', dte: 10, delta: 0.23, midPerShare: 0.57, isIndex: false, typedBasis: 26.94, basisSource: 'adjusted' };
    const r = reports({ basis: 28.5 });
    (r.capacity as any).bySymbol.BITX = { ...(r.capacity as any).bySymbol.BITX, sharesOwned: 100, grossCoveredContracts: 1, availableCoveredContracts: 1 };
    const readLots = vi.fn(async () => [{ shares: 100, price: 28.5, day: '2026-11-06' }]);
    await open(makeDeps({ readCoverage: async () => r, readLots, fetchQuote: async () => ({ bid: 0.57, ask: 0.57, ageSeconds: 2 }) }), { ...metu, midPerShare: 0.57 });
    const line = await screen.findByTestId('cc-vs-basis');
    // (27 - 26.94) x 100 = +$6, plus the $57 premium = +$63; the same dollars the card shows (netIfCalledDollars).
    expect(line.textContent).toContain('+$63');
    // Parity: the dollars the card computes for the same call are the dollars on this screen.
    expect(netIfCalledDollars(27, 0.57, 26.94, 100)).toBe(63);
    expect(screen.getByText(/Versus your \$26\.94 cost basis \(after put premium\)/)).toBeInTheDocument();
    expect(screen.getByTestId('cc-raw-lot').textContent).toBe('Your shares were assigned at $28.50. The put premium you kept lowers your cost to $26.94.');
    expect(screen.queryByTestId('cc-lot-loss')).toBeNull();
    expect(screen.queryByRole('button', { name: /ACKNOWLEDGE/ })).toBeNull();
  });
  it('starts at the mid on a wide call and Sell at bid says what it costs (Bid-Mid cost)', async () => {
    const wideOrder: CcOrderInput = { ...order, strike: 16, midPerShare: 0.42, bidPerShare: 0.3, askPerShare: 0.55, wide: true, initialQuantity: 1 };
    await open(makeDeps({ fetchQuote: async () => ({ bid: 0.3, ask: 0.55, ageSeconds: 2 }) }), wideOrder);
    expect(screen.getByTestId('cc-entry-limit').textContent).toBe('$0.42');
    expect(screen.getByTestId('cc-wide-note').textContent).toContain('Sell at bid fills now');
    // (0.42 - 0.30) x 100 x 1 contract = $12, the same figure the card shows for this call.
    expect(screen.getByTestId('cc-sell-at-bid').textContent).toContain('($12 less)');
    await userEvent.click(screen.getByTestId('cc-sell-at-bid'));
    expect(screen.getByTestId('cc-entry-limit').textContent).toBe('$0.30');
    await userEvent.click(screen.getByTestId('cc-use-mid'));
    expect(screen.getByTestId('cc-entry-limit').textContent).toBe('$0.42');
  });
});

describe('CcTradeModal dry run stays tied to the order', () => {
  const dryRun = () => userEvent.click(screen.getByRole('button', { name: 'DRY RUN' }));

  it('needs a new dry run after the price or quantity changes', async () => {
    const deps = makeDeps();
    await open(deps);
    await dryRun();
    await screen.findByRole('button', { name: 'PLACE ORDER' });
    await userEvent.click(screen.getByRole('button', { name: 'Raise limit price' }));
    expect(screen.queryByRole('button', { name: 'PLACE ORDER' })).toBeNull();
    await dryRun();
    await screen.findByRole('button', { name: 'PLACE ORDER' });
    await userEvent.click(screen.getByRole('button', { name: 'More contracts' }));
    expect(screen.queryByRole('button', { name: 'PLACE ORDER' })).toBeNull();
    expect(deps.place).not.toHaveBeenCalled();
  });

  it('offers a new dry run once the validation expires', async () => {
    let now = 1000000;
    const deps = makeDeps({ now: () => now });
    await open(deps);
    await dryRun();
    await screen.findByRole('button', { name: 'PLACE ORDER' });
    now += 20000;
    await screen.findByRole('button', { name: 'DRY RUN' }, { timeout: 3000 });
    await dryRun();
    await userEvent.click(await screen.findByRole('button', { name: 'PLACE ORDER' }));
    await screen.findByText(/ORD-1/);
    expect(deps.dryRun).toHaveBeenCalledTimes(2);
    expect(deps.place).toHaveBeenCalledTimes(1);
  });
});
