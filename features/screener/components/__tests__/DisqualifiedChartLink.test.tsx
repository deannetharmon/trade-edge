import React from 'react';
import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { ScreenResult } from '@/lib/scans/types';
import { DisqualifiedSection } from '../DisqualifiedSection';

const row = (symbol: string, strategy: string) => ({ symbol, strategy, failReasons: ['x'], checks: {}, bestCandidate: null }) as unknown as ScreenResult;

describe('CC-CHART-LINK-0001', () => {
  it('shows the chart link under covered-call symbols only', () => {
    render(<DisqualifiedSection results={[row('METU', 'CC'), row('AAPL', 'BPS')]} hasQualifiedCandidates={false}
      renderSymbolLink={r => <button type="button">chart {r.symbol}</button>} />);
    expect(screen.getByRole('button', { name: 'chart METU' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'chart AAPL' })).toBeNull();
  });
});
