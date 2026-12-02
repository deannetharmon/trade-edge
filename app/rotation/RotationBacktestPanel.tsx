'use client';
// app/rotation/RotationBacktestPanel.tsx
//
// ROTATION-0007 -- "Backtest this pair": replay the rotation rules over ten years of the pair's real prices. Loaded only when asked.
// A backtest shows what the rules would have done in the past. It is not a forecast and not advice.

import { useState } from 'react';
import { completedDailyCloses } from '@/lib/indicators/completedBars';
import { fetchRotationBars } from '@/lib/rotation/rotationBars';
import { ROTATION_GUARDRAIL_DEFAULTS, type Rotation } from '@/lib/rotation/rotationEngine';
import { GRID_BUFFERS, GRID_CONFIRMS, START_CAPITAL, alignPair, runBacktest, type Backtest, type StrategyParams } from '@/lib/rotation/rotationBacktest';
import type { Bar } from '@/lib/rotation/rotationSignals';

const YEARS = 10;
const money = (n: number) => `$${Math.round(n).toLocaleString('en-US')}`;
const pct = (n: number, d = 0) => `${n >= 0 ? '+' : ''}${n.toFixed(d)}%`;

export function paramsFor(rot: Rotation): StrategyParams {
  return {
    bufferPct: rot.stopBufferPct ?? ROTATION_GUARDRAIL_DEFAULTS.stopBufferPct, confirmCloses: rot.confirmCloses ?? ROTATION_GUARDRAIL_DEFAULTS.confirmCloses,
    stopFloorPct: rot.stopFloorPct ?? ROTATION_GUARDRAIL_DEFAULTS.stopFloorPct, rallyPct: rot.rallyPct, dipPct: rot.dipPct,
    maxRelevers: rot.maxRelevers ?? ROTATION_GUARDRAIL_DEFAULTS.maxRelevers, trendStop: rot.trendStop ?? ROTATION_GUARDRAIL_DEFAULTS.trendStop, costPct: 0.05,
  };
}

/** ROTATION-0016: plain names for the three runs that matter; the other two are kept in a collapsed "other variations" section. */
function mainNames(bt: Backtest): Array<{ key: string; label: string; note: string }> {
  return [
    { key: `Hold ${bt.leveraged}`, label: `Never sell (hold ${bt.leveraged})`, note: `buy ${bt.leveraged} on day one and never sell` },
    { key: `Hold ${bt.base}`, label: `Just own ${bt.base}`, note: `own ${bt.base} instead, no leverage` },
    { key: 'TradeEdge rule', label: 'Your rules', note: 'the rally, dip, trend-stop, floor and return rules you have set, replayed day by day' },
  ];
}

function BacktestBody({ bt }: { bt: Backtest }) {
  const th = 'py-0.5 text-right font-normal';
  const main = mainNames(bt);
  const mainRuns = main.map(m => ({ ...m, run: bt.runs.find(r => r.name === m.key), s: bt.stats[m.key] })).filter(m => m.run && m.s);
  const mainKeys = mainRuns.map(m => m.key);
  const shown = bt.slices.filter(sl => mainKeys.some(k => sl.stats[k] != null));
  const hidden = bt.slices.filter(sl => !shown.includes(sl));
  const more = bt.runs.filter(r => r.name === 'Trend switch' || r.name === 'Rule without return');
  const moreNote: Record<string, string> = { 'Trend switch': `leave ${bt.leveraged} when the stop fires and come back on the same signal, with no cash-outs or floor`, 'Rule without return': `your rules, but never coming back to ${bt.leveraged} after leaving` };
  return (
    <div className="space-y-3" data-testid="rotation-backtest">
      <p>What would have happened if you had followed each plan since {bt.from} ({bt.years} years of real prices for {bt.base} and {bt.leveraged}). Each plan starts with {money(START_CAPITAL)}. A signal at one close is traded at the next close, with a 0.05% cost per trade. {bt.leveraged}&apos;s own prices are used, so its real decay is included.</p>
      <table className="w-full text-left">
        <thead className="text-white/40"><tr><th className="py-0.5 font-normal">Plan</th><th className={th}>Ended with</th><th className={th}>Per year</th><th className={th}>Worst drop*</th><th className={th}>Switches</th><th className={th}>Time in {bt.leveraged}</th></tr></thead>
        <tbody>{mainRuns.map(m => (
          <tr key={m.key} className={`border-t border-white/5 align-top ${m.key === 'TradeEdge rule' ? 'text-white' : ''}`}><td className="py-0.5"><div className="font-semibold">{m.label}</div><div className="text-white/40">{m.note}</div></td><td className="text-right">{money(m.s!.finalValue)}</td><td className="text-right">{pct(m.s!.cagrPct, 1)}</td><td className="text-right">{pct(m.s!.maxDrawdownPct)}</td><td className="text-right">{m.run!.rotations}</td><td className="text-right">{Math.round((m.run!.daysInLeveraged / m.run!.totalDays) * 100)}%</td></tr>))}</tbody>
      </table>
      <p className="text-white/40">*Worst drop: the biggest fall from a high point to a later low.</p>

      <ul className="list-disc space-y-1 pl-5 text-white/90" data-testid="rotation-backtest-read">{bt.read.map(l => <li key={l}>{l}</li>)}</ul>

      {shown.length > 0 && (
        <details>
          <summary className="cursor-pointer font-semibold text-white/90">Hard stretches and recent years</summary>
          <table className="mt-1 w-full text-left">
            <thead className="text-white/40"><tr><th className="py-0.5 font-normal">Period</th>{mainRuns.map(m => <th key={m.key} className={th}>{m.label}</th>)}</tr></thead>
            <tbody>{shown.map(sl => <tr key={sl.label} className="border-t border-white/5"><td className="py-0.5">{sl.label}</td>{mainRuns.map(m => { const s = sl.stats[m.key]; return <td key={m.key} className="text-right">{s ? `${pct(s.totalReturnPct)} (worst ${pct(s.maxDrawdownPct)})` : '—'}</td>; })}</tr>)}</tbody>
          </table>
          {hidden.length > 0 && <p className="mt-1 text-white/50">No data for {hidden.map(h => h.label).join(', ')}: {bt.leveraged} did not trade then.</p>}
        </details>
      )}

      <details data-testid="rotation-backtest-grid">
        <summary className="cursor-pointer font-semibold text-white/90">Does it depend on the exact settings? (Your rules, final value)</summary>
        <p className="mt-1 text-white/50">Each cell reruns your rules with a different buffer under the 200-day average and number of closes in a row. If the numbers move a lot between neighbors, no single result here is solid.</p>
        <table className="mt-1 w-full text-left">
          <thead className="text-white/40"><tr><th className="py-0.5 font-normal">Buffer under the 200-day</th>{GRID_CONFIRMS.map(c => <th key={c} className={th}>{c} close{c === 1 ? '' : 's'} in a row</th>)}</tr></thead>
          <tbody>{GRID_BUFFERS.map(b => <tr key={b} className="border-t border-white/5"><td className="py-0.5">{b}%</td>{GRID_CONFIRMS.map(c => { const g = bt.grid.find(x => x.bufferPct === b && x.confirmCloses === c); const cur = b === bt.params.bufferPct && c === bt.params.confirmCloses; return <td key={c} className={`text-right ${cur ? 'font-bold text-white' : ''}`}>{g ? `${money(g.stats.finalValue)} (worst ${pct(g.stats.maxDrawdownPct)})` : '—'}{cur ? ' ◄ yours' : ''}</td>; })}</tr>)}</tbody>
          </table>
      </details>

      {more.length > 0 && (
        <details data-testid="rotation-backtest-more">
          <summary className="cursor-pointer font-semibold text-white/90">Other variations</summary>
          <p className="mt-1 text-white/50">Simpler versions, only to show what each part of your rules adds.</p>
          <table className="mt-1 w-full text-left">
            <thead className="text-white/40"><tr><th className="py-0.5 font-normal">Plan</th><th className={th}>Ended with</th><th className={th}>Worst drop</th><th className={th}>Switches</th></tr></thead>
            <tbody>{more.map(r => { const s = bt.stats[r.name]; return s ? <tr key={r.name} className="border-t border-white/5 align-top"><td className="py-0.5"><div className="font-semibold">{r.name}</div><div className="text-white/40">{moreNote[r.name]}</div></td><td className="text-right">{money(s.finalValue)}</td><td className="text-right">{pct(s.maxDrawdownPct)}</td><td className="text-right">{r.rotations}</td></tr> : null; })}</tbody>
          </table>
          <ul className="mt-1 list-disc space-y-1 pl-5 text-white/80">{bt.readMore.map(l => <li key={l}>{l}</li>)}</ul>
        </details>
      )}
      <p className="text-white/40">Not a forecast and not advice. Cash taken out sits idle and counts in the total. Taxes and dividends are not included. This history has only a few market regimes, and a rule that helped in it can hurt in another.</p>
    </div>
  );
}

export function RotationBacktestSection({ rot, fetchBars = fetchRotationBars }: {
  rot: Rotation; fetchBars?: (symbol: string, fetchImpl?: typeof fetch, years?: number) => Promise<Bar[] | null>;
}) {
  const [state, setState] = useState<{ status: 'idle' | 'loading' | 'ready' | 'error'; bt?: Backtest; message?: string }>({ status: 'idle' });
  const load = async () => {
    setState({ status: 'loading' });
    const [b, l] = await Promise.all([fetchBars(rot.base, undefined, YEARS), fetchBars(rot.leveraged, undefined, YEARS)]);
    if (!b || !l) { setState({ status: 'error', message: `Could not load ${YEARS} years of history for ${!b ? rot.base : rot.leveraged}. Try again in a moment.` }); return; }
    // Drop a still-forming last bar so the replay only uses finished sessions.
    const bn = completedDailyCloses(b)?.length ?? b.length; const ln = completedDailyCloses(l)?.length ?? l.length;
    const pair = alignPair(b.slice(0, bn), l.slice(0, ln));
    if (!pair) { setState({ status: 'error', message: `${rot.base} and ${rot.leveraged} share too little history to test (they need more than a year in common).` }); return; }
    const bt = runBacktest(rot.base, rot.leveraged, pair, paramsFor(rot));
    if (!bt) { setState({ status: 'error', message: 'Not enough history for a 200-day average to start from.' }); return; }
    setState({ status: 'ready', bt });
  };
  return (
    <div className="mt-3 rounded border border-white/10 bg-black/20 p-3 text-xs text-white/70" data-testid="rotation-backtest-section">
      {state.status === 'ready' && state.bt ? <BacktestBody bt={state.bt} /> : (
        <div className="flex flex-wrap items-center gap-2">
          <button onClick={load} disabled={state.status === 'loading'} className="rounded border border-white/20 px-2 py-1 text-white/80 hover:text-white disabled:opacity-40">{state.status === 'loading' ? 'Replaying ten years…' : `Backtest ${rot.leveraged} / ${rot.base}`}</button>
          <span className="text-white/50">Replays your rules on the real prices of both funds, next to never selling and just owning the 1x fund. Past results, not a forecast.</span>
        </div>
      )}
      {state.status === 'error' && <p role="alert" className="mt-2 text-red-400">{state.message}</p>}
    </div>
  );
}
