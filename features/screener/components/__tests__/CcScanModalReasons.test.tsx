// CC-VISIBILITY-0001 2e: every holding that cannot be scanned, or was left out, says why on screen (not only a hover).
import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { CcScanModal, ccHoldingBlockedReason, type CcEligibleHoldingSummary } from '../CcScanModal';
import type { ScanModalTheme } from '../ScanModalShell';
import { DEFAULT_CC_RULES } from '@/lib/scans/constants';

const th: ScanModalTheme = { bg: 'a', card: 'b', border: 'c', text: 'd', textMuted: 'e', textFaint: 'f', input: 'g', inputBorder: 'h' };
const H: CcEligibleHoldingSummary[] = [
  { symbol: 'METU', availableCoveredContracts: 1, sharesOwned: 100, grossCoveredContracts: 1, existingShortCallContracts: 0, workingShortCallContracts: 0 },
  { symbol: 'TQQQ', availableCoveredContracts: 2, sharesOwned: 200, grossCoveredContracts: 2, existingShortCallContracts: 0, workingShortCallContracts: 0 },
  { symbol: 'SOXL', availableCoveredContracts: 0, sharesOwned: 100, grossCoveredContracts: 1, existingShortCallContracts: 1, workingShortCallContracts: 0 },
];

describe('holding reasons', () => {
  it('fully covered: names the shares and the calls using them', () => {
    expect(ccHoldingBlockedReason(H[2])).toBe('Fully covered: 100 shares cover 1 contract, all used by 1 open short call.');
    expect(ccHoldingBlockedReason({ ...H[2], existingShortCallContracts: 0, workingShortCallContracts: 1 })).toContain('1 working order');
    expect(ccHoldingBlockedReason(H[0])).toBeNull();
  });
  it('shows left-out and fully covered holdings with reasons on screen', () => {
    render(<CcScanModal th={th} selectedTickerCount={3} holdings={H} hiddenSymbols={['TQQQ']} onToggleSymbol={vi.fn()} holdingsLoading={false}
      initial={{ rules: { ...DEFAULT_CC_RULES } }} onClose={vi.fn()} onRun={vi.fn()} />);
    const r = screen.getByTestId('cc-holdings-reasons');
    expect(r).toHaveTextContent('Left out of this scan (struck through): TQQQ. Click a name to add it back.');
    expect(r).toHaveTextContent('SOXL: Fully covered: 100 shares cover 1 contract, all used by 1 open short call.');
  });
});
