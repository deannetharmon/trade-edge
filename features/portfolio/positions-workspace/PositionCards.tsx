// features/portfolio/positions-workspace/PositionCards.tsx
//
// POSITIONS-CARDS-0001: the Cards view of the option positions. Opt-in (the Table stays the default). Display only: every number comes from the
// same helpers the table uses, and every action reuses the table's own handlers (Analyze, Close/Roll, stop and profit-target control, intent).

'use client';

import { useMemo, useState, type ReactNode } from 'react';
import { useHoldingRsi } from '@/components/portfolio-data/useHoldingRsi';
import { useCcRsiCutoff } from '@/features/screener/useCcRsiCutoff';
import { rsiAtEntry, type StockRsi } from '@/lib/portfolio/stockRsi';
import { LeapRsiChips, LeapRsiDetail, isLeapCall } from './LeapRsi';
import { LongOptionPathPanel } from './LongOptionPathPanel';
import { buildLongOptionPath } from './model/longOptionPath';
import { buildTradeEvolution, openDateOf, type EvoTone, type TradeEvolution } from './model/tradeEvolutionModel';
import { IntentSelect } from './IntentSelect';
import { SalvageEntry } from './salvage/SalvagePanel';
import { buildPositionCard, shortDate, stopNotExpected, type CardBucket, type CardChipTone, type PositionCard } from './model/cardModel';
import { SEMANTIC_TONE_CLASS } from './model/presentation';
import { standaloneLongOptionLabel } from '@/lib/portfolio/positionStrategyFilter';
import { canonicalRecommendationToAction } from '@/lib/portfolio/canonicalRecommendationPresentation';
import { CONTROL_RADIUS } from './ui/chipStyle';
import type { ActionType, Position, PositionIntent } from '@/lib/portfolio-data/types';
import { ccManageView } from '@/lib/portfolio/ccManage';
import { CcRollDialog } from './CcRollDialog';
import { resolveCcBasis, normalizeCcBasisSymbol } from '@/lib/ccBasis/ccBasisSettings';
import { useCcBasisSettings } from '@/features/screener/useCcBasisSettings';
import { useCcAdjustedBasis } from '@/features/screener/useCcAdjustedBasis';
import { useCcVerdictFlag } from '@/features/screener/useCcVerdictFlag';
import type { ExistingIncomeOpportunity } from './model/types';

const ACTION_LABELS: Partial<Record<ActionType, string>> = { TAKE_PROFIT: 'Take Profit Now', PLACE_GTC: 'Set Profit Target', CUT_LOSSES: 'Cut Losses' };

const usd = (v: number | null) => v == null || !Number.isFinite(v) ? 'Unavailable' : `${v < 0 ? '-' : ''}$${Math.abs(Math.round(v)).toLocaleString('en-US')}`;
const usd2 = (v: number) => `$${v.toFixed(2)}`;

const EDGE_CLASS: Record<CardBucket, string> = { Close: 'border-l-red-400', Roll: 'border-l-purple-400', Manage: 'border-l-amber-400', Hold: 'border-l-white/20', Unjudged: 'border-l-white/10' };
const BUCKET_CLASS: Record<CardBucket, string> = {
  Close: 'text-red-300',
  Roll: 'text-purple-300',
  Manage: 'text-amber-300',
  Hold: 'text-white/80',
  Unjudged: 'text-white/50',
};
const CHIP_CLASS: Record<CardChipTone, string> = {
  bad: 'border-red-400/50 bg-red-400/10 text-red-200',
  warn: 'border-amber-400/50 bg-amber-400/10 text-amber-200',
  ok: 'border-emerald-400/40 bg-emerald-400/10 text-emerald-200',
  info: 'border-sky-400/40 bg-sky-400/10 text-sky-200',
};

function detailLine(p: Position): string {
  const legs = p.legs ?? [];
  const what = legs.length === 1 ? `${legs[0].strikePrice} ${legs[0].optionType === 'P' ? 'Put' : 'Call'}`
    : legs.length > 1 ? `${legs.map(l => `${l.strikePrice}${l.optionType}`).join('/')}` : p.strategy;
  const qty = `${p.quantity}x`;
  const ivr = typeof p.ivr === 'number' && Number.isFinite(p.ivr) ? ` · IVR ${p.ivr.toFixed(0)}` : '';
  return `${what} · ${qty} · Exp ${shortDate(p.expDate)} · ${p.dte} DTE${ivr}`;
}

export interface PositionCardsProps {
  positions: Position[];
  /** Already sorted by the caller (the sort menu lives in the toolbar). */
  order: (cards: PositionCard[]) => PositionCard[];
  pctOfTarget: (p: Position) => number | null;
  netLiquidity?: number | null;
  getManagementActions?: (position: Position) => ActionType[];
  onExecute?: (position: Position, action: ActionType, initialRollMode?: 'close' | 'roll') => void;
  /** CC-MANAGE-0001: shares held per symbol (count and broker average cost), so an open covered call can show your real result if called. */
  shareCosts?: Record<string, { shares: number; avgCost: number | null }>;
  renderStopControl?: (position: Position) => ReactNode;
  onAnalyze?: (position: Position) => void;
  onIntentChange?: (key: string, intent: PositionIntent) => void;
  onRefresh?: () => void;
  /** The same quick-chart link the table has, per ticker. */
  renderChart?: (position: Position) => ReactNode;
  /** POS-CARD-NOTE-0001: the same note editor the table uses, so one note shows in both views. */
  renderNote?: (position: Position) => ReactNode;
  /** PMCC-SELL-0001: held LEAP calls get a Sell PMCC button that opens the Screener's held-LEAP short-call review (same launcher as Existing-position income). */
  incomeOpportunities?: ExistingIncomeOpportunity[];
  onFindPmccShortCall?: (opportunity: ExistingIncomeOpportunity) => void;
  th: { textFaint: string; textMuted: string; border: string };
  emptyText: string;
}

export function PositionCards({ shareCosts, incomeOpportunities, onFindPmccShortCall, positions, order, pctOfTarget, netLiquidity, getManagementActions, onExecute, renderStopControl, onAnalyze, onIntentChange, onRefresh, renderChart, renderNote, th, emptyText }: PositionCardsProps) {
  const cards = useMemo(() => order(positions.map(p => buildPositionCard(p, { pctOfTarget: pctOfTarget(p), netLiquidity }))), [positions, order, pctOfTarget, netLiquidity]);
  // STOCK-RSI-0002 / TRADE-EVOLUTION-CARDS-0001: daily RSI of the underlying for every option card (one fetch per symbol, shared with the scans).
  // The LEAP chips still show on held LEAP calls only; every other card uses it for the RSI tile in Show detail.
  const [ccRsiCutoff] = useCcRsiCutoff();
  const rsiBySymbol = useHoldingRsi(positions.map(p => p.symbol));
  if (cards.length === 0) return <p role="status" className={`rounded-xl border ${th.border} p-6 text-center text-sm ${th.textFaint}`}>{emptyText}</p>;
  return <div data-testid="position-cards" className="grid gap-3 lg:grid-cols-2">{cards.map(card => <CardItem key={card.key} shareCost={shareCosts?.[card.position.symbol.trim().toUpperCase()]} pmccOpportunity={isLeapCall(card.position) ? incomeOpportunities?.find(o => o.kind === 'pmcc-short-call' && o.positionKey === card.position.key && !o.pairedShort && !!o.accountNumber && !!o.exactContract) : undefined} onFindPmccShortCall={onFindPmccShortCall} card={card} th={th} rsi={rsiBySymbol[card.position.symbol.trim().toUpperCase()]} cutoff={ccRsiCutoff} actions={getManagementActions?.(card.position) ?? []} onExecute={onExecute} renderStopControl={renderStopControl} onAnalyze={onAnalyze} onIntentChange={onIntentChange} onRefresh={onRefresh} renderChart={renderChart} renderNote={renderNote} />)}</div>;
}

function CardItem({ shareCost, pmccOpportunity, onFindPmccShortCall, rsi, cutoff, card, th, actions, onExecute, renderStopControl, onAnalyze, onIntentChange, onRefresh, renderChart, renderNote }: { shareCost?: { shares: number; avgCost: number | null }; pmccOpportunity?: ExistingIncomeOpportunity; onFindPmccShortCall?: (opportunity: ExistingIncomeOpportunity) => void; rsi?: StockRsi | null; cutoff: number; card: PositionCard; th: PositionCardsProps['th']; actions: ActionType[]; onExecute?: PositionCardsProps['onExecute']; renderStopControl?: PositionCardsProps['renderStopControl']; onAnalyze?: PositionCardsProps['onAnalyze']; onIntentChange?: PositionCardsProps['onIntentChange']; onRefresh?: () => void; renderChart?: (position: Position) => ReactNode; renderNote?: (position: Position) => ReactNode }) {
  const p = card.position;
  // CC-MANAGE-0001 (New grades ON): an open covered call says hold / decide / locked loss and what each choice is worth.
  const [verdictOn] = useCcVerdictFlag();
  const { settings: costSettings } = useCcBasisSettings();
  const shortCall = p.legs?.length === 1 && p.legs[0].direction === 'Short' && p.legs[0].optionType === 'C' ? p.legs[0] : null;
  const coveredShares = shortCall && shareCost && shareCost.shares >= Math.abs(p.quantity ?? 1) * 100 ? shareCost.shares : null;
  const adjustedCost = useCcAdjustedBasis(p.symbol, coveredShares, shareCost?.avgCost ?? null);
  const manage = verdictOn && shortCall && coveredShares != null && !isLeapCall(p)
    ? ccManageView({ strike: shortCall.strikePrice, stockPrice: p.stockPrice, cost: resolveCcBasis(costSettings, normalizeCcBasisSymbol(p.symbol) ?? p.symbol, null, adjustedCost).basis ?? shareCost?.avgCost ?? null, contracts: Math.abs(p.quantity ?? 1), creditPerShare: shortCall.avgOpenPrice, buybackPerShare: shortCall.currentPrice })
    : null;
  const [detailOpen, setDetailOpen] = useState(false);
  const [rollOpen, setRollOpen] = useState(false);
  const horizon = standaloneLongOptionLabel(p);
  const evolution = useMemo(() => buildTradeEvolution(p, { now: rsi?.rsi ?? null, atOpen: rsi ? rsiAtEntry(rsi.points, openDateOf(p))?.rsi ?? null : null }), [p, rsi]);
  const suggested = p.recommendation ? canonicalRecommendationToAction(p.recommendation.kind) : null;
  const moneyness = card.chips.find(c => c.id === 'moneyness');
  const breakeven = card.chips.find(c => c.id === 'breakeven');
  const chance = card.chips.find(c => c.id === 'chance');
  const sideChips = card.chips.filter(c => c.id !== 'moneyness' && c.id !== 'breakeven' && c.id !== 'chance');
  const pnlTone = card.pnl == null || Math.abs(card.pnl) < 0.005 ? SEMANTIC_TONE_CLASS.neutral : card.pnl > 0 ? SEMANTIC_TONE_CLASS.positive : SEMANTIC_TONE_CLASS.negative;
  // CARD-CHART-SLOT-0001: a bought option's strike / breakeven / chance chips sit under the ticker line (left column), so the
  // header line (symbol, badge, price, chart) is the same width on every card and never wraps.
  const pathChips = !!moneyness && (!!breakeven || !!chance);
  const chipGroup = pathChips && moneyness ? <span className="flex flex-wrap items-center gap-1.5 "><span data-testid="card-moneyness" className={`inline-block rounded-full border px-2.5 py-0.5 text-xs font-bold ${CHIP_CLASS[moneyness.tone]}`}>{moneyness.label}</span>{breakeven && <span data-testid="card-breakeven" className={`inline-block rounded-full border px-2.5 py-0.5 text-xs font-bold ${CHIP_CLASS[breakeven.tone]}`}>{breakeven.label}</span>}{chance && <span data-testid="card-chance" title="Model estimate of finishing past breakeven at expiration, from current implied volatility. Not a forecast." className={`inline-block rounded-full border px-2.5 py-0.5 text-xs font-bold ${CHIP_CLASS[chance.tone]}`}>{chance.label}</span>}</span> : null;
  return (
    <article aria-label={`${p.symbol} ${horizon ?? p.strategy} position`} className={`rounded-xl border border-l-4 ${th.border} ${EDGE_CLASS[card.bucket]} bg-white/[0.02] p-4`}>
      <div className="grid gap-x-4 gap-y-2 sm:grid-cols-[1fr_auto_1fr]">
        <div className="min-w-0">
          <h3 className="flex flex-nowrap items-center gap-2 whitespace-nowrap text-base font-bold text-white">{p.symbol}<span className="rounded border border-amber-300/40 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300">{horizon ?? p.strategy}</span>{p.stockPrice != null && Number.isFinite(p.stockPrice) && p.stockPrice > 0 && <span data-testid="card-stock-price" className={`text-sm font-semibold ${th.textMuted}`} title="Underlying price (the quote behind the OTM and buffer figures)">{usd2(p.stockPrice)}</span>}{renderChart?.(p)}</h3>
          {chipGroup && <div className="mt-1.5">{chipGroup}</div>}
          <p className={`mt-0.5 text-xs ${th.textMuted}`}>{detailLine(p)}</p>
          <p className="mt-2 flex flex-wrap items-center gap-2">
            <span data-testid="card-bucket" className={`text-xs font-bold uppercase tracking-wider ${BUCKET_CLASS[card.bucket]}`}>{card.bucket === 'Unjudged' ? 'No verdict' : card.bucket}</span>
            {card.verdictLabel !== `${card.bucket} Position` && <span className="text-sm font-semibold text-white">{card.verdictLabel}</span>}
            {!p.recommendation && <button type="button" onClick={() => onRefresh?.()} disabled={!onRefresh} className="text-xs underline decoration-dotted underline-offset-2 disabled:opacity-40">Refresh</button>}
          </p>
          {card.reason && <p className={`mt-1 text-xs ${th.textFaint}`}>{card.reason}</p>}
          {manage && (
            <div data-testid="cc-manage" className={`mt-2 rounded border p-2 text-xs ${manage.state === 'decide' ? 'border-amber-400/60' : 'border-white/15'}`}>
              <p className="flex flex-wrap items-center gap-2"><span data-testid="cc-manage-state" className={`font-bold uppercase tracking-wider ${manage.state === 'decide' ? 'text-amber-300' : 'text-emerald-300'}`}>{manage.state === 'decide' ? 'Decide' : 'Hold'}</span>{manage.moneyness && <span className={th.textMuted}>{manage.moneyness}</span>}</p>
              <p className={`mt-1 ${th.textMuted}`}>{manage.headline}</p>
              {manage.state === 'decide' && (
                <ul className="mt-1 space-y-0.5">
                  {manage.ifCalled != null && <li data-testid="cc-manage-called">Do nothing: called away <b className={manage.ifCalled >= 0 ? SEMANTIC_TONE_CLASS.positive : SEMANTIC_TONE_CLASS.negative}>{manage.ifCalled >= 0 ? '+' : '−'}${Math.abs(manage.ifCalled).toLocaleString('en-US')}</b></li>}
                  {manage.buyBackNet != null && <li data-testid="cc-manage-buyback">Buy to close, keep shares: <b>{manage.buyBackNet >= 0 ? '+' : '−'}${Math.abs(manage.buyBackNet).toLocaleString('en-US')} on the call</b></li>}
                  <li>Roll: one order, buy back and sell a later call</li>
                </ul>
              )}
              <p className="mt-1.5 flex flex-wrap gap-2">
                {shortCall && (manage.state === 'decide' || manage.state === 'hold') && <button type="button" data-testid="cc-manage-roll" onClick={() => setRollOpen(true)} className="rounded border border-purple-400/60 px-2 py-0.5 text-purple-300">Roll…</button>}
                {actions.includes('CLOSE_ROLL') && <button type="button" data-testid="cc-manage-close" onClick={() => onExecute?.(p, 'CLOSE_ROLL', 'close')} className="rounded border border-white/25 px-2 py-0.5">Buy to close…</button>}
              </p>
              {rollOpen && shortCall && <CcRollDialog symbol={p.symbol} oldOcc={shortCall.symbol} oldStrike={shortCall.strikePrice} oldExpiry={p.expDate} contracts={Math.abs(p.quantity ?? 1)} hasWorkingOrder={!!p.hasGtc} cost={resolveCcBasis(costSettings, normalizeCcBasisSymbol(p.symbol) ?? p.symbol, null, adjustedCost).basis ?? shareCost?.avgCost ?? null} onClose={() => setRollOpen(false)} />}
            </div>
          )}
          {card.assignment && (
            <p data-testid="card-assignment" className={`mt-1 text-xs ${th.textMuted}`}>
              Potential Assignment: {card.assignment.shares} sh{card.assignment.netPrice != null ? ` @ ${usd2(card.assignment.netPrice)} net` : ''}{card.assignment.underwaterNow != null ? <span className={SEMANTIC_TONE_CLASS.negative}>, {usd(card.assignment.underwaterNow)} now</span> : null}
            </p>
          )}
        </div>
        {/* CARD-MONEYNESS-CENTER-0001: ITM / OTM sits at the centre of the card, level with the ticker, where it is not lost among the signals. */}
        <div className="flex flex-col items-start gap-2 sm:items-center sm:pt-0.5">{moneyness && !pathChips && <span className="flex flex-wrap items-center gap-1.5 sm:justify-center"><span data-testid="card-moneyness" className={`inline-block rounded-full border px-2.5 py-0.5 text-xs font-bold ${CHIP_CLASS[moneyness.tone]}`}>{moneyness.label}</span>{breakeven && <span data-testid="card-breakeven" className={`inline-block rounded-full border px-2.5 py-0.5 text-xs font-bold ${CHIP_CLASS[breakeven.tone]}`}>{breakeven.label}</span>}{chance && <span data-testid="card-chance" title="Model estimate of finishing past breakeven at expiration, from current implied volatility. Not a forecast." className={`inline-block rounded-full border px-2.5 py-0.5 text-xs font-bold ${CHIP_CLASS[chance.tone]}`}>{chance.label}</span>}</span>}{renderNote && <div data-testid="card-note" className="w-44 max-w-full">{renderNote(p)}</div>}</div>
        <div className="sm:max-w-[30rem] sm:justify-self-end sm:text-right">
          <b data-testid="card-pnl" className={`block text-xl ${pnlTone}`}>{usd(card.pnl)}</b>
          <span className={`block text-[11px] ${card.unverifiedQuote ? 'text-amber-300' : th.textFaint}`}>{card.pnlNote}</span>
          {/* PREMIUM-TILE-0001: what you keep if the option expires worthless = the credit collected. Credit positions only. */}
          {p.entryPriceEffect === 'Credit' && p.entryEconomicsComplete !== false && (p.entryCredit ?? p.creditReceived) != null && (
            <span data-testid="card-potential-premium" className="mt-1 block text-[11px] text-white/70">Potential Premium <b className={SEMANTIC_TONE_CLASS.positive}>{usd(p.entryCredit ?? p.creditReceived)}</b></span>
          )}
          {card.invested != null && (card.worthNow != null
            ? <span data-testid="card-invested" className="mt-1 block text-[11px] text-white/70">Paid <b className="text-white">{usd(card.invested)}</b> → worth <b className="text-white">{usd(card.worthNow)}</b> now</span>
            : <span data-testid="card-invested" className="mt-1 block text-[11px] text-white/70">{usd(card.invested)} invested</span>)}
          {isLeapCall(p) && <LeapRsiChips position={p} rsi={rsi} cutoff={cutoff} textFaint={th.textFaint} />}
          {sideChips.length > 0 && (() => {
            const last = Math.max(...sideChips.map(c => c.row));
            return <div aria-label="Signals" className="mt-2 space-y-1.5 sm:flex sm:flex-col sm:items-end">{([1, 2] as const).filter(r => r <= last && sideChips.some(c => c.row === r)).map(r => <ul key={r} className="flex min-h-[22px] flex-wrap gap-1.5 sm:justify-end">{sideChips.filter(c => c.row === r).map(chip => <li key={chip.id} className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${CHIP_CLASS[chip.tone]}`}>{chip.label}</li>)}</ul>)}</div>;
          })()}
        </div>
      </div>
      {detailOpen && (() => { const path = buildLongOptionPath(p); return path ? <LongOptionPathPanel path={path} textFaint={th.textFaint} /> : null; })()}
      {detailOpen && isLeapCall(p) && rsi !== undefined && <LeapRsiDetail position={p} rsi={rsi} cutoff={cutoff} textFaint={th.textFaint} />}
      {detailOpen && <TradeEvolutionPanel evolution={evolution} textFaint={th.textFaint} />}
      {detailOpen && <dl data-testid="card-detail" className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-5">{card.stats.map(stat => {
        const warn = stat.label === '% of account' && card.overSizing;
        return <div key={stat.label} className={`rounded-lg border px-3 py-2 ${warn ? 'border-amber-400/60 bg-amber-400/10' : 'border-white/10 bg-white/[0.03]'}`}><dt className={`text-[10px] uppercase tracking-wider ${th.textFaint}`}>{stat.label}</dt><dd className={`text-sm font-bold ${warn ? 'text-amber-200' : 'text-white'}`}>{stat.value}</dd></div>;
      })}</dl>}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button type="button" onClick={() => onAnalyze?.(p)} disabled={!onAnalyze} title={!onAnalyze ? 'Canonical analysis is unavailable' : undefined} className={`min-h-9 ${CONTROL_RADIUS} border border-blue-500/50 px-3 text-xs text-blue-300 focus:ring-2 focus:ring-blue-400 disabled:cursor-not-allowed disabled:opacity-40`}>Analyze</button>
        {actions.map(action => {
          const isSuggested = action === suggested;
          const mark = isSuggested ? 'border-teal-400/60 bg-teal-400/10 font-semibold' : '';
          return action === 'CLOSE_ROLL' ? (
            <span key={action} className="contents">
              <button type="button" onClick={() => onExecute?.(p, action, 'close')} className={`min-h-9 ${CONTROL_RADIUS} border px-3 text-xs text-white focus:ring-2 focus:ring-teal-400 ${isSuggested && p.recommendation?.kind !== 'roll-soon' ? mark : 'border-white/20'}`}>Close Position</button>
              <button type="button" onClick={() => onExecute?.(p, action, 'roll')} className={`min-h-9 ${CONTROL_RADIUS} border px-3 text-xs text-purple-300 focus:ring-2 focus:ring-purple-400 ${isSuggested && p.recommendation?.kind === 'roll-soon' ? 'border-purple-400 bg-purple-400/10 font-semibold' : 'border-purple-500/50'}`}>Roll Position</button>
            </span>
          ) : <button key={action} type="button" onClick={() => onExecute?.(p, action)} className={`min-h-9 ${CONTROL_RADIUS} border px-3 text-xs focus:ring-2 focus:ring-teal-400 ${isSuggested ? `${mark} text-white` : action === 'CUT_LOSSES' ? 'border-amber-500/50 text-amber-300' : 'border-white/20 text-white'}`}>{ACTION_LABELS[action] ?? action}</button>;
        })}
        {!stopNotExpected(p) && renderStopControl?.(p)}
        <SalvageEntry position={p} />
        {pmccOpportunity && onFindPmccShortCall && <button type="button" data-testid="sell-pmcc" onClick={() => onFindPmccShortCall(pmccOpportunity)} className={`min-h-9 ${CONTROL_RADIUS} border border-teal-500/50 px-3 text-xs text-teal-300 focus:ring-2 focus:ring-teal-400`}>Sell PMCC</button>}
        <button type="button" aria-expanded={detailOpen} onClick={() => setDetailOpen(open => !open)} className="ml-auto text-xs text-white/70 underline decoration-dotted underline-offset-2 hover:text-white">{detailOpen ? 'Hide detail' : 'Show detail'}</button>
        <span><IntentSelect position={p} onIntentChange={onIntentChange} /></span>
      </div>
    </article>
  );
}

const EVO_TONE_CLASS: Record<EvoTone, string> = { good: 'text-emerald-400', bad: 'text-red-400', warn: 'text-amber-400', neutral: 'text-white/70' };

/** TRADE-EVOLUTION-CARDS-0001: entry -> now for the metrics a premium seller manages by. Green = moved your way, gray = no entry value or no judgment. */
function TradeEvolutionPanel({ evolution, textFaint }: { evolution: TradeEvolution; textFaint: string }) {
  const { tiles, strip, since, hope } = evolution;
  return (
    <section data-testid="card-trade-evolution" aria-label="Trade evolution" className="mt-3 rounded-lg border border-white/10 bg-white/[0.03] p-3">
      <h4 className={`text-[10px] uppercase tracking-wider ${textFaint}`}>Trade evolution{since ? ` (first tracked ${shortDate(since)})` : ''} <span className="normal-case">· entry → now</span></h4>
      <dl className={`mt-2 grid grid-cols-3 gap-2 ${tiles.length > 9 ? 'sm:grid-cols-5' : 'sm:grid-cols-3'}`}>
        {tiles.map(tile => (
          <div key={tile.id} data-testid={`evo-${tile.id}`} className="rounded-lg border border-white/10 bg-white/[0.03] px-3 py-2">
            <dt className={`text-[10px] uppercase tracking-wider ${textFaint}`}>{tile.label}</dt>
            <dd className={`text-sm font-bold ${EVO_TONE_CLASS[tile.tone]}`}>{tile.value}</dd>
          </div>
        ))}
      </dl>
      {hope && (
        <p data-testid="evo-hope" className={`mt-2 text-[11px] ${textFaint}`} title="Percent the stock still has to move to reach the expiration breakeven, now and measured from the stock price when you opened. The chance is a model estimate from current implied volatility, not a forecast.">
          {hope.pastBreakeven ? <b className="text-emerald-400">Past breakeven</b> : <>Needs <b className="text-white">{hope.neededNow >= 0 ? '+' : '−'}{Math.abs(hope.neededNow).toFixed(1)}%</b> to break even</>}
          {hope.neededAtOpen != null && <span> (was {hope.neededAtOpen >= 0 ? '+' : '−'}{Math.abs(hope.neededAtOpen).toFixed(1)}% at open)</span>}
          {hope.chance != null && <span> · {Math.round(hope.chance * 100)}% model chance</span>}
        </p>
      )}
      {strip && (
        <p data-testid="evo-strip" className={`mt-2 text-[11px] ${textFaint}`} title="Theta dollars per day minus modeled gamma cost under a one-standard-deviation IV move. A directional estimate, not realized P/L.">
          Theta−Gamma <b className="text-white">{strip.value}</b>
          {strip.change && <span className={`ml-1 font-semibold ${strip.change.up ? 'text-emerald-400' : 'text-amber-400'}`}>{strip.change.up ? '↑' : '↓'} {strip.change.pct.toFixed(0)}% vs yesterday</span>}
          {strip.peak != null && <span> · peak ${strip.peak.toFixed(0)} · {strip.daysTracked} {strip.daysTracked === 1 ? 'day' : 'days'} tracked</span>}
          {strip.rolledOver && <span className="ml-1 font-semibold text-red-400">▼ off peak</span>}
        </p>
      )}
    </section>
  );
}
