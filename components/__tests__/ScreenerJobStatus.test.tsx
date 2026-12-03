// CC-TOAST-0001: a finished scan shows for 3.5 seconds, then goes away; no buttons; click opens results; errors stay.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, act, fireEvent } from '@testing-library/react';

const push = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));
vi.mock('@/hooks/useCommandBus', () => ({ useCommandBus: () => ({ dispatch: vi.fn() }) }));

import { ScreenerJobStatus, COMPLETE_TOAST_MS } from '../ScreenerJobStatus';
import { startScreenerJob, completeScreenerJob, failScreenerJob, clearScreenerJob } from '@/lib/screener/screenerJobStore';

beforeEach(() => { vi.useFakeTimers(); push.mockClear(); act(() => clearScreenerJob()); render(<ScreenerJobStatus />); });
afterEach(() => { act(() => clearScreenerJob()); vi.useRealTimers(); });

function finishCc() {
  act(() => { startScreenerJob({ kind: 'cc', label: 'CC SCAN', resultsHref: '/screener?mode=cc' }); });
  act(() => { completeScreenerJob({ resultCount: 1, status: '1 CC result ready', resultsHref: '/screener?mode=cc' }); });
}

describe('ScreenerJobStatus', () => {
  it('a finished scan shows its result with no buttons, then hides itself after 3.5 seconds', () => {
    finishCc();
    expect(screen.getByText('1 CC result ready')).toBeTruthy();
    expect(screen.queryByText('OPEN RESULTS')).toBeNull();
    expect(screen.queryByText('DISMISS')).toBeNull();
    act(() => { vi.advanceTimersByTime(COMPLETE_TOAST_MS - 100); });
    expect(screen.queryByText('1 CC result ready')).toBeTruthy();
    act(() => { vi.advanceTimersByTime(200); });
    expect(screen.queryByText('1 CC result ready')).toBeNull();
  });

  it('clicking the toast opens the results', () => {
    finishCc();
    fireEvent.click(screen.getByTestId('screener-job-toast'));
    expect(push).toHaveBeenCalledWith('/screener?mode=cc');
  });

  it('hovering pauses the timer; leaving restarts it', () => {
    finishCc();
    const toast = screen.getByTestId('screener-job-toast');
    fireEvent.mouseEnter(toast);
    act(() => { vi.advanceTimersByTime(20000); });
    expect(screen.queryByText('1 CC result ready')).toBeTruthy();
    fireEvent.mouseLeave(toast);
    act(() => { vi.advanceTimersByTime(COMPLETE_TOAST_MS + 100); });
    expect(screen.queryByText('1 CC result ready')).toBeNull();
  });

  it('a failed scan stays up with Dismiss', () => {
    act(() => { startScreenerJob({ kind: 'cc', label: 'CC SCAN' }); });
    act(() => { failScreenerJob('Broker session expired'); });
    act(() => { vi.advanceTimersByTime(30000); });
    expect(screen.getByText('Broker session expired')).toBeTruthy();
    fireEvent.click(screen.getByText('DISMISS'));
    expect(screen.queryByText('Broker session expired')).toBeNull();
  });

  it('a second scan finishing shows its own full 3.5 seconds', () => {
    finishCc();
    act(() => { vi.advanceTimersByTime(2000); });
    finishCc();
    act(() => { vi.advanceTimersByTime(3000); });
    expect(screen.queryByText('1 CC result ready')).toBeTruthy();
    act(() => { vi.advanceTimersByTime(700); });
    expect(screen.queryByText('1 CC result ready')).toBeNull();
  });
});
