'use client';
// app/rotation/RotationOrderFlow.tsx
//
// ROTATION-0005a -- send the rotation's orders from the card, one confirmed step at a time:
//   preview (broker test, nothing sent) -> send the sell -> check it filled -> preview the buy sized from the real proceeds -> send the buy -> check it filled -> record.
// Nothing is sent by the page on its own. Each send is a button press, behind: orders switched on, LIVE mode, regular market hours,
// a price still within 1% of the preview, and (for a stop that locks in a big loss) the trader's explicit OK.
// Every step is saved in this browser BEFORE the broker is called, so a reload can never lead to sending the same order twice.
// ROTATION-0005b: a sent order is checked on its own every few seconds (read-only) so a fill shows without pressing anything; a working order can be
// cancelled and re-priced at the current price (only once the broker confirms it was cancelled with nothing filled); and half the leveraged shares
// can be sold into the 1x fund, which splits the tracked position in two.

import { useEffect, useRef, useState } from 'react';
import { usePortfolioMode } from '@/components/portfolio-mode/PortfolioModeProvider';
import { assertLiveContextReady } from '@/lib/portfolio-mode/guardrails';
import { applyRotation, splitRotationAfterTrim, type Rotation } from '@/lib/rotation/rotationEngine';
import { loadFloorStop } from '@/lib/rotation/rotationStop';
import type { RotationVerdict } from '@/lib/rotation/rotationVerdict';
import {
  buildRotationStockOrder, buyQuantityFromProceeds, isRegularMarketHours, limitThroughMarket, planRotationOrders, priceDrifted,
  type RotationOrderMode, type RotationOrderPlan,
} from '@/lib/rotation/rotationOrders';
import { realRotationBroker, type DryRunResult, type RotationBrokerDeps } from '@/lib/rotation/rotationBroker';

type Stage = 'idle' | 'preview' | 'sell-sending' | 'sell-sent' | 'buy-ready' | 'buy-sending' | 'buy-sent';
interface Flow {
  stage: Stage;
  plan?: RotationOrderPlan;
  sellOrderId?: string;
  sellFill?: { qty: number; avg: number };
  buy?: { quantity: number; limit: number };
  buyOrderId?: string;
}

const flowKey = (id: string) => `te-rotation-flow:${id}`;
const money = (n: number) => `$${Math.round(n).toLocaleString('en-US')}`;
const px = (n: number) => `$${n.toFixed(2)}`;
function load(id: string): Flow | null { try { const raw = window.localStorage.getItem(flowKey(id)); return raw ? (JSON.parse(raw) as Flow) : null; } catch { return null; } }
function save(id: string, flow: Flow | null) { try { if (flow && flow.stage !== 'idle') window.localStorage.setItem(flowKey(id), JSON.stringify(flow)); else window.localStorage.removeItem(flowKey(id)); } catch { /* the flow still runs; a reload just forgets it */ } }

const STEPS: Array<{ stages: Stage[]; label: string }> = [
  { stages: ['preview'], label: '1. Preview' },
  { stages: ['sell-sending', 'sell-sent'], label: '2. Sell' },
  { stages: ['buy-ready'], label: '3. Preview buy' },
  { stages: ['buy-sending', 'buy-sent'], label: '4. Buy' },
];

const POLL_MS = 5000;
const MAX_POLLS = 360; // about 30 minutes, then it stops checking by itself

export function RotationOrderFlow({ rot, verdict, prices, ordersEnabled, onRecorded, deps = realRotationBroker, now = Date.now, request, pollMs = POLL_MS, wait = (ms: number) => new Promise<void>(r => setTimeout(r, ms)) }: {
  rot: Rotation; verdict: RotationVerdict; prices: { base: number | null; leveraged: number | null };
  ordersEnabled: boolean; onRecorded: (next: Rotation, added?: Rotation) => void; deps?: RotationBrokerDeps; now?: () => number;
  /** A row's Preview button on the card: start this kind of sale when the nonce changes. */
  request?: { mode: RotationOrderMode; nonce: number }; pollMs?: number; wait?: (ms: number) => Promise<void>;
}) {
  const mode = usePortfolioMode();
  const [flow, setFlow] = useState<Flow>({ stage: 'idle' });
  const [dry, setDry] = useState<DryRunResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');
  const [okLoss, setOkLoss] = useState(false);
  const [interrupted, setInterrupted] = useState('');

  useEffect(() => {
    const saved = load(rot.id);
    if (!saved) return;
    // A reload during a send: the broker may or may not have the order. Never guess and never resend.
    if (saved.stage === 'sell-sending') { setInterrupted('The page closed while the sell order was being sent. Check your broker for a working or filled order before doing anything else.'); save(rot.id, null); return; }
    if (saved.stage === 'buy-sending') { setInterrupted('The page closed while the buy order was being sent. Check your broker for a working or filled order. Your sell already filled; the cash is in your account.'); save(rot.id, null); return; }
    setFlow(saved);
  }, [rot.id]);

  // Latest handlers for the watcher and the row buttons, so they never act on a stale flow.
  const latest = useRef({ checkSell: () => Promise.resolve(), checkBuy: () => Promise.resolve(), start: (_m: RotationOrderMode) => Promise.resolve() });
  const lastNonce = useRef<number | null>(null);
  useEffect(() => {
    if (!request || lastNonce.current === request.nonce) return;
    lastNonce.current = request.nonce;
    if (flow.stage === 'idle') void latest.current.start(request.mode);
  }, [request, flow.stage]);
  useEffect(() => {
    if (flow.stage !== 'sell-sent' && flow.stage !== 'buy-sent') return;
    let stop = false;
    const which = flow.stage;
    (async () => {
      for (let i = 0; i < MAX_POLLS && !stop; i++) {
        await wait(pollMs);
        if (stop) return;
        try { await (which === 'sell-sent' ? latest.current.checkSell() : latest.current.checkBuy()); } catch { /* a failed look is retried next time */ }
      }
    })();
    return () => { stop = true; };
  }, [flow.stage, pollMs, wait]);

  const update = (next: Flow) => { setFlow(next); save(rot.id, next); };
  const reset = (keepMessage = false) => { setFlow({ stage: 'idle' }); save(rot.id, null); setDry(null); setOkLoss(false); if (!keepMessage) { setMsg(''); setError(''); } };
  const run = async (fn: () => Promise<void>) => { setBusy(true); setError(''); setMsg(''); try { await fn(); } catch (e: any) { setError(e?.message ?? 'Something went wrong. Nothing further was sent.'); } finally { setBusy(false); } };

  const gate = (): string | null => {
    if (!ordersEnabled) return 'Orders are switched off. Turn them on with the checkbox at the top of this page.';
    try { assertLiveContextReady(mode.status, mode.mode, 'send a rotation order'); } catch { return 'Orders can only be sent in LIVE mode.'; }
    return null;
  };
  const hoursBlock = (): string | null => (isRegularMarketHours(now()) ? null : 'The market is closed. Orders can be sent from 9:30am to 4:00pm New York time, Monday to Friday.');

  const start = (mode: RotationOrderMode = 'all', fresh = false) => run(async () => {
    const blocked = gate(); if (blocked) { setError(blocked); return; }
    if (loadFloorStop(rot.id)) { setError('A floor stop is placed on these shares. Cancel it in the Floor stop panel first, so the shares are free to sell.'); return; }
    const sellSymbol = rot.leg === 'leveraged' ? rot.leveraged : rot.base;
    const sellable = await deps.sellableShares(sellSymbol);
    let use = prices;
    if (fresh) { const [b, l] = await Promise.all([deps.quote(rot.base), deps.quote(rot.leveraged)]); use = { base: b ?? prices.base, leveraged: l ?? prices.leveraged }; }
    const planned = planRotationOrders(rot, verdict, use, sellable, now(), mode);
    if (!planned.ok) { setError(planned.reason); return; }
    const sellOrder = buildRotationStockOrder('sell', planned.plan.sell.symbol, planned.plan.sell.quantity, planned.plan.sell.limit);
    if (!sellOrder.ok) { setError(sellOrder.reason); return; }
    setDry(await deps.dryRun(sellOrder.order));
    update({ stage: 'preview', plan: planned.plan });
  });

  const sendSell = () => run(async () => {
    const plan = flow.plan; if (!plan) return;
    const blocked = gate() ?? hoursBlock(); if (blocked) { setError(blocked); return; }
    if (plan.lossLock && !okLoss) { setError('Tick the box to confirm you understand this sells at a loss.'); return; }
    if (priceDrifted(plan.sell.refPrice, await deps.quote(plan.sell.symbol))) { setError(`${plan.sell.symbol} has moved more than 1% since the preview. Start again to see the new numbers.`); reset(true); return; }
    const built = buildRotationStockOrder('sell', plan.sell.symbol, plan.sell.quantity, plan.sell.limit);
    if (!built.ok) { setError(built.reason); return; }
    update({ ...flow, stage: 'sell-sending' }); // saved first: a reload now cannot lead to a second sell
    try {
      const { orderId } = await deps.submit(built.order);
      update({ ...flow, stage: 'sell-sent', sellOrderId: orderId });
    } catch (e) { update({ ...flow, stage: 'preview' }); throw e; }
  });

  const checkSell = () => run(async () => {
    const plan = flow.plan; const id = flow.sellOrderId; if (!plan || !id) return;
    const s = await deps.orderStatus(id);
    if (s.state === 'filled' && s.filledQuantity >= plan.sell.quantity && s.avgFillPrice) {
      update({ ...flow, stage: 'buy-ready', sellFill: { qty: s.filledQuantity, avg: s.avgFillPrice } });
      await prepareBuy({ ...flow, stage: 'buy-ready', sellFill: { qty: s.filledQuantity, avg: s.avgFillPrice } });
    } else if (s.state === 'rejected' || s.state === 'cancelled') {
      setError(`The sell order ended as ${s.rawStatus}${s.filledQuantity ? ` with ${s.filledQuantity} of ${plan.sell.quantity} shares filled` : ' with nothing filled'}. Check your broker. ${s.filledQuantity ? 'Finish the rotation there, then use "I rotated: record it".' : 'Nothing was sold.'}`);
      reset(true);
    } else setMsg(s.state === 'working' ? `The sell order is still working (${s.rawStatus}${s.filledQuantity ? `, ${s.filledQuantity} of ${plan.sell.quantity} filled` : ''}). Check again in a moment, or cancel it.` : `The broker reports "${s.rawStatus || 'unknown'}". Check your broker.`);
  });

  const prepareBuy = async (f: Flow) => {
    const plan = f.plan; const fill = f.sellFill; if (!plan || !fill) return;
    const live = await deps.quote(plan.buy.symbol);
    if (priceDrifted(plan.buy.refPrice, live)) { setError(`${plan.buy.symbol} has moved more than 1% since the preview. Your sale is done and the cash is in your account. Use "Stop here" and place the buy yourself, or start the buy step again.`); return; }
    const limit = limitThroughMarket('buy', live as number);
    const quantity = buyQuantityFromProceeds(fill.qty * fill.avg, plan.keepCash, limit);
    if (quantity <= 0) { setError(`The sale proceeds would not buy a ${plan.buy.symbol} share at ${px(limit)}.`); return; }
    const order = buildRotationStockOrder('buy', plan.buy.symbol, quantity, limit);
    if (!order.ok) { setError(order.reason); return; }
    setDry(await deps.dryRun(order.order));
    update({ ...f, stage: 'buy-ready', buy: { quantity, limit } });
  };

  const sendBuy = () => run(async () => {
    const plan = flow.plan; const buy = flow.buy; if (!plan || !buy) return;
    const blocked = gate() ?? hoursBlock(); if (blocked) { setError(blocked); return; }
    const built = buildRotationStockOrder('buy', plan.buy.symbol, buy.quantity, buy.limit);
    if (!built.ok) { setError(built.reason); return; }
    update({ ...flow, stage: 'buy-sending' });
    try {
      const { orderId } = await deps.submit(built.order);
      update({ ...flow, stage: 'buy-sent', buyOrderId: orderId });
    } catch (e) { update({ ...flow, stage: 'buy-ready' }); throw e; }
  });

  const checkBuy = () => run(async () => {
    const plan = flow.plan; const buy = flow.buy; const id = flow.buyOrderId; const sellFill = flow.sellFill; if (!plan || !buy || !id || !sellFill) return;
    const s = await deps.orderStatus(id);
    if (s.state === 'filled' && s.filledQuantity > 0 && s.avgFillPrice) {
      if (plan.mode === 'half') {
        const split = splitRotationAfterTrim(rot, { sellShares: sellFill.qty, soldPrice: sellFill.avg, boughtShares: s.filledQuantity, boughtPrice: s.avgFillPrice, now: new Date(now()) });
        if (!split) { setError('Both orders filled, but the split could not be recorded. Use "I rotated: record it" with your real fills.'); reset(true); return; }
        onRecorded(split.kept, split.added);
        reset();
        setMsg(`Both orders filled. You now track ${split.kept.shares.toLocaleString('en-US')} ${rot.leveraged} and ${split.added.shares.toLocaleString('en-US')} ${rot.base} as two positions, from the real fill prices.`);
        return;
      }
      onRecorded(applyRotation(rot, { soldPrice: sellFill.avg, boughtPrice: s.avgFillPrice, boughtShares: s.filledQuantity }));
      reset();
      setMsg('Both orders filled. The rotation is recorded from the real fill prices.');
    } else if (s.state === 'rejected' || s.state === 'cancelled') {
      setError(`The buy order ended as ${s.rawStatus}${s.filledQuantity ? ` with ${s.filledQuantity} of ${buy.quantity} shares filled` : ' with nothing filled'}. Your sale is done and the cash is in your account. Check your broker, then use "I rotated: record it".`);
      reset(true);
    } else setMsg(s.state === 'working' ? `The buy order is still working (${s.rawStatus}${s.filledQuantity ? `, ${s.filledQuantity} of ${buy.quantity} filled` : ''}). Check again in a moment, or cancel it.` : `The broker reports "${s.rawStatus || 'unknown'}". Check your broker.`);
  });

  const cancel = (which: 'sell' | 'buy') => run(async () => {
    const id = which === 'sell' ? flow.sellOrderId : flow.buyOrderId; if (!id) return;
    await deps.cancel(id);
    setMsg('Cancel requested. Check the order to see where it ended.');
  });

  latest.current = { checkSell, checkBuy, start: m => start(m) };

  // Reprice: cancel the working order, and only when the broker confirms it ended with nothing filled, prepare a fresh preview at today's price.
  const reprice = (which: 'sell' | 'buy') => run(async () => {
    const id = which === 'sell' ? flow.sellOrderId : flow.buyOrderId; const plan = flow.plan; if (!id || !plan) return;
    const first = await deps.orderStatus(id);
    if (first.state === 'filled') { setMsg('That order already filled. Use "Check if it filled".'); return; }
    if (first.state === 'working') await deps.cancel(id);
    const after = await deps.orderStatus(id);
    if (after.filledQuantity > 0) { setError(`The order has ${after.filledQuantity} shares filled, so it cannot be re-priced safely. Check your broker.`); return; }
    if (after.state !== 'cancelled') { setMsg('Cancel requested. The broker has not confirmed it yet. Press "Cancel and re-price" again in a moment.'); return; }
    if (which === 'sell') {
      const sellable = await deps.sellableShares(plan.sell.symbol);
      const [b, l] = await Promise.all([deps.quote(rot.base), deps.quote(rot.leveraged)]);
      const planned = planRotationOrders(rot, verdict, { base: b ?? prices.base, leveraged: l ?? prices.leveraged }, sellable, now(), plan.mode);
      if (!planned.ok) { setError(planned.reason); reset(true); return; }
      const so = buildRotationStockOrder('sell', planned.plan.sell.symbol, planned.plan.sell.quantity, planned.plan.sell.limit);
      if (!so.ok) { setError(so.reason); reset(true); return; }
      setDry(await deps.dryRun(so.order)); setOkLoss(false);
      update({ stage: 'preview', plan: planned.plan });
      setMsg('The old order was cancelled with nothing filled. Here is a fresh preview at the current price.');
    } else {
      await prepareBuy({ ...flow, stage: 'buy-ready', buyOrderId: undefined, buy: undefined });
      setMsg('The old buy was cancelled with nothing filled. Here is a fresh buy preview at the current price.');
    }
  });

  if (flow.stage === 'idle' && verdict.kind !== 'ROTATE_NOW' && !request && !interrupted && !msg && !error) return null;
  const plan = flow.plan;
  const activeStep = STEPS.findIndex(s => s.stages.includes(flow.stage));
  const btn = 'rounded border border-white/20 px-2 py-1 text-xs text-white/80 hover:text-white disabled:opacity-40';
  const go = 'rounded bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-40';

  return (
    <div className="mt-3 rounded border border-white/10 bg-black/20 p-3 text-xs text-white/70" data-testid="rotation-order-flow">
      {interrupted && <p role="alert" className="mb-2 rounded border border-amber-500/40 bg-amber-500/10 p-2 text-amber-200">{interrupted}</p>}
      {flow.stage === 'idle' ? (
        <div className="flex flex-wrap items-center gap-2">
          <button onClick={() => start()} disabled={busy || verdict.kind !== 'ROTATE_NOW'} className={go}>{busy ? 'Preparing…' : 'Start rotation: preview the orders'}</button>
          <span className="text-white/50">{ordersEnabled ? 'Nothing is sent until you confirm each step.' : 'Orders are switched off (checkbox at the top of this page).'}</span>
        </div>
      ) : (
        <>
          <ol className="mb-2 flex flex-wrap gap-2">{STEPS.map((s, i) => <li key={s.label} className={`rounded px-2 py-0.5 ${i === activeStep ? 'bg-emerald-600 text-white' : i < activeStep ? 'bg-white/20 text-white' : 'bg-white/5 text-white/40'}`}>{s.label}</li>)}</ol>
          {flow.stage === 'preview' && plan && (
            <div className="space-y-2" data-testid="rotation-preview">
              <p>You will <b>sell {plan.sell.quantity.toLocaleString('en-US')} {plan.sell.symbol}</b> with a limit of {px(plan.sell.limit)} (about {money(plan.proceedsEstimate)}), then <b>buy about {plan.buy.quantityEstimate.toLocaleString('en-US')} {plan.buy.symbol}</b> near {px(plan.buy.limit)}{plan.keepCash > 0 ? `, keeping ${money(plan.keepCash)} as cash` : ''}. The limits sit slightly through the market so they fill. Orders are for today only.</p>
              <p className="text-amber-200/90">Between the sell and the buy you are in cash. The buy is previewed again from what the sale really brought in.</p>
              {plan.realizedLoss > 0 && <p className="text-amber-200">This sells at a loss of {money(plan.realizedLoss)}.</p>}
              {dry && <p role="status" className={dry.ok ? 'text-emerald-300' : 'text-red-400'}>{dry.message}{dry.warnings.length > 0 && ` Broker warnings: ${dry.warnings.join('; ')}`}</p>}
              {plan.lossLock && <label className="flex items-center gap-1 text-amber-200"><input type="checkbox" aria-label="I confirm this sells at a loss" checked={okLoss} onChange={e => setOkLoss(e.target.checked)} /> I understand this sells at a {money(plan.realizedLoss)} loss</label>}
              <div className="flex gap-2"><button onClick={sendSell} disabled={busy || !dry?.ok || (plan.lossLock && !okLoss)} className={go}>{busy ? 'Sending…' : `Send the sell order`}</button><button onClick={() => reset()} className={btn}>Cancel</button></div>
            </div>
          )}
          {(flow.stage === 'sell-sending' || flow.stage === 'sell-sent') && plan && (
            <div className="space-y-2">
              <p>Sell order {flow.stage === 'sell-sending' ? 'being sent…' : <>sent for {plan.sell.quantity.toLocaleString('en-US')} {plan.sell.symbol}. Order id {flow.sellOrderId}.</>}</p>
              <div className="flex gap-2"><button onClick={checkSell} disabled={busy || flow.stage === 'sell-sending'} className={go}>Check if it filled</button><button onClick={() => cancel('sell')} disabled={busy || flow.stage === 'sell-sending'} className={btn}>Cancel the order</button><button onClick={() => reprice('sell')} disabled={busy || flow.stage === 'sell-sending'} className={btn}>Cancel and re-price</button><button onClick={() => reset()} className={btn}>Stop here (I will finish at my broker)</button></div>
            </div>
          )}
          {flow.stage === 'buy-ready' && plan && flow.sellFill && !flow.buy && (
            <div className="space-y-2">
              <p>Your {plan.sell.symbol} sale is done ({flow.sellFill.qty.toLocaleString('en-US')} shares at {px(flow.sellFill.avg)}). The buy is not ready yet.</p>
              <div className="flex gap-2"><button onClick={() => run(() => prepareBuy(flow))} disabled={busy} className={btn}>Preview the buy again</button><button onClick={() => reset()} className={btn}>Stop here (I will finish at my broker)</button></div>
            </div>
          )}
          {flow.stage === 'buy-ready' && plan && flow.sellFill && flow.buy && (
            <div className="space-y-2" data-testid="rotation-buy-preview">
              <p>Sold {flow.sellFill.qty.toLocaleString('en-US')} {plan.sell.symbol} at an average of {px(flow.sellFill.avg)} ({money(flow.sellFill.qty * flow.sellFill.avg)}). Next: <b>buy {flow.buy.quantity.toLocaleString('en-US')} {plan.buy.symbol}</b> with a limit of {px(flow.buy.limit)}{plan.keepCash > 0 ? `, keeping ${money(plan.keepCash)} as cash` : ''}.</p>
              {dry && <p role="status" className={dry.ok ? 'text-emerald-300' : 'text-red-400'}>{dry.message}{dry.warnings.length > 0 && ` Broker warnings: ${dry.warnings.join('; ')}`}</p>}
              <div className="flex gap-2"><button onClick={sendBuy} disabled={busy || !dry?.ok} className={go}>{busy ? 'Sending…' : 'Send the buy order'}</button><button onClick={() => run(() => prepareBuy(flow))} disabled={busy} className={btn}>Preview the buy again</button><button onClick={() => reset()} className={btn}>Stop here (I will finish at my broker)</button></div>
            </div>
          )}
          {(flow.stage === 'buy-sending' || flow.stage === 'buy-sent') && plan && flow.buy && (
            <div className="space-y-2">
              <p>Buy order {flow.stage === 'buy-sending' ? 'being sent…' : <>sent for {flow.buy.quantity.toLocaleString('en-US')} {plan.buy.symbol}. Order id {flow.buyOrderId}.</>}</p>
              <div className="flex gap-2"><button onClick={checkBuy} disabled={busy || flow.stage === 'buy-sending'} className={go}>Check if it filled</button><button onClick={() => cancel('buy')} disabled={busy || flow.stage === 'buy-sending'} className={btn}>Cancel the order</button><button onClick={() => reprice('buy')} disabled={busy || flow.stage === 'buy-sending'} className={btn}>Cancel and re-price</button></div>
            </div>
          )}
        </>
      )}
      {msg && <p role="status" className="mt-2 text-white/80">{msg}</p>}
      {error && <p role="alert" className="mt-2 text-red-400">{error}</p>}
    </div>
  );
}
