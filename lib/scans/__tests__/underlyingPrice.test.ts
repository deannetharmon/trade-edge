import { describe, expect, it } from 'vitest';
import { pickUnderlyingPrice } from '../underlyingPrice';

describe('pickUnderlyingPrice (CC-PRICE-0001)', () => {
  it('uses the mark when there is one, like the stock card', () => {
    expect(pickUnderlyingPrice({ mark: '22.985', bid: '22.96', ask: '23.01', last: '23.15' })).toBe(22.985);
  });
  it('METU after hours: no mark, last 23.15 is outside bid 22.96 / ask 23.01, so the middle of the quote wins', () => {
    expect(pickUnderlyingPrice({ bid: '22.96', ask: '23.01', last: '23.15' })).toBeCloseTo(22.985, 6);
  });
  it('falls back to the last trade only when the quote is unusable', () => {
    expect(pickUnderlyingPrice({ bid: '0', ask: '23.01', last: '23.15' })).toBe(23.15);
    expect(pickUnderlyingPrice({ bid: '23.2', ask: '23.1', last: '23.15' })).toBe(23.15);
    expect(pickUnderlyingPrice({ last: 23.15 })).toBe(23.15);
  });
  it('is null with nothing usable', () => {
    expect(pickUnderlyingPrice(null)).toBeNull();
    expect(pickUnderlyingPrice({})).toBeNull();
    expect(pickUnderlyingPrice({ mark: '0', last: '0' })).toBeNull();
  });
});
