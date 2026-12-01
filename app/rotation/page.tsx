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
import { findRotationCandidates, heldBySymbol, reconcileWithAccount, rotationInputFromCandidate, type HeldPosition, type RotationCandidate } from '@/lib/rotation/rotationCandidates';
import { leveragedProduct, relatedLeveragedProducts } from '@/lib/leveragedProductMap';
import {
  applyRotation, createRotation, currentSymbol, evaluateRotation, ROTATION_DEFAULTS, totalCashOut,
  type Rotation, type RotationAdvice, type RotationLeg,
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

function RotationCard({ rot, prices, held, onChange, onDelete }: { rot: Rotation; prices: { base: number | null; leveraged: number | null }; held: Record<string, HeldPosition> | null; onChange: (r: Rotation) => void; onDelete: () => void }) {
  const advice: RotationAdvice = evaluateRotation(rot, prices);
  const sync = held ? reconcileWithAccount(rot, held) : null;
  const [logging, setLogging] = useState(false);
  const [sold, setSold] = useState(''); const [bought, setBought] = useState(''); const [boughtShares, setBoughtShares] = useState('');
  const toBase = rot.leg === 'leveraged';
  const heldPrice = toBase ? prices.leveraged : prices.base;
  const newPrice = toBase ? prices.base : prices.leveraged;
  const tone = advice.action === 'HOLD' ? 'border-white/10' : advice.action === 'ROTATE_TO_BASE' ? 'border-emerald-500/60' : 'border-amber-500/60';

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
    onChange(applyRotation(rot, { soldPrice: s, boughtPrice: b, boughtShares: n }));
    setLogging(false);
  };

  return (
    <section className={`rounded-xl border ${tone} bg-white/5 p-4`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <div className="text-xs text-white/50">{rot.leveraged} ↔ {rot.base} · keep {money(rot.baseAmount)} in · rally {rot.rallyPct}% · dip {rot.dipPct}%</div>
          <h3 className="text-base font-bold text-white" data-testid="rotation-headline">{advice.headline}</h3>
        </div>
        <div className="text-right text-xs text-white/60">
          <div>Holding {rot.shares.toLocaleString('en-US')} {currentSymbol(rot)}{advice.positionValue != null ? ` = ${money(advice.positionValue)}` : ''}</div>
          <div>{rot.leveraged} {prices.leveraged?.toFixed(2) ?? '—'} · {rot.base} {prices.base?.toFixed(2) ?? '—'}</div>
          <div className="font-semibold text-emerald-400">Cash taken out so far: {money(totalCashOut(rot))}</div>
        </div>
      </div>
      <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-white/80">{advice.lines.map(l => <li key={l}>{l}</li>)}</ul>
      {sync && sync.status !== 'match' && (
        <p role="status" className="mt-2 rounded border border-amber-500/40 bg-amber-500/10 p-2 text-xs text-amber-200" data-testid="rotation-sync">
          {sync.message}{sync.status === 'rotated' && <> <button onClick={openLogFromAccount} className="ml-1 underline">Record it from my account</button></>}
        </p>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        <button onClick={openLog} className="rounded border border-white/20 px-2 py-1 text-xs text-white/80 hover:text-white">I rotated: record it</button>
        <button onClick={onDelete} className="rounded border border-white/10 px-2 py-1 text-xs text-white/50 hover:text-red-400">Remove</button>
      </div>
      {logging && (
        <div className="mt-3 flex flex-wrap items-end gap-3 rounded border border-white/10 p-3 text-xs text-white/70">
          <label className="flex flex-col gap-1">Sold {currentSymbol(rot)} at<input className={`${input} w-24`} value={sold} onChange={e => setSold(e.target.value)} aria-label="Sold price" /></label>
          <label className="flex flex-col gap-1">Bought {toBase ? rot.base : rot.leveraged} at<input className={`${input} w-24`} value={bought} onChange={e => setBought(e.target.value)} aria-label="Bought price" /></label>
          <label className="flex flex-col gap-1">Shares bought<input className={`${input} w-24`} value={boughtShares} onChange={e => setBoughtShares(e.target.value)} aria-label="Shares bought" /></label>
          <button onClick={save} className="rounded bg-emerald-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-emerald-500">Save</button>
          <button onClick={() => setLogging(false)} className="text-white/50 hover:text-white">Cancel</button>
        </div>
      )}
      <table className="mt-3 w-full text-left text-xs text-white/70">
        <thead className="text-white/40"><tr><th className="py-1">Date</th><th>Step</th><th>Position</th><th className="text-right">Value</th><th className="text-right">Cash out</th></tr></thead>
        <tbody>
          {rot.ledger.map(e => (
            <tr key={e.id} className="border-t border-white/5">
              <td className="py-1">{e.date}</td>
              <td>{e.kind === 'open' ? 'Open' : e.kind === 'to-base' ? `Rotate → ${rot.base}` : `Rotate → ${rot.leveraged}`}</td>
              <td>{e.bought.symbol} {e.bought.shares.toLocaleString('en-US')} @ {e.bought.price.toFixed(2)}</td>
              <td className="text-right">{money(e.bought.shares * e.bought.price)}</td>
              <td className="text-right text-emerald-400">{e.cashOut ? `+${money(e.cashOut)}` : '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

export default function RotationPage() {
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
      setQuotes(Object.fromEntries(entries)); setQuoteError('');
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
  const candidates = useMemo(() => (rawPositions ? findRotationCandidates(rawPositions, rotations) : []), [rawPositions, rotations]);
  const trackCandidate = (c: RotationCandidate) => { if (c.avgCost) void persist([...rotations, createRotation(rotationInputFromCandidate(c))]); };

  // Prices for held candidates too, so each one can show what the rule says today.
  const candidateSymbols = useMemo(() => Array.from(new Set(candidates.flatMap(c => [c.base, c.leveraged]))).filter(s => !symbols.includes(s)).sort(), [candidates, symbols]);
  const candKey = candidateSymbols.join(',');
  const [candQuotes, setCandQuotes] = useState<Record<string, number | null>>({});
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

  return (
    <div className="min-h-screen bg-[#0b1020] text-white">
      <AppHeader active="rotation" />
      <main className="mx-auto max-w-5xl space-y-4 p-6">
        <div>
          <h1 className="text-xl font-bold">Leverage Rotation</h1>
          <p className="mt-1 text-sm text-white/70">Keep your base amount in. Own the 3x fund on the way up; after a rally, rotate into the 1x fund and take everything above the base out as cash. After a dip, rotate back into the 3x fund. This page tells you when the rule says to rotate and records what you did. It never places an order.</p>
        </div>
        {positionsError && <p role="alert" className="text-xs text-amber-400">{positionsError}</p>}
        {candidates.length > 0 && (
          <section className="rounded-xl border border-emerald-500/30 bg-white/5 p-4" data-testid="rotation-candidates">
            <h2 className="mb-1 text-sm font-bold tracking-wide text-white">FOUND IN YOUR ACCOUNT</h2>
            <p className="mb-2 text-xs text-white/50">Holdings that can run a rotation. Tracking keeps what each position cost you in play and treats everything above it as cash. You can change the amount and rules after.</p>
            <ul className="space-y-2">
              {candidates.map(c => {
                const px = { ...quotes, ...candQuotes };
                const trial = c.avgCost ? createRotation(rotationInputFromCandidate(c)) : null;
                const advice = trial ? evaluateRotation(trial, { base: px[c.base] ?? null, leveraged: px[c.leveraged] ?? null }) : null;
                return (
                  <li key={c.key} className="flex flex-wrap items-center justify-between gap-2 rounded border border-white/10 p-2 text-sm">
                    <div>
                      <div className="font-semibold text-white">{c.shares.toLocaleString('en-US')} {c.heldSymbol}{c.avgCost ? ` @ ${c.avgCost.toFixed(2)}` : ''} <span className="text-xs font-normal text-white/50">({c.leg === 'leveraged' ? `3x/2x fund, 1x is ${c.base}` : `1x, leveraged partner ${c.leveraged}`})</span></div>
                      <div className="text-xs text-white/70">{advice ? advice.headline : 'Cost basis unavailable from the broker. Add it by hand below.'}</div>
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
          <RotationCard key={rot.id} rot={rot} prices={{ base: quotes[rot.base] ?? null, leveraged: quotes[rot.leveraged] ?? null }} held={held}
            onChange={next => void persist(rotations.map(r => (r.id === rot.id ? next : r)))}
            onDelete={() => void persist(rotations.filter(r => r.id !== rot.id))} />
        ))}
        <p className="text-xs text-white/40">Leveraged funds aim for a multiple of one day&apos;s move. Over longer periods they can lose value even when the underlying goes nowhere, and a fall can be deeper than the multiple suggests. Check the fund&apos;s current leverage, your broker&apos;s availability and the spread before trading.</p>
      </main>
    </div>
  );
}
