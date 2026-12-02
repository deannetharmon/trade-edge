// app/rotation/page.tsx
//
// ROTATION-0001: leverage rotation advisor. Tells you when the rule says to rotate between the leveraged fund and its 1x fund,
// and keeps the ledger of rotations you actually did. It never places an order.

'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { AppHeader } from '@/components/nav/AppHeader';
import { getAccessToken } from '@/lib/auth/tastytradeToken';
import { getWheelQuote } from '@/lib/wheel/chainSearch';
import { getBrokerPositionsRaw } from '@/lib/scans/tastytrade-client';
import { coveredSharesBySymbol, findRotationCandidates, heldBySymbol, reconcileWithAccount, rotationInputFromCandidate, type HeldPosition, type RotationCandidate } from '@/lib/rotation/rotationCandidates';
import { leveragedProduct, relatedLeveragedProducts } from '@/lib/leveragedProductMap';
import { fetchRotationBars } from '@/lib/rotation/rotationBars';
import { buildRotationContext, type Bar, type RotationContext } from '@/lib/rotation/rotationSignals';
import { evaluateRotationVerdict, type RotationVerdictKind } from '@/lib/rotation/rotationVerdict';
import type { HoldVsRotate } from '@/lib/rotation/rotationScenarios';
import { RotationOrderFlow } from './RotationOrderFlow';
import { RotationFloorStop } from './RotationFloorStop';
import { RotationOutlookSection } from './RotationOutlookPanel';
import { RotationBacktestSection } from './RotationBacktestPanel';
import { RotationDecisionPanel } from './RotationDecisionPanel';
import { useRotationOrdersEnabled } from '@/lib/rotation/useRotationOrdersEnabled';
import {
  applyRotation, createRotation, currentSymbol, ROTATION_DEFAULTS, ROTATION_GUARDRAIL_DEFAULTS, totalCashOut, updateRotationRules,
  type Rotation, type RotationLeg,
} from '@/lib/rotation/rotationEngine';

const money = (n: number) => `${n < 0 ? '-' : ''}$${Math.abs(Math.round(n)).toLocaleString('en-US')}`;
const input = 'rounded border border-white/20 bg-black/30 px-2 py-1 text-sm text-white placeholder:text-white/40 focus:border-white/50 focus:outline-none';

function NewRotation({ onAdd }: { onAdd: (r: Rotation) => void }) {
  const [base, setBase] = useState('SOXX');
  const longs = useMemo(() => relatedLeveragedProducts(base).filter(p => p.multiple > 1), [base]);
  const [leveraged, setLeveraged] = useState('SOXL');
  const [leg, setLeg] = useState<RotationLeg>('leveraged');
  const [shares, setShares] = useState('');
  const [price, setPrice] = useState('');
  const [baseAmount, setBaseAmount] = useState(String(ROTATION_DEFAULTS.baseAmount));
  const [rally, setRally] = useState(String(ROTATION_DEFAULTS.rallyPct));
  const [dip, setDip] = useState(String(ROTATION_DEFAULTS.dipPct));
  const [error, setError] = useState('');

  const pickBase = (value: string) => {
    const b = value.trim().toUpperCase();
    setBase(b);
    const best = relatedLeveragedProducts(b).filter(p => p.multiple > 1).sort((a, c) => c.multiple - a.multiple)[0];
    if (best) setLeveraged(best.symbol);
  };

  const submit = () => {
    const sh = Number(shares); const pr = Number(price);
    if (!(sh > 0) || !(pr > 0)) { setError('Enter the shares you hold and the price you paid per share.'); return; }
    const b = leveragedProduct(leveraged);
    if (!b || b.base !== base) { setError(`${leveraged} is not a leveraged product for ${base} in the reference list.`); return; }
    if (!(Number(baseAmount) > 0) || !(Number(rally) > 0) || !(Number(dip) > 0)) { setError('Base amount, rally % and dip % must be above zero.'); return; }
    setError('');
    onAdd(createRotation({ base, leveraged, leg, shares: sh, entryPrice: pr, baseAmount: Number(baseAmount), rallyPct: Number(rally), dipPct: Number(dip) }));
    setShares(''); setPrice('');
  };

  return (
    <section className="rounded-xl border border-white/10 bg-white/5 p-4">
      <h2 className="mb-2 text-sm font-bold tracking-wide text-white">START A ROTATION</h2>
      <div className="flex flex-wrap items-end gap-3 text-xs text-white/70">
        <label className="flex flex-col gap-1">1x fund or stock<input className={`${input} w-24`} value={base} onChange={e => pickBase(e.target.value)} aria-label="1x ticker" /></label>
        <label className="flex flex-col gap-1">Leveraged fund
          <select className={input} value={leveraged} onChange={e => setLeveraged(e.target.value)} aria-label="Leveraged ticker">
            {longs.length === 0 && <option value={leveraged}>{leveraged}</option>}
            {longs.map(p => <option key={p.symbol} value={p.symbol}>{p.symbol} ({p.multiple}x{p.isEtn ? ', ETN' : ''})</option>)}
          </select>
        </label>
        <label className="flex flex-col gap-1">You hold now
          <select className={input} value={leg} onChange={e => setLeg(e.target.value as RotationLeg)} aria-label="Current position">
            <option value="leveraged">The leveraged fund</option><option value="base">The 1x fund</option>
          </select>
        </label>
        <label className="flex flex-col gap-1">Shares<input className={`${input} w-24`} inputMode="decimal" value={shares} onChange={e => setShares(e.target.value)} aria-label="Shares" /></label>
        <label className="flex flex-col gap-1">Price paid / share<input className={`${input} w-24`} inputMode="decimal" value={price} onChange={e => setPrice(e.target.value)} aria-label="Price paid" /></label>
        <label className="flex flex-col gap-1">Base to keep in ($)<input className={`${input} w-28`} inputMode="decimal" value={baseAmount} onChange={e => setBaseAmount(e.target.value)} aria-label="Base amount" /></label>
        <label className="flex flex-col gap-1">Rally rule %<input className={`${input} w-16`} inputMode="decimal" value={rally} onChange={e => setRally(e.target.value)} aria-label="Rally percent" /></label>
        <label className="flex flex-col gap-1">Dip rule %<input className={`${input} w-16`} inputMode="decimal" value={dip} onChange={e => setDip(e.target.value)} aria-label="Dip percent" /></label>
        <button onClick={submit} className="rounded bg-emerald-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-emerald-500">Add</button>
      </div>
      {error && <p role="alert" className="mt-2 text-xs text-red-400">{error}</p>}
    </section>
  );
}

const VERDICT_LABEL: Record<RotationVerdictKind, string> = { ROTATE_NOW: 'ROTATE NOW', GETTING_CLOSE: 'GETTING CLOSE', HOLD: 'HOLD', WAIT: 'WAIT' };
const VERDICT_TONE: Record<RotationVerdictKind, { border: string; chip: string }> = {
  ROTATE_NOW: { border: 'border-emerald-500/60', chip: 'bg-emerald-600 text-white' },
  GETTING_CLOSE: { border: 'border-amber-500/60', chip: 'bg-amber-500 text-black' },
  HOLD: { border: 'border-white/10', chip: 'bg-white/15 text-white' },
  WAIT: { border: 'border-red-500/50', chip: 'bg-red-600 text-white' },
};

/** "3x" or "2x" from the reference list; "leveraged" when the fund is not in it. */
const multipleOf = (symbol: string): string => { const m = leveragedProduct(symbol)?.multiple; return m && m > 1 ? `${m}x` : 'leveraged'; };

const fmt = (n: number | null, d = 0) => (n == null ? '—' : n.toFixed(d));

/** RSI chips (context only, never part of the verdict), the decay line, and the as-of date. */
function ContextStrip({ rot, ctx }: { rot: Rotation; ctx: RotationContext | null }) {
  if (!ctx || ctx.asOf == null) return <p className="mt-2 text-xs text-white/40" data-testid="rotation-context">Loading price history for trend, RSI and decay…</p>;
  const dec = ctx.decay;
  return (
    <div className="mt-2 space-y-1 text-xs text-white/60" data-testid="rotation-context">
      <div className="flex flex-wrap items-center gap-2">
        <span title="Context only. RSI never changes the verdict.">{rot.base} RSI, context only:</span>
        <span className="rounded bg-white/10 px-1.5 py-0.5">daily {fmt(ctx.baseRsi.daily)}</span>
        <span className="rounded bg-white/10 px-1.5 py-0.5">weekly {fmt(ctx.baseRsi.weekly)}</span>
        <span className="rounded bg-white/10 px-1.5 py-0.5">monthly {fmt(ctx.baseRsi.monthly)}</span>
        <span className="rounded bg-white/10 px-1.5 py-0.5">200-day {ctx.baseAboveSma200 == null ? '—' : ctx.baseAboveSma200 ? 'above' : 'below'}</span>
        <span className="rounded bg-white/10 px-1.5 py-0.5">volatility {fmt(ctx.baseVolPct)}%</span>
      </div>
      {dec && <div data-testid="rotation-decay">Since {dec.sinceDate}: {rot.leveraged} {dec.levPct >= 0 ? '+' : ''}{dec.levPct.toFixed(1)}%. {leveragedProduct(rot.leveraged)?.multiple}× {rot.base} would be {dec.expectedLevPct >= 0 ? '+' : ''}{dec.expectedLevPct.toFixed(1)}%. Decay {dec.costPts <= 0 ? 'cost you' : 'helped you by'} {Math.abs(dec.costPts).toFixed(1)} points.</div>}
      {ctx.expectedDragPctPerYear != null && <div>At today&apos;s volatility a {leveragedProduct(rot.leveraged)?.multiple}× fund would lose about {Math.round(ctx.expectedDragPctPerYear)}% a year to decay if {rot.base} went nowhere. As of {ctx.asOf}.</div>}
    </div>
  );
}

/** ROTATION-0004c: what each choice costs, so the decision is yours with the numbers in front of you. Estimates, ignoring decay on the way. */
function HoldVsRotatePanel({ rot, sc }: { rot: Rotation; sc: HoldVsRotate }) {
  const sign = (n: number) => `${n > 0 ? '+' : ''}${n}%`;
  return (
    <div className="mt-3 rounded border border-white/10 bg-black/20 p-3 text-xs text-white/70" data-testid="rotation-scenarios">
      <div className="font-semibold text-white/90">Hold {rot.leveraged} or rotate to {rot.base}? What each costs you</div>
      <p className="mt-1">{sc.lossPct > 0 ? `You are down ${sc.lossPct}% (${money(sc.paid - sc.value)}) on ${rot.leveraged}.` : `You are ahead on ${rot.leveraged}.`} To get back to the {money(sc.paid)} you paid, {rot.base} has to rise about <b>{sc.needBasePctHold}%</b> if you hold {rot.leveraged}, but about <b>{sc.needBasePctRotate}%</b> if you rotate. Rotating makes the recovery roughly {sc.multiple}× slower.</p>
      <table className="mt-2 w-full text-left">
        <thead className="text-white/40"><tr><th className="py-0.5">If {rot.base} moves</th><th className="text-right">Hold {rot.leveraged}</th><th className="text-right">Rotate to {rot.base}</th></tr></thead>
        <tbody>{sc.rows.map(r => <tr key={r.movePct} className="border-t border-white/5"><td className="py-0.5">{sign(r.movePct)}</td><td className="text-right">{money(r.holdValue)}</td><td className="text-right">{money(r.rotateValue)}</td></tr>)}</tbody>
      </table>
      {sc.floorDistancePct > 0
        ? <p className="mt-2">Hard line: if {rot.leveraged} closes below <b>${sc.floorPrice.toFixed(2)}</b> (about {sc.floorDistancePct}% from today), your stop floor says exit.</p>
        : <p className="mt-2" data-testid="rotation-floor-passed">Already past your stop floor of <b>${sc.floorPrice.toFixed(2)}</b>. The floor is measured from what you paid, so a position that was already down when you started tracking it exits right away.</p>}
      {sc.half.sellShares > 0 && <p className="mt-1">Middle option: sell {sc.half.sellShares.toLocaleString('en-US')} {rot.leveraged}, buy about {sc.half.buyShares.toLocaleString('en-US')} {rot.base}, keep {sc.half.keepShares.toLocaleString('en-US')} {rot.leveraged}. Less risk, and some recovery upside kept.</p>}
      <p className="mt-1 text-white/40">Estimates: they treat {rot.leveraged} as exactly {sc.multiple}× {rot.base} and ignore decay along the way, so real recovery takes a little more. No one can tell you whether this is the low.</p>
    </div>
  );
}

function RulesEditor({ rot, onChange }: { rot: Rotation; onChange: (r: Rotation) => void }) {
  const [v, setV] = useState({
    baseAmount: String(rot.baseAmount), rallyPct: String(rot.rallyPct), dipPct: String(rot.dipPct),
    stopFloorPct: String(rot.stopFloorPct ?? ROTATION_GUARDRAIL_DEFAULTS.stopFloorPct), maxRelevers: String(rot.maxRelevers ?? ROTATION_GUARDRAIL_DEFAULTS.maxRelevers),
    trendStop: rot.trendStop ?? ROTATION_GUARDRAIL_DEFAULTS.trendStop, trendReentry: rot.trendReentry ?? ROTATION_GUARDRAIL_DEFAULTS.trendReentry,
    minLeveragedShares: String(rot.minLeveragedShares ?? ROTATION_GUARDRAIL_DEFAULTS.minLeveragedShares),
    stopBufferPct: String(rot.stopBufferPct ?? ROTATION_GUARDRAIL_DEFAULTS.stopBufferPct), confirmCloses: String(rot.confirmCloses ?? ROTATION_GUARDRAIL_DEFAULTS.confirmCloses),
  });
  const [err, setErr] = useState('');
  const set = (k: keyof typeof v) => (e: React.ChangeEvent<HTMLInputElement>) => setV(prev => ({ ...prev, [k]: k === 'trendStop' || k === 'trendReentry' ? e.target.checked : e.target.value }));
  const save = () => {
    const next = updateRotationRules(rot, { baseAmount: Number(v.baseAmount), rallyPct: Number(v.rallyPct), dipPct: Number(v.dipPct), stopFloorPct: Number(v.stopFloorPct), maxRelevers: Number(v.maxRelevers), trendStop: v.trendStop, trendReentry: v.trendReentry, minLeveragedShares: Number(v.minLeveragedShares), stopBufferPct: Number(v.stopBufferPct), confirmCloses: Number(v.confirmCloses) });
    if (!next) { setErr('Every number must be above zero. The stop floor must be under 100 and re-levers a whole number from 1 to 10, and the stop needs 1 to 5 closes and a buffer under 20%. The covered-call warning is a whole number of shares, 0 to turn it off.'); return; }
    setErr(''); onChange(next);
  };
  return (
    <details className="mt-2 text-xs text-white/60">
      <summary className="cursor-pointer">Rules and guardrails</summary>
      <div className="mt-2 flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1">Base to keep in ($)<input aria-label="Base amount" className={`${input} w-28`} value={v.baseAmount} onChange={set('baseAmount')} /></label>
        <label className="flex flex-col gap-1">Rally rule %<input aria-label="Rally percent" className={`${input} w-16`} value={v.rallyPct} onChange={set('rallyPct')} /></label>
        <label className="flex flex-col gap-1">Dip rule %<input aria-label="Dip percent" className={`${input} w-16`} value={v.dipPct} onChange={set('dipPct')} /></label>
        <label className="flex flex-col gap-1">Stop floor %<input aria-label="Stop floor percent" className={`${input} w-16`} value={v.stopFloorPct} onChange={set('stopFloorPct')} /></label>
        <label className="flex flex-col gap-1">Max re-levers per cycle<input aria-label="Max re-levers" className={`${input} w-16`} value={v.maxRelevers} onChange={set('maxRelevers')} /></label>
        <label className="flex flex-col gap-1">Warn if re-lever is under (shares)<input aria-label="Minimum shares" className={`${input} w-16`} value={v.minLeveragedShares} onChange={set('minLeveragedShares')} /></label>
        <label className="flex flex-col gap-1">Stop buffer %<input aria-label="Stop buffer percent" className={`${input} w-16`} value={v.stopBufferPct} onChange={set('stopBufferPct')} /></label>
        <label className="flex flex-col gap-1">Closes in a row<input aria-label="Closes in a row" className={`${input} w-16`} value={v.confirmCloses} onChange={set('confirmCloses')} /></label>
        <label className="flex items-center gap-1"><input type="checkbox" aria-label="Trend stop" checked={v.trendStop} onChange={set('trendStop')} /> Exit when {rot.base} closes below its 200-day average</label>
        <label className="flex items-center gap-1"><input type="checkbox" aria-label="Trend return" checked={v.trendReentry} onChange={set('trendReentry')} /> Come back to {rot.leveraged} when {rot.base} is back above its 200-day average</label>
        <button onClick={save} className="rounded border border-white/20 px-2 py-1 text-white/80 hover:text-white">Save rules</button>
      </div>
      <p className="mt-1 text-white/40">The rally and dip rules widen and narrow with {rot.base}&apos;s volatility, within limits. Practitioner rules with limited evidence behind them, not advice.</p>
      {err && <p role="alert" className="mt-1 text-red-400">{err}</p>}
    </details>
  );
}

function RotationCard({ rot, prices, held, ctx, ordersEnabled, onChange, onDelete, preview, covered }: { covered?: number; preview?: { onTrack: () => void; coveredShares: number }; rot: Rotation; ordersEnabled: boolean; prices: { base: number | null; leveraged: number | null }; held: Record<string, HeldPosition> | null; ctx: RotationContext | null; onChange: (r: Rotation, added?: Rotation) => void; onDelete: () => void }) {
  const [request, setRequest] = useState<{ mode: 'all' | 'half'; nonce: number } | undefined>(undefined);
  const verdict = evaluateRotationVerdict(rot, prices, ctx);
  const advice = verdict.advice;
  // ROTATION-0013: shares tied up by short calls cannot be sold. Rotating waits until the calls are closed.
  const coveredShares = preview ? preview.coveredShares : Math.min(covered ?? 0, rot.shares);
  const freeShares = rot.shares - coveredShares;
  const callBlock = coveredShares > 0 && verdict.kind === 'ROTATE_NOW' ? { all: freeShares < rot.shares, half: freeShares < Math.floor(rot.shares / 2), note: `${coveredShares.toLocaleString('en-US')} of your ${rot.shares.toLocaleString('en-US')} ${currentSymbol(rot)} shares are covered by short calls, so they cannot be sold. Close or roll the calls first, then rotate.` } : undefined;
  const sync = held ? reconcileWithAccount(rot, held) : null;
  const [logging, setLogging] = useState(false);
  const [sold, setSold] = useState(''); const [bought, setBought] = useState(''); const [boughtShares, setBoughtShares] = useState('');
  const toBase = rot.leg === 'leveraged';
  const heldPrice = toBase ? prices.leveraged : prices.base;
  const newPrice = toBase ? prices.base : prices.leveraged;
  const lossStop = verdict.kind === 'ROTATE_NOW' && verdict.realizedLoss > 0;
  const toneSet = callBlock ? VERDICT_TONE.HOLD : lossStop ? { border: 'border-amber-500/60', chip: 'bg-amber-500 text-black' } : VERDICT_TONE[verdict.kind];
  const tone = toneSet.border;
  const [okLoss, setOkLoss] = useState(false);

  const openLog = () => {
    setSold(heldPrice ? String(heldPrice) : ''); setBought(newPrice ? String(newPrice) : '');
    setBoughtShares(advice.buy ? String(advice.buy.shares) : ''); setLogging(true);
  };
  // The account already shows the rotation: prefill what it actually holds.
  const openLogFromAccount = () => {
    if (sync?.status !== 'rotated') return;
    setSold(heldPrice ? String(heldPrice) : ''); setBought(sync.price ? String(sync.price) : (newPrice ? String(newPrice) : ''));
    setBoughtShares(String(sync.shares)); setLogging(true);
  };
  const save = () => {
    const s = Number(sold), b = Number(bought), n = Number(boughtShares);
    if (!(s > 0) || !(b > 0) || !(n > 0)) return;
    if (verdict.lossLock && !okLoss) return;
    onChange(applyRotation(rot, { soldPrice: s, boughtPrice: b, boughtShares: n }));
    setLogging(false);
  };

  return (
    <section className={`rounded-xl border ${tone} bg-white/5 p-4`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <div className="text-xs text-white/50">{rot.leveraged} ↔ {rot.base} · keep {money(verdict.effectiveBase)} in{verdict.effectiveBase < rot.baseAmount ? ' (all you hold)' : ''} · rally {rot.rallyPct}% · dip {rot.dipPct}%</div>
          <span className={`inline-block rounded px-2 py-0.5 text-[10px] font-bold tracking-wide ${toneSet.chip}`} data-testid="rotation-verdict">{callBlock ? 'PAUSED' : VERDICT_LABEL[verdict.kind]}</span>
          <h3 className="mt-1 text-base font-bold text-white" data-testid="rotation-headline">{callBlock ? `Paused: covered call open on ${coveredShares.toLocaleString('en-US')} ${currentSymbol(rot)}` : verdict.headline}</h3>
        </div>
        <div className="text-right text-xs text-white/60">
          <div>Holding {rot.shares.toLocaleString('en-US')} {currentSymbol(rot)}{advice.positionValue != null ? ` = ${money(advice.positionValue)}` : ''}</div>
          <div>{rot.leveraged} {prices.leveraged?.toFixed(2) ?? '—'} · {rot.base} {prices.base?.toFixed(2) ?? '—'}</div>
          <div className="font-semibold text-emerald-400">Cash taken out so far: {money(totalCashOut(rot))}</div>
        </div>
      </div>
      {verdict.scenario ? (
        <>
          <RotationDecisionPanel rot={rot} prices={prices} verdict={verdict} onPreview={preview ? undefined : mode => setRequest({ mode, nonce: Date.now() })} blocked={callBlock} />
          <details className="mt-3 text-xs text-white/60" data-testid="rotation-details">
            <summary className="cursor-pointer">Details: the reasons, odds, history and backtest</summary>
            <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-white/80">{verdict.reasons.map(l => <li key={l}>{l}</li>)}</ul>
            <ContextStrip rot={rot} ctx={ctx} />
            <HoldVsRotatePanel rot={rot} sc={verdict.scenario} />
            <RotationOutlookSection rot={rot} prices={prices} verdict={verdict} />
            <RotationBacktestSection rot={rot} />
          </details>
        </>
      ) : (
        <>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-white/80">{verdict.reasons.map(l => <li key={l}>{l}</li>)}</ul>
          <ContextStrip rot={rot} ctx={ctx} />
          <RotationOutlookSection rot={rot} prices={prices} verdict={verdict} />
          <RotationBacktestSection rot={rot} />
        </>
      )}
      {preview ? (
        <div className="mt-3 rounded border border-white/10 bg-black/20 p-3 text-xs text-white/70" data-testid="rotation-untracked">
          {preview.coveredShares > 0 && <p className="mb-2 text-white/70">Paused: {preview.coveredShares.toLocaleString('en-US')} of these shares are covered by short calls. Rotation resumes when the calls are closed.</p>}
          <p className="mb-2">Not tracked yet. Track it to turn on the order buttons, the floor stop and the history. Tracking only records what you hold and what it cost.</p>
          <button onClick={preview.onTrack} className="rounded bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500">Track this</button>
        </div>
      ) : (
      <>
      <RotationFloorStop rot={rot} price={prices.leveraged} ordersEnabled={ordersEnabled} />
      <RotationOrderFlow rot={rot} verdict={verdict} prices={prices} ordersEnabled={ordersEnabled} onRecorded={onChange} request={request} />
      {sync && sync.status !== 'match' && (
        <p role="status" className="mt-2 rounded border border-amber-500/40 bg-amber-500/10 p-2 text-xs text-amber-200" data-testid="rotation-sync">
          {sync.message}{sync.status === 'rotated' && <> <button onClick={openLogFromAccount} className="ml-1 underline">Record it from my account</button></>}
        </p>
      )}
      <RulesEditor rot={rot} onChange={onChange} />
      <div className="mt-3 flex flex-wrap gap-2">
        <button onClick={openLog} className="rounded border border-white/20 px-2 py-1 text-xs text-white/80 hover:text-white">I rotated: record it</button>
        <button onClick={onDelete} className="rounded border border-white/10 px-2 py-1 text-xs text-white/50 hover:text-red-400">Remove</button>
      </div>
      {logging && (
        <div className="mt-3 flex flex-wrap items-end gap-3 rounded border border-white/10 p-3 text-xs text-white/70">
          <label className="flex flex-col gap-1">Sold {currentSymbol(rot)} at<input className={`${input} w-24`} value={sold} onChange={e => setSold(e.target.value)} aria-label="Sold price" /></label>
          <label className="flex flex-col gap-1">Bought {toBase ? rot.base : rot.leveraged} at<input className={`${input} w-24`} value={bought} onChange={e => setBought(e.target.value)} aria-label="Bought price" /></label>
          <label className="flex flex-col gap-1">Shares bought<input className={`${input} w-24`} value={boughtShares} onChange={e => setBoughtShares(e.target.value)} aria-label="Shares bought" /></label>
          {verdict.lossLock && <label className="flex items-center gap-1 text-amber-200"><input type="checkbox" aria-label="I understand this sells at a loss" checked={okLoss} onChange={e => setOkLoss(e.target.checked)} /> I understand this sells at a {money(verdict.realizedLoss)} loss</label>}
          <button onClick={save} disabled={verdict.lossLock && !okLoss} className="rounded bg-emerald-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-emerald-500 disabled:opacity-40">Save</button>
          <button onClick={() => setLogging(false)} className="text-white/50 hover:text-white">Cancel</button>
        </div>
      )}
      <table className="mt-3 w-full text-left text-xs text-white/70">
        <thead className="text-white/40"><tr><th className="py-1">Date</th><th>Step</th><th>Position</th><th className="text-right">Value</th><th className="text-right">Cash out</th></tr></thead>
        <tbody>
          {rot.ledger.map(e => (
            <tr key={e.id} className="border-t border-white/5">
              <td className="py-1">{e.date}</td>
              <td>{e.kind === 'open' ? 'Open' : e.kind === 'to-base' ? `Rotate → ${rot.base}` : e.kind === 'trim' ? `Sold part → ${rot.base}` : `Rotate → ${rot.leveraged}`}</td>
              <td>{e.bought.symbol} {e.bought.shares.toLocaleString('en-US')} @ {e.bought.price.toFixed(2)}</td>
              <td className="text-right">{money(e.bought.shares * e.bought.price)}</td>
              <td className="text-right text-emerald-400">{e.cashOut ? `+${money(e.cashOut)}` : '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
      </>
      )}
    </section>
  );
}

export default function RotationPage() {
  const [ordersEnabled, setOrdersEnabled] = useRotationOrdersEnabled();
  const [rotations, setRotations] = useState<Rotation[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [quotes, setQuotes] = useState<Record<string, number | null>>({});
  const [quoteError, setQuoteError] = useState('');
  const [rawPositions, setRawPositions] = useState<any[] | null>(null);
  const [positionsError, setPositionsError] = useState('');

  useEffect(() => {
    fetch('/api/rotation').then(r => r.json()).then(d => setRotations(d.rotations ?? [])).catch(() => setSaveError('Could not load your rotations.')).finally(() => setLoaded(true));
  }, []);

  const persist = useCallback(async (next: Rotation[]) => {
    setRotations(next); setSaveError('');
    try {
      const res = await fetch('/api/rotation', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ rotations: next }) });
      if (!res.ok) throw new Error('save failed');
    } catch { setSaveError('Could not save. Your change is shown here but is not stored yet.'); }
  }, []);

  const symbols = useMemo(() => Array.from(new Set(rotations.flatMap(r => [r.base, r.leveraged]))).sort(), [rotations]);
  const symbolKey = symbols.join(',');
  const refresh = useCallback(async () => {
    if (!symbolKey) return;
    try {
      const token = await getAccessToken();
      const entries = await Promise.all(symbolKey.split(',').map(async s => [s, await getWheelQuote(s, token)] as const));
      setQuotes(Object.fromEntries(entries));
      const missing = entries.filter(([, px]) => px == null || !(px > 0)).map(([s]) => s);
      setQuoteError(missing.length ? `Tastytrade returned no price for ${missing.join(' and ')}. Reload, or sign in again from the Portfolio page.` : '');
    } catch { setQuoteError('Could not get live prices. Sign in to Tastytrade from the Portfolio page and refresh.'); }
  }, [symbolKey]);
  useEffect(() => { void refresh(); }, [refresh]);

  // ROTATION-0002: your own holdings, so nothing has to be typed in.
  useEffect(() => {
    (async () => {
      try {
        const token = await getAccessToken();
        const raw = await getBrokerPositionsRaw(token);
        if (raw == null) throw new Error('no positions');
        setRawPositions(raw); setPositionsError('');
      } catch { setPositionsError('Could not read your positions. Sign in to Tastytrade from the Portfolio page, then refresh.'); }
    })();
  }, []);
  const held = useMemo(() => (rawPositions ? heldBySymbol(rawPositions) : null), [rawPositions]);
  const coveredMap = useMemo(() => (rawPositions ? coveredSharesBySymbol(rawPositions) : {}), [rawPositions]);
  const candidates = useMemo(() => (rawPositions ? findRotationCandidates(rawPositions, rotations) : []), [rawPositions, rotations]);
  const trackCandidate = (c: RotationCandidate) => { if (c.avgCost) void persist([...rotations, createRotation(rotationInputFromCandidate(c))]); };

  // Prices for held candidates too, so each one can show what the rule says today.
  const candidateSymbols = useMemo(() => Array.from(new Set(candidates.flatMap(c => [c.base, c.leveraged]))).filter(s => !symbols.includes(s)).sort(), [candidates, symbols]);
  const candKey = candidateSymbols.join(',');
  const [candQuotes, setCandQuotes] = useState<Record<string, number | null>>({});
  // ROTATION-0004a: daily bars per symbol for the trend, RSI, volatility and decay. Undefined = not asked yet, null = could not be read.
  const [bars, setBars] = useState<Record<string, Bar[] | null>>({});
  const barSymbols = useMemo(() => Array.from(new Set([...symbols, ...candidates.slice(0, 8).flatMap(c => [c.base, c.leveraged])])).sort(), [symbols, candidates]);
  const barKey = barSymbols.join(',');
  useEffect(() => {
    const missing = barKey ? barKey.split(',').filter(s => !(s in bars)) : [];
    if (missing.length === 0) return;
    let cancelled = false;
    (async () => {
      for (const s of missing) {
        const b = await fetchRotationBars(s);
        if (cancelled) return;
        setBars(prev => ({ ...prev, [s]: b }));
      }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [barKey]);
  const contextFor = useCallback((r: Rotation): RotationContext | null => (r.base in bars ? buildRotationContext(r, bars[r.base], bars[r.leveraged] ?? null) : null), [bars]);
  useEffect(() => {
    if (!candKey) return;
    (async () => {
      try {
        const token = await getAccessToken();
        const entries = await Promise.all(candKey.split(',').map(async s => [s, await getWheelQuote(s, token)] as const));
        setCandQuotes(Object.fromEntries(entries));
      } catch { /* prices stay blank; the row still lists the holding */ }
    })();
  }, [candKey]);

  const judgeCandidate = (c: RotationCandidate) => {
    const px = { ...quotes, ...candQuotes };
    const trial = c.avgCost ? createRotation(rotationInputFromCandidate(c)) : null;
    const candCtx = trial && c.base in bars ? buildRotationContext(trial, bars[c.base], bars[c.leveraged] ?? null) : null;
    // A 1x holding is only judged once its trend and volatility have loaded; a leveraged holding can always be told to take profit.
    const checking = !!trial && c.leg === 'base' && !(c.base in bars);
    const verdict = trial && !checking ? evaluateRotationVerdict(trial, { base: px[c.base] ?? null, leveraged: px[c.leveraged] ?? null }, candCtx) : null;
    return { trial, checking, verdict };
  };
  // ROTATION-0012: a holding with a known cost gets the same card as a tracked one (decision view included) the moment its trend has loaded;
  // only holdings the page cannot judge yet (no cost from the broker, or still loading) stay in the short "found" list.
  const judged = candidates.map(c => ({ c, ...judgeCandidate(c) }));
  const previewCards = judged.filter(j => j.trial && !j.checking && j.verdict);
  const pending = judged.filter(j => !(j.trial && !j.checking && j.verdict));
  // ROTATION-0004d: stops that fire together are one signal (the whole market under its 200-day line), not separate decisions.
  const stopNames = [
    // a position with a covered call open is paused, not a stop to act on
    ...rotations.filter(r => (coveredMap[currentSymbol(r)] ?? 0) === 0 && evaluateRotationVerdict(r, { base: quotes[r.base] ?? null, leveraged: quotes[r.leveraged] ?? null }, contextFor(r)).stop).map(r => r.leveraged),
    ...candidates.filter(c => c.leg === 'leveraged' && c.coveredShares === 0 && judgeCandidate(c).verdict?.stop).map(c => c.heldSymbol),
  ];

  return (
    <div className="min-h-screen bg-[#0b1020] text-white">
      <AppHeader active="rotation" />
      <main className="mx-auto max-w-5xl space-y-4 p-6">
        <div>
          <h1 className="text-xl font-bold">Leverage Rotation</h1>
          <p className="mt-1 text-sm text-white/70">Keep your base amount in. Own the leveraged fund (2x or 3x) on the way up; after a rally, rotate into the 1x fund and take everything above the base out as cash. After a dip, rotate back into the leveraged fund. This page tells you when the rule says to rotate. When you switch orders on below, it can send the sell and the buy to your broker, one step at a time, only when you confirm each one. Otherwise it only records what you did.</p>
          <label className="mt-2 flex items-start gap-2 text-xs text-white/70"><input type="checkbox" aria-label="Allow orders" className="mt-0.5" checked={ordersEnabled} onChange={e => setOrdersEnabled(e.target.checked)} /><span>Allow this page to send orders to my broker (this browser only; off by default; LIVE mode and market hours only). Try a tiny rotation first, for example 1 share.</span></label>
        </div>
        {positionsError && <p role="alert" className="text-xs text-amber-400">{positionsError}</p>}
        {stopNames.length >= 2 && <p role="status" data-testid="rotation-stops-together" className="rounded border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-200">{stopNames.length} of your leveraged holdings ({stopNames.join(', ')}) have a stop today. These are mostly one signal: the market is trading under its long-term trend. Rotating all of them is one bet on direction, not {stopNames.length} separate decisions, so decide on the group, and size each move to what you can live with if the market bounces.</p>}
        {pending.length > 0 && (
          <section className="rounded-xl border border-emerald-500/30 bg-white/5 p-4" data-testid="rotation-candidates">
            <h2 className="mb-1 text-sm font-bold tracking-wide text-white">HOLDINGS THE PAGE CANNOT JUDGE YET</h2>
            <p className="mb-2 text-xs text-white/50">Holdings that can run a rotation. Tracking keeps what each position cost you in play and treats everything above it as cash. You can change the amount and rules after.</p>
            <ul className="space-y-2">
              {pending.map(({ c, trial, checking, verdict }) => {
                return (
                  <li key={c.key} className="flex flex-wrap items-center justify-between gap-2 rounded border border-white/10 p-2 text-sm">
                    <div>
                      <div className="font-semibold text-white">{c.shares.toLocaleString('en-US')} {c.heldSymbol}{c.avgCost ? ` @ ${c.avgCost.toFixed(2)}` : ''} <span className="text-xs font-normal text-white/50">({c.leg === 'leveraged' ? `${multipleOf(c.heldSymbol)} fund, 1x is ${c.base}` : `1x, ${multipleOf(c.leveraged)} partner ${c.leveraged}`})</span></div>
                      <div className="text-xs text-white/70">{!trial ? 'Cost basis unavailable from the broker. Add it by hand below.' : checking ? 'Checking trend and volatility…' : verdict ? (verdict.kind === 'ROTATE_NOW' && c.coveredShares > 0 ? `PAUSED: covered call open on ${c.heldSymbol}; rotation resumes when it is closed` : `${VERDICT_LABEL[verdict.kind]}: ${verdict.headline}`) : ''}</div>
                      {c.coveredShares > 0 && <div className="text-xs text-amber-300">{c.coveredShares.toLocaleString('en-US')} of these shares are covered by short calls. Rotating them would leave those calls uncovered.</div>}
                    </div>
                    <button onClick={() => trackCandidate(c)} disabled={!c.avgCost} className="rounded bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-40">Track this</button>
                  </li>
                );
              })}
            </ul>
          </section>
        )}
        {rawPositions && candidates.length === 0 && rotations.length === 0 && <p className="text-sm text-white/50">None of your current holdings is a leveraged fund or has a leveraged partner in the reference list.</p>}
        <details className="rounded-xl border border-white/10">
          <summary className="cursor-pointer px-4 py-2 text-xs text-white/60">Add one by hand</summary>
          <NewRotation onAdd={r => void persist([...rotations, r])} />
        </details>
        {saveError && <p role="alert" className="text-xs text-red-400">{saveError}</p>}
        {quoteError && <p role="alert" className="text-xs text-amber-400">{quoteError}</p>}
        {rotations.map(rot => (
          <RotationCard key={rot.id} rot={rot} prices={{ base: quotes[rot.base] ?? null, leveraged: quotes[rot.leveraged] ?? null }} held={held} ctx={contextFor(rot)} ordersEnabled={ordersEnabled} covered={coveredMap[currentSymbol(rot)] ?? 0}
            onChange={(next, added) => void persist([...rotations.map(r => (r.id === rot.id ? next : r)), ...(added ? [added] : [])])}
            onDelete={() => void persist(rotations.filter(r => r.id !== rot.id))} />
        ))}
        {previewCards.map(({ c, trial, verdict }) => (
          <RotationCard key={c.key} rot={trial!} prices={{ base: ({ ...quotes, ...candQuotes })[c.base] ?? null, leveraged: ({ ...quotes, ...candQuotes })[c.leveraged] ?? null }} held={null} ctx={c.base in bars ? buildRotationContext(trial!, bars[c.base], bars[c.leveraged] ?? null) : null} ordersEnabled={false}
            onChange={() => {}} onDelete={() => {}} preview={{ onTrack: () => trackCandidate(c), coveredShares: verdict && verdict.kind === 'ROTATE_NOW' ? c.coveredShares : 0 }} />
        ))}
        <p className="text-xs text-white/40">Leveraged funds aim for a multiple of one day&apos;s move. Over longer periods they can lose value even when the underlying goes nowhere, and a fall can be deeper than the multiple suggests. Check the fund&apos;s current leverage, your broker&apos;s availability and the spread before trading.</p>
      </main>
    </div>
  );
}
