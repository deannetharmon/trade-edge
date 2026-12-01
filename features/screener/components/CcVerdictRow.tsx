'use client';

// features/screener/components/CcVerdictRow.tsx
// CC-VERDICT-0001 slice 1 -- the verdict cell: a plain grade label, a separate round "?" that opens one popover, and the chips.
// The grade is a label, never a button (Dean 2026-12-01). It sits inside a clickable row, so the "?" is a span with role="button"
// and stops the click from toggling the row.

import { useState } from 'react';
import type { CcVerdict } from '@/lib/scans/ccVerdict';

const GRADE_STYLE = {
  good: 'border-emerald-400 bg-emerald-400/15 text-emerald-300',
  ok: 'border-yellow-400 bg-yellow-400/15 text-yellow-200',
  poor: 'border-orange-400 bg-orange-400/15 text-orange-200',
} as const;
const GRADE_LABEL = { good: 'Good', ok: 'OK', poor: 'Poor' } as const;
const GRADE_MEANING = {
  good: 'Every check passes.',
  ok: 'Its weakest check is near the edge.',
  poor: 'At least one check fails. You can still sell it.',
} as const;

export function CcVerdictRow({ verdict, testId }: { verdict: CcVerdict; testId: string }) {
  const [open, setOpen] = useState(false);
  const stop = verdict.hardStop;
  const label = stop ? stop.text : GRADE_LABEL[verdict.grade ?? 'good'];
  const style = stop ? 'border-red-400 bg-red-400/10 text-red-300' : GRADE_STYLE[verdict.grade ?? 'good'];
  const toggle = (e: { stopPropagation: () => void }) => { e.stopPropagation(); setOpen(v => !v); };
  return (
    <div data-testid={testId} data-grade={stop ? 'stop' : verdict.grade ?? ''} className="relative flex flex-wrap items-center gap-1.5">
      <span className={`rounded-md border px-2 py-0.5 text-sm font-bold ${style}`}>{label}</span>
      <span role="button" tabIndex={0} aria-expanded={open} aria-label={stop ? `Why: ${stop.text}` : `What ${label} means`}
        onClick={toggle} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(e); } else if (e.key === 'Escape') setOpen(false); }}
        className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-full border border-neutral-500 text-sm font-bold text-neutral-200">?</span>
      {verdict.chips.map(c => (
        <span key={c.id} data-chip={c.id} className={`rounded-full border px-2 text-sm ${c.grade === 'poor' ? 'border-orange-400 text-orange-200' : 'border-yellow-400 text-yellow-200'}`}>{c.text}</span>
      ))}
      {open && (
        <div role="note" className="absolute right-0 top-9 z-20 w-72 rounded-lg border border-neutral-500 bg-neutral-800 p-3 text-sm leading-snug text-neutral-100 shadow-xl" onClick={e => e.stopPropagation()}>
          {stop
            ? <p>{stop.id === 'no_quote' ? 'This call has no two-sided price, so it cannot be sold.' : 'You have no free shares left to cover this call.'}</p>
            : <>
                <p><b>{label}.</b> {GRADE_MEANING[verdict.grade ?? 'good']}</p>
                {verdict.chips.length > 0 && <ul className="mt-2 space-y-1.5">{verdict.chips.map(c => <li key={c.id}><b>{c.text}.</b> {c.why}</li>)}</ul>}
              </>}
        </div>
      )}
    </div>
  );
}
