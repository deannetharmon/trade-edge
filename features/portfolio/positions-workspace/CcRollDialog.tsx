'use client';

// features/portfolio/positions-workspace/CcRollDialog.tsx
// CC-MANAGE-0001 slice 4b (mock RollV2): roll one open covered call. ONE two-leg order: Buy to Close the open call, Sell to Open the
// new one, one net price. Both legs fill or neither (no half-rolled position). New grades flag ON only (the card opens it).
// Safety: market open, live quotes on both legs under 15 s, a broker dry run of the exact order, and the order placed within 15 s of
// that dry run with both quotes read again. A working buy-to-close (GTC) on the open call blocks the roll; nothing is cancelled here.

import { useEffect, useMemo, useState } from 'react';
import type { CcOrderDeps } from '@/lib/scans/ccOrderDeps';
import { defaultCcOrderDeps } from '@/lib/scans/ccOrderDeps';
import { defaultLookupDeps } from '@/lib/tradeLookup/defaultDeps';
import type { LookupDeps } from '@/lib/tradeLookup/loadLookup';
import type { ChainRow } from '@/lib/tradeLookup/lookupTypes';
import { normalizeChainRows } from '@/lib/tradeLookup/chainRows';
import { daysUntil } from '@/lib/scans/scan-utils';
import { ccDaysLabel } from '@/lib/scans/ccAllCalls';
import { buildRollOrder, rollDebitReason, rollGrade, rollNetAtMid, rollNetCeiling, rollNetFloor, rollStartingLimit, rollStrikeLine, type RollQuote } from '@/lib/portfolio/ccRoll';

export interface CcRollDeps {
  lookup: Pick<LookupDeps, 'getToken' | 'getListedExpirations' | 'fetchChain'>;
  order: CcOrderDeps;
}
const REAL_DEPS: CcRollDeps = { lookup: defaultLookupDeps, order: defaultCcOrderDeps };

export interface CcRollDialogProps {
  symbol: string;
  /** The open call's option symbol, strike, expiry. */
  oldOcc: string;
  oldStrike: number;
  oldExpiry: string;
  contracts: number;
  /** A working buy-to-close order exists on this call: the roll is blocked until it is cancelled at the broker. */
  hasWorkingOrder: boolean;
  /** Your cost per share when known, to flag a strike below it. */
  cost: number | null;
  onClose: () => void;
  deps?: CcRollDeps;
}

const MAX_QUOTE_AGE_SECONDS = 15;
const VALIDATION_WINDOW_MS = 15000;
const signed = (n: number) => `${n < 0 ? '−' : '+'}$${Math.abs(n).toFixed(2)}`;

type Phase = 'pick' | 'checking' | 'ready' | 'placing' | 'done' | 'error';

export function CcRollDialog({ symbol, oldOcc, oldStrike, oldExpiry, contracts, hasWorkingOrder, cost, onClose, deps = REAL_DEPS }: CcRollDialogProps) {
  const [token, setToken] = useState<string | null>(null);
  const [expirations, setExpirations] = useState<string[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [rows, setRows] = useState<ChainRow[] | null>(null);
  const [isIndex, setIsIndex] = useState(false);
  const [oldQuote, setOldQuote] = useState<RollQuote | null>(null);
  const [pickStrike, setPickStrike] = useState<number | null>(null);
  const [limit, setLimit] = useState<number | null>(null);
  const [phase, setPhase] = useState<Phase>('pick');
  const [error, setError] = useState('');
  const [validatedAt, setValidatedAt] = useState<number | null>(null);
  const [orderId, setOrderId] = useState('');

  const oldDays = Math.max(0, daysUntil(oldExpiry));

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const t = await deps.lookup.getToken();
        if (!t) { if (alive) { setError('Broker session expired. Sign in again.'); setPhase('error'); } return; }
        const [exps, q] = await Promise.all([deps.lookup.getListedExpirations(symbol, t), deps.order.fetchQuote(oldOcc)]);
        if (!alive) return;
        setToken(t);
        const later = exps.filter(e => e > oldExpiry);
        setExpirations(later.slice(0, 6));
        setSelected(later.find(e => daysUntil(e) - oldDays >= 5) ?? later[0] ?? null);
        setOldQuote(q ? { bid: q.bid, ask: q.ask } : null);
      } catch (e) {
        if (alive) { setError(e instanceof Error ? e.message : 'Could not load the roll choices.'); setPhase('error'); }
      }
    })();
    return () => { alive = false; };
  }, [symbol, oldOcc, oldExpiry]);

  useEffect(() => {
    if (!token || !selected) return;
    let alive = true;
    setRows(null); setPickStrike(null); setLimit(null); setValidatedAt(null); setPhase('pick');
    deps.lookup.fetchChain(symbol, token, selected).then(
      c => { if (alive) { setRows(normalizeChainRows(c.chains)); if (c.classification === 'index') setIsIndex(true); } },
      e => { if (alive) { setError(e instanceof Error ? e.message : 'Could not load that date.'); setPhase('error'); } },
    );
    return () => { alive = false; };
  }, [token, selected, symbol]);

  const choices = useMemo(() => {
    if (!rows || !oldQuote) return [];
    const calls = rows.filter(r => r.right === 'C' && rollNetAtMid(oldQuote, { bid: r.bid, ask: r.ask }) != null).sort((a, b) => a.strike - b.strike);
    const atOrAbove = calls.filter(r => r.strike >= oldStrike);
    return (atOrAbove.length ? atOrAbove : calls.slice(-6)).slice(0, 6);
  }, [rows, oldQuote, oldStrike]);

  const picked = choices.find(r => r.strike === pickStrike) ?? null;
  const pickedQuote: RollQuote | null = picked ? { bid: picked.bid, ask: picked.ask } : null;
  const floor = oldQuote && pickedQuote ? rollNetFloor(oldQuote, pickedQuote) : null;
  const start = oldQuote && pickedQuote ? rollStartingLimit(oldQuote, pickedQuote) : null;
  const net = limit ?? start;
  const grade = net != null ? rollGrade(net) : null;
  const debitReason = net != null ? rollDebitReason(net, oldDays) : null;
  const busy = phase === 'checking' || phase === 'placing';
  const built = picked && net != null ? buildRollOrder({ buyOcc: oldOcc, sellOcc: picked.occSymbol, quantity: contracts, limit: net, isIndex }) : null;
  const validationFresh = validatedAt !== null && deps.order.now() - validatedAt <= VALIDATION_WINDOW_MS;

  const pick = (strike: number) => { setPickStrike(strike); setLimit(null); setValidatedAt(null); setPhase('pick'); setError(''); };
  const step = (delta: number) => {
    if (net == null || start == null || floor == null) return;
    setLimit(Math.round(Math.min(start, Math.max(floor, net + delta)) * 100) / 100);
    setValidatedAt(null); setPhase('pick');
  };

  /** Live quotes on both legs; throws unless both are two-sided, fresh, and the limit can still fill. */
  const readLive = async (): Promise<void> => {
    if (!deps.order.isMarketOpen()) throw new Error('Market is closed. Live quotes cannot be checked. Try during regular market hours.');
    if (!picked || net == null) throw new Error('Pick a call first.');
    const [o, n] = await Promise.all([deps.order.fetchQuote(oldOcc), deps.order.fetchQuote(picked.occSymbol)]);
    const ok = (q: typeof o) => q && q.bid !== null && q.ask !== null && q.ask >= q.bid && q.ask > 0 && q.ageSeconds !== null && q.ageSeconds <= MAX_QUOTE_AGE_SECONDS;
    if (!o || !n || !ok(o) || !ok(n)) throw new Error('A live quote is missing, crossed, or older than 15 seconds. This roll cannot be placed from stale data.');
    const best = rollNetCeiling({ bid: o.bid, ask: o.ask }, { bid: n.bid, ask: n.ask });
    const worst = rollNetFloor({ bid: o.bid, ask: o.ask }, { bid: n.bid, ask: n.ask });
    if (best != null && net > best + 0.005) throw new Error(`The market moved: the best net now is ${signed(best)}, below your ${signed(net)}. Refresh the price.`);
    if (worst != null && net < worst - 0.005) throw new Error(`Your ${signed(net)} is worse than the market (${signed(worst)}). Raise it, or refresh.`);
  };

  const check = async () => {
    if (!built || !built.ok) { setError(built && !built.ok ? built.reason : 'Pick a call first.'); setPhase('error'); return; }
    if (!deps.order.dryRunOrder) { setError('Order check is not available here.'); setPhase('error'); return; }
    setPhase('checking'); setError('');
    try {
      await readLive();
      await deps.order.dryRunOrder(built.payload);
      setValidatedAt(deps.order.now());
      setPhase('ready');
    } catch (e) { setError(e instanceof Error ? e.message : 'Check failed.'); setPhase('error'); }
  };

  const place = async () => {
    if (!built || !built.ok || !deps.order.placeOrder) return;
    setPhase('placing'); setError('');
    try {
      if (!validationFresh) throw new Error('The check has expired. Check the order again before placing it.');
      await readLive();
      const r = await deps.order.placeOrder(built.payload);
      setOrderId(r.orderId); setPhase('done');
    } catch (e) { setError(e instanceof Error ? e.message : 'Order failed.'); setPhase('error'); }
  };

  return (
    <div role="dialog" aria-label="Roll a covered call" data-testid="cc-roll" className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
      <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-xl border border-white/20 bg-[#16181d] p-4 text-sm text-white">
        <div className="flex items-start justify-between">
          <div>
            <h2 className="text-base font-bold">Roll your covered call</h2>
            <p className="text-xs text-white/60">{symbol} · {contracts * 100} shares · open call {oldExpiry} · {ccDaysLabel(oldDays)} · {oldStrike}C</p>
          </div>
          <button type="button" onClick={onClose} className="rounded border border-white/20 px-2 py-0.5 text-xs">Close</button>
        </div>

        {hasWorkingOrder && <p data-testid="cc-roll-blocked" className="mt-3 rounded border border-amber-400/60 p-2 text-xs text-amber-300">This call has a working buy-to-close order. Cancel it in Tastytrade first, then roll. Nothing was cancelled.</p>}

        {!hasWorkingOrder && phase !== 'done' && (
          <>
            <p className="mt-3 text-xs text-white/70">One order: buy back the open call and sell the new one at one net price. Both fill or neither, so you are never left with shares and no call.</p>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {expirations.map(e => (
                <button key={e} type="button" onClick={() => setSelected(e)} className={`rounded border px-2 py-0.5 text-xs ${selected === e ? 'border-cyan-400 bg-cyan-400/20 text-cyan-200' : 'border-white/20 text-white/70'}`}>{e} · {ccDaysLabel(daysUntil(e))}</button>
              ))}
            </div>
            {oldQuote == null && phase !== 'error' && <p className="mt-2 text-xs text-white/60">Reading your open call's price…</p>}
            {rows === null && selected && phase !== 'error' && <p className="mt-2 text-xs text-white/60">Loading that date…</p>}
            <ul className="mt-2 space-y-1.5">
              {choices.map(r => {
                const q = { bid: r.bid, ask: r.ask };
                const n = oldQuote ? rollNetAtMid(oldQuote, q) : null;
                if (n == null) return null;
                const g = rollGrade(n);
                const keep = r.delta != null ? Math.round((1 - Math.abs(r.delta)) * 100) : null;
                const below = cost != null && r.strike < cost;
                return (
                  <li key={r.occSymbol}>
                    <button type="button" data-testid={`cc-roll-choice-${r.strike}`} onClick={() => pick(r.strike)} className={`w-full rounded border p-2 text-left ${pickStrike === r.strike ? 'border-cyan-400 bg-cyan-400/10' : 'border-white/15'}`}>
                      <span className="flex items-center justify-between">
                        <b>{r.strike}C · {ccDaysLabel(daysUntil(r.expiration))}</b>
                        <span className={g === 'good' ? 'font-bold text-emerald-300' : 'font-bold text-amber-300'}>{g === 'good' ? 'Good' : 'Poor'} · {signed(n)} per share (${n < 0 ? '−' : '+'}${Math.abs(Math.round(n * 100 * contracts))} on {contracts} contract{contracts === 1 ? '' : 's'})</span>
                      </span>
                      <span className="block text-[11px] text-white/60">{keep != null ? `${keep}% chance you keep your shares · ` : ''}{rollStrikeLine(oldStrike, r.strike)}{below ? ' Below your cost.' : ''}</span>
                    </button>
                  </li>
                );
              })}
              {rows !== null && choices.length === 0 && <li className="text-xs text-white/60">No priced calls on that date. Try another date.</li>}
            </ul>

            {picked && net != null && start != null && floor != null && (
              <div data-testid="cc-roll-review" className="mt-3 rounded border border-white/15 p-2 text-xs">
                <p>1. Buy to close {oldExpiry} {oldStrike}C · 2. Sell to open {picked.expiration} {picked.strike}C</p>
                <p className="mt-1 flex items-center gap-2">Net per share <b data-testid="cc-roll-net">{signed(net)}</b>
                  <button type="button" aria-label="Lower the price 1 cent" onClick={() => step(-0.01)} disabled={busy || net <= floor + 0.0001} className="rounded border border-white/20 px-1.5 disabled:opacity-40">−</button>
                  <button type="button" aria-label="Raise the price 1 cent" onClick={() => step(0.01)} disabled={busy || net >= start - 0.0001} className="rounded border border-white/20 px-1.5 disabled:opacity-40">+</button>
                  <span className="text-white/50">starts at the middle, lowest {signed(floor)}</span></p>
                {debitReason && <p data-testid="cc-roll-debit" className="mt-1 text-amber-300">{debitReason}</p>}
                <div className="mt-2 flex gap-2">
                  <button type="button" data-testid="cc-roll-check" onClick={check} disabled={busy || !built || !built.ok} className="rounded border border-cyan-400 px-2 py-1 font-bold text-cyan-200 disabled:opacity-40">{phase === 'checking' ? 'Checking…' : 'Check order'}</button>
                  <button type="button" data-testid="cc-roll-place" onClick={place} disabled={busy || phase !== 'ready' || !validationFresh} className="rounded border border-emerald-400 bg-emerald-400/10 px-2 py-1 font-bold text-emerald-200 disabled:opacity-40">{phase === 'placing' ? 'Placing…' : grade === 'poor' ? `Roll anyway for ${signed(net)}` : `Roll for ${signed(net)}`}</button>
                </div>
                {phase === 'ready' && <p className="mt-1 text-emerald-300">The broker accepts this order. Place it within 15 seconds.</p>}
              </div>
            )}
          </>
        )}
        {phase === 'done' && <p data-testid="cc-roll-done" className="mt-3 text-xs text-emerald-300" role="status">Roll submitted as one order. Broker order id: {orderId}</p>}
        {phase === 'error' && error && <p data-testid="cc-roll-error" role="alert" className="mt-3 text-xs text-red-300">{error}</p>}
      </div>
    </div>
  );
}
