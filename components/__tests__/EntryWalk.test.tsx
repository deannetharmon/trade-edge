// components/__tests__/EntryWalk.test.tsx

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { WalkCheckbox, WalkProgress } from '../EntryWalk';
import type { WalkLogEntry, WalkOutcome } from '@/lib/entry-walk/walk';

const log: WalkLogEntry[] = [
  { price: 1.37, state: 'no_fill' },
  { price: 1.36, state: 'no_fill' },
  { price: 1.34, state: 'waiting' },
];

describe('WalkCheckbox', () => {
  it('is off by default when the parent says so, and reports changes', () => {
    const onChange = vi.fn();
    render(<WalkCheckbox checked={false} onChange={onChange} />);
    const box = screen.getByRole('checkbox', { name: /walk the price/i }) as HTMLInputElement;
    expect(box.checked).toBe(false);
    fireEvent.click(box);
    expect(onChange).toHaveBeenCalledWith(true);
  });
});

describe('WalkProgress', () => {
  it('lists the prices in order inside a polite live region, with a Cancel button while working', () => {
    const onCancel = vi.fn();
    const { container } = render(<WalkProgress log={log} running outcome={null} onCancel={onCancel} />);
    const region = container.querySelector('[role="status"]') as HTMLElement;
    expect(region.getAttribute('aria-live')).toBe('polite');
    expect(region.textContent).toMatch(/Tried \$1\.37no fill.*Tried \$1\.36no fill.*Trying \$1\.34waiting/);
    const cancel = screen.getByRole('button', { name: 'Cancel' });
    expect(cancel.className).toContain('min-h-[44px]');
    fireEvent.click(cancel);
    expect(onCancel).toHaveBeenCalled();
  });

  it('shows the filled row and one closing line, and no Cancel once it has ended', () => {
    const done: WalkLogEntry[] = [...log.slice(0, 2), { price: 1.34, state: 'filled' }];
    const outcome: WalkOutcome = { kind: 'filled', price: 1.34, orderId: 'o3' };
    render(<WalkProgress log={done} running={false} outcome={outcome} onCancel={() => {}} />);
    expect(screen.getByText('Filled')).toBeTruthy();
    expect(screen.getByText('Filled at $1.34.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull();
  });

  it('says plainly when a stop leaves the order working', () => {
    const outcome: WalkOutcome = { kind: 'stopped', reason: 'stale_quote', orderLive: true, price: 1.37, orderId: 'o1', message: 'The quote went stale. Nothing was resubmitted.' };
    render(<WalkProgress log={[{ price: 1.37, state: 'stopped' }]} running={false} outcome={outcome} onCancel={() => {}} />);
    expect(screen.getByText(/Nothing was resubmitted\. The order stays working at \$1\.37\./)).toBeTruthy();
  });

  it('renders nothing before a walk starts', () => {
    const { container } = render(<WalkProgress log={[]} running={false} outcome={null} onCancel={() => {}} />);
    expect(container.firstChild).toBeNull();
  });
});

describe('WALK-FOLLOW-0001', () => {
  beforeEach(() => window.localStorage.clear());

  it('shows the wait choice only while Walk the price is on, defaults to 45 seconds, and remembers a change', () => {
    const { rerender } = render(<WalkCheckbox checked={false} onChange={() => {}} />);
    expect(screen.queryByLabelText('Seconds to wait at each price')).toBeNull();
    rerender(<WalkCheckbox checked onChange={() => {}} />);
    const select = screen.getByLabelText('Seconds to wait at each price') as HTMLSelectElement;
    expect(select.value).toBe('45');
    fireEvent.change(select, { target: { value: '60' } });
    expect(window.localStorage.getItem('te-walk-step-seconds')).toBe('60');
  });

  it('says the order is still working and how to lower it when the walk ends unfilled', () => {
    const outcome: WalkOutcome = { kind: 'ended_working', price: 0.24, orderId: 'o3', mid: 0.22 };
    render(<WalkProgress log={[{ price: 0.24, state: 'no_fill' }]} running={false} outcome={outcome} onCancel={() => {}} />);
    expect(screen.getByText('No fill yet. The order stays working at $0.24; the mid is now $0.22.')).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toMatch(/still working and nothing is watching it.*Pending Entries.*Review Reprice/);
  });

  it('shows the same banner after a stop that leaves the order live, and none when nothing is live', () => {
    const live: WalkOutcome = { kind: 'stopped', reason: 'stale_quote', orderLive: true, price: 0.26, orderId: 'o1', message: 'The quote went stale. Nothing was resubmitted.' };
    const { rerender } = render(<WalkProgress log={[{ price: 0.26, state: 'stopped' }]} running={false} outcome={live} onCancel={() => {}} />);
    expect(screen.getByRole('alert')).toBeTruthy();
    const none: WalkOutcome = { kind: 'stopped', reason: 'resubmit_failed', orderLive: false, price: null, orderId: null, message: 'The next order was refused. Nothing is live. Check Pending orders.' };
    rerender(<WalkProgress log={[{ price: 0.26, state: 'stopped' }]} running={false} outcome={none} onCancel={() => {}} />);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('shows the wait per price while running and warns when the tab is in the background', () => {
    window.localStorage.setItem('te-walk-step-seconds', '30');
    const visibility = vi.spyOn(document, 'visibilityState', 'get');
    visibility.mockReturnValue('hidden');
    render(<WalkProgress log={[{ price: 0.26, state: 'waiting' }]} running outcome={null} onCancel={() => {}} />);
    expect(screen.getByText(/waits 30 seconds at each price/)).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toMatch(/in the background/);
    visibility.mockRestore();
  });

  it('shows the hold note on a no-fill row', () => {
    render(<WalkProgress log={[{ price: 0.26, state: 'no_fill', detail: 'quote is stale, holding this price' }]} running outcome={null} onCancel={() => {}} />);
    expect(screen.getByText('quote is stale, holding this price')).toBeTruthy();
  });
});
