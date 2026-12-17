'use client';

// features/screener/components/CcCallsCard.tsx
// CC-VISIBILITY-0001 card spec (mock v5). One plain answer first (Start here), then every call in one table grouped by what
// you net if it is called away, then Details inside the card (embedded Trade Map, where the stock ends up, sell-again).
// Every dollar figure sits next to its days. Every figure belongs to its own row's strike. Unknown values show a dash.
// Display only: Sell hands the call to the existing order path. Nothing here places an order.

import { useMemo, useState } from 'react';
import type { CcGrid, CcGridCell } from '@/lib/scans/ccGridTypes';
import type { CcBlockedCall } from '@/lib/scans/ccBlocked';
import { buildCcCardModel, buildCcStartHere, ccExpiryResults, CC_RECOVER_LABEL, ccCardExpirations, ccGoalRecommendation, type CcCardGoal, ccSellAgain, type CcCardRow } from '@/lib/scans/ccCardView';
import { CC_GOALS, DEFAULT_CC_GOAL, ccStockMovePct, type CcGoal } from '@/lib/scans/ccGridView';
import { ccExpirationLabel } from '@/lib/scans/ccGuidance';
import { buildTradeMapUrl } from '@/lib/trademap/deepLink';
import type { Theme as MapTheme } from '@/lib/theme';

interface Theme { border: string; text: string; textMuted: string; textFaint: string; label?: string }

const money = (n: number) => `$${Math.round(Math.abs(n)).toLocaleString('en-US')}`;
const signed = (n: number) => `${n < 0 ? '-' : '+'}${money(n)}`;
const strikeText = (n: number) => `$${Number.isInteger(n) ? n : n.toFixed(2)}`;
const todayIso = () => { const d = new Date(); const p = (n: number) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; };
const COLS = 'grid grid-cols-[1.2fr_0.8fr_0.8fr_0.8fr_0.8fr_1.2fr_auto] gap-x-3 items-start';

const GOAL_HINT: Record<CcCardGoal, string> = {
  upside: 'Least likely to be called',
  balanced: 'Middle path',
  income: 'Most premium, likely called',
  recover: 'Never a loss if called',
};

export function CcCallsCard({ grid, blocked, symbol, shares, th, onSell, pickKey: pickOverride, pick, rsiLine }: {
  grid: CcGrid; blocked?: { calls: CcBlockedCall[]; total: number } | null; symbol: string; shares: number;
  th: Theme; themeName: MapTheme;
  /** The scan's own pick (expiration and strike), tagged "Screener pick". */
  pick?: { expiration: string; strike: number } | null;
  pickKey?: string | null;
  /** One advisory sentence about timing (RSI). Never blocks Sell. */
  rsiLine?: string | null;
  /** Sell hands this call to the existing order path. Omit to hide the buttons. */
  onSell?: (cell: CcGridCell) => void;
}) {
  const model = useMemo(() => buildCcCardModel(grid, blocked), [grid, blocked]);
  const start = useMemo(() => buildCcStartHere(model, { symbol, shares, basis: grid.basis, paidBasis: grid.paidBasis, price: grid.stockPrice, pick }), [model, symbol, shares, grid.basis, grid.paidBasis, grid.stockPrice, pick]);
  const [goal, setGoal] = useState<CcCardGoal>(DEFAULT_CC_GOAL);
  const expirations = useMemo(() => ccCardExpirations(model), [model]);
  const [expiryChoice, setExpiryChoice] = useState<string | null>(null);
  const expiry = expiryChoice && expirations.some(e => e.expiration === expiryChoice) ? expiryChoice : expirations[0]?.expiration ?? null;
  const rec = useMemo(() => ccGoalRecommendation(model, grid, goal, shares, expiry), [model, grid, goal, shares, expiry]);
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [showBlocked, setShowBlocked] = useState(false);
  const pickKey = pickOverride ?? start.pickKey;
  const today = useMemo(todayIso, []);

  const details = (r: CcCardRow) => {
    const results = ccExpiryResults({ strike: r.strike, premiumPerShare: r.cell.premiumPerShare, basis: grid.basis, shares });
    const again = ccSellAgain({ today, cost: grid.basis, price: grid.stockPrice, mid: r.cell.premiumPerShare, dte: r.dte, shares });
    const label = `${strikeText(r.strike)} call, expires ${ccExpirationLabel(r.expiration)} (${r.dte} days)`;
    return (
      <div data-testid="cc-card-details" className={`mt-2 space-y-3 rounded-lg border ${th.border} p-3`} onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between">
          <p className={`text-[12px] font-bold ${th.text}`}>Details: {label}</p>
          <button type="button" onClick={() => setOpenKey(null)} className={`text-[11px] underline ${th.textFaint}`}>Close</button>
        </div>
        <div>
          <p className={`text-[12px] font-bold ${th.text}`}>1. Where {symbol} ends up on {ccExpirationLabel(r.expiration)}, and what you net ({strikeText(r.strike)} call, {r.dte} days)</p>
          <table className="mt-1 w-full text-[12px]">
            <thead><tr className={th.textFaint}><th className="text-left font-medium">{symbol} price on expiry</th><th className="text-left font-medium">Called away?</th><th className="text-right font-medium">You net</th></tr></thead>
            <tbody>
              {results.map(x => (
                <tr key={x.price} className={th.textMuted}>
                  <td>{strikeText(x.price)}</td><td>{x.called ? 'Yes, shares sold' : 'No, you keep them'}</td>
                  <td className={`text-right font-semibold ${x.net === null ? '' : x.net >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>{x.net === null ? '—' : `${signed(x.net)} ${x.net >= 0 ? 'profit' : 'loss'}`}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {again && (
          <div>
            <p className={`text-[12px] font-bold ${th.text}`}>2. If you sell this same {strikeText(r.strike)} call again every {r.dte} days (an estimate: same price, stock stays put, not called)</p>
            <table className="mt-1 w-full text-[12px]">
              <thead><tr className={th.textFaint}><th className="text-left font-medium">Sales</th><th className="text-left font-medium">Ends about</th><th className="text-right font-medium">Total collected</th><th className="text-right font-medium">Cost per share</th><th className="text-right font-medium">Still under water</th></tr></thead>
              <tbody>
                {again.rows.map(x => (
                  <tr key={x.sales} className={th.textMuted}>
                    <td>{x.sales}</td><td>{ccExpirationLabel(x.endsOn)}</td><td className="text-right">{money(x.totalPremium)}</td>
                    <td className="text-right">${x.costBasisAfter.toFixed(2)}</td><td className="text-right">{x.recovered ? 'Recovered' : money(x.stillUnderWater)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className={`mt-1 text-[11px] ${th.textFaint}`}>{again.sentence}</p>
          </div>
        )}
        <a data-testid="cc-card-trademap" href={buildTradeMapUrl({ symbol, strategy: 'cc', expiry: r.expiration, strike: r.strike })} target="_blank" rel="noopener noreferrer" className="text-[12px] font-semibold text-cyan-300 hover:underline">Open in Trade Map ↗</a>
      </div>
    );
  };

  const costLabel = (key: string) => {
    const c = model.costStrikes.find(x => x.key === key);
    if (!c || grid.basis === null) return null;
    return <span data-testid="cc-card-cost-strike" className="block text-[11px] font-bold text-green-500">At or above your cost ${grid.basis.toFixed(2)}{c.reason ? <span className={`font-normal ${th.textMuted}`}> · {c.reason}</span> : null}</span>;
  };

  /** The cost strike when it cannot be sold: kept in the table, greyed, no price and no Sell. */
  const unsellable = (c: (typeof model.costStrikes)[number]) => (
    <div data-testid="cc-card-cost-unsellable" className={`border-t ${th.border} px-2 py-2`}>
      <div className={`${COLS} text-[12px] ${th.textFaint}`}>
        <div><span className="font-bold">{strikeText(c.strike)}</span>{costLabel(c.key)}</div>
        <div>—</div>
        <div>{grid.stockPrice ? `+${Math.round((c.strike / grid.stockPrice - 1) * 1000) / 10}%` : '—'}</div>
        <div>{c.delta === null ? '—' : `${Math.round(c.delta * 100)}%`}</div>
        <div>—</div><div>—</div><div />
      </div>
    </div>
  );

  const row = (r: CcCardRow) => {
    const open = openKey === r.key;
    return (
      <div key={r.key} data-testid="cc-card-row" className={`border-t ${th.border} px-2 py-2 hover:bg-slate-500/10`}>
        <div className={`${COLS} text-[12px]`}>
          <div className={th.text}>
            <span className="font-bold">{strikeText(r.strike)}</span>
            {rec && rec.row.key === r.key && <span data-testid="cc-card-recommended" className="ml-1.5 rounded border border-emerald-500 px-1 text-[10px] font-bold text-emerald-300">Recommended</span>}
            {pickKey === r.key && <span data-testid="cc-card-pick" className="ml-1.5 rounded border border-cyan-500 px-1 text-[10px] font-bold text-cyan-300">Screener pick</span>}
            {costLabel(r.key)}
          </div>
          <div className={`font-semibold ${th.text}`}>{money(r.collect)}</div>
          <div className={th.textMuted} title={`Called only if ${symbol} is above ${strikeText(r.strike)} on ${ccExpirationLabel(r.expiration)}`}>{(() => { const m = ccStockMovePct(grid, r.cell); return m === null ? '—' : m <= 0 ? 'now' : `+${m}%`; })()}</div>
          <div className={th.text} title={r.oneIn !== null ? `Roughly 1 in ${r.oneIn} chance it is called` : undefined}>{Math.round(r.chance * 100)}%</div>
          <div>
            {r.net === null ? <span className={th.textFaint} title="Cost basis unknown">—</span> : (
              <span className={`font-semibold ${r.net >= 0 ? 'text-emerald-400' : 'text-red-400'}`} title={`${r.net >= 0 ? 'Profit' : 'Loss'} if called away on ${ccExpirationLabel(r.expiration)}`}>{signed(r.net)}</span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-1.5" title={r.headsUp}>
            <span data-testid="cc-card-bidmid" className={th.textMuted}>{r.bidMidCost === null ? '—' : money(r.bidMidCost)}</span>
            {r.cell.thinOi && <span data-testid="cc-card-thin" className={`rounded border ${th.border} px-1.5 text-[11px] ${th.textMuted}`} title={`Open interest ${r.cell.openInterest}${typeof grid.oiMin === 'number' ? `, under your ${grid.oiMin} minimum` : ''}`}>OI {r.cell.openInterest}</span>}
          </div>
          <div className="flex gap-1.5">
            {onSell && <button type="button" data-testid="cc-card-sell" onClick={e => { e.stopPropagation(); onSell(r.cell); }} className="rounded-lg border border-cyan-500 px-2.5 py-1 text-[11px] font-bold text-cyan-300 hover:bg-cyan-500/10">Sell</button>}
            <button type="button" data-testid="cc-card-details-btn" aria-expanded={open} onClick={e => { e.stopPropagation(); setOpenKey(open ? null : r.key); }} className={`rounded-lg border ${th.border} px-2.5 py-1 text-[11px] font-bold ${th.textMuted}`}>{open ? 'Close' : 'Details'}</button>
          </div>
        </div>
        {open && details(r)}
      </div>
    );
  };

  const header = (
    <div className={`${COLS} border-b-2 ${th.border} px-2 py-1.5 text-[11px] font-bold uppercase tracking-wide ${th.textMuted}`}>
      <div>Call</div><div>Collect</div><div title="How far the stock must rise for this call to be called away">Rise needed</div><div>Chance called</div><div>If called</div><div title="What selling at the bid instead of the mid gives up, in dollars">Bid-Mid cost</div><div />
    </div>
  );
  const groupTone = (testId: string) => testId === 'cc-group-ahead'
    ? 'border-emerald-500/60 bg-emerald-500/10 text-emerald-300'
    : testId === 'cc-group-loss' ? 'border-red-500/60 bg-red-500/10 text-red-300' : 'border-slate-500/60 bg-slate-500/10 text-slate-200';
  const group = (title: string, sold: CcCardRow[], testId: string, extras: typeof model.costStrikes = []) => {
    // The cost strike sits in strike order with the rest, sellable or not.
    const items = [
      ...sold.map(r => ({ key: r.key, expiration: r.expiration, dte: r.dte, strike: r.strike, node: () => row(r) })),
      ...extras.map(c => ({ key: c.key, expiration: c.expiration, dte: c.dte, strike: c.strike, node: () => (c.row ? row(c.row) : unsellable(c)) })),
    ];
    if (extras.length) items.sort((a, b) => a.dte - b.dte || a.strike - b.strike);
    return items.length === 0 ? null : (
    <div data-testid={testId} className={`mt-5 overflow-hidden rounded-lg border-2 ${th.border}`}>
      <div className={`flex items-center justify-between border-b-2 px-3 py-2 ${groupTone(testId)}`}>
        <p className="text-[14px] font-bold">{title}</p>
        <span className="rounded-full border border-current px-2 text-[12px] font-bold">{sold.length}</span>
      </div>
      {header}
      {items.map((r, i) => (
        <div key={r.key}>
          {(i === 0 || items[i - 1].expiration !== r.expiration) && (
            <p data-testid="cc-expiry-heading" className={`border-y ${th.border} bg-slate-500/15 px-2 py-1 text-[12px] font-bold ${th.text}`}>{ccExpirationLabel(r.expiration)} · {r.dte} days</p>
          )}
          {r.node()}
        </div>
      ))}
    </div>
    );
  };

  return (
    <div data-testid="cc-calls-card" className={`space-y-1 rounded-xl border ${th.border} p-3`} onClick={e => e.stopPropagation()}>
      <div data-testid="cc-start-here" className={`rounded-lg border ${th.border} p-3`}>
        <p className="text-[11px] font-bold uppercase tracking-wide text-cyan-300">Start here</p>
        <p className={`mt-1 text-[13px] ${th.text}`}>{start.holding}</p>
        {rsiLine && <p data-testid="cc-start-rsi" className={`mt-1 text-[12px] ${th.textFaint}`}>{rsiLine}</p>}
        <p className={`mt-2 text-[11px] font-bold uppercase tracking-wide ${th.textFaint}`}>What do you want from this call?</p>
        <div className="mt-2 flex flex-wrap gap-2" role="group" aria-label="Goal">
          {([...(Object.keys(CC_GOALS) as CcGoal[]), 'recover'] as CcCardGoal[]).map(g => {
            const on = goal === g;
            return (
              <button key={g} type="button" data-testid={`cc-goal-${g}`} aria-pressed={on} onClick={() => setGoal(g)}
                className={`rounded-lg border-2 px-4 py-2 text-left text-[13px] font-bold transition ${on ? 'border-cyan-300 bg-cyan-500 text-slate-950 shadow-[0_0_0_3px_rgba(34,211,238,0.25)]' : `border-slate-500 bg-slate-500/10 ${th.text} hover:border-cyan-400 hover:bg-cyan-500/10`}`}>
                <span className="block">{on ? '✓ ' : ''}{g === 'recover' ? CC_RECOVER_LABEL : CC_GOALS[g].label}</span>
                <span className={`block text-[10px] font-normal ${on ? 'text-slate-800' : th.textFaint}`}>{GOAL_HINT[g]}</span>
              </button>
            );
          })}
        </div>
        {expirations.length > 1 && (
          <>
            <p className={`mt-2 text-[11px] font-bold uppercase tracking-wide ${th.textFaint}`}>Which expiration?</p>
            <div className="mt-2 flex flex-wrap gap-2" role="group" aria-label="Expiration">
              {expirations.map(e => {
                const on = expiry === e.expiration;
                return (
                  <button key={e.expiration} type="button" data-testid={`cc-expiry-${e.expiration}`} aria-pressed={on} onClick={() => setExpiryChoice(e.expiration)}
                    className={`rounded-lg border-2 px-4 py-1.5 text-[13px] font-bold transition ${on ? 'border-amber-300 bg-amber-400 text-slate-950 shadow-[0_0_0_3px_rgba(251,191,36,0.25)]' : `border-slate-500 bg-slate-500/10 ${th.text} hover:border-amber-400 hover:bg-amber-400/10`}`}>{on ? '✓ ' : ''}{ccExpirationLabel(e.expiration)} · {e.dte}d</button>
                );
              })}
            </div>
          </>
        )}
        {rec ? (
          <div data-testid="cc-recommendation" className={`mt-2 rounded-lg border ${th.border} p-3`}>
            <p className={`text-[14px] font-bold ${th.text}`}>{rec.label}: sell the {strikeText(rec.row.strike)} call expiring {ccExpirationLabel(rec.row.expiration)} ({rec.row.dte} days)</p>
            <div className="mt-2 grid grid-cols-4 gap-3 text-[12px]">
              <div><div className={th.textFaint}>Income now (for {rec.row.dte} days)</div><div className="text-[16px] font-bold text-emerald-400">{money(rec.income)}</div></div>
              <div><div className={th.textFaint}>Your shares if called, at {strikeText(rec.row.strike)}</div>
                <div className={`text-[16px] font-bold ${rec.stock === null ? th.textFaint : rec.stock >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>{rec.stock === null ? '—' : signed(rec.stock)}</div></div>
              <div><div className={th.textFaint}>Total if called on {ccExpirationLabel(rec.row.expiration)}</div>
                <div className={`text-[16px] font-bold ${rec.total === null ? th.textFaint : rec.total >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>{rec.total === null ? '—' : `${signed(rec.total)} ${rec.total >= 0 ? 'profit' : 'loss'}`}</div></div>
              <div title="Selling at the bid instead of the mid gives up this much"><div className={th.textFaint}>Bid-Mid cost</div><div data-testid="cc-rec-bidmid" className={`text-[16px] font-bold ${th.text}`}>{rec.row.bidMidCost === null ? '—' : money(rec.row.bidMidCost)}</div></div>
            </div>
            <p data-testid="cc-rec-outcomes" className={`mt-2 text-[13px] font-semibold ${th.text}`}>{rec.outcomes}</p>
            <p className={`mt-1 text-[12px] ${th.textMuted}`}>{rec.sentence}{rec.row.oiNote ? ` ${rec.row.oiNote}` : ''}</p>
            <p data-testid="cc-rec-why" className={`mt-1 text-[11px] ${th.textFaint}`}>{rec.why}</p>
            <div className="mt-2 flex gap-2">
              {onSell && <button type="button" data-testid="cc-rec-sell" onClick={e => { e.stopPropagation(); onSell(rec.row.cell); }} className="rounded-lg border border-cyan-500 px-3 py-1.5 text-[12px] font-bold text-cyan-300 hover:bg-cyan-500/10">Sell this call</button>}
              <button type="button" data-testid="cc-rec-details" onClick={e => { e.stopPropagation(); setOpenKey(rec.row.key); }} className={`rounded-lg border ${th.border} px-3 py-1.5 text-[12px] font-bold ${th.textMuted}`}>Details</button>
            </div>
          </div>
        ) : <p data-testid="cc-rec-none" className={`mt-2 text-[12px] ${th.textFaint}`}>{goal === 'recover' ? 'No call in this expiration comes out even or ahead if called. Try another expiration, or choose a different goal.' : 'No call in this window can be sold.'}</p>}
        <p className={`mt-2 text-[11px] ${th.textFaint}`}>All {model.ahead.length + model.loss.length + model.unknownCost.length} calls are listed below, by expiry. Start at the mid price. Hover a figure for detail.</p>
      </div>
      <div className="overflow-x-auto"><div className="min-w-[760px]">
        {group('Calls that come out even or ahead if called away', model.ahead, 'cc-group-ahead', model.costStrikes.filter(c => !model.ahead.some(r => r.key === c.key)))}
        {group('Calls that take a loss if called away', model.loss, 'cc-group-loss')}
        {group('Calls with no cost basis on file (net shown as a dash)', model.unknownCost, 'cc-group-unknown')}
      </div></div>
      {model.blockedTotal > 0 && (
        <div data-testid="cc-group-blocked" className="mt-3">
          <button type="button" onClick={() => setShowBlocked(v => !v)} aria-expanded={showBlocked} className={`text-[12px] font-bold ${th.text}`}>
            Cannot be sold: {model.blockedTotal} calls {showBlocked ? '(hide)' : '(show why)'}
          </button>
          {showBlocked && (
            <ul className={`mt-1 space-y-0.5 text-[12px] ${th.textMuted}`}>
              {model.blocked.map(b => <li key={`${b.expiration}|${b.strike}`}>{strikeText(b.strike)} call, {ccExpirationLabel(b.expiration)} ({b.dte} days): {b.why}</li>)}
              {model.blockedTotal > model.blocked.length && <li className={th.textFaint}>{model.blockedTotal - model.blocked.length} more not listed.</li>}
            </ul>
          )}
        </div>
      )}
      {(model.leftOut.inTheMoney + model.leftOut.farOtm + model.leftOut.earnings + model.leftOut.truncated) > 0 && (
        <p className={`pt-2 text-[11px] ${th.textFaint}`}>
          Not listed: {model.leftOut.inTheMoney} below the stock price, {model.leftOut.farOtm} far above it (almost never called), {model.leftOut.earnings} too close to earnings{model.leftOut.truncated ? `, ${model.leftOut.truncated} over the list limit` : ''}.
        </p>
      )}
    </div>
  );
}
