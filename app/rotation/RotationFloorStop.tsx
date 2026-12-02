'use client';
// ROTATION-0005c -- the hard floor as a standing order at the broker. Every step is the trader's: preview (broker test order), confirm, send.
// Saved in this browser BEFORE the broker is called, so a reload can never place it twice. Status checks only read.

import { useEffect, useRef, useState } from 'react';
import { usePortfolioMode } from '@/components/portfolio-mode/PortfolioModeProvider';
import { assertLiveContextReady } from '@/lib/portfolio-mode/guardrails';
import { realRotationBroker, type DryRunResult, type RotationBrokerDeps } from '@/lib/rotation/rotationBroker';
import type { Rotation } from '@/lib/rotation/rotationEngine';
import { buildFloorStopOrder, loadFloorStop, planFloorStop, saveFloorStop, stopMismatch, ROTATION_STOP_LIMIT_BELOW_PCT, type FloorStopPlan, type StoredFloorStop } from '@/lib/rotation/rotationStop';

const px = (n: number) => `$${n.toFixed(2)}`;
const money = (n: number) => `$${Math.round(n).toLocaleString('en-US')}`;
const POLL_MS = 30000;

export function RotationFloorStop({ rot, price, ordersEnabled, deps = realRotationBroker, now = Date.now, pollMs = POLL_MS, wait = (ms: number) => new Promise<void>(r => setTimeout(r, ms)) }: {
  rot: Rotation; price: number | null; ordersEnabled: boolean; deps?: RotationBrokerDeps; now?: () => number; pollMs?: number; wait?: (ms: number) => Promise<void>;
}) {
  const mode = usePortfolioMode();
  const [stored, setStored] = useState<StoredFloorStop | null>(null);
  const [plan, setPlan] = useState<FloorStopPlan | null>(null);
  const [dry, setDry] = useState<DryRunResult | null>(null);
  const [ok, setOk] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');
  const [triggered, setTriggered] = useState(false);
  const [interrupted, setInterrupted] = useState('');

  useEffect(() => {
    const s = loadFloorStop(rot.id);
    if (s?.stage === 'sending') { setInterrupted('The page closed while the floor stop was being sent. Check your broker for a working order before placing another.'); saveFloorStop(rot.id, null); return; }
    setStored(s);
  }, [rot.id]);

  const save = (s: StoredFloorStop | null) => { setStored(s); saveFloorStop(rot.id, s); };
  const run = async (fn: () => Promise<void>) => { setBusy(true); setError(''); setMsg(''); try { await fn(); } catch (e: any) { setError(e?.message ?? 'Something went wrong. Nothing further was sent.'); } finally { setBusy(false); } };
  const gate = (): string | null => {
    if (!ordersEnabled) return 'Orders are switched off. Turn them on with the checkbox at the top of this page.';
    try { assertLiveContextReady(mode.status, mode.mode, 'place a floor stop'); } catch { return 'Orders can only be sent in LIVE mode.'; }
    return null;
  };

  const preview = () => run(async () => {
    const blocked = gate(); if (blocked) { setError(blocked); return; }
    const sellable = await deps.sellableShares(rot.leveraged);
    const live = (await deps.quote(rot.leveraged)) ?? price;
    const planned = planFloorStop(rot, live, sellable);
    if (!planned.ok) { setError(planned.reason); return; }
    const built = buildFloorStopOrder(planned.plan.symbol, planned.plan.quantity, planned.plan.trigger, planned.plan.limit);
    if (!built.ok) { setError(built.reason); return; }
    setDry(await deps.dryRun(built.order)); setOk(false); setPlan(planned.plan);
  });

  const send = () => run(async () => {
    if (!plan) return;
    const blocked = gate(); if (blocked) { setError(blocked); return; }
    if (!ok) { setError('Tick the box to confirm you understand how the stop can differ from your rule.'); return; }
    const built = buildFloorStopOrder(plan.symbol, plan.quantity, plan.trigger, plan.limit);
    if (!built.ok) { setError(built.reason); return; }
    const base = { symbol: plan.symbol, quantity: plan.quantity, trigger: plan.trigger, limit: plan.limit, placedAt: now() };
    save({ ...base, stage: 'sending' }); // saved first: a reload now cannot place a second stop
    try {
      const { orderId } = await deps.submit(built.order);
      save({ ...base, stage: 'working', orderId }); setPlan(null); setDry(null);
      setMsg('Floor stop placed. It stays working until it triggers or you cancel it.');
    } catch (e) { save(null); throw e; }
  });

  const check = () => run(async () => {
    const s = stored; if (!s?.orderId) return;
    const st = await deps.orderStatus(s.orderId);
    if (st.state === 'filled' && st.avgFillPrice) { save({ ...s, stage: 'filled', fill: { qty: st.filledQuantity, avg: st.avgFillPrice } }); setTriggered(false); return; }
    if (st.state === 'cancelled' || st.state === 'rejected') {
      save(null); setTriggered(false);
      setMsg(`The floor stop ended as ${st.rawStatus || 'cancelled'}${st.filledQuantity ? ` with ${st.filledQuantity} shares filled. Check your broker` : '. Your position is no longer protected'}.`);
      return;
    }
    if (st.state === 'working') {
      const waiting = st.rawStatus.toLowerCase() === 'contingent';
      setTriggered(!waiting);
      setMsg(waiting ? `Working: waiting for ${rot.leveraged} to trade at ${px(s.trigger)}.` : `The stop has TRIGGERED and is working as a sell limit at ${px(s.limit)} (${st.rawStatus}${st.filledQuantity ? `, ${st.filledQuantity} of ${s.quantity} filled` : ''}). It has not filled. Check your broker now.`);
      return;
    }
    setMsg(`The broker reports "${st.rawStatus || 'unknown'}". Check your broker.`);
  });

  const cancel = () => run(async () => {
    const s = stored; if (!s?.orderId) return;
    await deps.cancel(s.orderId);
    const st = await deps.orderStatus(s.orderId);
    if (st.state === 'cancelled') { save(null); setMsg('Floor stop cancelled. Your position is no longer protected by it.'); }
    else setMsg('Cancel requested. Press "Check status" in a moment to see where it ended.');
  });

  // Read-only look every 30 seconds while a stop is working and this page is open, so a trigger shows without pressing anything.
  const latest = useRef(check); latest.current = check;
  useEffect(() => {
    if (stored?.stage !== 'working' || !stored.orderId) return;
    let stop = false;
    (async () => { while (!stop) { await wait(pollMs); if (stop) return; try { await latest.current(); } catch { /* retried next time */ } } })();
    return () => { stop = true; };
  }, [stored?.stage, stored?.orderId, pollMs, wait]);
  useEffect(() => { if (stored?.stage === 'working' && stored.orderId) void latest.current(); /* once on load */ // eslint-disable-line react-hooks/exhaustive-deps
  }, [stored?.orderId]);

  if (rot.leg !== 'leveraged' && !stored) return null;
  const mismatch = stored && stored.stage !== 'filled' ? stopMismatch(rot, stored) : null;
  const btn = 'rounded border border-white/20 px-2 py-1 text-xs text-white/80 hover:text-white disabled:opacity-40';
  const go = 'rounded bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-40';

  return (
    <div className="mt-3 rounded border border-white/10 bg-black/20 p-3 text-xs text-white/70" data-testid="rotation-floor-stop">
      <div className="font-semibold text-white/90">Floor stop at your broker</div>
      {interrupted && <p role="alert" className="mt-1 rounded border border-amber-500/40 bg-amber-500/10 p-2 text-amber-200">{interrupted}</p>}
      {!stored && !plan && (
        <div className="mt-1 flex flex-wrap items-center gap-2">
          <button onClick={preview} disabled={busy} className={btn}>{busy ? 'Preparing…' : 'Preview a floor stop'}</button>
          <span className="text-white/50">Not placed. Nothing is protecting this position between your checks.</span>
        </div>
      )}
      {!stored && plan && (
        <div className="mt-2 space-y-2" data-testid="rotation-stop-preview">
          <p>Sell <b>{plan.quantity.toLocaleString('en-US')} {plan.symbol}</b> if it trades at <b>{px(plan.trigger)}</b> ({plan.distancePct}% under {px(plan.refPrice)} now), as a limit at {px(plan.limit)} ({ROTATION_STOP_LIMIT_BELOW_PCT}% under the trigger). Good until you cancel it. About {money(plan.valueAtTrigger)} at the trigger.</p>
          <ul className="list-disc space-y-1 pl-4 text-amber-200/90">
            <li>The broker watches every trade during the day. Your rule watches closing prices. A quick dip through the floor that recovers by the close will sell you here, and your rule would not have.</li>
            <li>It can fail to fill. If the price gaps below {px(plan.limit)}, the sell limit just sits there and you stay in the fund. The app tells you when a stop has triggered but not filled.</li>
            <li>It covers the hard floor only. The 200-day trend stop is still yours to act on.</li>
            <li>These shares are reserved. To sell them here you must cancel the stop first. Brokers can also cancel it after a split.</li>
          </ul>
          {dry && <p role="status" className={dry.ok ? 'text-emerald-300' : 'text-red-400'}>{dry.message}{dry.warnings.length > 0 && ` Broker warnings: ${dry.warnings.join('; ')}`}</p>}
          <label className="flex items-center gap-1 text-amber-200"><input type="checkbox" aria-label="I understand how the stop can differ" checked={ok} onChange={e => setOk(e.target.checked)} /> I understand how this stop can differ from my rule</label>
          <div className="flex gap-2"><button onClick={send} disabled={busy || !dry?.ok || !ok} className={go}>{busy ? 'Sending…' : 'Place the floor stop'}</button><button onClick={() => { setPlan(null); setDry(null); }} className={btn}>Cancel</button></div>
        </div>
      )}
      {stored?.stage === 'working' && (
        <div className="mt-1 space-y-2">
          <p>Working: sells {stored.quantity.toLocaleString('en-US')} {stored.symbol} at {px(stored.trigger)} (limit {px(stored.limit)}). Order id {stored.orderId}.</p>
          {triggered && <p role="alert" className="rounded border border-red-500/50 bg-red-500/10 p-2 text-red-300">The stop has triggered but has not filled. Check your broker now.</p>}
          {mismatch && <p role="alert" className="rounded border border-amber-500/40 bg-amber-500/10 p-2 text-amber-200">{mismatch} Cancel it and place a new one.</p>}
          <div className="flex gap-2"><button onClick={check} disabled={busy} className={btn}>Check status</button><button onClick={cancel} disabled={busy} className={btn}>Cancel the stop</button></div>
        </div>
      )}
      {stored?.stage === 'filled' && stored.fill && (
        <div className="mt-1 space-y-2">
          <p role="alert" className="rounded border border-amber-500/40 bg-amber-500/10 p-2 text-amber-200">Your floor stop sold {stored.fill.qty.toLocaleString('en-US')} {stored.symbol} at {px(stored.fill.avg)}. The money is in cash. Buy the 1x fund at your broker if you want to stay in, then record it with &ldquo;I rotated&rdquo; using these fills.</p>
          <button onClick={() => save(null)} className={btn}>Dismiss</button>
        </div>
      )}
      {msg && <p role="status" className="mt-1 text-white/70">{msg}</p>}
      {error && <p role="alert" className="mt-1 text-red-400">{error}</p>}
    </div>
  );
}
