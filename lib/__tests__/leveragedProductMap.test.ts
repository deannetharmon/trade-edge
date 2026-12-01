import { describe, expect, it } from 'vitest';
import { LEVERAGED_PRODUCTS, leveragedProduct, longLeveragedFor, relatedLeveragedProducts } from '../leveragedProductMap';
import { isLeveragedEtf, underlyingStockFor } from '../leveragedEtfs';

describe('leveraged product map (Dec 2026 reference)', () => {
  it('has no duplicate symbols and no 1x rows', () => {
    const symbols = LEVERAGED_PRODUCTS.map(p => p.symbol);
    expect(new Set(symbols).size).toBe(symbols.length);
    expect(LEVERAGED_PRODUCTS.every(p => p.multiple !== 1 || p.kind === 'volatility')).toBe(true);
  });
  it('knows what each product follows and its daily multiple', () => {
    expect(leveragedProduct('soxl')).toMatchObject({ follows: 'Semiconductors', base: 'SOXX', multiple: 3 });
    expect(leveragedProduct('SQQQ')).toMatchObject({ base: 'QQQ', multiple: -3 });
    expect(leveragedProduct('NVDL')).toMatchObject({ base: 'NVDA', multiple: 2 });
    expect(leveragedProduct('NVDQ')).toMatchObject({ base: 'NVDA', multiple: -2 });
    expect(leveragedProduct('UVXY')).toMatchObject({ base: null, multiple: 1.5 });
    expect(leveragedProduct('SOXX')).toBeNull();
  });
  it('flags the ETNs', () => {
    expect(leveragedProduct('GDXU')?.isEtn).toBe(true);
    expect(leveragedProduct('NUGT')?.isEtn).toBeUndefined();
  });
  it('finds the family for a 1x or leveraged ticker, lowest multiple first', () => {
    const fam = relatedLeveragedProducts('SOXX').map(p => p.symbol);
    expect(fam).toEqual(expect.arrayContaining(['SOXL', 'SOXS', 'USD']));
    expect(relatedLeveragedProducts('SOXL').map(p => p.symbol)).toEqual(fam);
    expect(relatedLeveragedProducts('SOXS')[0].multiple).toBeLessThan(0);
  });
  it('picks the highest long multiple as the leveraged side of a rotation', () => {
    expect(longLeveragedFor('SOXX')?.symbol).toBe('SOXL');
    expect(longLeveragedFor('NVDA')?.multiple).toBe(2);
    expect(longLeveragedFor('AAPL')?.symbol).toBe('AAPU');
    expect(longLeveragedFor('ZZZZ')).toBeNull();
  });
});

describe('leveragedEtfs uses the map', () => {
  it('treats map products as leveraged and keeps the older list', () => {
    expect(isLeveragedEtf('HODU')).toBe(true);
    expect(isLeveragedEtf('tmf')).toBe(true);
    expect(isLeveragedEtf('FNGU')).toBe(true);
    expect(isLeveragedEtf('SOXX')).toBe(false);
  });
  it('gives the stock underneath for more single-stock funds', () => {
    expect(underlyingStockFor('HODU')).toBe('HOOD');
    expect(underlyingStockFor('NVDL')).toBe('NVDA');
    expect(underlyingStockFor('MULL')).toBe('MU');
    expect(underlyingStockFor('TQQQ')).toBeNull();
  });
});
