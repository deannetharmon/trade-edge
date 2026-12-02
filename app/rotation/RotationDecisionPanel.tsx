'use client';
// app/rotation/RotationDecisionPanel.tsx
//
// ROTATION-0009 -- the decision view for a leveraged position that is down or past a stop: three choices side by side with only the numbers
// that matter. Nothing is highlighted or pre-selected (the choice is yours). Everything else sits under "Details" on the card.
// Odds are the "QQQ goes nowhere on average" case over six months: math, not a forecast. ROTATION-0010: Hold is shown WITH the stop floor in force
// (its downside is capped at the floor and the odds count being sold by it on the way), because your floor is part of the rule, not an extra.
// When the position is already past the floor, Hold is labeled as going against the rule.

import { useEffect, useMemo, useState } from 'react';
import { completedDailyCloses } from '@/lib/indicators/completedBars';
import { fetchRotationBars } from '@/lib/rotation/rotationBars';
import { ROTATION_GUARDRAIL_DEFAULTS, nyDateOf, type Rotation } from '@/lib/rotation/rotationEngine';
import { buildOutlook, type Outlook } from '@/lib/rotation/rotationOutlook';
import { simulateChoices, type ChoiceOdds } from '@/lib/rotation/rotationChoices';
import { expectedDragPctPerYear, type Bar } from '@/lib/rotation/rotationSignals';
import type { RotationVerdict } from '@/lib/rotation/rotationVerdict';
import { plainSections } from '@/lib/rotation/rotationPlain';
import { RotationGlossary } from './RotationGlossary';

const YEARS = 10;
const DAYS = 126;
const money = (n: number) => `${n < 0 ? '-' : ''}$${Math.abs(Math.round(n)).toLocaleString('en-US')}`;
const pctText = (p: number) => (p < 0.005 ? '<1%' : `${Math.round(p * 100)}%`);

export function RotationDecisionPanel({ rot, prices, verdict, fetchBars = fetchRotationBars, now = Date.now, onPreview, blocked, pausedShares }: {
  rot: Rotation; prices: { base: number | null; leveraged: number | null }; verdict: RotationVerdict;
  fetchBars?: (symbol: string, fetchImpl?: typeof fetch, years?: number) => Promise<Bar[] | null>; now?: () => number;
  /** Preview buttons on the Sell all and Sell half rows. Nothing is sent by pressing one; the order flow shows the preview first. */
  onPreview?: (mode: 'all' | 'half') => void;
  /** Covered calls tie up shares: the sale this blocks is greyed out and the reason is shown under the table. */
  blocked?: { all: boolean; half: boolean; note: string };
  /** Shares tied up by short calls; the plain box says the position is paused. */
  pausedShares?: number;
}) {
  const sc = verdict.scenario;
  const [outlook, setOutlook] = useState<Outlook | null>(null);
  const [oddsState, setOdds] = useState<'loading' | 'ready' | 'none'>('loading');
  const bufferPct = rot.stopBufferPct ?? ROTATION_GUARDRAIL_DEFAULTS.stopBufferPct;
  const confirmN = rot.confirmCloses ?? ROTATION_GUARDRAIL_DEFAULTS.confirmCloses;
  const key = sc ? `${rot.id}:${rot.base}:${sc.multiple}:${Math.round(sc.value)}:${Math.round(sc.paid)}` : '';

  useEffect(() => {
    if (!sc) return;
    let live = true;
    (async () => {
      try {
        const bars = await fetchBars(rot.base, undefined, YEARS);
        const closes = bars ? completedDailyCloses(bars, new Date(now())) : null;
        if (!bars || !closes) { if (live) setOdds('none'); return; }
        const dates = bars.slice(0, closes.length).map(b => nyDateOf(b.t * 1000));
        const o = buildOutlook({ base: rot.base, leveraged: rot.leveraged, multiple: sc.multiple, value: sc.value, paid: sc.paid, bufferPct, confirmCloses: confirmN, stop: verdict.stop }, closes, dates, YEARS);
        if (live) { setOutlook(o); setOdds(o ? 'ready' : 'none'); }
      } catch { if (live) setOdds('none'); }
    })();
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  if (!sc) return null;
  const down = sc.lossPct > 0;
  const at = (movePct: number) => sc.rows.find(r => r.movePct === movePct);
  const m10 = at(-10); const p10 = at(10);
  if (!m10 || !p10) return null;
  const target = down ? sc.paid / sc.value : 1;
  const floorIn = sc.floorDistancePct > 0;
  const floorValue = rot.shares * sc.floorPrice;
  const odds = useMemo<ChoiceOdds | null>(() => (outlook ? simulateChoices({ multiple: sc.multiple, volPct: outlook.volPct, days: DAYS, target, floorRatio: floorIn ? floorValue / sc.value : null }) : null), [outlook, sc.multiple, sc.value, target, floorIn, floorValue]);
  // On a smooth path to a 1x move, the floor sells the leveraged fund when it is down floorDistance%; the money then goes into the 1x fund and follows it from there.
  const xAtFloor = 1 - sc.floorDistancePct / 100 / sc.multiple;
  const capped = (v: number, factor: number) => (floorIn && v < floorValue ? floorValue * (factor / xAtFloor) : v);
  const cell = (p: number | null) => (p == null ? (oddsState === 'loading' ? '…' : '—') : pctText(p));
  const half = sc.half;
  const base = rot.base; const lev = rot.leveraged;

  const six = outlook?.compare.none.find(r => r.days === DAYS) ?? null;
  const ep = outlook?.analogs.horizons.find(h => h.days === DAYS) ?? null;
  const plain = plainSections({
    base, leveraged: lev, multiple: sc.multiple, stopFloorPct: rot.stopFloorPct ?? ROTATION_GUARDRAIL_DEFAULTS.stopFloorPct, stopKind: verdict.stopKind ?? null,
    down, lossPct: sc.lossPct, paid: sc.paid, floorIn, floorPrice: sc.floorPrice, floorDistancePct: sc.floorDistancePct, needBasePctHold: sc.needBasePctHold, needBasePctRotate: sc.needBasePctRotate, hasHalf: half.sellShares > 0, pausedShares,
    odds: odds ? { sellAll: odds.sellAll, hold: odds.hold, holdStopped: odds.holdStopped } : null,
    risk: six ? { holdDown25: six.holdDown25, rotateDown25: six.rotateDown25 } : null,
    history: verdict.stop && ep && ep.n > 0 && ep.shareUp != null ? { n: ep.n, higher: Math.round(ep.shareUp * ep.n) } : null,
  });

  // ROTATION-0017: share counts come from the price, so a hold-verdict card does not say "buy about 0" and a missing quote says so instead of showing 0.
  const baseQuote = prices.base != null && prices.base > 0 ? prices.base : null;
  const buyAll = verdict.advice.buy?.shares ?? (baseQuote ? Math.floor(sc.value / baseQuote) : null);
  const buyHalf = baseQuote ? half.buyShares : null;
  const buyText = (n: number | null) => (n == null ? `${base} (price unavailable right now)` : `about ${n.toLocaleString('en-US')} ${base}`);

  const rows: Array<{ id: string; title: string; what: string; m: number; p: number; chance: number | null }> = [
    { id: 'sell-all', title: 'Sell all', what: `Sell ${rot.shares.toLocaleString('en-US')} ${lev}, buy ${buyText(buyAll)}`, m: m10.rotateValue, p: p10.rotateValue, chance: odds?.sellAll ?? null },
    ...(half.sellShares > 0 ? [{ id: 'sell-half', title: 'Sell half', what: `Sell ${half.sellShares.toLocaleString('en-US')} ${lev}, buy ${buyText(buyHalf)}, keep ${half.keepShares.toLocaleString('en-US')} ${lev}`, m: (capped(m10.holdValue, 0.9) + m10.rotateValue) / 2, p: (p10.holdValue + p10.rotateValue) / 2, chance: odds?.sellHalf ?? null }] : []),
    { id: 'hold', title: floorIn ? `Hold ${lev}, floor stays` : `Hold ${lev}, against your rule`, what: floorIn ? `Keep ${rot.shares.toLocaleString('en-US')} ${lev}. Your floor sells it at $${sc.floorPrice.toFixed(2)}, ${sc.floorDistancePct}% from today${odds ? `. The floor sells you in about ${pctText(odds.holdStopped)} of cases over 6 months` : ''}` : `Keep ${rot.shares.toLocaleString('en-US')} ${lev}. It is already past your $${sc.floorPrice.toFixed(2)} floor, so your rule says sell`, m: capped(m10.holdValue, 0.9), p: p10.holdValue, chance: odds?.hold ?? null },
  ];

  return (
    <div className="mt-3 rounded border border-white/10 bg-black/20 p-3 text-xs text-white/70" data-testid="rotation-decision">
      {down
        ? <p className="text-sm text-amber-200" data-testid="rotation-decision-loss">You are down {sc.lossPct}% ({money(sc.paid - sc.value)}) on {lev}. Selling it locks that loss in.</p>
        : <p className="text-sm text-white/80">You are ahead on {lev} ({money(sc.value - sc.paid)} over what you paid).</p>}
      <div className="mt-2 rounded border border-sky-400/30 bg-sky-500/5 p-3 text-sm text-white/85" data-testid="rotation-plain">
        <div className="mb-1 text-xs font-semibold tracking-wide text-sky-200">WHAT THIS MEANS</div>
        <ul className="list-disc space-y-1 pl-5" data-testid="rotation-plain-lead">{plain.lead.map(l => <li key={l}>{l}</li>)}</ul>
        <details className="mt-2 text-xs text-white/70" data-testid="rotation-plain-more">
          <summary className="cursor-pointer">More: how far it has to rise, where the floor is, what the words mean</summary>
          <ul className="mt-1 list-disc space-y-1 pl-5 text-sm text-white/80">{plain.more.map(l => <li key={l}>{l}</li>)}</ul>
          <RotationGlossary />
        </details>
      </div>
      <p className="mt-3 text-white/50" data-testid="rotation-howto">Each row: what your {money(sc.value)} becomes if you pick it and then {base} moves 10% either way. {lev} moves about {sc.multiple}× as much as {base}.</p>
      <table className="mt-2 w-full text-left">
        <thead className="text-white/40"><tr><th className="py-0.5 font-normal">Your choice</th><th className="text-right font-normal">If {base} falls 10%</th><th className="text-right font-normal">If {base} rises 10%</th><th className="text-right font-normal">{down ? 'Back to cost' : 'Above today'} in 6 months*</th><th /></tr></thead>
        <tbody>{rows.map(r => (
          <tr key={r.id} className="border-t border-white/5 align-top" data-testid={`rotation-choice-${r.id}`}>
            <td className="py-1 pr-2"><div className="font-semibold text-white/90">{r.title}</div><div className="text-white/50">{r.what}</div></td>
            <td className="text-right">{money(r.m)}</td><td className="text-right">{money(r.p)}</td><td className="text-right">{cell(r.chance)}</td>
            <td className="pl-2 text-right">{onPreview && (r.id === 'sell-all' || r.id === 'sell-half') && <button type="button" disabled={r.id === 'sell-all' ? blocked?.all : blocked?.half} className="rounded border border-white/20 px-2 py-0.5 text-white/80 hover:text-white disabled:opacity-40" onClick={() => onPreview(r.id === 'sell-all' ? 'all' : 'half')} aria-label={`Preview ${r.title.toLowerCase()} orders`}>Preview</button>}</td>
          </tr>))}</tbody>
      </table>
      {blocked && <p role="status" className="mt-2 text-amber-300" data-testid="rotation-call-block">{blocked.note}</p>}
      {!baseQuote && <p role="status" className="mt-2 text-amber-300" data-testid="rotation-no-quote">{base} price unavailable right now, so share counts are not shown. Refresh in a moment.</p>}
      <p className="mt-2 text-white/40">*Chance from a day-by-day simulation if {base} goes nowhere on average. Not a forecast. Preview shows the orders first; nothing is sent until you confirm each step.</p>
      <details className="mt-1 text-white/40" data-testid="rotation-howmade">
        <summary className="cursor-pointer">How these numbers are made</summary>
        <p className="mt-1">{floorIn ? `Hold assumes your floor sells at the first close under it and the money moves into ${base}; a ${sc.multiple}× fund can gap past it. ` : ''}{outlook ? `Decay: about ${Math.round(expectedDragPctPerYear(sc.multiple, outlook.volPct) ?? 0)}% a year if ${base} goes nowhere; in the chances, not the dollar columns. ` : ''}The dollar columns treat {lev} as exactly {sc.multiple}× {base} and leave out decay on the way, so real results are a little lower.</p>
      </details>
    </div>
  );
}
