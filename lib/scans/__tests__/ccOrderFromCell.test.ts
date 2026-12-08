import { describe, it, expect } from 'vitest';
import { ccOrderInputFromCell } from '../ccScanOrderInput';
import type { ScreenResult } from '../types';
import type { CcGridCell } from '../ccGridTypes';

const cell: CcGridCell = { expiration: '2026-12-18', dte: 11, strike: 27, delta: 0.23, bid: 0.4, ask: 0.5, premiumPerShare: 0.45, openInterest: 90, occSymbol: 'METU  261218C00027000', wide: true, thinOi: false, calledAwayTotal: 51, calledAwayPct: null, premiumTotal: 45, notCalledBasis: null };
const result = { symbol: 'METU', price: 23.35, strategy: 'CC', bestCandidate: null, underlyingType: 'equity', ccBasis: { basis: 26.94, source: 'typed' },
  ccGrid: { basis: 26.94, floor: 26.94, stockPrice: 23.35, contracts: 1, expirations: [], cells: [cell], left: {} } } as unknown as ScreenResult;

describe('ccOrderInputFromCell (disqualified row, no candidate)', () => {
  it('builds the order for the clicked call', () => {
    expect(ccOrderInputFromCell(result, cell)).toMatchObject({ symbol: 'METU', strike: 27, expiration: '2026-12-18', initialQuantity: 1, midPerShare: 0.45, bidPerShare: 0.4, askPerShare: 0.5, wide: true, typedBasis: 26.94, stockPrice: 23.35 });
  });
  it('fails closed with no grid or no usable price', () => {
    expect(ccOrderInputFromCell({ ...result, ccGrid: undefined } as ScreenResult, cell)).toBeNull();
    expect(ccOrderInputFromCell(result, { ...cell, premiumPerShare: 0 })).toBeNull();
  });
});
