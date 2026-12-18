import { beforeEach, describe, expect, it, vi } from 'vitest';

const ttFetch = vi.fn();
vi.mock('@/lib/tastytrade/client', async orig => ({ ...(await orig<typeof import('@/lib/tastytrade/client')>()), ttFetch: (...a: unknown[]) => ttFetch(...a) }));

import { readWorkingCloseNow } from '../freshWorkingClose';

const SYM = 'NVDL  270115P00007000';
const pos = { accountNumber: 'A1', legs: [{ symbol: SYM, direction: 'Short' }] } as never;
const leg = { symbol: SYM, action: 'Buy to Close', quantity: 1 };
const order = (id: string, price: string | undefined, status: string) => ({ id, price, status, 'order-type': 'Limit', 'time-in-force': 'GTC', legs: [leg] });
const broker = (live: unknown[], complex: unknown[] = []) => ttFetch.mockImplementation(async (path: string) => ({ data: { items: path.includes('complex') ? complex : live } }));

describe('ORDER-FRESH-0001', () => {
  beforeEach(() => { ttFetch.mockReset(); });
  it('takes the live order, not a finished one', async () => {
    broker([order('1', '0.10', 'Cancelled'), order('2', '0.06', 'Live')]);
    expect(await readWorkingCloseNow(pos, 't')).toMatchObject({ hasGtc: true, gtcOrderId: '2', gtcOrderPrice: 0.06 });
  });
  it('skips a wrapper record that has no price and uses the order inside it', async () => {
    broker([], [{ id: '900', orders: [order('3', '0.07', 'Live')] }]);
    expect(await readWorkingCloseNow(pos, 't')).toMatchObject({ gtcOrderId: '3', gtcOrderPrice: 0.07 });
  });
  it('reports no working order when every one is finished', async () => {
    broker([], [{ id: '900', orders: [order('3', '0.07', 'Filled')] }]);
    expect(await readWorkingCloseNow(pos, 't')).toMatchObject({ hasGtc: false, gtcOrderId: null });
  });
  it('refuses, cancelling nothing, when the orders cannot be read', async () => {
    ttFetch.mockRejectedValue(new Error('down'));
    await expect(readWorkingCloseNow(pos, 't')).rejects.toThrow('Nothing was cancelled');
  });
});
