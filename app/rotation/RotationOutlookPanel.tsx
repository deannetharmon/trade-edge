'use client';
// app/rotation/RotationOutlookPanel.tsx
//
// ROTATION-0006 -- "The odds": volatility math and past episodes next to the hold-or-rotate choice. Loaded only when asked (ten years of
// daily history for the 1x fund). It informs the decision; it never changes the verdict, and it is math and history, not a forecast.

import { useState } from 'react';
import { completedDailyCloses } from '@/lib/indicators/completedBars';
import { fetchRotationBars } from '@/lib/rotation/rotationBars';
import { ROTATION_GUARDRAIL_DEFAULTS, nyDateOf, type Rotation } from '@/lib/rotation/rotationEngine';
import { buildHoldVsRotate } from '@/lib/rotation/rotationScenarios';
import { HORIZON_DAYS, buildOutlook, type DriftCase, type Outlook } from '@/lib/rotation/rotationOutlook';
import type { RotationVerdict } from '@/lib/rotation/rotationVerdict';
import type { Bar } from '@/lib/rotation/rotationSignals';

const YEARS = 10;
const HORIZON_LABEL: Record<number, string> = { 21: '1 month', 63: '3 months', 126: '6 months' };
const pct = (p: number) => (p < 0.005 ? '<1%' : p > 0.995 ? '>99%' : `${Math.round(p * 100)}%`);
const money = (n: number) => `$${Math.round(n).toLocaleString('en-US')}`;

function OutlookBody({ o }: { o: Outlook }) {
  const [drift, setDrift] = useState<DriftCase>('none');
  const [hi, setHi] = useState(2); // index into HORIZON_DAYS: 6 months
  const row = o.compare[drift][hi];
  const days = HORIZON_DAYS[hi];
  const a = o.analogs;
  const th = 'py-0.5 text-right font-normal';
  return (
    <div className="space-y-3" data-testid="rotation-outlook">
      <p>How likely is each outcome? These odds come from simulating thousands of possible price paths. They use how much {o.base} has been swinging lately (<b>{o.volPct}%</b> a year, last 60 trading days, as of {o.asOf}) and the last {o.years} years of daily closes. {o.leveraged} is modeled as a daily-reset {o.multiple}x fund. They show what is likely, not what will happen.</p>
      <fieldset className="flex flex-wrap gap-3">
        <legend className="sr-only">Assumption about the average drift</legend>
        <label className="flex items-center gap-1"><input type="radio" name={`drift-${o.leveraged}`} checked={drift === 'none'} onChange={() => setDrift('none')} /> Assume {o.base} goes nowhere on average</label>
        <label className="flex items-center gap-1"><input type="radio" name={`drift-${o.leveraged}`} checked={drift === 'history'} onChange={() => setDrift('history')} disabled={o.historyDriftPct == null} /> Assume {o.base} keeps its {o.years}-year pace ({o.historyDriftPct ?? '—'}% a year)</label>
      </fieldset>

      <div>
        <div className="font-semibold text-white/90">Chance {o.base} ends the period at or beyond a move</div>
        <table className="mt-1 w-full text-left">
          <thead className="text-white/40"><tr><th className="py-0.5 font-normal">Move</th>{HORIZON_DAYS.map(d => <th key={d} className={th}>{HORIZON_LABEL[d]}</th>)}</tr></thead>
          <tbody>{o.moves.map(m => <tr key={m.label} className="border-t border-white/5"><td className="py-0.5">{m.movePct < 0 ? 'down to ' : 'up to '}{m.label}</td>{m.byHorizon[drift].map((p, i) => <td key={i} className="text-right">{pct(p)}</td>)}</tr>)}</tbody>
        </table>
      </div>

      <div>
        <div className="flex flex-wrap items-center gap-2"><span className="font-semibold text-white/90">Hold {o.leveraged} or rotate to {o.base}, after</span>
          {HORIZON_DAYS.map((d, i) => <button key={d} onClick={() => setHi(i)} className={`rounded border px-2 py-0.5 ${i === hi ? 'border-emerald-500 text-white' : 'border-white/20 text-white/60'}`}>{HORIZON_LABEL[d]}</button>)}</div>
        <table className="mt-1 w-full text-left" data-testid="rotation-outlook-compare">
          <thead className="text-white/40"><tr><th className="py-0.5 font-normal">{HORIZON_LABEL[days]} from now</th><th className={th}>Hold {o.leveraged} (no floor)</th><th className={th}>Rotate to {o.base}</th></tr></thead>
          <tbody>
            {o.paid > o.value && <tr className="border-t border-white/5"><td className="py-0.5">Back at your {money(o.paid)} cost</td><td className="text-right">{pct(row.holdBackAtCost)}</td><td className="text-right">{pct(row.rotateBackAtCost)}</td></tr>}
            <tr className="border-t border-white/5"><td className="py-0.5">Worth less than today ({money(o.value)})</td><td className="text-right">{pct(1 - row.holdAbove)}</td><td className="text-right">{pct(1 - row.rotateAbove)}</td></tr>
            <tr className="border-t border-white/5"><td className="py-0.5">Lose another 25% or more</td><td className="text-right">{pct(row.holdDown25)}</td><td className="text-right">{pct(row.rotateDown25)}</td></tr>
            <tr className="border-t border-white/5"><td className="py-0.5">Typical outcome (the middle one)</td><td className="text-right">{money(row.holdMedian)}</td><td className="text-right">{money(row.rotateMedian)}</td></tr>
            <tr className="border-t border-white/5"><td className="py-0.5">Average outcome (pulled up by the big wins)</td><td className="text-right">{money(row.holdMean)}</td><td className="text-right">{money(row.rotateMean)}</td></tr>
          </tbody>
        </table>
        <p className="mt-1 text-white/50" data-testid="rotation-outlook-nofloor">This comparison does not count your stop floor. The table at the top of the card does, which is why the chance of holding can look lower there.</p>
        <p className="mt-1 text-white/50">The 3x fund has the bigger swings both ways: more chance of getting back to cost and more chance of a deep loss. Its typical outcome sits below its average because of decay.</p>
      </div>

      <div data-testid="rotation-outlook-history">
        <div className="font-semibold text-white/90">Past episodes like this one</div>
        {a.episodes === 0 ? <p>In the last {o.years} years {o.base} never had a stop signal like this one, so there is no history to compare.</p> : (
          <>
            <p>Since {a.firstDate}, the stop would have fired <b>{a.episodes}</b> time{a.episodes === 1 ? '' : 's'}{a.reversedWithin21Share != null ? `, and in ${Math.round(a.reversedWithin21Share * 100)}% of them ${o.base} was back above its 200-day average within a month` : ''}.</p>
            <table className="mt-1 w-full text-left">
              <thead className="text-white/40"><tr><th className="py-0.5 font-normal">Time after the stop</th><th className={th}>Past stops measured</th><th className={th}>{o.base} was higher</th><th className={th}>Middle move</th><th className={th}>Typical dip on the way</th><th className={th}>For comparison: any day</th></tr></thead>
              <tbody>{a.horizons.map(h => <tr key={h.days} className="border-t border-white/5"><td className="py-0.5">{HORIZON_LABEL[h.days]}</td><td className="text-right">{h.n}</td><td className="text-right">{h.shareUp == null ? '—' : pct(h.shareUp)}</td><td className="text-right">{h.medianReturnPct == null ? '—' : `${h.medianReturnPct > 0 ? '+' : ''}${h.medianReturnPct.toFixed(1)}%`}</td><td className="text-right">{h.medianWorstDipPct == null ? '—' : `${h.medianWorstDipPct.toFixed(1)}%`}</td><td className="text-right">{h.allDaysShareUp == null ? '—' : pct(h.allDaysShareUp)}</td></tr>)}</tbody>
            </table>
            {(a.horizons[1]?.n ?? 0) < 10 && <p className="mt-1 text-amber-200/90">Few episodes ({a.horizons[1]?.n ?? 0} with three months of data). Treat this as a hint, not a rule. Several of them also overlap in time, so they are not independent.</p>}
          </>
        )}
        <p className="mt-2 text-white/90" data-testid="rotation-outlook-read">{o.read}</p>
      </div>

      <div>
        <div className="font-semibold text-white/90">Key levels for {o.base} (context only)</div>
        <ul className="mt-1 grid grid-cols-2 gap-x-6 sm:grid-cols-3">{o.levels.map(l => <li key={l.label} className="flex justify-between border-t border-white/5 py-0.5"><span>{l.label}</span><span>${l.price.toFixed(2)} <span className="text-white/40">({l.distancePct > 0 ? '+' : ''}{l.distancePct}%)</span></span></li>)}</ul>
      </div>

      <p className="text-white/40">Math and history, not a forecast. Volatility is the last 60 trading days and can change fast. Fees and financing, which lower a leveraged fund&apos;s results a little more, are not included. RSI and the averages only choose which past episodes to compare. Fundamentals are not part of this view. Not advice.</p>
    </div>
  );
}

export function RotationOutlookSection({ rot, prices, verdict, fetchBars = fetchRotationBars, now = Date.now }: {
  rot: Rotation; prices: { base: number | null; leveraged: number | null }; verdict: RotationVerdict;
  fetchBars?: (symbol: string, fetchImpl?: typeof fetch, years?: number) => Promise<Bar[] | null>; now?: () => number;
}) {
  const sc = buildHoldVsRotate(rot, prices);
  const [state, setState] = useState<{ status: 'idle' | 'loading' | 'ready' | 'error'; outlook?: Outlook; message?: string }>({ status: 'idle' });
  if (!sc) return null;
  const load = async () => {
    setState({ status: 'loading' });
    const bars = await fetchBars(rot.base, undefined, YEARS);
    if (!bars) { setState({ status: 'error', message: `Could not load ${YEARS} years of ${rot.base} history. Try again in a moment.` }); return; }
    const closes = completedDailyCloses(bars, new Date(now()));
    if (!closes) { setState({ status: 'error', message: `Could not read finished daily closes for ${rot.base}.` }); return; }
    const dates = bars.slice(0, closes.length).map(b => nyDateOf(b.t * 1000));
    const outlook = buildOutlook({
      base: rot.base, leveraged: rot.leveraged, multiple: sc.multiple, value: sc.value, paid: sc.paid,
      bufferPct: rot.stopBufferPct ?? ROTATION_GUARDRAIL_DEFAULTS.stopBufferPct, confirmCloses: rot.confirmCloses ?? ROTATION_GUARDRAIL_DEFAULTS.confirmCloses, stop: verdict.stop,
    }, closes, dates, YEARS);
    if (!outlook) { setState({ status: 'error', message: `Not enough ${rot.base} history to work out the odds.` }); return; }
    setState({ status: 'ready', outlook });
  };
  return (
    <div className="mt-3 rounded border border-white/10 bg-black/20 p-3 text-xs text-white/70" data-testid="rotation-outlook-section">
      {state.status === 'ready' && state.outlook ? <OutlookBody o={state.outlook} /> : (
        <div className="flex flex-wrap items-center gap-2">
          <button onClick={load} disabled={state.status === 'loading'} className="rounded border border-white/20 px-2 py-1 text-white/80 hover:text-white disabled:opacity-40">{state.status === 'loading' ? 'Loading history…' : `Show the odds for ${rot.base}`}</button>
          <span className="text-white/50">Volatility math and what {rot.base} did after past stop signals. Math and history, not a forecast.</span>
        </div>
      )}
      {state.status === 'error' && <p role="alert" className="mt-2 text-red-400">{state.message}</p>}
    </div>
  );
}
