// components/WhatMovesBlock.tsx
//
// "WHAT MOVES MY P/L": the Greeks restated as dollar outcomes. ONE component shared by the Trade Map cell panel and
// the Portfolio Greeks card so both screens use the same names, arrows and colors: green with an up arrow when the
// move helps the position, red with a down arrow when it hurts. Display only. Rows that cannot be priced are omitted.

'use client';

import type { MoveRow } from '@/lib/trademap/whatMoves';

const money0 = (v: number) => `${v < 0 ? '-' : '+'}$${Math.round(Math.abs(v)).toLocaleString('en-US')}`;

function MoveStat({ th, label, change }: { th: any; label: string; change: number }) {
  const helps = change >= 0.5, hurts = change <= -0.5;
  const tone = helps ? 'text-emerald-400' : hurts ? 'text-rose-400' : th.text;
  return (
    <div className="flex flex-col gap-0.5" data-testid="move-row">
      <div className={`text-[10px] tracking-wider ${th.textFaint}`}>{label}</div>
      <div className={`text-sm font-semibold ${tone}`}>{helps ? '▲ ' : hurts ? '▼ ' : ''}{money0(change)}</div>
    </div>
  );
}

export default function WhatMovesBlock({ th, rows, className = '' }: { th: any; rows: MoveRow[] | null | undefined; className?: string }) {
  if (!rows || !rows.some((m) => m.change != null)) return null;
  return (
    <div data-testid="what-moves" className={`flex flex-col gap-1.5 ${className}`}>
      <div className={`text-[10px] tracking-wider ${th.textFaint}`}>WHAT MOVES MY P/L</div>
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        {rows.map((m) => (m.change == null ? null : <MoveStat key={m.key} th={th} label={m.label} change={m.change} />))}
      </div>
    </div>
  );
}
