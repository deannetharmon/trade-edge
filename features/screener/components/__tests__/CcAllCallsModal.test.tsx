// features/screener/components/__tests__/CcAllCallsModal.test.tsx

import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { CcAllCallsModal, type CcAllCallsDeps } from '../CcAllCallsModal';
import type { ScreenResult } from '@/lib/scans/types';

const th = {
  bg: 'bg-[#0a0a0a]', card: 'bg-[#171717]', border: 'border-[#2c2c2c]', sidebar: 'bg-[#101010]',
  text: 'text-white', textMuted: 'text-[#e0e0e0]', textFaint: 'text-[#808080]',
  input: 'bg-[#141414]', inputBorder: 'border-[#353535]',
} as never;

// Same clock as the app's daysUntil(): today's date in New York. Using the UTC date made this suite fail every evening after 7pm ET.
const iso = (days: number) => {
  const p = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
  const g = (t: string) => Number(p.find(x => x.type === t)?.value);
  return new Date(Date.UTC(g('year'), g('month') - 1, g('day') + days)).toISOString().slice(0, 10);
};
const E1 = iso(14), E2 = iso(21), E3 = iso(90);

const leg = (strike: number, bid: number, ask: number, delta: number, exp = E1, oi = 500) => ({
  strikePrice: strike, optionType: 'C', expirationDate: exp, bid, ask, delta, openInterest: oi, iv: 0.8, occSymbol: `TQQQ  C${strike}${exp}`,
});

function makeDeps(over: { legs?: ReturnType<typeof leg>[]; lots?: Array<{ shares: number; price: number; day: string }> | null } = {}): CcAllCallsDeps {
  const legs = over.legs ?? [leg(53, 1.4, 1.54, 0.2), leg(55, 0.88, 0.94, 0.15), leg(57, 0.51, 0.55, 0.1)];
  return {
    lookup: {
      getToken: async () => 'tok',
      getListedExpirations: async () => [E1, E2, E3],
      fetchChain: vi.fn(async (_s: string, _t: string, exp: string) => ({ chains: { [exp]: legs.map(l => ({ ...l, expirationDate: exp })) }, classification: 'etf' as const })),
      getUnderlyingPrice: async () => 48.01,
    },
    order: {
      isMarketOpen: () => true,
      fetchQuote: async () => ({ bid: 0.88, ask: 0.94, ageSeconds: 1 }),
      readCoverage: async () => ({ capacity: { status: 'ok', bySymbol: { TQQQ: { sharesOwned: 200, availableCoveredContracts: 2, costBasis: 78.75, costBasisComplete: true } }, warnings: [] } as never, foundations: null }),
      readLots: async () => (over.lots === undefined ? [{ shares: 100, price: 82, day: '2026-01-05' }, { shares: 100, price: 75.5, day: '2026-11-04' }] : over.lots),
      dryRun: vi.fn(async () => ({})), place: vi.fn(async () => ({ orderId: 'x' })), now: () => 1,
    },
  };
}

const result = (rsi: number | null, basis: number | null = 78.75, source: 'broker' | 'typed' | 'adjusted' = 'broker') => ({
  symbol: 'TQQQ', strategy: 'CC', price: 48.01, underlyingType: 'etf',
  ccBasis: { basis, source }, trendResult: rsi === null ? undefined : { metrics: { rsi14: rsi, rsi14Known: true } },
}) as unknown as ScreenResult;

async function open(deps: CcAllCallsDeps, r = result(40)) {
  render(<CcAllCallsModal result={r} th={th} deps={deps} onClose={vi.fn()} />);
  // With the new grades on, strikes below cost start hidden, so the list may be empty; wait for either.
  await waitFor(() => expect(screen.queryByTestId('cc-all-calls-rows') ?? screen.queryByTestId('cc-all-calls-empty')).toBeTruthy());
}

describe('CcAllCallsModal', () => {
  it('lists every call, says "below your cost" once at the top, and never offers an order on a below-cost row', async () => {
    await open(makeDeps());
    expect(screen.getByTestId('cc-all-calls-band').textContent).toBe('All strikes are below your $82.00 cost');
    expect(screen.getByTestId('cc-all-row-53')).toBeTruthy();
    expect(screen.getByTestId('cc-all-row-55')).toBeTruthy();
    expect(screen.getByTestId('cc-all-row-57')).toBeTruthy();
    expect(screen.queryAllByText('Below your cost')).toHaveLength(0);
    await userEvent.click(screen.getByTestId('cc-all-row-55'));
    expect(screen.getByTestId('cc-all-lotloss-55').textContent).toContain('you lose $2,609 on your oldest shares');
    expect(screen.queryByRole('button', { name: 'Review order' })).toBeNull();
    expect(screen.getByTestId('cc-all-calls-summary').textContent).toContain('your cost $82.00 (highest-cost lot)');
  });

  it('CC-COST-0001: a cost proven after put premium beats the broker lot price, and is not called highest-cost lot', async () => {
    await open(makeDeps(), result(40, 80.43, 'adjusted'));
    const text = screen.getByTestId('cc-all-calls-summary').textContent ?? '';
    expect(text).toContain('your cost $80.43');
    expect(text).not.toContain('highest-cost lot');
    expect(screen.getByTestId('cc-all-calls-band').textContent).toBe('All strikes are below your $80.43 cost');
  });

  it('says the RSI wait once and keeps the order off on a pick while it applies', async () => {
    await open(makeDeps({ lots: [{ shares: 200, price: 40, day: '2026-01-05' }] }), result(40, 40));
    expect(screen.getByTestId('cc-all-calls-wait').textContent).toContain('Wait for RSI');
    await userEvent.click(screen.getByTestId('cc-all-row-55'));
    expect(screen.getByTestId('cc-all-detail-55').textContent).toContain('This call passes your rules.');
    expect(screen.queryByTestId('cc-all-order-55')).toBeNull();
    expect(screen.getByTestId('cc-all-detail-55').textContent).toContain('Order is off until the RSI wait is over.');
  });

  it('offers Review order on a pick when the RSI is fine, and opens the normal order screen', async () => {
    await open(makeDeps({ lots: [{ shares: 200, price: 40, day: '2026-01-05' }] }), result(60, 40));
    expect(screen.queryByTestId('cc-all-calls-wait')).toBeNull();
    await userEvent.click(screen.getByTestId('cc-all-row-55'));
    await userEvent.click(screen.getByTestId('cc-all-order-55'));
    expect(await screen.findByTestId('cc-coverage')).toBeTruthy();
  });

  it('turns the order off with no cost basis', async () => {
    await open(makeDeps({ lots: null }), result(60, null));
    expect(document.body.textContent).toContain('Cost basis unknown. No call without one.');
    await userEvent.click(screen.getByTestId('cc-all-row-55'));
    expect(screen.queryByTestId('cc-all-order-55')).toBeNull();
  });

  it('fetches another date only when it is picked', async () => {
    const deps = makeDeps();
    await open(deps);
    expect(deps.lookup.fetchChain).toHaveBeenCalledTimes(1);
    await userEvent.click(screen.getByRole('button', { name: new RegExp('21 days') }));
    await waitFor(() => expect(deps.lookup.fetchChain).toHaveBeenCalledTimes(2));
    expect((deps.lookup.fetchChain as any).mock.calls[1][2]).toBe(E2);
  });

  it('shows an error and no rows when the broker session is gone', async () => {
    const deps = makeDeps();
    deps.lookup.getToken = async () => null;
    render(<CcAllCallsModal result={result(60)} th={th} deps={deps} onClose={vi.fn()} />);
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('Broker session expired'));
    expect(screen.queryByTestId('cc-all-calls-rows')).toBeNull();
  });

  it('folds the strikes under the stock price away, shows real premium, and names a balanced pick', async () => {
    const deps = makeDeps({ lots: [{ shares: 200, price: 40, day: '2026-01-05' }], legs: [leg(27, 19.5, 23.55, 0.99, E1, 0), leg(52, 1.5, 1.55, 0.35), leg(54, 1.0, 1.05, 0.27), leg(56, 0.6, 0.65, 0.12)] });
    await open(deps, result(60, 40));
    expect(screen.queryByTestId('cc-all-row-27')).toBeNull();
    expect(screen.getByTestId('cc-all-calls-under').textContent).toContain('Show 1 strike under the stock price');
    expect(screen.getByTestId('cc-all-calls-balanced').textContent).toContain('Balanced pick · $54C · $102.00 time value per contract · POP 73% (you keep your shares)');
    await userEvent.click(screen.getByTestId('cc-all-calls-under'));
    expect(screen.getByTestId('cc-all-row-27').textContent).toContain('$2152.00 total credit');
  });

  it('says there is no balanced pick when every strike is below cost', async () => {
    await open(makeDeps());
    expect(screen.getByTestId('cc-all-calls-balanced').textContent).toBe('No balanced pick for this expiration. Every strike is below your cost, and none passes your other rules.');
  });

  it('shows open interest as a column and sorts by a clicked column', async () => {
    const deps = makeDeps({ legs: [leg(53, 1.4, 1.54, 0.2, E1, 10), leg(55, 0.88, 0.94, 0.15, E1, 900), leg(57, 0.51, 0.55, 0.1, E1, 300)] });
    await open(deps);
    expect(screen.getByTestId('cc-all-row-55').textContent).toContain('900');
    expect(screen.queryAllByText('No open interest')).toHaveLength(0);
    const order = () => screen.getAllByTestId(/^cc-all-row-/).map(e => e.getAttribute('data-testid'));
    expect(order()).toEqual(['cc-all-row-53', 'cc-all-row-55', 'cc-all-row-57']);
    await userEvent.click(screen.getByTestId('cc-all-sort-oi'));
    expect(order()).toEqual(['cc-all-row-55', 'cc-all-row-57', 'cc-all-row-53']);
    await userEvent.click(screen.getByTestId('cc-all-sort-oi'));
    expect(order()).toEqual(['cc-all-row-53', 'cc-all-row-57', 'cc-all-row-55']);
    await userEvent.click(screen.getByRole('button', { name: 'POP: chance you keep your shares' }));
    expect(order()).toEqual(['cc-all-row-57', 'cc-all-row-55', 'cc-all-row-53']);
    expect(screen.getByTestId('cc-all-row-57').textContent).toContain('90%');
  });

  it('shows the price gap in a colour instead of a chip', async () => {
    await open(makeDeps({ legs: [leg(53, 1.4, 1.42, 0.2), leg(55, 0.1, 0.4, 0.15)] }));
    expect(screen.getByTestId('cc-all-gap-53').getAttribute('data-tone')).toBe('green');
    expect(screen.getByTestId('cc-all-gap-55').getAttribute('data-tone')).toBe('red');
    expect(screen.queryAllByText('Price gap too big')).toHaveLength(0);
  });

  describe('Recovery mode', () => {
    const weekly = [leg(51, 0.77, 0.79, 0.25), leg(52, 0.61, 0.63, 0.21), leg(53, 0.47, 0.49, 0.17), leg(57, 0.2, 0.22, 0.05)];

    it('is not offered when the shares are not under their cost', async () => {
      await open(makeDeps({ lots: [{ shares: 200, price: 40, day: '2026-01-05' }], legs: weekly }), result(60, 40));
      expect(screen.queryByTestId('cc-recovery-toggle')).toBeNull();
    });

    it('is off until turned on, then shows the meter, the question, the chart and the top 3', async () => {
      await open(makeDeps({ legs: weekly }), result(60));
      expect(screen.getByTestId('cc-recovery-toggle').textContent).toBe('Recovery mode: OFF');
      expect(screen.queryByTestId('cc-recovery')).toBeNull();
      await userEvent.click(screen.getByTestId('cc-recovery-toggle'));
      await waitFor(() => expect(screen.getByTestId('cc-recovery-rows')).toBeTruthy());
      expect(screen.getByTestId('cc-recovery-meter').textContent).toContain('$6,148 under water');
      expect(screen.getByTestId('cc-recovery-meter').textContent).toContain('premium about $156 a week');
      expect(screen.getByTestId('cc-recovery-meter').textContent).toContain('about 40 weeks if nothing is called');
      expect(screen.getByTestId('cc-recovery-question').textContent).toBe('Would you sell your oldest shares at about $52?');
      expect(screen.getByTestId('cc-recovery-chart')).toBeTruthy();
      expect(screen.getByTestId('cc-recovery-crossovers').textContent).toContain('$51.78');
      expect(screen.getByTestId('cc-recovery-pop').textContent).toContain('POP 75%');
      expect(screen.getByTestId('cc-recovery-row-1').textContent).toContain('$51C');
      expect(screen.getByTestId('cc-recovery-row-3')).toBeTruthy();
      expect(screen.queryByTestId('cc-all-calls-rows')).toBeNull();
      expect(document.body.textContent).not.toContain('1 in ');
    });

    it('keeps the order off during the RSI wait', async () => {
      await open(makeDeps({ legs: weekly }), result(40));
      await userEvent.click(screen.getByTestId('cc-recovery-toggle'));
      await waitFor(() => expect(screen.getByTestId('cc-recovery-rows')).toBeTruthy());
      expect(screen.getByTestId('cc-recovery-wait').textContent).toContain('Wait for RSI');
      expect(screen.queryByTestId('cc-recovery-order')).toBeNull();
    });

    it('opens the normal order screen when the RSI is fine', async () => {
      await open(makeDeps({ legs: weekly }), result(60));
      await userEvent.click(screen.getByTestId('cc-recovery-toggle'));
      await waitFor(() => expect(screen.getByTestId('cc-recovery-order')).toBeTruthy());
      await userEvent.click(screen.getByTestId('cc-recovery-order'));
      expect(await screen.findByTestId('cc-coverage')).toBeTruthy();
    });

    it('says so and draws no chart when no weekly call passes the rules', async () => {
      await open(makeDeps({ legs: [leg(57, 0.2, 0.22, 0.05)] }), result(60));
      await userEvent.click(screen.getByTestId('cc-recovery-toggle'));
      await waitFor(() => expect(screen.getByTestId('cc-recovery-none').textContent).toBe('No weekly call passes your rules today.'));
      expect(screen.queryByTestId('cc-recovery-chart')).toBeNull();
    });

    it('turns off again', async () => {
      await open(makeDeps({ legs: weekly }), result(60));
      await userEvent.click(screen.getByTestId('cc-recovery-toggle'));
      await userEvent.click(screen.getByTestId('cc-recovery-toggle'));
      expect(screen.getByTestId('cc-all-calls-rows')).toBeTruthy();
    });
  });

  describe('CC-VERDICT-0001 new grades (flag)', () => {
    it('is OFF by default: no verdict cells, the old chips stay, and the toggle says OFF', async () => {
      window.localStorage.removeItem('te-cc-verdict');
      await open(makeDeps());
      expect(screen.getByTestId('cc-verdict-toggle').textContent).toBe('New grades: OFF');
      expect(screen.queryByTestId('cc-verdict-55')).toBeNull();
      expect(screen.queryByTestId('cc-verdict-note')).toBeNull();
    });
    it('ON: every row gets a plain grade, the loss in dollars, and a separate ? that explains it; ordering is untouched', async () => {
      window.localStorage.setItem('te-cc-verdict', 'on');
      await open(makeDeps());
      await userEvent.click(screen.getByTestId('cc-all-calls-hide-below')); // all three strikes are below cost, hidden by default
      expect(screen.getByTestId('cc-verdict-note').textContent).toContain('Ordering still follows the old rules');
      for (const s of [53, 55, 57]) expect(screen.getByTestId(`cc-verdict-${s}`).getAttribute('data-grade')).toBe('poor');
      expect(screen.getByTestId('cc-verdict-chip-55-below_cost').textContent).toBe('Below your cost: −$2,609');
      expect(screen.getByTestId('cc-verdict-chip-55-spread')).toBeTruthy(); // 0.06/0.91 = 6.6%, OK
      expect(screen.getByTestId('cc-verdict-55').textContent).toBe('Poor?'); // the grade has its own cell: label and ?, no chips inside it
      expect(screen.getAllByRole('button', { name: 'What Poor means' })).toHaveLength(3);
      await userEvent.click(screen.getAllByRole('button', { name: 'What Poor means' })[0]);
      expect(screen.getByRole('note').textContent).toContain('You can still sell it');
      expect(screen.queryByRole('button', { name: 'Review order' })).toBeNull();
      window.localStorage.removeItem('te-cc-verdict');
    });
    it('CC-ALLCALLS-0001 ON: calls with no price fold into one line; "Show them" lists them', async () => {
      window.localStorage.setItem('te-cc-verdict', 'on');
      await open(makeDeps({ legs: [leg(53, 1.4, 1.54, 0.2), leg(60, 0, 0, 0.05), leg(61, 0, 0, 0.04)] }));
      await userEvent.click(screen.getByTestId('cc-all-calls-hide-below'));
      expect(screen.getByTestId('cc-all-nobid-toggle').textContent).toBe('2 calls have no price · Show them');
      expect(screen.queryByTestId('cc-all-row-60')).toBeNull();
      expect(screen.getByTestId('cc-all-row-53')).toBeTruthy();
      await userEvent.click(screen.getByTestId('cc-all-nobid-toggle'));
      expect(screen.getByTestId('cc-all-row-60')).toBeTruthy();
      expect(screen.getByTestId('cc-all-nobid-toggle').textContent).toBe('2 calls have no price · Hide them');
      window.localStorage.removeItem('te-cc-verdict');
    });
    it('CC-ALLCALLS-0002 ON: an ask with no bid reads "no bid", the grade says No bid, and active toggles are filled', async () => {
      window.localStorage.setItem('te-cc-verdict', 'on');
      await open(makeDeps({ legs: [leg(53, 1.4, 1.54, 0.2), leg(60, 0, 0.4, 0.05), leg(61, 0, 0.3, 0.04)] }));
      expect(screen.getByTestId('cc-verdict-toggle').className).toContain('bg-emerald-400');
      expect(screen.getByTestId('cc-all-calls-hide-below').className).toContain('bg-cyan-400');
      await userEvent.click(screen.getByTestId('cc-all-calls-hide-below'));
      expect(screen.getByTestId('cc-all-calls-hide-below').className).not.toContain('bg-cyan-400');
      expect(screen.getByTestId('cc-all-nobid-toggle').textContent).toBe('2 calls have no bid · Show them');
      await userEvent.click(screen.getByTestId('cc-all-nobid-toggle'));
      expect(screen.getByTestId('cc-all-nobid-toggle').className).toContain('border-cyan-400');
      expect(screen.getByTestId('cc-verdict-60').textContent).toBe('No bid?');
      window.localStorage.removeItem('te-cc-verdict');
    });
    it('CC-ALLCALLS-0001: with the grades OFF nothing is folded', async () => {
      window.localStorage.removeItem('te-cc-verdict');
      await open(makeDeps({ legs: [leg(53, 1.4, 1.54, 0.2), leg(60, 0, 0, 0.05)] }));
      expect(screen.queryByTestId('cc-all-nobid-toggle')).toBeNull();
    });
    it('the toggle flips the flag and the grades appear without a reload', async () => {
      window.localStorage.removeItem('te-cc-verdict');
      await open(makeDeps());
      await userEvent.click(screen.getByTestId('cc-verdict-toggle'));
      await userEvent.click(screen.getByTestId('cc-all-calls-hide-below'));
      expect(screen.getByTestId('cc-verdict-55')).toBeTruthy();
      expect(window.localStorage.getItem('te-cc-verdict')).toBe('on');
      await userEvent.click(screen.getByTestId('cc-verdict-toggle'));
      expect(screen.queryByTestId('cc-verdict-55')).toBeNull();
    });
    it('ON: strikes below your cost are hidden by default with a plain line; the toggle brings them back; the old under-the-stock toggle is gone', async () => {
      window.localStorage.setItem('te-cc-verdict', 'on');
      await open(makeDeps());
      expect(screen.queryByTestId('cc-all-row-55')).toBeNull();
      expect(screen.getByTestId('cc-all-calls-empty').textContent).toMatch(/^No strikes above your \$[\d,.]+ cost\. Turn off the filter to see them all\.$/);
      expect(screen.getByTestId('cc-all-calls-hide-below').textContent).toBe('Hide below my cost: ON (3 strikes)');
      expect(screen.queryByTestId('cc-all-calls-under')).toBeNull();
      await userEvent.click(screen.getByTestId('cc-all-calls-hide-below'));
      expect(screen.getByTestId('cc-all-row-55')).toBeTruthy();
      expect(screen.getByTestId('cc-all-calls-hide-below').textContent).toContain('OFF');
      window.localStorage.removeItem('te-cc-verdict');
    });
  });
});
