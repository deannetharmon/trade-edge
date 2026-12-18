// lib/portfolio-data/acquisition.ts
//
// TC-0001 corrective round: relocated verbatim from app/portfolio/page.tsx
// (mechanical move only -- no logic changes; see the Implementation
// Report's relocation audit table for the full symbol-by-symbol mapping).
//
// This module is the live TastyTrade acquisition + deterministic enrichment
// pipeline: loadPositions()/loadAccountBalances() and every helper function
// they call (GTC/complex-order fetching, max-risk/spread-credit calculation,
// stop-loss classification, entry-snapshot attachment, POP math, Net Edge
// evidence, health/objective scoring). It is invoked from exactly ONE place
// at runtime: components/portfolio-data/PortfolioDataProvider.tsx -- there is
// no second acquisition pipeline anywhere in the app. app/portfolio/page.tsx
// no longer owns a private copy of this logic; it consumes the same
// Provider (and therefore the same loadPositions()/loadAccountBalances()
// call) that app/dashboard/page.tsx does.
//
// Order submission (ttPost/ttDelete/ttPostComplex/ttValidateOrder/
// cancelOrder) and every ES-0001/ES-0002 safety-gated call site are NOT part
// of this module and were not touched -- they remain entirely in
// app/portfolio/page.tsx.

import { underlyingStockFor } from '@/lib/leveragedEtfs';
import { readMetricIvPercent } from './metricIv';
import { confirmRecommendationChange } from './recommendationHysteresis';
import type {
  ActionType, PositionIntent, StopStatus, StopLossInfo, Recommendation,
  PositionLeg, Position, PendingOrderLeg, PendingOrder, PositionSnapshot,
  GtcOrderLeg, GtcOrder, PriceSupportAnalysis, TrendResult, EntrySnapshot,
} from './types';
import { BASE, CLIENT_ID, getAccessToken, ttFetch } from '@/lib/tastytrade/client';
import { requireActiveBrokerAccount } from '@/lib/tastytrade/accountSelection';
import { findPairedShortCall } from './pmccPairDetection';
import {
  analyzePositionStructure,
  strategyLabelForStructure,
  buildCanonicalCloseIdentity,
  structureAnalysisToBlockingIssue,
  type RawEconomicLeg,
  type EconomicStructure,
  type CanonicalCloseIdentity,
} from '@/lib/portfolio/closeOrderSafety';
import {
  calculatePositionHealthScore,
  evaluatePositionObjective,
  buildPortfolioFinancialContext,
  calculateRemainingOpportunity,
  normalizePositionObjectivePct,
  DEFAULT_POSITION_MANAGEMENT_POLICY,
  type RemainingOpportunityLifecycle,
} from '@/lib/portfolio-intelligence';
import type { PositionObjectiveInput, PositionHealthScore, PortfolioObjective, PortfolioRecommendation, PortfolioFinancialContext, PortfolioPricingDecisionEvidence, PortfolioPricingFreshness } from '@/lib/portfolio-intelligence';
import { computePositionValuation, type PositionValuation } from '@/lib/positionValuation';
import { classifyPositionLifecycle } from '@/lib/portfolio/positionLifecycle';
import { envelopeIsLiveBracket, isDeadOrderStatus } from '@/lib/portfolio/complexEnvelope';
import { canonicalRecommendationPriority } from '@/lib/portfolio/canonicalRecommendationPresentation';
import { technicalAlignmentForStrategy, type TrendDirection } from '@/lib/portfolio/trendClassification';
import {
  classifyStopLossPolicy,
  evaluateStopBreach,
  isWithinStopGracePeriod,
  buildUnknownProvenancePolicy,
  matchesStopOrderIdentity,
  classifyQuoteQuality,
  type StopLossPolicy,
  type BreachObservation,
  type BrokerStopStatus,
  type QuoteQuality,
  type QuoteWidthEvidence,
  type StopAssessment,
} from '@/lib/portfolio/stopLossPolicy';
import { DEBIT_STOP_OBSERVE_ENABLED, evaluateDebitStop, type StopAcquisitionCompleteness } from '@/lib/portfolio/debitStopEvaluation';
import { fetchStopPolicies, positionStopPolicyKey } from './stopPolicyStore';
import { daysUntilNy, earningsOnOrBeforeExpiration } from '@/lib/scans/earningsPrecheck';
import {
  CONTRACT_MULTIPLIER,
  computeCreditPerContract,
  computeSignedNetPremium,
  isNetDebitStructure,
  calcPositionPop,
  calcPositionPopVsStrike,
  findShortLegStrikes,
  computeSideBuffers,
  computeCanonicalBuffer,
  resolveOptionLegPrice,
  resolveUnderlyingPrice,
  computePositionPnl,
  parseBrokerEntryPremium,
  aggregateBrokerPositionGreeks,
  isSingleLegEntrySnapshotGreekSignStale,
  hasCompleteEntryEconomics,
  hasSupportedCreditEntryEconomics,
  reliableSupportedMaxRisk,
} from '@/lib/portfolio/positionMetrics';

export const LS_PROFIT_TARGETS = 'hunter-profit-targets';


export const LS_ENTRY_SNAPSHOTS = 'hunter-entry-snapshots';


export function scorePortfolioPositionHealth(pos: Position): PositionHealthScore {
  return calculatePositionHealthScore({
    ...pos,
    positionId: pos.key,
  });
}


// PI-0006B: Net Edge decline vs. this position's own tracked peak, extracted
// as a shared helper since PI-0008A's Remaining Opportunity Engine reuses the
// exact same evidence (see its module doc: "no new calculations"). Both
// netEdgeLive/netEdgePeak already exist below in this file and are
// synchronous (pos.snapshotHistory is attached before either caller runs --
// see attachSnapshotHistory), so no new fetch/integration is needed.
import type { PositionLifecycleType } from '@/lib/portfolio/positionLifecycle';
import { normalizeIv } from '@/lib/scans/scan-utils';

// LEAPS (TE-0007D-adjacent fix): a standalone long call has no credit-received basis at all --
// it's a debit position, not a sold-premium one -- so it does not semantically belong in
// remaining-opportunity/credit-decay scoring, which is inherently about %-of-credit-captured for
// short-premium strategies. Narrowing here (rather than widening
// RemainingOpportunityLifecycle to include 'LEAPS') keeps that type's meaning intact: every value
// it accepts is a credit-based strategy shape. classifyPositionLifecycle's now-broader
// PositionLifecycleType is narrowed to this function's actual domain at the one point they meet.
function toRemainingOpportunityLifecycle(type: PositionLifecycleType): RemainingOpportunityLifecycle {
  return type === 'LEAPS' ? 'UNKNOWN' : type;
}

export function computeNetEdgeEvidence(pos: Position): { netEdgeDeclinePct: number | null; netEdgeNegative: boolean | null } {
  const liveEdge = netEdgeLive(pos);
  const peakEdge = netEdgePeak(pos);
  const netEdgeDeclinePct = liveEdge != null && peakEdge != null && peakEdge > 0
    ? ((liveEdge - peakEdge) / peakEdge) * 100
    : null;
  const netEdgeNegative = liveEdge != null ? liveEdge <= 0 : null;
  return { netEdgeDeclinePct, netEdgeNegative };
}


// PI-0014: marketable/executable pnl% -- same null-safe convention pnlPct
// itself already uses, but reads pos.closeNowPnl (credit - marketable
// buyback) instead of pos.pnl (credit - mid buyback). Null when closeValue
// is unavailable (one-sided market on some leg) -- never fabricated from
// mid. See lib/positionValuation and
// docs/design/PI-0014-Marketable-Pricing-Risk-Gating.md.
export function computeMarketablePnlPct(pos: Position): number | null {
  return hasSupportedCreditEntryEconomics(pos) && pos.closeNowPnl != null && pos.entryCredit != null
    ? (pos.closeNowPnl / pos.entryCredit) * 100
    : null;
}

export const MARKETABLE_QUOTE_MAX_AGE_MS = DEFAULT_POSITION_MANAGEMENT_POLICY.marketableQuoteMaxAgeMs;

export function deriveMarketableQuoteFreshness(
  quoteCapturedAt: string | null | undefined,
  now: Date = new Date(),
): PortfolioPricingFreshness {
  if (!quoteCapturedAt) return 'UNKNOWN';
  const capturedMs = Date.parse(quoteCapturedAt);
  if (!Number.isFinite(capturedMs)) return 'UNKNOWN';
  const ageMs = now.getTime() - capturedMs;
  // A future timestamp is not proof of freshness; tolerate only ordinary
  // sub-second clock skew.
  if (ageMs < -DEFAULT_POSITION_MANAGEMENT_POLICY.marketableQuoteFutureSkewToleranceMs) return 'UNKNOWN';
  return ageMs <= MARKETABLE_QUOTE_MAX_AGE_MS ? 'FRESH' : 'STALE';
}

export function extractBrokerQuoteTimestamp(item: Record<string, unknown>): string | null {
  const rawQuoteTime = item['updated-at'] ?? item['received-at'] ?? item.timestamp ?? null;
  if (typeof rawQuoteTime !== 'string' || !Number.isFinite(Date.parse(rawQuoteTime))) return null;
  return new Date(rawQuoteTime).toISOString();
}

export function derivePositionQuoteCapturedAt(
  legs: Array<{ symbol?: string | null }>,
  quoteCapturedAtBySymbol: Readonly<Record<string, string>>,
): string | null {
  if (legs.length === 0) return null;
  const legQuoteTimes = legs.map((leg) => quoteCapturedAtBySymbol[leg.symbol?.replace(/\s+/g, '') ?? ''] ?? null);
  return legQuoteTimes.every((value): value is string => value != null)
    ? legQuoteTimes.reduce((oldest, value) => Date.parse(value) < Date.parse(oldest) ? value : oldest)
    : null;
}


// PI-0014: purely observational mid/marketable valuation evidence -- see
// lib/positionValuation's types.ts doc. Whether marketable evidence changed
// a recommendation (liquidityTrapTriggered) is owned by evaluatePositionObjective()
// instead (PI-0014 follow-up, Product Owner review), not by this object.
// Null when currentValue or closeValue is unavailable, same convention
// those two fields already follow.
export function computeRawPositionValuation(pos: Position) {
  const maxRisk = reliableSupportedMaxRisk(pos);
  if (maxRisk == null || pos.entryCredit == null) return null;
  if (pos.currentValue == null || pos.closeValue == null) return null;
  return computePositionValuation({
    creditReceived: pos.entryCredit,
    midValue: pos.currentValue,
    marketableValue: pos.closeValue,
    maxRisk,
  });
}


// PI-0002: single canonical evaluation call. Returns both the legacy-shaped
// recommendation (unchanged output, for existing badges/priority list) and
// the new canonical objective (not yet rendered, wired through for later).
// PI-0014: also returns `valuation` -- the purely observational mid/marketable
// evidence object -- and `liquidityTrapTriggered`, owned by
// evaluatePositionObjective() itself (PI-0014 follow-up, Product Owner
// review: this is a decision-engine property, not a valuation property).
/** A single short put leg (a cash-secured put). A bought put or a spread is not one. */
/** DTE-CSP-CC-0001: a lone short put (CSP) or a lone short call that is not a PMCC short leg (covered call). Assignment is acceptable, so no 21-DTE roll. */
export function isCspOrCoveredCall(pos: Position): boolean {
  if ((pos.legs ?? []).length !== 1 || pos.legs[0]?.direction !== 'Short') return false;
  if (pos.strategy === 'PUT') return pos.legs[0]?.optionType === 'P';
  if (pos.strategy === 'CALL') return pos.legs[0]?.optionType === 'C' && !pos.isPmccShortLeg;
  return false;
}

function isLoneShortPut(pos: Position): boolean {
  return pos.strategy === 'PUT' && pos.legs.length === 1 && pos.legs[0]?.direction === 'Short' && pos.legs[0]?.optionType === 'P';
}

// RECO-UNIFY-0001A: the verdict inputs are now assembled by this one exported builder, so PositionFacts (lib/portfolio-facts) and the live
// recommendation read the very same object. scorePortfolioPositionObjective below only calls it and then the evaluator: no behavior change.
export function buildPositionObjectiveInput(
  pos: Position,
  now: Date = new Date(),
  priorPricingVerificationUnresolved = false,
  // PI-0006B-FOLLOWUP: closes the gap this function's own prior comment
  // documented ("technicalAlignment is deliberately NOT wired in this
  // slice"). Optional and defaults to undefined so every existing call
  // site (including tests) that doesn't pass a trend continues to behave
  // exactly as before -- technicalAlignmentForStrategy already returns
  // 'unknown' for a missing/undefined trend, so omitting this argument
  // is equivalent to the old always-unwired behavior, not a silent
  // behavior change.
  trendDirection?: TrendDirection,
): { input: PositionObjectiveInput; valuation: PositionValuation | null } {
  const supportedCreditEntry = hasSupportedCreditEntryEconomics(pos);
  const decisionPosition: Position = supportedCreditEntry ? pos : {
    ...pos,
    entryCredit: null,
    pnl: null,
    pnlPct: null,
    closeNowPnl: null,
    pop: null,
    hitTarget: false,
    targetPrice: 0,
    maxRiskReliable: false,
  };
  const healthScore = supportedCreditEntry ? (pos.healthScore ?? (
    typeof scorePortfolioPositionHealth === 'function'
      ? scorePortfolioPositionHealth(pos)
      : undefined
  )) : undefined;

  // PI-0006B-FOLLOWUP: technicalAlignment now wired through. trendDirection
  // is undefined whenever the caller has no fresh trend for this symbol
  // (batch fetch failed, or a call site hasn't been updated to pass one
  // yet) -- technicalAlignmentForStrategy's own 'unknown' fallback means
  // that's identical to this field's old always-omitted behavior, not a
  // new failure mode.
  const technicalAlignment = technicalAlignmentForStrategy(trendDirection ?? 'unknown', pos.strategy);
  const { netEdgeDeclinePct, netEdgeNegative } = computeNetEdgeEvidence(pos);

  // PI-0008B: reuses PI-0008A's Remaining Opportunity calculation (the exact
  // same inputs scorePortfolioRemainingOpportunity below already assembles)
  // so intent selection sees the same number Position Intelligence displays,
  // computed fresh at render time -- nothing new persisted onto Position.
  const { remainingOpportunityPct } = calculateRemainingOpportunity({
    creditReceived: supportedCreditEntry ? pos.entryCredit! : null,
    pnlPct: supportedCreditEntry ? normalizePositionObjectivePct(pos.pnlPct) : null,
    dte: pos.dte,
    buffer: normalizePositionObjectivePct(pos.buffer),
    healthScore: healthScore?.score ?? null,
    earningsDate: pos.earningsDate,
    expDate: pos.expDate,
    netEdgeDeclinePct,
    netEdgeNegative,
    lifecycleType: toRemainingOpportunityLifecycle(classifyPositionLifecycle(pos).type),
  });

  // PI-0014: computed here (not inside evaluatePositionObjective) because
  // this file already owns pos.closeNowPnl/pos.currentValue/pos.closeValue --
  // the Decision Engine only ever sees the already-normalized percentage,
  // never raw prices, matching how pnlPct itself is passed through today.
  const marketablePnlPct = supportedCreditEntry ? computeMarketablePnlPct(pos) : null;
  const valuation = computeRawPositionValuation(decisionPosition);

  const input: PositionObjectiveInput = {
    ...decisionPosition,
    creditReceived: supportedCreditEntry ? pos.entryCredit! : null,
    positionId: pos.key,
    healthScore,
    netEdgeDeclinePct,
    netEdgeNegative,
    // POP-0002: reuses decisionPosition.pop (already nulled above when this
    // position doesn't have supported credit-entry economics, same as
    // hitTarget/targetPrice on the same object) -- not pos.pop directly, so
    // the existing debit-safety fallback this function already has covers
    // this field too, without reimplementing that gate a second time.
    breakevenPop: decisionPosition.pop,
    remainingOpportunityPct,
    marketablePnlPct,
    liquidityTier: valuation?.liquidityTier ?? null,
    marketableQuoteQuality: derivePositionQuoteQuality(pos),
    marketableQuoteFreshness: deriveMarketableQuoteFreshness(pos.quoteCapturedAt, now),
    marketableQuoteCapturedAt: pos.quoteCapturedAt,
    priorPricingVerificationUnresolved,
    technicalAlignment,
    // POSITION-INTENT-0001: a lone short put set to Acquire or Wheel is meant to be assigned, so a paper loss is not a loss exit.
    noDteRoll: isCspOrCoveredCall(pos),
    assignmentPlanned: isLoneShortPut(pos) && (pos.intent === 'acquisition' || pos.intent === 'wheel') ? pos.intent : null,
  };

  return { input, valuation };
}

export function scorePortfolioPositionObjective(
  pos: Position,
  now: Date = new Date(),
  priorPricingVerificationUnresolved = false,
  trendDirection?: TrendDirection,
): { recommendation: PortfolioRecommendation; objective: PortfolioObjective | null; valuation: PositionValuation | null; liquidityTrapTriggered: boolean; pricingDecisionEvidence: PortfolioPricingDecisionEvidence } {
  const { input, valuation } = buildPositionObjectiveInput(pos, now, priorPricingVerificationUnresolved, trendDirection);
  const { objective, legacyRecommendation, liquidityTrapTriggered, pricingDecisionEvidence } = evaluatePositionObjective(input, now);
  return { recommendation: legacyRecommendation, objective, valuation, liquidityTrapTriggered, pricingDecisionEvidence };
}


// PI-0008A: Remaining Opportunity Engine -- a parallel, independent
// calculation from scorePortfolioPositionObjective above (not part of the
// Decision Engine; see remainingOpportunity.ts's module doc). Computed fresh
// at render time from the same already-available fields, the same way
// classifyPositionLifecycle(pos) already is at this file's Position
// Intelligence call site -- nothing is persisted onto Position.
export function scorePortfolioRemainingOpportunity(pos: Position) {
  const { netEdgeDeclinePct, netEdgeNegative } = computeNetEdgeEvidence(pos);
  const supportedCreditEntry = hasSupportedCreditEntryEconomics(pos);
  return calculateRemainingOpportunity({
    creditReceived: supportedCreditEntry ? pos.entryCredit! : null,
    // Same reading evaluatePositionObjective() applies to these two fields
    // (whole percentages, finite only -- PCT-UNITS-0001) -- keeps this
    // metric's captured/remaining percentages consistent with the
    // recommendation engine's own reading of the same position.
    pnlPct: supportedCreditEntry ? normalizePositionObjectivePct(pos.pnlPct) : null,
    dte: pos.dte,
    buffer: normalizePositionObjectivePct(pos.buffer),
    healthScore: pos.healthScore?.score ?? null,
    earningsDate: pos.earningsDate,
    expDate: pos.expDate,
    netEdgeDeclinePct,
    netEdgeNegative,
    lifecycleType: toRemainingOpportunityLifecycle(classifyPositionLifecycle(pos).type),
  });
}


// Fetches the full snapshot store and returns it keyed by position.key.
// Non-blocking caller handles failure by leaving history empty.
export async function fetchSnapshotStore(): Promise<Record<string, PositionSnapshot[]>> {
  const res = await fetch('/api/position-snapshots');
  if (!res.ok) throw new Error(`snapshot fetch ${res.status}`);
  const data = await res.json();
  return (data?.snapshots ?? {}) as Record<string, PositionSnapshot[]>;
}


// Attaches each position's snapshot history (sorted by date ascending) onto
// the position object so the card render can compute net-edge peak/trend.
//
// PI-0006B-FOLLOWUP: gained an optional trendStore parameter -- a
// symbol-keyed map of trend direction, as produced by
// lib/portfolio/trendFetch.ts's fetchTrendStore(). Defaults to an empty
// object so every existing caller (including tests) that doesn't pass
// one continues to behave exactly as before: technicalAlignmentForStrategy
// already treats a missing trend as 'unknown', the same as this field's
// old always-omitted state.
export function attachSnapshotHistory(
  positions: Position[],
  store: Record<string, PositionSnapshot[]>,
  previousPositions: Position[] = [],
  trendStore: Record<string, TrendDirection> = {},
): Position[] {
  const previousByKey = new Map(previousPositions.map(position => [position.key, position]));
  const enriched = positions.map(p => {
    const hist = store[p.key] ?? [];
    const sorted = [...hist].sort((a, b) => a.date.localeCompare(b.date));
    const withHistory = { ...p, snapshotHistory: sorted };
    const healthScore = scorePortfolioPositionHealth(withHistory);
    const withHealth = { ...withHistory, healthScore };
    const previous = previousByKey.get(p.key);
    const priorPricingVerificationUnresolved =
      previous?.pricingDecisionEvidence?.verificationUnresolved === true ||
      previous?.pricingDecisionEvidence?.status === 'VERIFY_PRICING' ||
      previous?.recommendation?.kind === 'verify-pricing';
    const trendDirection = trendStore[p.symbol.toUpperCase()];
    const { recommendation, objective, valuation, liquidityTrapTriggered, pricingDecisionEvidence } = scorePortfolioPositionObjective(withHealth, new Date(), priorPricingVerificationUnresolved, trendDirection);
    // TAKEPROFIT-BASIS-0001: a changed recommendation shows only once a second
    // consecutive refresh confirms it (urgent ones at once).
    const confirmed = confirmRecommendationChange(previous, { recommendation, portfolioObjective: objective });
    return { ...withHealth, ...confirmed, valuation, liquidityTrapTriggered, pricingDecisionEvidence };
  });
  return enriched.sort((a, b) => {
    const aPriority = canonicalRecommendationPriority(a.recommendation);
    const bPriority = canonicalRecommendationPriority(b.recommendation);
    return aPriority - bPriority || a.dte - b.dte;
  });
}


export async function fetchEntrySnapshots(): Promise<Record<string, EntrySnapshot>> {
  try {
    const res = await fetch('/api/position-entry-snapshots');
    if (!res.ok) return {};
    const data = await res.json();
    return data?.snapshots ?? {};
  } catch {
    return {};
  }
}


// Upserts entries server-side. The API route never overwrites an existing
// key, so this is safe to call speculatively (e.g. every page load for
// positions that turn out to already have a snapshot -- those are just
// skipped server-side).
export async function postEntrySnapshots(
  entries: { positionKey: string; snapshot: EntrySnapshot }[]
): Promise<Record<string, EntrySnapshot> | null> {
  if (entries.length === 0) return null;
  try {
    const res = await fetch('/api/position-entry-snapshots', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ entries }),
    });
    if (!res.ok) return null;
    const data = await res.json();
    return data?.snapshots ?? null;
  } catch {
    return null;
  }
}

// PM-0003: repairs stale-signed Greeks on entry snapshots that ALREADY
// exist -- postEntrySnapshots() above hard-skips any key that already has
// a stored snapshot (by design, for every other field), so a corrected
// snapshot pushed through it would be silently dropped and the bug would
// resurface on the next load. This calls the dedicated PATCH route, which
// can only touch deltaAtEntry/thetaAtEntry/gammaAtEntry/vegaAtEntry on an
// existing key -- never creates a new baseline, never touches any other
// field.
export async function repairEntrySnapshotGreeks(
  entries: { positionKey: string; greeks: { deltaAtEntry: number | null; thetaAtEntry: number | null; gammaAtEntry: number | null; vegaAtEntry: number | null } }[]
): Promise<Record<string, EntrySnapshot> | null> {
  if (entries.length === 0) return null;
  try {
    const res = await fetch('/api/position-entry-snapshots', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ entries }),
    });
    if (!res.ok) return null;
    const data = await res.json();
    return data?.snapshots ?? null;
  } catch {
    return null;
  }
}


// One-time migration: earlier versions of TradeEdge stored entry snapshots
// in this browser's localStorage only, which meant the Trade Evolution
// baseline never followed the trader to a different device. If old
// localStorage data is still present, push it up to Redis (server-side
// upsert skips anything that already exists there, so this can never
// clobber a real baseline), then clear the local copy so this doesn't
// re-run on every load.
export async function migrateLocalEntrySnapshotsIfNeeded(): Promise<void> {
  try {
    if (typeof localStorage === 'undefined') return;
    const raw = localStorage.getItem(LS_ENTRY_SNAPSHOTS);
    if (!raw) return;

    const localSnapshots: Record<string, EntrySnapshot> = JSON.parse(raw);
    const entries = Object.entries(localSnapshots).map(([positionKey, snapshot]) => ({
      positionKey,
      snapshot,
    }));
    if (entries.length === 0) {
      localStorage.removeItem(LS_ENTRY_SNAPSHOTS);
      return;
    }

    const result = await postEntrySnapshots(entries);
    if (result != null) {
      localStorage.removeItem(LS_ENTRY_SNAPSHOTS);
    }
  } catch {}
}


export function positionEntrySnapshotKey(pos: Pick<Position, 'accountNumber' | 'symbol' | 'expDate' | 'entryDate' | 'legs'>): string {
  const legsKey = pos.legs
    .map(l => `${l.direction[0]}${l.optionType}${l.strikePrice}x${Math.abs(l.quantity)}`)
    .sort()
    .join('|');
  return [pos.accountNumber, pos.symbol, pos.expDate, pos.entryDate ?? 'unknown', legsKey].join('::');
}


export async function attachEntrySnapshots(positions: Position[]): Promise<Position[]> {
  await migrateLocalEntrySnapshotsIfNeeded();

  const snapshots = await fetchEntrySnapshots();
  const toCreate: { positionKey: string; snapshot: EntrySnapshot }[] = [];
  const toRepair: { positionKey: string; greeks: { deltaAtEntry: number | null; thetaAtEntry: number | null; gammaAtEntry: number | null; vegaAtEntry: number | null } }[] = [];

  const enriched = positions.map(pos => {
    const key = positionEntrySnapshotKey(pos);
    let snap = snapshots[key];

    // PM-0003: an EXISTING single-leg snapshot can still be wrong -- not
    // missing, but captured under an earlier, buggy sign convention (see
    // isSingleLegEntrySnapshotGreekSignStale's doc comment in
    // positionMetrics.ts). Detect and self-heal by recapturing fresh
    // Greeks for that snapshot. Queued into toRepair (PATCH), NOT toCreate
    // (POST) -- POST hard-skips any key that already exists, by design,
    // so a "corrected" snapshot pushed through it would be silently
    // dropped and the bug would resurface on the next load.
    if (snap && pos.legs.length === 1) {
      const stale = isSingleLegEntrySnapshotGreekSignStale(pos.legs[0], snap);
      if (stale) {
        const greeks = {
          deltaAtEntry: pos.netDelta ?? null,
          thetaAtEntry: pos.theta ?? null,
          gammaAtEntry: pos.gamma ?? null,
          vegaAtEntry: pos.netVega ?? null,
        };
        snap = { ...snap, ...greeks };
        snapshots[key] = snap;
        toRepair.push({ positionKey: key, greeks });
      }
    }

    if (!snap) {
      snap = {
        key,
        createdAt: new Date().toISOString(),
        symbol: pos.symbol,
        strategy: pos.strategy,
        expDate: pos.expDate,
        entryDate: pos.entryDate,
        ivAtEntry: pos.iv ?? null,
        ivrAtEntry: pos.ivr ?? null,
        popAtEntry: getCurrentPop(pos),
        deltaAtEntry: pos.netDelta ?? null,
        thetaAtEntry: pos.theta ?? null,
        gammaAtEntry: pos.gamma ?? null,
        vegaAtEntry: pos.netVega ?? null,
        stockPriceAtEntry: pos.stockPrice ?? null,
        otmAtEntry: pos.buffer ?? null,
        dteAtEntry: pos.entryDte ?? pos.dte ?? null,
      };
      snapshots[key] = snap;
      toCreate.push({ positionKey: key, snapshot: snap });
    }

    return {
      ...pos,
      entrySnapshotKey: key,
      entrySnapshotCreatedAt: snap.createdAt,
      ivAtEntry: snap.ivAtEntry ?? null,
      ivrAtEntry: snap.ivrAtEntry ?? null,
      popAtEntry: snap.popAtEntry ?? null,
      deltaAtEntry: snap.deltaAtEntry ?? null,
      thetaAtEntry: snap.thetaAtEntry ?? null,
      gammaAtEntry: snap.gammaAtEntry ?? null,
      vegaAtEntry: snap.vegaAtEntry ?? null,
      stockPriceAtEntry: snap.stockPriceAtEntry ?? null,
      otmAtEntry: snap.otmAtEntry ?? null,
      dteAtEntry: snap.dteAtEntry ?? pos.entryDte ?? null,
    };
  });

  if (toCreate.length > 0) {
    await postEntrySnapshots(toCreate);
  }
  if (toRepair.length > 0) {
    await repairEntrySnapshotGreeks(toRepair);
  }

  return enriched;
}


// ── Position Loading ───────────────────────────────────────────────────────
export function parseOptionSymbol(sym: string): { optionType: 'P' | 'C'; strikePrice: number } {
  const match = sym.trim().replace(/\s+/g, '').match(/^([A-Z/]+)(\d{6})([CP])(\d{8})$/);
  if (!match) return { optionType: 'C', strikePrice: 0 };
  return { optionType: match[3] as 'P' | 'C', strikePrice: parseInt(match[4], 10) / 1000 };
}


export function calculateSpreadCredit(legs: Pick<PositionLeg, 'direction' | 'quantity' | 'avgOpenPrice'>[]): number | null {
  // Returns the actual net opening credit for the whole position in dollars.
  // TT leg prices are per-share option prices; multiply by contracts * 100.
  // PM-0001: this floors a net debit to $0.00 for backward-compatible
  // display -- callers that need to detect/guard against a debit structure
  // (rather than just display a magnitude) must use computeSignedNetPremium
  // + isNetDebitStructure on the SAME legs, not infer it from this floored
  // value (see loadPositions' isNetDebit guard).
  const signed = computeSignedNetPremium(legs);
  return signed == null ? null : Math.max(0, signed);
}


export function sideGrossRisk(
  shorts: PositionLeg[],
  longs: PositionLeg[],
  side: 'P' | 'C'
): number {
  // Gross risk before credit for verticals on one side, in dollars.
  // For puts: short strike should be above long strike. For calls: short strike should be below long strike.
  const availableLongs = longs
    .filter(l => l.optionType === side && l.strikePrice > 0 && l.quantity > 0)
    .map(l => ({ ...l, remainingQty: Math.abs(l.quantity) }))
    .sort((a, b) => side === 'P' ? b.strikePrice - a.strikePrice : a.strikePrice - b.strikePrice);

  let gross = 0;
  const orderedShorts = shorts
    .filter(s => s.optionType === side && s.strikePrice > 0 && s.quantity > 0)
    .sort((a, b) => side === 'P' ? b.strikePrice - a.strikePrice : a.strikePrice - b.strikePrice);

  for (const short of orderedShorts) {
    let remainingShortQty = Math.abs(short.quantity);
    for (const long of availableLongs) {
      if (remainingShortQty <= 0) break;
      if (long.remainingQty <= 0) continue;
      const protects = side === 'P'
        ? long.strikePrice < short.strikePrice
        : long.strikePrice > short.strikePrice;
      if (!protects) continue;

      const matchedQty = Math.min(remainingShortQty, long.remainingQty);
      gross += Math.abs(short.strikePrice - long.strikePrice) * 100 * matchedQty;
      remainingShortQty -= matchedQty;
      long.remainingQty -= matchedQty;
    }

    // If any short contracts are unprotected, treat them as naked risk for margin display.
    // This keeps the number conservative instead of incorrectly showing $0 risk.
    if (remainingShortQty > 0) gross += short.strikePrice * 100 * remainingShortQty;
  }

  return gross;
}


export function calculateMaxRisk(legs: PositionLeg[], creditReceived: number, strategy: string): number {
  const shorts = legs.filter(l => l.direction === 'Short');
  const longs = legs.filter(l => l.direction === 'Long');

  const putGross = sideGrossRisk(shorts, longs, 'P');
  const callGross = sideGrossRisk(shorts, longs, 'C');

  let grossRisk = 0;
  if (strategy === 'IC') {
    // An iron condor can only lose on one side at expiration, so use the larger side, not both.
    grossRisk = Math.max(putGross, callGross);
  } else if (strategy === 'BPS' || strategy === 'PUT') {
    grossRisk = putGross;
  } else if (strategy === 'BCS' || strategy === 'CALL') {
    grossRisk = callGross;
  } else {
    grossRisk = putGross + callGross;
  }

  return Math.max(0, Math.round((grossRisk - Math.abs(creditReceived)) * 100) / 100);
}


export function normalizeOccSymbol(symbol: string): string { return String(symbol ?? '').replace(/\s+/g, '').trim(); }


export function normalizeOrderAction(action: string): string { return String(action ?? '').replace(/[-_]/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase(); }


export function isBuyToCloseAction(action: string): boolean { const n = normalizeOrderAction(action); return n === 'buy to close' || n === 'btc'; }


export function isStopOrder(order: GtcOrder): boolean { return Boolean(order.stopPrice) || order.orderType.toLowerCase().includes('stop'); }


export function pickOrderField(o: any, keys: string[]): string | null {
  for (const key of keys) { const v = o?.[key]; if (v !== undefined && v !== null && String(v).trim() !== '') return String(v); }
  return null;
}


export function mapGtcOrder(o: any, parentTif?: string, parentComplexId?: string): GtcOrder {
  // Collect legs from direct legs array OR from nested orders' legs (automation/complex orders)
  let legs = (o?.legs ?? []).map((l: any) => ({ symbol: normalizeOccSymbol(String(l?.symbol ?? '')), action: String(l?.action ?? ''), quantity: finitePositiveWhole(l?.quantity), ratio: finitePositiveWhole(l?.['quantity-ratio'] ?? l?.ratio ?? 1) }));
  if (legs.length === 0) {
    for (const nested of o?.orders ?? []) {
      const nestedLegs = (nested?.legs ?? []).map((l: any) => ({ symbol: normalizeOccSymbol(String(l?.symbol ?? '')), action: String(l?.action ?? ''), quantity: finitePositiveWhole(l?.quantity), ratio: finitePositiveWhole(l?.['quantity-ratio'] ?? l?.ratio ?? 1) }));
      legs = legs.concat(nestedLegs);
    }
  }
  const tif = String(o?.['time-in-force'] ?? o?.timeInForce ?? parentTif ?? '');
  // complex-order-id comes from TT on individual orders; parentComplexId comes from collectRawOrders
  const complexOrderId = o?.['complex-order-id']
    ? String(o['complex-order-id'])
    : parentComplexId
    ? String(parentComplexId)
    : undefined;
  return {
    id: String(o?.id ?? ''),
    price: String(o?.price ?? o?.['limit-price'] ?? ''),
    stopPrice: pickOrderField(o, ['stop-trigger', 'stop-price', 'stopPrice', 'stop', 'trigger-price']),
    orderType: String(o?.['order-type'] ?? o?.orderType ?? ''),
    timeInForce: tif,
    legs,
    complexOrderId,
    // TE-0002: raw broker status, used to detect an authoritative
    // triggered/filled stop -- see mapBrokerStopStatus.
    status: o?.status != null ? String(o.status) : null,
    accountNumber: pickOrderField(o, ['account-number', 'accountNumber']),
    priceEffect: pickOrderField(o, ['price-effect', 'priceEffect']),
    sourceEndpoint: o?._sourceEndpoint === '/orders/live' || o?._sourceEndpoint === '/complex-orders' ? o._sourceEndpoint : 'unknown',
  };
}

function finitePositiveWhole(value: unknown): number | null {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}


export function collectRawOrders(raw: any): any[] {
  const out: any[] = [];
  const visit = (order: any, parentTif?: string, parentComplexId?: string) => {
    if (!order || typeof order !== 'object') return;
    const tif = String(order?.['time-in-force'] ?? order?.timeInForce ?? parentTif ?? '');
    // Collect this order if it has direct legs
    if (Array.isArray(order.legs) && order.legs.length > 0) {
      // Inject complex-order-id from parent if not already set on the order
      const complexId = order['complex-order-id'] ?? parentComplexId;
      out.push({ ...order, 'complex-order-id': complexId, _inheritedTif: tif, _parentComplexId: parentComplexId });
    }
    // For complex/automation orders: also collect as a combined order with all nested legs merged
    if (Array.isArray(order.orders) && order.orders.length > 0) {
      const allLegs: any[] = [];
      for (const nested of order.orders) allLegs.push(...(nested?.legs ?? []));
      if (allLegs.length > 0) {
        out.push({ ...order, legs: allLegs, _inheritedTif: tif, _isCombined: true });
      }
      // Pass this order's ID as the parentComplexId to its nested orders
      const thisComplexId = String(order.id ?? parentComplexId ?? '');
      for (const nested of order.orders) visit(nested, tif, thisComplexId);
    }
  };
  for (const item of raw?.data?.items ?? []) visit(item);
  return out;
}


export function findProfitGtcOrder(positionLegs: PositionLeg[], gtcOrders: GtcOrder[]): GtcOrder | null {
  // Find a GTC limit order (not a stop) that has Buy to Close on the short leg.
  // Also matches automation/complex orders where legs are combined from sub-orders.
  const shortLeg = positionLegs.find(l => l.direction === 'Short');
  if (!shortLeg?.symbol) return null;
  const shortSymbol = normalizeOccSymbol(shortLeg.symbol);
  // ORDER-FRESH-0001: a finished order, or a complex-order wrapper with no price of its own, is not a working close.
  return gtcOrders.find(order =>
    !isDeadOrderStatus(order.status) &&
    parseFloat(order.price) > 0 &&
    !isStopOrder(order) &&
    (order.orderType.toLowerCase().includes('limit') || order.orderType === '') &&
    order.legs.some(leg =>
      normalizeOccSymbol(leg.symbol) === shortSymbol && isBuyToCloseAction(leg.action)
    )
  ) ?? null;
}


export async function fetchAllComplexOrders(accountNumber: string, token: string): Promise<any> {
  // Paginate through all complex orders — TT defaults to 10/page
  const allItems: any[] = [];
  let page = 0;
  while (true) {
    const data = await ttFetch(`/accounts/${accountNumber}/complex-orders?page-offset=${page}&per-page=50`, token);
    const items = data?.data?.items ?? [];
    allItems.push(...items);
    const pagination = data?.pagination;
    if (!pagination || page >= (pagination['total-pages'] ?? 1) - 1) break;
    page++;
  }
  return { data: { items: allItems } };
}


export async function fetchGtcOrders(
  accountNumber: string,
  token: string,
  evidence?: { rawLiveOrders: any[] | null; rawComplexOrders: any[] | null },
): Promise<GtcOrder[]> {
  try {
    // Use /orders/live only — it returns working + recent 24h orders.
    // ?status=Open and ?per-page=250 are invalid params that return 400.
    const [liveResult, complexResult] = evidence
      ? [
          evidence.rawLiveOrders === null
            ? { status: 'rejected', reason: new Error('Live orders unavailable') }
            : { status: 'fulfilled', value: { data: { items: evidence.rawLiveOrders } } },
          evidence.rawComplexOrders === null
            ? { status: 'rejected', reason: new Error('Complex orders unavailable') }
            : { status: 'fulfilled', value: { data: { items: evidence.rawComplexOrders } } },
        ] as PromiseSettledResult<any>[]
      : await Promise.allSettled([
          ttFetch(`/accounts/${accountNumber}/orders/live`, token),
          fetchAllComplexOrders(accountNumber, token),
        ]);

    // Build a map from individual order ID → complex order ID
    // Orders from /orders/live don't have complex-order-id, but we can look them up
    // by matching their ID against nested orders in the complex orders response
    const individualToComplexId: Record<string, string> = {};
    if (complexResult.status === 'fulfilled') {
      for (const complexOrder of complexResult.value?.data?.items ?? []) {
        // GTC-STALE-COMPLEX-0001: an envelope with fewer than two orders that can still work is a leftover, not a
        // bracket. Its surviving order is a plain order, so it gets no complex id (and is never refused as a bracket).
        if (!envelopeIsLiveBracket(complexOrder)) continue;
        const complexId = String(complexOrder.id);
        for (const nestedOrder of complexOrder.orders ?? []) {
          if (nestedOrder.id) {
            individualToComplexId[String(nestedOrder.id)] = complexId;
          }
        }
      }
    }

    const requests = [liveResult, complexResult];
    const endpoints = ['/orders/live', '/complex-orders'] as const;
    const rawOrders = requests.flatMap((r, index) => r.status === 'fulfilled'
      ? collectRawOrders(r.value).map(order => ({ ...order, _sourceEndpoint: endpoints[index] }))
      : []);
    // Inject complexOrderId for orders that came from /orders/live
    rawOrders.forEach(o => {
      if (!o['complex-order-id'] && individualToComplexId[String(o.id)]) {
        o['complex-order-id'] = individualToComplexId[String(o.id)];
      }
    });
    const seen = new Set<string>();
    return rawOrders.map(o => mapGtcOrder(o, o._inheritedTif, o._parentComplexId)).filter(order => {
      const tif = order.timeInForce.toUpperCase();
      const type = order.orderType.toLowerCase();
      // Parent OCO envelope has no tif/type — check nested sub-orders
      // Accept if any nested order has GTC tif, or if tif is empty (parent envelope)
      const isGtcTif = tif === 'GTC' || tif === '' || tif === 'PENDING';
      const isLimitOrStop = type.includes('limit') || type.includes('stop') || type === '';
      // Bug fix: the prior version excluded on (!isGtcTif || !isLimitOrStop)
      // ONLY when legs.length === 0 -- but the very next line unconditionally
      // excludes every legs.length === 0 order anyway, making the TIF/type
      // check dead code for every order that actually has legs (i.e. nearly
      // every real order). That let ANY order -- a Day order, a Market
      // order, anything with legs -- pass straight through as if it were a
      // GTC close, which is what produced a false "GTC Live" badge on a
      // position with zero real working orders. Both checks now apply
      // unconditionally, in order.
      if (order.legs.length === 0) return false;
      if (!isGtcTif || !isLimitOrStop) return false;
      const key = `${order.id}|${order.orderType}|${order.price}|${order.stopPrice ?? ''}|${order.legs.map(l => `${l.symbol}:${l.action}`).join(',')}`;
      if (seen.has(key)) return false;
      seen.add(key); return true;
    });
  } catch { return []; }
}

/** Lossless stop-evaluation projection. Unlike fetchGtcOrders this does not
 * discard orders because of TIF, status, type, or malformed fields: those
 * facts are classification evidence and must remain visible to the assessor. */
export function collectStopOrderEvidence(evidence: { rawLiveOrders: any[] | null; rawComplexOrders: any[] | null }): GtcOrder[] {
  const inputs = [
    { endpoint: '/orders/live' as const, items: evidence.rawLiveOrders },
    { endpoint: '/complex-orders' as const, items: evidence.rawComplexOrders },
  ];
  const seen = new Set<string>();
  const orders: GtcOrder[] = [];
  for (const input of inputs) {
    if (input.items === null) continue;
    const raw = collectRawOrders({ data: { items: input.items } });
    for (const item of raw) {
      const order = mapGtcOrder({ ...item, _sourceEndpoint: input.endpoint }, item._inheritedTif, item._parentComplexId);
      if (order.legs.length === 0) continue;
      const key = `${order.id}|${order.complexOrderId ?? ''}|${order.orderType}|${order.stopPrice ?? ''}|${order.legs.map(leg => `${leg.symbol}:${leg.action}:${leg.quantity ?? ''}:${leg.ratio ?? ''}`).join(',')}`;
      if (seen.has(key)) continue;
      seen.add(key);
      orders.push(order);
    }
  }
  return orders;
}


// TE-0002 corrective round 2: resolves the ACTUAL nested stop-order id (and
// the parent complex-order id) from a raw OCO submission response, using
// the exact same collectRawOrders/mapGtcOrder/isStopOrder parsing this
// module already applies to GET /complex-orders data -- so identity
// resolved at submit time is guaranteed consistent with identity resolved
// at reload time, rather than two independently-guessed parsing paths.
//
// Previously this defect persisted the PARENT complex-order id as the
// recorded policy's `brokerOrderId`, but classifyPositionStopLoss matches
// GtcOrder.id -- the nested stop leg's OWN id -- so the recorded policy
// could never match on reload and silently fell back to
// UNKNOWN_PROVENANCE/TOO_TIGHT even for a stop TradeEdge had just placed.
//
// Returns `stopOrderId: null` (never a fabricated id) if the broker
// response doesn't echo back a parseable nested stop order -- callers must
// still persist `complexOrderId` as a fallback identity signal in that
// case; see matchesStopOrderIdentity.
export function resolveOcoStopOrderId(complexOrderSubmissionResult: any): { complexOrderId: string | null; stopOrderId: string | null } {
  const envelope = complexOrderSubmissionResult?.data?.['complex-order'] ?? complexOrderSubmissionResult?.data ?? null;
  if (!envelope || typeof envelope !== 'object') return { complexOrderId: null, stopOrderId: null };

  const complexOrderId = envelope.id != null ? String(envelope.id) : null;

  const rawOrders = collectRawOrders({ data: { items: [envelope] } });
  const reconstructed = rawOrders.map(o => mapGtcOrder(o, o._inheritedTif, o._parentComplexId));
  const stopEntry = reconstructed.find(isStopOrder);

  return { complexOrderId, stopOrderId: stopEntry?.id || null };
}

// TE-0002 corrective round: replaces the old `live | loose` interpretation
// (which classified EVERY stop at or below 2x credit as "live" -- so a
// 1.25x-credit stop, materially tighter than the documented entry rule,
// passed silently). Delegates classification to the canonical, pure
// lib/portfolio/stopLossPolicy.ts module; this function's job is purely to
// (1) find the matching broker order and (2) resolve whether TradeEdge has
// a recorded policy for it that still matches its live order id.
//
// `recordedPolicy` is the caller-resolved provenance record for this
// position's key (see stopPolicyStore.positionStopPolicyKey) -- passed in
// rather than fetched here so this function stays synchronous/pure and
// testable without a network mock. Callers that have no policy store
// available (or are calling before the store has loaded) should pass
// `null`, which correctly falls through to UNKNOWN_PROVENANCE/TOO_TIGHT.
//
// `stopLossStatus` (the legacy 'live'|'loose'|'none'|'unknown' bucket) is
// still populated for backward compatibility with existing consumers (e.g.
// lib/portfolio-intelligence/health/score.ts) -- derived FROM the new
// classification, never the other way around:
//   NO_STOP             -> 'none'
//   ALIGNED              -> 'live'
//   TOO_TIGHT             -> 'live'   (a working stop still exists; it is
//                                      tighter than the deterministic
//                                      default, which the health scorer
//                                      doesn't need to distinguish from
//                                      "has protection" -- getRecommendation
//                                      and the UI use stopLossClassification
//                                      directly for the corrected behavior)
//   TOO_LOOSE             -> 'loose'  (matches the legacy "loose" meaning)
//   UNKNOWN_PROVENANCE     -> 'unknown'
//   INVALID                -> 'unknown'
export function classifyPositionStopLoss(
  position: Pick<Position, 'legs' | 'creditReceived' | 'quantity' | 'entryCredit' | 'entryEconomicsComplete' | 'entryPriceEffect'> & Partial<Pick<Position, 'accountNumber' | 'identity' | 'structureAmbiguous'>>,
  gtcOrders: GtcOrder[],
  recordedPolicy: StopLossPolicy | null = null,
  options: {
    completeness?: StopAcquisitionCompleteness;
    debitObservationEnabled?: boolean;
    debitQuote?: { executableBid: number | null; ask: number | null; quoteTime: string | null; now?: Date };
  } = {},
): StopLossInfo {
  const completeness = options.completeness ?? { liveOrdersAvailable: true, complexOrdersAvailable: true };
  const evidenceComplete = completeness.liveOrdersAvailable && completeness.complexOrdersAvailable;
  const positionEvidence = {
    accountNumber: position.accountNumber ?? '',
    occSymbol: position.legs.length === 1 ? position.legs[0].symbol : null,
    side: position.legs.length === 1 ? position.legs[0].direction : position.legs.length > 1 ? 'Mixed' as const : 'Unknown' as const,
    optionType: position.legs.length === 1 ? position.legs[0].optionType : null,
    quantity: Number.isInteger(position.quantity) && position.quantity > 0 ? position.quantity : null,
  };
  // RAW-EVIDENCE-SCOPE-0001 -- gtcOrders is the account-wide order feed
  // (collected once per page load, shared across every position's
  // classifyPositionStopLoss call -- see the caller). Displaying it
  // unfiltered here dumped hundreds of orders across dozens of unrelated
  // tickers into every single position's "Stop Evidence" panel. This is
  // DISPLAY-ONLY scoping: the actual protective-stop MATCH further below
  // in this function already searches the full, unfiltered gtcOrders by
  // shortSymbol -- untouched by this filter, so matching/classification
  // behavior is unaffected. Scoped to any leg of THIS position (not just
  // the short leg used for matching), since a trader reviewing raw
  // evidence for a spread reasonably expects to see orders touching
  // either leg, not only the one used for stop-matching.
  const positionSymbols = new Set(position.legs.map(l => normalizeOccSymbol(l.symbol)));
  const rawOrders = gtcOrders
    .filter(order => order.legs.some(leg => positionSymbols.has(normalizeOccSymbol(leg.symbol))))
    .map(order => ({
      accountNumber: order.accountNumber ?? null, orderId: order.id,
      complexOrderId: order.complexOrderId ?? null, sourceEndpoint: order.sourceEndpoint ?? 'unknown' as const,
      status: order.status ?? null, orderType: order.orderType, timeInForce: order.timeInForce,
      priceEffect: order.priceEffect ?? null,
      triggerPrice: Number.isFinite(Number(order.stopPrice)) ? Number(order.stopPrice) : null,
      limitPrice: Number.isFinite(Number(order.price)) ? Number(order.price) : null,
      legs: order.legs.map(leg => ({ symbol: leg.symbol, action: leg.action, quantity: leg.quantity ?? null, ratio: leg.ratio ?? null })),
    }));
  const buildAssessment = (args: {
    classification: StopAssessment['classification']; reasonCode: string; explanation: string;
    matchedOrder?: GtcOrder | null; ambiguousOrderIds?: string[]; displayPolicy?: StopLossPolicy | null;
  }): StopAssessment => ({
    classification: args.classification,
    applicability: args.classification === 'NOT_EVALUATED' ? 'NOT_EVALUATED' : 'CREDIT',
    reasonCode: args.reasonCode, explanation: args.explanation, evidenceComplete,
    matchedOrderId: args.matchedOrder?.id ?? null,
    ambiguousOrderIds: args.ambiguousOrderIds ?? [],
    rawEvidence: {
      position: positionEvidence,
      sources: [
        { endpoint: '/orders/live', available: completeness.liveOrdersAvailable },
        { endpoint: '/complex-orders', available: completeness.complexOrdersAvailable },
      ],
      orders: rawOrders,
      executableBid: null, quoteTime: null, quoteFresh: null,
    },
    derivedAssessment: {
      matchResult: (args.ambiguousOrderIds?.length ?? 0) > 0 ? 'AMBIGUOUS' : args.matchedOrder ? (args.classification === 'INVALID' ? 'INVALID' : 'MATCHED') : 'NO_MATCH',
      policySource: args.displayPolicy?.source ?? 'NONE',
      policyAnchor: args.displayPolicy ? args.displayPolicy.anchorBasis : null,
      expectedTrigger: args.displayPolicy?.triggerPrice ?? null,
      actualTrigger: args.matchedOrder ? (Number.isFinite(Number(args.matchedOrder.stopPrice)) ? Number(args.matchedOrder.stopPrice) : null) : null,
      variance: args.displayPolicy && args.matchedOrder && Number.isFinite(Number(args.matchedOrder.stopPrice)) ? Number(args.matchedOrder.stopPrice) - args.displayPolicy.triggerPrice : null,
      blockingExplanation: ['NOT_EVALUATED', 'UNSUPPORTED', 'INVALID'].includes(args.classification) ? args.explanation : null,
    },
  });

  if (position.entryPriceEffect === 'Debit') {
    const assessment = evaluateDebitStop({
      position: { ...position, accountNumber: position.accountNumber ?? '', identity: position.identity ?? null, structureAmbiguous: position.structureAmbiguous ?? false },
      orders: gtcOrders,
      completeness,
      quote: options.debitQuote ?? { executableBid: null, ask: null, quoteTime: null },
      policy: null,
      enabled: options.debitObservationEnabled === true,
    });
    return { status: assessment.classification === 'NO_STOP' ? 'none' : 'unknown', price: assessment.derivedAssessment.actualTrigger, policy: null, displayPolicy: assessment.derivedAssessment.actualTrigger != null ? buildUnknownProvenancePolicy(assessment.derivedAssessment.actualTrigger, assessment.matchedOrderId) : null, classification: assessment.classification, orderId: assessment.matchedOrderId, orderStatus: assessment.matchedOrderId ? gtcOrders.find(order => order.id === assessment.matchedOrderId)?.status ?? null : null, assessment };
  }
  if (!hasSupportedCreditEntryEconomics(position)) {
    const assessment = buildAssessment({ classification: 'NOT_EVALUATED', reasonCode: 'CREDIT_ENTRY_ECONOMICS_UNAVAILABLE', explanation: 'Stop not evaluated — required broker evidence is unavailable or ambiguous.' });
    return { status: 'unknown', price: null, policy: null, displayPolicy: null, classification: 'NOT_EVALUATED', orderId: null, orderStatus: null, assessment };
  }
  const shortLeg = position.legs.find(l => l.direction === 'Short');
  if (!shortLeg?.symbol) {
    const assessment = buildAssessment({ classification: 'UNSUPPORTED', reasonCode: 'CREDIT_STRUCTURE_UNSUPPORTED', explanation: 'Stop evaluation is not supported for this position structure.' });
    assessment.applicability = 'UNSUPPORTED';
    assessment.derivedAssessment.matchResult = 'NOT_APPLICABLE';
    return { status: 'unknown', price: null, policy: null, displayPolicy: null, classification: 'UNSUPPORTED', orderId: null, orderStatus: null, assessment };
  }
  // ES-0001: canonical quantity, not this one arbitrary leg's own quantity.
  const creditPerContract = position.quantity > 0 ? position.entryCredit! / (position.quantity * 100) : position.entryCredit! / 100;
  const shortSymbol = normalizeOccSymbol(shortLeg.symbol);
  const matches = gtcOrders.filter(order =>
    isStopOrder(order) && order.legs.some(leg => normalizeOccSymbol(leg.symbol) === shortSymbol && isBuyToCloseAction(leg.action))
  );

  if (matches.length > 1) {
    const assessment = buildAssessment({ classification: 'NOT_EVALUATED', reasonCode: 'AMBIGUOUS_PROTECTIVE_STOPS', explanation: 'Stop not evaluated — required broker evidence is unavailable or ambiguous.', ambiguousOrderIds: matches.map(order => order.id) });
    return { status: 'unknown', price: null, policy: null, displayPolicy: null, classification: 'NOT_EVALUATED', orderId: null, orderStatus: null, assessment };
  }
  const match = matches[0];

  if (!match) {
    const classification = evidenceComplete ? 'NO_STOP' : 'NOT_EVALUATED';
    const explanation = evidenceComplete ? 'No matching protective stop found.' : 'Stop not evaluated — required broker evidence is unavailable or ambiguous.';
    const assessment = buildAssessment({ classification, reasonCode: evidenceComplete ? 'NO_MATCHING_PROTECTIVE_STOP' : 'ORDER_FEED_INCOMPLETE', explanation });
    return { status: classification === 'NO_STOP' ? 'none' : 'unknown', price: null, policy: null, displayPolicy: null, classification, orderId: null, orderStatus: null, assessment };
  }

  const orderPrice = parseFloat(match.stopPrice ?? match.price);
  const hasStopOrder = true;
  const orderTriggerPrice = isNaN(orderPrice) ? null : orderPrice;

  // Only trust the recorded policy if it was created for THIS live order --
  // a stale record (order replaced outside TradeEdge, or replaced by
  // TradeEdge itself for a NEW order id) must never be misattributed. See
  // classifyStopLossPolicy's doc comment: a mismatch already falls through
  // to UNKNOWN_PROVENANCE/TOO_TIGHT on its own, but resolving it to `null`
  // here keeps the returned `policy` (used for DISPLAY) honest too.
  //
  // TE-0002 corrective round 2: for an OCO-submitted stop, the recorded
  // policy's `brokerOrderId` may only be the nested stop leg's own id (the
  // one `match.id` here also carries -- see mapGtcOrder) -- but if that
  // extraction wasn't possible at submission time, matchesStopOrderIdentity
  // also accepts a match on the shared OCO `complexOrderId`, which is still
  // a real, non-fabricated identity check (see that function's doc
  // comment).
  const matchedPolicy = recordedPolicy && matchesStopOrderIdentity(recordedPolicy, { id: match.id, complexOrderId: match.complexOrderId ?? null })
    ? recordedPolicy
    : null;

  const classification = classifyStopLossPolicy({
    hasStopOrder,
    orderTriggerPrice,
    policy: matchedPolicy,
    creditPerContract,
  });

  const legacyStatus: StopStatus =
    classification === 'NO_STOP' ? 'none' :
    classification === 'TOO_LOOSE' ? 'loose' :
    classification === 'ALIGNED' || classification === 'TOO_TIGHT' ? 'live' :
    'unknown';

  // For display, always resolve to SOME StopLossPolicy object so the UI
  // never has to re-derive a basis from price/credit itself -- but an
  // unmatched/absent record resolves to an explicit UNKNOWN-basis policy,
  // never a fabricated one. This is DISPLAY-ONLY -- see StopLossInfo's doc
  // comment. It is never returned through the `policy` (enforcement) field.
  const displayPolicy = matchedPolicy ?? (orderTriggerPrice != null ? buildUnknownProvenancePolicy(orderTriggerPrice, match.id, match.complexOrderId ?? null) : null);

  // TE-0002 corrective round 3: `policy` (enforcement) is now gated on
  // classification, not merely on whether a matchedPolicy record exists.
  // ALIGNED and TOO_LOOSE are the only two classifications reachable when
  // the recorded policy's identity AND live price both check out against
  // the broker order -- every other classification (including TOO_TIGHT and
  // UNKNOWN_PROVENANCE, which CAN still occur even when matchedPolicy is
  // non-null, e.g. a stale record whose price no longer matches what's
  // actually live) must never reach evaluateStopBreach() as an
  // authoritative threshold. See classifyStopLossPolicy's branches above:
  // TOO_TIGHT/UNKNOWN_PROVENANCE can be returned from the "stale record"
  // path even with a matchedPolicy in hand, precisely because the *price*
  // provenance -- not just the order id -- failed to verify.
  const enforcementPolicy =
    (classification === 'ALIGNED' || classification === 'TOO_LOOSE') && matchedPolicy
      ? matchedPolicy
      : null;

  return {
    status: legacyStatus,
    price: orderTriggerPrice,
    policy: enforcementPolicy,
    displayPolicy,
    classification,
    orderId: match.id || null,
    orderStatus: match.status ?? null,
    assessment: buildAssessment({
      classification,
      reasonCode: `CREDIT_STOP_${classification}`,
      explanation: classification === 'INVALID'
        ? 'A candidate stop was found, but its fields are malformed, contradictory, or unsafe.'
        : classification === 'UNKNOWN_PROVENANCE'
          ? 'A working stop exists, but its policy provenance is not verified.'
          : classification === 'NO_STOP' ? 'No matching protective stop found.' : `Credit stop is ${classification.toLowerCase().replace('_', ' ')}.`,
      matchedOrder: match,
      displayPolicy,
    }),
  };
}

// TE-0002: maps a raw broker order status string to the coarse
// BrokerStopStatus evaluateStopBreach() consumes. Conservative by design --
// anything not clearly a fill/trigger is 'WORKING' or 'UNKNOWN', never
// treated as authoritative confirmation.
export function mapBrokerStopStatus(rawStatus: string | null | undefined): BrokerStopStatus {
  const s = String(rawStatus ?? '').trim().toLowerCase();
  if (!s) return 'UNKNOWN';
  if (s === 'filled' || s === 'triggered' || s.includes('fill')) return 'TRIGGERED';
  if (['live', 'working', 'received', 'queued', 'routed', 'pending', 'contingent'].includes(s)) return 'WORKING';
  return 'UNKNOWN';
}

// TE-0002 corrective round 2: `pnlReliable && closeValue != null` was
// replaced -- it only proved quotes existed, not that they were narrow
// enough to trust. Delegates to the canonical, pure
// classifyQuoteQuality(), fed by the explicit per-leg/net bid-ask width
// evidence computed once during loadPositions (see quoteWidthEvidence
// above). A two-sided but materially wide market (the reported MU
// condition -- $3-5-wide leg markets) now classifies DEGRADED, not
// RELIABLE, so a marketable-only breach reading on it can never alone
// confirm a stop -- see evaluateStopBreach's quoteQuality handling.
export function derivePositionQuoteQuality(pos: Pick<Position, 'pnlReliable' | 'quoteWidthEvidence'>): QuoteQuality {
  if (!pos.pnlReliable) return 'UNKNOWN';
  return classifyQuoteQuality(pos.quoteWidthEvidence ?? null);
}

// TE-0002: builds the confirmation-window observations evaluateStopBreach()
// consumes from this position's persisted daily snapshot history plus the
// current live read. Marketable (closeValue) history only exists on
// snapshots captured after this field was added (see PositionSnapshot's doc
// comment) -- older/missing entries simply contribute `marketableValue:
// null`, which evaluateStopBreach already treats as "no evidence," never as
// a false negative.
//
// TE-0002 corrective round 2: `preciseTimestamp` is set from
// `snap.capturedAt` (a real capture time, added alongside this correction)
// -- a snapshot captured before that field existed only has a date-only
// `date`, and is correctly marked imprecise: it remains valid CONTEXTUAL
// evidence but evaluateStopBreach will never let it, combined with just the
// current tick, fabricate a confirmed intraday streak. The current live
// read is always precise.
export function buildStopBreachObservations(pos: Pick<Position, 'currentValue' | 'closeValue' | 'snapshotHistory'>): BreachObservation[] {
  const historical: BreachObservation[] = (pos.snapshotHistory ?? []).map(snap => ({
    at: snap.capturedAt ?? `${snap.date}T00:00:00.000Z`,
    midValue: snap.currentValue,
    marketableValue: snap.closeValue ?? null,
    preciseTimestamp: snap.capturedAt != null,
  }));
  const current: BreachObservation = {
    at: new Date().toISOString(),
    midValue: pos.currentValue,
    marketableValue: pos.closeValue,
    preciseTimestamp: true,
  };
  return [...historical, current];
}


export interface PortfolioBrokerSource {
  token: string;
  accountNumber: string;
  rawPositions: any[] | null;
  rawLiveOrders: any[] | null;
  rawComplexOrders: any[] | null;
}

// Tastytrade's positions `mark-price` field is deprecated and is not reliably
// populated for every equity.  Keep `average-open-price` from the authoritative
// position row, but supplement missing equity marks from the supported market
// data endpoint so a valid broker basis can actually produce unrealized P/L.
// A missing/crossed market quote remains missing; we never manufacture a price.
export async function enrichEquityPositionMarks(rawPositions: any[], token: string): Promise<any[]> {
  const missingSymbols = Array.from(new Set(rawPositions
    .filter(position => position?.['instrument-type'] === 'Equity')
    .filter(position => {
      const mark = Number(position?.['mark-price']);
      return !(Number.isFinite(mark) && mark > 0);
    })
    .map(position => String(position?.['underlying-symbol'] ?? position?.symbol ?? '').trim())
    .filter(Boolean)));

  if (missingSymbols.length === 0) return rawPositions;

  const prices = new Map<string, number>();
  for (let offset = 0; offset < missingSymbols.length; offset += 100) {
    const batch = missingSymbols.slice(offset, offset + 100);
    try {
      const query = batch.map(symbol => `equity=${encodeURIComponent(symbol)}`).join('&');
      const response = await ttFetch(`/market-data/by-type?${query}`, token);
      for (const item of response?.data?.items ?? []) {
        const symbol = String(item?.symbol ?? '').trim();
        const bid = Number(item?.bid);
        const ask = Number(item?.ask);
        const mark = Number(item?.mark ?? item?.['mark-price']);
        const price = resolveUnderlyingPrice(bid, ask, mark);
        if (symbol && price != null) prices.set(symbol, price);
      }
    } catch {
      // Positions remain visible with null quote economics. The normalizer
      // reports the precise missing-quote condition rather than inventing P/L.
    }
  }

  return rawPositions.map(position => {
    if (position?.['instrument-type'] !== 'Equity') return position;
    const existingMark = Number(position?.['mark-price']);
    if (Number.isFinite(existingMark) && existingMark > 0) return position;
    const symbol = String(position?.['underlying-symbol'] ?? position?.symbol ?? '').trim();
    const price = prices.get(symbol);
    return price == null ? position : { ...position, 'mark-price': price };
  });
}

// LCC-0001A: one account-scoped source feeds both the mature option adapter
// below and the new portfolio snapshot normalizers. Positions and live orders
// are each requested exactly once. A failed endpoint is retained as null so
// snapshot data-quality logic can fail closed without inventing empty data.
export async function acquirePortfolioBrokerSource(tokenOverride?: string): Promise<PortfolioBrokerSource> {
  const token = tokenOverride ?? await getAccessToken();
  const accountNumber = await requireActiveBrokerAccount(token, ttFetch, { forceValidation: true });

  const [positionsResult, liveOrdersResult, complexOrdersResult] = await Promise.allSettled([
    ttFetch(`/accounts/${accountNumber}/positions?include-marks=true`, token),
    ttFetch(`/accounts/${accountNumber}/orders/live`, token),
    fetchAllComplexOrders(accountNumber, token),
  ]);
  const rawPositions = positionsResult.status === 'fulfilled'
    ? positionsResult.value?.data?.items ?? []
    : null;
  const markedPositions = rawPositions == null
    ? null
    : await enrichEquityPositionMarks(rawPositions, token);
  return {
    token,
    accountNumber,
    rawPositions: markedPositions,
    rawLiveOrders: liveOrdersResult.status === 'fulfilled'
      ? liveOrdersResult.value?.data?.items ?? []
      : null,
    rawComplexOrders: complexOrdersResult.status === 'fulfilled'
      ? complexOrdersResult.value?.data?.items ?? []
      : null,
  };
}

export async function loadPositions(
  sourceOverride?: PortfolioBrokerSource,
): Promise<{ positions: Position[]; pendingOrders: PendingOrder[] }> {
  const source = sourceOverride ?? await acquirePortfolioBrokerSource();
  const { token, accountNumber } = source;
  if (source.rawPositions == null) throw new Error('Portfolio positions unavailable');
  const rawPositions = source.rawPositions;
  const optionPositions = rawPositions.filter((p: any) =>
    p['instrument-type'] === 'Equity Option' || p['instrument-type'] === 'Index Option'
  );

  const rawBuckets: Record<string, any[]> = {};
  for (const pos of optionPositions) {
    const key = `${pos['underlying-symbol']}::${pos['expires-at']?.slice(0, 10) ?? 'unknown'}`;
    if (!rawBuckets[key]) rawBuckets[key] = [];
    rawBuckets[key].push(pos);
  }

  // ES-0001 (corrective round): quantity-only grouping was rejected by the
  // Product Owner -- it cannot tell apart two independently-opened spreads
  // that share symbol, expiration, AND quantity. Each symbol+expiration
  // bucket is now run through deterministic economic-structure analysis
  // (lib/portfolio/closeOrderSafety.ts's analyzePositionStructure), which
  // asks whether the raw legs partition into exactly one defensible
  // structure using option type, strike, direction, and quantity together.
  // RESOLVED buckets may yield MULTIPLE structures (e.g. two independent
  // same-symbol spreads at different quantities, or a naked leg alongside a
  // vertical) -- each becomes its own group/Position. AMBIGUOUS/UNSUPPORTED
  // buckets still render as ONE group so the position remains visible, but
  // are flagged so every downstream action is hard-blocked -- see
  // docs/design/ES-0001-Live-Close-Order-Safety.md.
  interface RawGroup {
    rawLegs: any[];
    ambiguous: boolean;
    blockMessage: string | null;
    structure: EconomicStructure | null;
  }
  const groups: Record<string, RawGroup> = {};
  for (const [bucketKey, rawLegs] of Object.entries(rawBuckets)) {
    const sepIdx = bucketKey.indexOf('::');
    const underlying = bucketKey.slice(0, sepIdx);
    const expiration = bucketKey.slice(sepIdx + 2);
    const economicLegs: RawEconomicLeg[] = rawLegs.map((l: any) => {
      const parsed = parseOptionSymbol(l.symbol);
      return {
        symbol: l.symbol,
        optionType: parsed.optionType,
        strikePrice: parsed.strikePrice,
        direction: l['quantity-direction'] as 'Short' | 'Long',
        quantity: parseInt(l['quantity'] ?? '1', 10),
        avgOpenPrice: parseBrokerEntryPremium(l['average-open-price']),
        createdAt: l['created-at'] ?? null,
      };
    });
    const analysis = analyzePositionStructure(economicLegs);
    if (analysis.status !== 'RESOLVED') {
      const issue = structureAnalysisToBlockingIssue(analysis);
      groups[bucketKey] = { rawLegs, ambiguous: true, blockMessage: issue?.message ?? 'Position structure is ambiguous.', structure: null };
      continue;
    }
    for (const structure of analysis.structures) {
      const symbolsInGroup = new Set(structure.legs.map(l => l.symbol));
      const groupKey = analysis.structures.length > 1
        ? `${underlying}::${expiration}::${structure.quantity}::${structure.legs.map(l => l.symbol).sort().join(',')}`
        : bucketKey;
      groups[groupKey] = {
        rawLegs: rawLegs.filter((l: any) => symbolsInGroup.has(l.symbol)),
        ambiguous: false,
        blockMessage: null,
        structure,
      };
    }
  }

  const allOptionSymbols = optionPositions.map((p: any) => p.symbol).filter(Boolean);
  // PM-0001: these previously defaulted an unpriceable leg to `0` instead of
  // `null` -- a fabricated $0.00 that downstream currentValue/pnl/pnlPct/
  // hitTarget computation could not distinguish from a real quote. All three
  // maps are now `number | null`; resolveOptionLegPrice() returns `null`
  // when neither a real two-sided midpoint nor a positive mark exists, which
  // currentValue's existing `price == null` check already handles correctly
  // (see below) -- this is a population-site fix, not a new downstream
  // branch.
  const currentPrices: Record<string, number | null> = {};
  const currentBids: Record<string, number | null> = {};
  const currentAsks: Record<string, number | null> = {};
  const quoteCapturedAtBySymbol: Record<string, string> = {};
  const unpriceableSymbols = new Set<string>();
  // Legs with no real two-sided market (missing bid or ask). currentBids/Asks
  // fall back to mark for these so the mid-based P&L (currentValue) still
  // works, but that fallback must NOT feed closeValue — "Close now
  // (marketable)" is only meaningful when it's actually built from a real
  // ask (short leg) / bid (long leg), not a mark masquerading as both.
  const oneSidedSymbols = new Set<string>();
  // PM-0001 corrective round: legs whose broker quote is genuinely CROSSED
  // (ask < bid, a stale/bad tick) -- distinct from merely one-sided
  // (missing bid or ask). currentPrices/currentValue may still show an
  // observational mid built from a valid mark for these (see
  // resolveOptionLegPrice), but no DECISION-DRIVING field (pnl, pnlPct,
  // hitTarget, and therefore any P/L-threshold recommendation branch) may
  // be computed from a crossed leg -- see the isNetDebit-style guard below.
  const crossedSymbols = new Set<string>();
  const thetaMap: Record<string, number> = {};
  const gammaMap: Record<string, number> = {};
  const deltaMap: Record<string, number> = {};
  const vegaMap:  Record<string, number> = {};
  // LONG-OPTION-PATH-0001D: each contract's own implied volatility (percent) from the same quote call.
  const legIvMap: Record<string, number> = {};
  if (allOptionSymbols.length > 0) {
    try {
      for (let i = 0; i < allOptionSymbols.length; i += 50) {
        const chunk = allOptionSymbols.slice(i, i + 50);
        const qs = chunk.map((s: string) => `equity-option=${encodeURIComponent(s)}`).join('&');
        const priceData = await ttFetch(`/market-data/by-type?${qs}`, token);
        for (const item of priceData?.data?.items ?? []) {
          const sym = item.symbol?.replace(/\s+/g, '');
          if (!sym) continue;
          const bid = parseFloat(item.bid ?? '0');
          const ask = parseFloat(item.ask ?? '0');
          const mark = parseFloat(item.mark ?? item['mark-price'] ?? '0');
          // PI-0014C: retain only a timestamp actually supplied by the
          // broker payload. Never replace a missing value with Date.now().
          const quoteTimestamp = extractBrokerQuoteTimestamp(item);
          if (quoteTimestamp) quoteCapturedAtBySymbol[sym] = quoteTimestamp;
          // PM-0001 corrective round: a crossed market (ask < bid) is treated
          // the same as one-sided everywhere -- it must never feed closeValue
          // ("Close now (marketable)"), quote-width evidence, or a real
          // two-sided currentBids/currentAsks pair. resolveOptionLegPrice
          // already applies this same `ask >= bid` rule for the observational
          // mid value (currentPrices), falling back to mark or null.
          const twoSidedNonCrossed = bid > 0 && ask > 0 && ask >= bid;
          const resolvedPrice = resolveOptionLegPrice(bid, ask, mark);
          currentPrices[sym] = resolvedPrice;
          currentBids[sym] = twoSidedNonCrossed ? bid : mark > 0 ? mark : null;
          currentAsks[sym] = twoSidedNonCrossed ? ask : mark > 0 ? mark : null;
          if (resolvedPrice == null) unpriceableSymbols.add(sym);
          if (!twoSidedNonCrossed) oneSidedSymbols.add(sym);
          if (bid > 0 && ask > 0 && ask < bid) crossedSymbols.add(sym);
          const theta = parseFloat(item.theta ?? 'NaN');
          const gamma = parseFloat(item.gamma ?? 'NaN');
          const delta = parseFloat(item.delta ?? 'NaN');
          const vega  = parseFloat(item.vega  ?? 'NaN');
          if (!isNaN(theta)) thetaMap[sym] = theta;
          if (!isNaN(gamma)) gammaMap[sym] = gamma;
          if (!isNaN(delta)) deltaMap[sym] = delta;
          if (!isNaN(vega))  vegaMap[sym]  = vega;
          const legIv = normalizeIv(item.volatility);
          if (legIv != null && legIv >= 1 && legIv <= 500) legIvMap[sym] = legIv;
        }
      }
    } catch {}
  }

  const ivrMap: Record<string, number | null> = {};
  const ivMap:  Record<string, number | null> = {};
  const hv30Map: Record<string, number | null> = {};
  const betaMap: Record<string, number | null> = {};
  const earningsMap: Record<string, string | null> = {};
  const earningsEstimatedMap: Record<string, boolean | null> = {};
  try {
    // Leveraged single-stock funds also ask for the stock they follow, so its earnings date can be shown (display only).
    const underlyingSymbols: string[] = (optionPositions as any[]).flatMap((p: any) => { const s = String(p['underlying-symbol']); const u = underlyingStockFor(s); return u ? [s, u] : [s]; }).filter((v: string, i: number, a: string[]) => a.indexOf(v) === i);
    const metricsData = await ttFetch(`/market-metrics?symbols=${encodeURIComponent(underlyingSymbols.join(','))}`, token);
    for (const item of metricsData?.data?.items ?? []) {
      const sym = item['symbol'];
      // IVR
      const rawIvr = item['implied-volatility-index-rank'] ?? item['iv-rank'] ?? null;
      const parsedIvr = rawIvr != null ? parseFloat(String(rawIvr)) : NaN;
      if (!isNaN(parsedIvr)) ivrMap[sym] = parsedIvr < 1 ? Math.round(parsedIvr * 100) : Math.round(parsedIvr);
      // IV (current implied volatility as %)
      const readIv = readMetricIvPercent(item); // IV-FIELD-0001
      if (readIv != null) ivMap[sym] = readIv;
      // HV30
      const rawHv = item['hv-30'] ?? item['historical-volatility-30'] ?? item['hv30'] ?? item['historical-volatility'] ?? null;
      const parsedHv = rawHv != null ? parseFloat(String(rawHv)) : NaN;
      if (!isNaN(parsedHv)) hv30Map[sym] = parsedHv < 1 ? Math.round(parsedHv * 100) : Math.round(parsedHv);
      // Beta
      const rawBeta = item['beta'] ?? item['beta-60-day'] ?? null;
      const parsedBeta = rawBeta != null ? parseFloat(String(rawBeta)) : NaN;
      if (!isNaN(parsedBeta)) betaMap[sym] = parsedBeta;
      // Earnings — next earnings date within 60 days
      const earningsRaw = item['earnings'] ?? item['next-earnings-date'] ?? null;
      if (earningsRaw) {
        const eDate = String(earningsRaw?.['expected-report-date'] ?? earningsRaw ?? '');
        if (eDate && eDate.match(/\d{4}-\d{2}-\d{2}/)) {
          earningsMap[sym] = eDate;
          // The provider marks a date it has projected rather than confirmed; keep that when it says so.
          const flag = earningsRaw?.['estimated'];
          earningsEstimatedMap[sym] = typeof flag === 'boolean' ? flag : null;
        }
      }
    }
  } catch {}

  const stockPrices: Record<string, number | null> = {};
  try {
    const underlyingSymbols: string[] = (optionPositions as any[]).map((p: any) => String(p['underlying-symbol'])).filter((v: string, i: number, a: string[]) => a.indexOf(v) === i);
    const indexSymbols = underlyingSymbols.filter(s => ['SPX','NDX','RUT','VIX','DJX'].includes(s.toUpperCase()));
    const equitySymbols = underlyingSymbols.filter(s => !['SPX','NDX','RUT','VIX','DJX'].includes(s.toUpperCase()));
    const qsParts: string[] = [
      ...equitySymbols.map(s => `equity=${encodeURIComponent(s)}`),
      ...indexSymbols.map(s => `index=${encodeURIComponent(s)}`),
    ];
    if (qsParts.length > 0) {
      const stockData = await ttFetch(`/market-data/by-type?${qsParts.join('&')}`, token);
      for (const item of stockData?.data?.items ?? []) {
        const bid = parseFloat(item.bid ?? '0'); const ask = parseFloat(item.ask ?? '0');
        const mark = parseFloat(item.mark ?? item['mark-price'] ?? '0');
        // PM-0001: never fabricate `ask / 2` when bid is 0, never use a
        // crossed quote's midpoint, and never fall back to $0.00 -- see
        // resolveUnderlyingPrice's doc comment.
        stockPrices[item.symbol] = resolveUnderlyingPrice(bid, ask, mark);
      }
    }
  } catch {}

  // Consume whichever canonical order source succeeded. Missing evidence is handled as
  // fail-closed snapshot quality by acquirePortfolioSnapshot; mature option-management evidence
  // from the independently successful source must not be discarded and must not be re-fetched.
  const gtcOrders = await fetchGtcOrders(accountNumber, token, {
    rawLiveOrders: source.rawLiveOrders,
    rawComplexOrders: source.rawComplexOrders,
  });
  const stopOrderEvidence = collectStopOrderEvidence({
    rawLiveOrders: source.rawLiveOrders,
    rawComplexOrders: source.rawComplexOrders,
  });
  // TE-0002: recorded stop-policy provenance, fetched once per load exactly
  // like fetchEntrySnapshots(). Non-blocking on failure (fetchStopPolicies
  // already swallows errors and returns {}), which correctly degrades every
  // position to UNKNOWN_PROVENANCE rather than throwing.
  const stopPolicies = await fetchStopPolicies();

  const pendingOrders: PendingOrder[] = [];
  // A multi-leg spread submitted directly in TastyTrade is returned by
  // /orders/live, not necessarily by /complex-orders. Keep the ids of
  // complex-order children that we already surfaced so the two broker feeds
  // can be merged without showing the same order twice.
  const representedLiveOrderIds = new Set<string>();

  const toPendingOrder = (
    rawOrder: any,
    id: string,
    sourceKind: PendingOrder['sourceKind'],
    grouping?: { parentOrderId?: string | null; contingentExitCount?: number; contingentExits?: PendingOrder['contingentExits'] },
  ): PendingOrder | null => {
    const status = String(rawOrder?.status ?? '').trim().toLowerCase();
    if (['filled', 'cancelled', 'canceled', 'rejected', 'expired', 'removed'].includes(status)) return null;
    const rawLegs: any[] = rawOrder?.legs ?? [];
    if (rawLegs.length === 0) return null;

    // Pending entries must open exposure. Closing/protective working orders
    // remain attached to their existing Position and must not be duplicated
    // in this section. A plain roll can contain both closing and opening legs;
    // preserve the complete order whenever at least one leg opens exposure.
    const hasOpeningLeg = rawLegs.some((leg: any) => {
      const action = String(leg.action ?? '').trim().toLowerCase();
      return action === 'sell to open' || action === 'buy to open';
    });
    if (!hasOpeningLeg) return null;

    const parsedLegs: PendingOrderLeg[] = rawLegs.map((leg: any) => {
      const occSymbol = String(leg.symbol ?? '');
      const parsed = parseOptionSymbol(occSymbol);
      return {
        symbol: occSymbol,
        action: String(leg.action ?? ''),
        optionType: parsed.strikePrice > 0 ? parsed.optionType : null,
        strikePrice: parsed.strikePrice,
        quantity: Number(leg.quantity ?? 1),
      };
    });
    const putLegs = parsedLegs.filter(leg => leg.optionType === 'P');
    const callLegs = parsedLegs.filter(leg => leg.optionType === 'C');
    const hasClosingLeg = rawLegs.some((leg: any) => String(leg.action ?? '').trim().toLowerCase().endsWith('to close'));
    let strategy = hasClosingLeg ? 'ROLL' : 'UNKNOWN';
    if (!hasClosingLeg && putLegs.length >= 2 && callLegs.length === 0) strategy = 'BPS';
    else if (!hasClosingLeg && callLegs.length >= 2 && putLegs.length === 0) strategy = 'BCS';
    else if (!hasClosingLeg && putLegs.length >= 2 && callLegs.length >= 2) strategy = 'IC';

    const underlyingSymbol =
      rawOrder?.['underlying-symbol'] ??
      rawLegs.find((leg: any) => leg?.['underlying-symbol'])?.['underlying-symbol'] ??
      (parsedLegs[0]?.symbol ? parsedLegs[0].symbol.split(/\d{6}/)[0].trim() : null);
    const expMatch = parsedLegs.find(leg => leg.symbol.match(/(\d{6})[CP]\d{8}/))?.symbol.match(/(\d{6})[CP]\d{8}/);
    const expDate = expMatch
      ? `20${expMatch[1].slice(0, 2)}-${expMatch[1].slice(2, 4)}-${expMatch[1].slice(4, 6)}`
      : null;
    return {
      id,
      sourceKind,
      accountNumber,
      symbol: underlyingSymbol ? String(underlyingSymbol).split(' ')[0].trim() : 'UNKNOWN',
      strategy,
      legs: parsedLegs,
      expDate,
      limitPrice: rawOrder?.price != null ? parseFloat(rawOrder.price) : null,
      priceEffect: rawOrder?.['price-effect'] ?? null,
      status: rawOrder?.status ?? 'unknown',
      createdAt: rawOrder?.['received-at'] ?? rawOrder?.['updated-at'] ?? null,
      orderType: rawOrder?.['order-type'] ?? null,
      timeInForce: rawOrder?.['time-in-force'] ?? null,
      parentOrderId: grouping?.parentOrderId ?? rawOrder?.['complex-order-tag'] ?? null,
      contingentExitCount: grouping?.contingentExitCount ?? 0,
      contingentExits: grouping?.contingentExits ?? [],
      filledQuantity: rawOrder?.['filled-quantity'] != null
        ? Number(rawOrder['filled-quantity'])
        : null,
    };
  };
  try {
    const complexItems = source.rawComplexOrders ?? [];
    for (const order of complexItems) {
      // Parent OCO envelope has no status/tif/type — check nested sub-orders instead
      const nestedOrders: any[] = order.orders ?? [];
      const hasActiveNested = nestedOrders.some(no => {
        const s = (no['status'] ?? '').toLowerCase();
        return ['working', 'live', 'contingent', 'received', 'routed', 'pending', 'queued'].includes(s);
      });
      // Also accept if parent has no terminal-at (still open) and has nested orders
      const parentActive = !order['terminal-at'] && nestedOrders.length > 0;
      if (hasActiveNested || parentActive) {
        // Pending entry order detection: the trigger leg of an OTOCO opening
        // order uses Sell to Open / Buy to Open. GTC profit-target and stop
        // legs on an already-open position use Buy to Close / Sell to Close
        // -- those are tracked via Position.hasGtc/gtcOrderId elsewhere, not
        // here. Only treat this complex order as "pending" if it's still
        // active overall AND its trigger order's legs are opening actions.
        if (hasActiveNested || parentActive) {
          const triggerOrder = order['trigger-order'] ?? nestedOrders[0];
          const triggerLegs: any[] = triggerOrder?.legs ?? [];
          const triggerIsOpening = triggerLegs.length > 0 && triggerLegs.every((l: any) => {
            const action = String(l.action ?? '');
            return action === 'Sell to Open' || action === 'Buy to Open';
          });
          // Roll OTOCO: the trigger is a CLOSE (Buy/Sell to Close) and the
          // contingent orders[] carry the opening legs. When the trigger is a
          // close, read the opening legs from the first contingent order whose
          // legs are all opening actions, and surface THAT as the pending entry.
          const triggerIsClosing = triggerLegs.length > 0 && triggerLegs.every((l: any) => {
            const action = String(l.action ?? '');
            return action === 'Buy to Close' || action === 'Sell to Close';
          });
          const contingentOpen = triggerIsClosing
            ? (nestedOrders ?? []).find((o: any) => {
                const ls: any[] = o?.legs ?? [];
                return ls.length > 0 && ls.every((l: any) => {
                  const a = String(l.action ?? '');
                  return a === 'Sell to Open' || a === 'Buy to Open';
                });
              })
            : null;
          // openingSource is whichever order actually holds the opening legs we
          // want to display as the pending entry (trigger for entry OTOCOs,
          // contingent for roll OTOCOs).
          const openingSource = triggerIsOpening ? triggerOrder : contingentOpen;
          const isOpeningOrder = Boolean(openingSource);
          // A filled trigger means the entry already executed -- the position is
          // now live and tracked in the positions list, so it must NOT appear as a
          // pending entry. In an OTOCO the trigger can be Filled while the OCO
          // bracket legs are still Live, which keeps hasActiveNested true; without
          // this check the filled opening order leaks into Pending Orders.
          if (isOpeningOrder) {
            const contingentExitOrders = nestedOrders.filter((nested: any) => {
              if (nested === openingSource) return false;
              return (nested.legs ?? []).some((leg: any) =>
                ['buy to close', 'sell to close'].includes(String(leg.action ?? '').trim().toLowerCase())
              );
            });
            const contingentExitCount = contingentExitOrders.length;
            // PENDING-ENTRY-DECISION-SUPPORT-0001: reuse the same
            // mapGtcOrder/isStopOrder parsing already proven for filled
            // positions' GTC brackets, rather than a second parser for the
            // same broker order shape.
            const contingentExits = contingentExitOrders.map((nested: any) => {
              const gtc = mapGtcOrder(nested);
              const stop = isStopOrder(gtc);
              // For a stop order, "the price" that matters to the trader is
              // the trigger level (where it activates), not the limit price
              // attached for execution once triggered -- those can differ,
              // and showing the limit here would misrepresent where the
              // stop actually sits.
              const rawPrice = stop ? (gtc.stopPrice ?? gtc.price) : gtc.price;
              return {
                kind: (stop ? 'STOP_LOSS' : 'PROFIT_TARGET') as 'STOP_LOSS' | 'PROFIT_TARGET',
                price: rawPrice ? parseFloat(rawPrice) : null,
                priceEffect: nested?.['price-effect'] ?? null,
              };
            });
            const pending = toPendingOrder(openingSource, String(order.id ?? ''), 'complex', {
              parentOrderId: String(order.id ?? ''),
              contingentExitCount,
              contingentExits,
            });
            if (pending) {
              pendingOrders.push(pending);
              for (const nested of nestedOrders) {
                if (nested?.id != null) representedLiveOrderIds.add(String(nested.id));
              }
              if (openingSource?.id != null) representedLiveOrderIds.add(String(openingSource.id));
            }
          }
        }
      }
    }
  } catch {}

  // Direct TastyTrade spreads and other ordinary opening orders live here.
  // Previously this feed was acquired and used for coverage reservations,
  // but never promoted into the Portfolio pending-order UI.
  try {
    for (const order of source.rawLiveOrders ?? []) {
      const id = String(order?.id ?? '');
      if (!id || representedLiveOrderIds.has(id)) continue;
      const pending = toPendingOrder(order, id, 'live');
      if (pending) pendingOrders.push(pending);
    }
  } catch {}

  // Pending entries are not positions, so they are absent from the position
  // quote pass above. Fetch their exact option legs independently and derive
  // the same two reference prices a trader needs at entry: midpoint and the
  // executable/natural-side net. A missing, one-sided, or crossed leg fails
  // the whole entry quote closed; no replacement price is fabricated.
  if (pendingOrders.length > 0) {
    try {
      const symbols = Array.from(new Set(pendingOrders.flatMap(order => order.legs.map(leg => leg.symbol))));
      const items: any[] = [];
      for (let index = 0; index < symbols.length; index += 50) {
        const query = symbols.slice(index, index + 50).map(symbol => `equity-option=${encodeURIComponent(symbol)}`).join('&');
        const response = await ttFetch(`/market-data/by-type?${query}`, token);
        items.push(...(response?.data?.items ?? []));
      }
      const bySymbol = new Map(items.map(item => [String(item?.symbol ?? '').replace(/\s+/g, ''), item]));
      for (const order of pendingOrders) {
        let mid = 0;
        let executable = 0;
        // A multi-leg quote is only as current as its stalest leg. Do not
        // label a spread quote fresh merely because one leg updated recently.
        let oldestQuoteAt: string | null = null;
        let reliable = true;
        for (const leg of order.legs) {
          const item = bySymbol.get(leg.symbol.replace(/\s+/g, ''));
          const bid = Number(item?.bid);
          const ask = Number(item?.ask);
          if (!Number.isFinite(bid) || !Number.isFinite(ask) || bid <= 0 || ask <= 0 || ask < bid) {
            reliable = false;
            break;
          }
          const sign = String(leg.action).toLowerCase().startsWith('sell') ? 1 : -1;
          // MIDPRICE-SCALE-0001: this must be a PER-CONTRACT price, matching
          // order.limitPrice's own convention (and TastyTrade's own displayed
          // mid) -- NOT multiplied by leg.quantity. Every downstream consumer
          // (the reprice input's prefill, "Use Mid"/"Use Natural-Side
          // Reference", and the total-credit math) already multiplies by
          // canonicalOrderQuantity exactly once on its own. Multiplying by
          // leg.quantity here as well silently double-scaled this number for
          // any order sized above 1 contract -- e.g. a 2-lot spread's mid
          // came out ~2x the real per-contract value TastyTrade shows.
          mid += sign * ((bid + ask) / 2);
          executable += sign * (sign > 0 ? bid : ask);
          const timestamp = extractBrokerQuoteTimestamp(item);
          if (!timestamp) {
            reliable = false;
            break;
          }
          if (!oldestQuoteAt || timestamp < oldestQuoteAt) oldestQuoteAt = timestamp;
        }
        const freshness = reliable ? deriveMarketableQuoteFreshness(oldestQuoteAt) : 'UNKNOWN';
        const quoteIsFresh = freshness === 'FRESH';
        order.quoteQuality = quoteIsFresh ? 'RELIABLE' : 'UNAVAILABLE';
        // Retain complete-but-stale observations for trader context. They are
        // explicitly not reliable quote evidence (quoteQuality stays
        // UNAVAILABLE), so no pricing decision or replacement control may use
        // them.
        order.currentMidPrice = reliable ? Number(Math.abs(mid).toFixed(2)) : null;
        order.currentExecutablePrice = reliable ? Number(Math.abs(executable).toFixed(2)) : null;
        // Keep valid timestamp evidence even when it is stale so the UI can
        // show why the reference was withheld.
        order.quoteCapturedAt = reliable ? oldestQuoteAt : null;
      }

      const underlyings = Array.from(new Set(pendingOrders.map(order => order.symbol).filter(Boolean)));
      if (underlyings.length > 0) {
        const metricResponse = await ttFetch(`/market-metrics?symbols=${encodeURIComponent(underlyings.join(','))}`, token);
        const metricBySymbol = new Map<string, any>((metricResponse?.data?.items ?? []).map((item: any) => [String(item.symbol), item]));
        const quoteResponse = await ttFetch(`/market-data/by-type?${underlyings.map(symbol => `equity=${encodeURIComponent(symbol)}`).join('&')}`, token);
        const underlyingBySymbol = new Map<string, any>((quoteResponse?.data?.items ?? []).map((item: any) => [String(item.symbol), item]));
        for (const order of pendingOrders) {
          const metric = metricBySymbol.get(order.symbol);
          const rawIvr = metric?.['implied-volatility-index-rank'] ?? metric?.['iv-rank'];
          const parsedIvr = Number(rawIvr);
          order.currentIvr = Number.isFinite(parsedIvr) ? (parsedIvr < 1 ? Math.round(parsedIvr * 100) : Math.round(parsedIvr)) : null;
          order.currentIv = readMetricIvPercent(metric); // IV-FIELD-0001
          order.dte = order.expDate ? daysUntilNy(order.expDate) : null; // DTE-CALENDAR-0001
          const underlying = underlyingBySymbol.get(order.symbol);
          const bid = Number(underlying?.bid), ask = Number(underlying?.ask), mark = Number(underlying?.mark ?? underlying?.['mark-price']);
          const spot = resolveUnderlyingPrice(bid, ask, mark);
          order.currentUnderlyingPrice = spot;
          const shortLeg = order.legs.find(leg => String(leg.action).toLowerCase().startsWith('sell'));
          order.shortStrikeOtmPct = spot != null && shortLeg?.strikePrice
            ? Number((Math.abs(spot - shortLeg.strikePrice) / spot * 100).toFixed(1))
            : null;
        }
      }
    } catch {
      // Pending entry records remain useful broker evidence if quote/metrics
      // acquisition fails; their quote fields stay unavailable rather than
      // becoming stale estimates.
    }
  }

  const plBySymbol: Record<string, number> = {};
  try {
    for (const item of rawPositions) {
      const sym = item['underlying-symbol']; if (!sym) continue;
      const expDate = item['expires-at']?.slice(0, 10) ?? 'unknown';
      const key = `${sym}::${expDate}`;
      const qty = parseFloat(item['quantity'] ?? '1');
      const multiplier = parseFloat(item['multiplier'] ?? '100');
      const avgOpen = parseFloat(item['average-open-price'] ?? '0');
      const markRaw = parseFloat(item['mark-price'] ?? '0');
      const closeRaw = parseFloat(item['close-price'] ?? '0');
      const mark = markRaw !== 0 ? markRaw : closeRaw;
      const dir = item['quantity-direction'] === 'Short' ? -1 : 1;
      plBySymbol[key] = (plBySymbol[key] ?? 0) + dir * (mark - avgOpen) * qty * multiplier;
    }
  } catch {}

  let profitTargets: Record<string, number> = {};
  try { profitTargets = JSON.parse(localStorage.getItem(LS_PROFIT_TARGETS) ?? '{}'); } catch {}

  // PM-0001: POP (probability of profit) is now a pure, exported, unit-
  // tested function -- see lib/portfolio/positionMetrics.ts's
  // calcPositionPop. It's imported above rather than redefined here; the
  // per-position call site below now passes the canonical quantity (fixing
  // the per-share-vs-per-contract credit defect) and applies the debit-
  // trade guard (isNetDebitStructure) before ever invoking it.

  let intentOverrides: Record<string, PositionIntent> = {};
  try {
    const intentRes = await fetch('/api/position-intent');
    if (intentRes.ok) intentOverrides = (await intentRes.json())?.intents ?? {};
  } catch {}

  if (process.env.ZZDEBUG) console.log('ZZGROUPS', Object.keys(groups));
  let positions: Position[] = Object.entries(groups).map(([key, group]) => {
    const { rawLegs: legs, ambiguous, blockMessage, structure } = group;
    const [symbol, expDate] = key.split('::');
    // DTE-CALENDAR-0001: whole New York calendar days (matches the broker). The old
    // UTC-midnight-minus-now rounding read one day low during US market hours.
    const dte = daysUntilNy(expDate) ?? Number.NaN;
    const openedAt = legs[0]?.['created-at']?.slice(0, 10) ?? null;
    const entryDte = openedAt ? Math.round((new Date(expDate).getTime() - new Date(openedAt).getTime()) / (1000 * 60 * 60 * 24)) : dte;

    // ES-0001 (corrective round): strategy label now comes from the
    // resolved, unambiguous structure (strategyLabelForStructure), not a
    // leg-count guess. For an ambiguous/unsupported group there is no single
    // structure to label -- fall back to the old leg-count heuristic PURELY
    // for the card's display text; this label is never used for any safety
    // decision (structureAmbiguous gates every action regardless of label).
    let strategy = 'UNKNOWN';
    if (structure) {
      strategy = strategyLabelForStructure(structure);
    } else {
      const putLegs = legs.filter((l: any) => parseOptionSymbol(l.symbol).optionType === 'P');
      const callLegs = legs.filter((l: any) => parseOptionSymbol(l.symbol).optionType === 'C');
      if (putLegs.length >= 2 && callLegs.length === 0) strategy = 'BPS';
      else if (callLegs.length >= 2 && putLegs.length === 0) strategy = 'BCS';
      else if (putLegs.length >= 2 && callLegs.length >= 2) strategy = 'IC';
      else if (putLegs.length === 1) strategy = 'PUT';
      else if (callLegs.length === 1) strategy = 'CALL';
    }

    const positionLegs: PositionLeg[] = legs.map((l: any) => {
      const parsed = parseOptionSymbol(l.symbol);
      return {
        symbol: l.symbol, optionType: parsed.optionType, strikePrice: parsed.strikePrice,
        direction: l['quantity-direction'] as 'Short' | 'Long',
        quantity: parseInt(l['quantity'] ?? '1', 10),
        avgOpenPrice: parseBrokerEntryPremium(l['average-open-price']),
        currentPrice: currentPrices[l.symbol?.replace(/\s+/g, '')] ?? null,
        currentDelta: deltaMap[l.symbol?.replace(/\s+/g, '')] ?? null,
        currentIv: legIvMap[l.symbol?.replace(/\s+/g, '')] ?? null,
        // PORTFOLIO-SUMMARY-0001: the broker's previous-close mark and the
        // leg's open time, for the 1-day P/L change (TastyTrade's P/L Day basis).
        closePrice: parseBrokerEntryPremium(l['close-price']),
        openedAt: typeof l['created-at'] === 'string' ? l['created-at'] : null,
      };
    });

    const entryCredit = calculateSpreadCredit(positionLegs);
    const entryEconomicsComplete = entryCredit != null;
    // Compatibility-only numeric field. All calculations below are gated by
    // entryEconomicsComplete; no unavailable value is presented as $0.
    const creditReceived = entryCredit ?? 0;

    // PM-0001 (debit-trade guard): calculateSpreadCredit floors a net debit
    // to $0.00 for backward-compatible display -- computed here from the
    // SAME legs, without that flooring, so a debit structure can't silently
    // enter credit-specific POP/target-price/hit-target formulas as though
    // it were a legitimate zero-credit trade. This does not add
    // debit-strategy support (out of scope); it only prevents the app's
    // own economics from being fabricated when it encounters one.
    const signedNetPremium = computeSignedNetPremium(positionLegs);
    const isNetDebit = isNetDebitStructure(signedNetPremium);

    // ES-0001 (corrective round): the canonical close-order identity is
    // built directly from the resolved structure's own legs/economics, NOT
    // from this aggregate `creditReceived` -- `buildCanonicalCloseIdentity`
    // computes signed entry economics itself (fixing the pre-existing
    // Math.max(0,...) debit-flooring defect) and BLOCKS rather than
    // fabricates when they are invalid. `identity` is the ONLY source any
    // close/roll/stop-loss/take-profit/cut-losses/snap-to-breakeven action
    // may read economics or quantity from.
    let identity: CanonicalCloseIdentity | null = null;
    let structureAmbiguous = ambiguous;
    let structureBlockMessage: string | null = blockMessage;
    if (!ambiguous && structure) {
      const idResult = buildCanonicalCloseIdentity(structure, key, symbol, expDate);
      if (idResult.ok) {
        identity = idResult.identity;
      } else {
        structureAmbiguous = true;
        structureBlockMessage = `${idResult.ruleId}: ${idResult.message}`;
      }
    }

    // `Position.quantity` is retained ONLY for backward-compatible display
    // (card leg-count text, etc.) -- mirrors identity.quantity when known,
    // never independently authoritative. See the Position interface's doc
    // comment.
    const canonicalQuantity = identity?.quantity ?? (Math.abs(positionLegs[0]?.quantity ?? 1) || 1);

    // General mark value (mid) — used for ongoing P/L tracking, badges, and
    // rule logic throughout the app. NOT what you'd actually realize by closing.
    let currentValue = 0; let hasCurrentPrices = true;
    for (const leg of legs) {
      const qty = parseInt(leg['quantity'] ?? '1', 10);
      const price = currentPrices[leg.symbol?.replace(/\s+/g, '')];
      if (price == null) { hasCurrentPrices = false; break; }
      currentValue += leg['quantity-direction'] === 'Short' ? price * qty : -(price * qty);
    }
    currentValue = currentValue * 100;

    // Marketable "if I closed now" value — same convention as fetchCloseQuote:
    // Buy to Close (short leg) fills at ask; Sell to Close (long leg) fills at bid.
    // This is the number that should match the close/cut-losses modal exactly.
    // Requires a REAL two-sided market on every leg — currentAsks/currentBids
    // fall back to mark when a leg is one-sided (see population above), and
    // using that fallback here would silently turn "marketable" into "mid,"
    // which can make it equal to or even better than Buyback (mid). Better to
    // show '—' than a close-now number that isn't actually a worse-case fill.
    let closeValue = 0; let hasCloseValue = true;
    for (const leg of legs) {
      const qty = parseInt(leg['quantity'] ?? '1', 10);
      const sym = leg.symbol?.replace(/\s+/g, '');
      if (oneSidedSymbols.has(sym)) { hasCloseValue = false; break; }
      const isShort = leg['quantity-direction'] === 'Short';
      const price = isShort ? currentAsks[sym] : currentBids[sym];
      if (price == null || price <= 0) { hasCloseValue = false; break; }
      closeValue += isShort ? price * qty : -(price * qty);
    }
    closeValue = closeValue * 100;

    // TE-0002 corrective round 2: explicit spread-width evidence, computed
    // directly from real two-sided leg markets -- `pnlReliable &&
    // closeValue != null` alone only proves quotes exist, not that they're
    // narrow. A leg with no real two-sided market (in oneSidedSymbols)
    // makes the whole combo width unmeasurable (null), same "never
    // fabricate" convention closeValue itself already follows.
    let netWidthDollars: number | null = 0;
    let crossed = false;
    const legWidthsDollars: (number | null)[] = [];
    for (const leg of legs) {
      const qty = parseInt(leg['quantity'] ?? '1', 10);
      const sym = leg.symbol?.replace(/\s+/g, '');
      const bid = currentBids[sym];
      const ask = currentAsks[sym];
      if (oneSidedSymbols.has(sym) || bid == null || ask == null || bid <= 0 || ask <= 0) {
        legWidthsDollars.push(null);
        netWidthDollars = null;
        continue;
      }
      if (ask < bid) crossed = true;
      const legWidth = parseFloat((ask - bid).toFixed(4));
      legWidthsDollars.push(legWidth);
      if (netWidthDollars != null) netWidthDollars += legWidth * qty * 100;
    }
    const midForWidthPct = hasCurrentPrices ? Math.abs(currentValue) : null;
    const netWidthPctOfMid = netWidthDollars != null && midForWidthPct != null && midForWidthPct > 0
      ? parseFloat((netWidthDollars / midForWidthPct).toFixed(4))
      : null;
    const quoteWidthEvidence: QuoteWidthEvidence = {
      legWidthsDollars,
      netWidthDollars: netWidthDollars != null ? parseFloat(netWidthDollars.toFixed(2)) : null,
      netWidthPctOfMid,
      crossed,
    };
    // A combo quote is only as fresh as its oldest leg. If any leg lacks a
    // real broker timestamp, combo freshness is unknown/fail-closed.
    const quoteCapturedAt = derivePositionQuoteCapturedAt(legs, quoteCapturedAtBySymbol);

    const anyLegUnpriceable = legs.some(
      (l: any) => unpriceableSymbols.has(l.symbol?.replace(/\s+/g, ''))
    );
    // PM-0001 corrective round: a crossed leg's mid may still be usable for
    // an OBSERVATIONAL currentValue (mark fallback, see resolveOptionLegPrice
    // above), but no decision-driving field derived from it (pnl, pnlPct,
    // hitTarget, and therefore any P/L-threshold recommendation) may treat
    // that observation as reliable.
    const anyLegCrossed = legs.some(
      (l: any) => crossedSymbols.has(l.symbol?.replace(/\s+/g, ''))
    );
    // Debit P/L is available for display, but credit-specific recommendation
    // policy must not consume it until debit lifecycle rules are modeled.
    const pnlReliable = entryEconomicsComplete && hasCurrentPrices && !anyLegUnpriceable && !anyLegCrossed && !isNetDebit;
    const defaultIntent: PositionIntent = strategy === 'PUT' ? 'acquisition' : 'income';
    const intent: PositionIntent = intentOverrides[key] ?? defaultIntent;
    // PM-0001 corrective round 2: computePositionPnl (lib/portfolio/
    // positionMetrics.ts) is the single source for this formula -- it MUST
    // gate on isNetDebit. Without that gate, a net-debit structure's
    // creditReceived above (floored to $0.00 by calculateSpreadCredit)
    // silently produced `pnl = 0 - Math.abs(currentValue)`, i.e. a
    // fabricated loss equal to the full buyback cost -- exactly the defect
    // the debit guard was meant to eliminate. Round 1 applied the guard to
    // pop/targetPrice/hitTarget but missed it here; extracting the formula
    // into a named, directly-tested function (rather than leaving it
    // inline) is what let that gap be caught and regression-tested.
    const pnl = entryEconomicsComplete
      ? computePositionPnl({ isNetDebit, hasCurrentPrices, anyLegCrossed, creditReceived, signedEntryAmount: signedNetPremium, currentValue })
      : null;
    const entryAmount = signedNetPremium == null ? null : Math.abs(signedNetPremium);
    const pnlPct = entryAmount != null && entryAmount > 0 && pnl != null ? (pnl / entryAmount) * 100 : null;
    const profitTarget = profitTargets[key] ?? 0.5;
    // PM-0001 debit guard: a net-debit structure's `creditReceived` above is
    // a floored $0.00, not a real credit -- computing a target price or a
    // "target hit" off that floored zero would fabricate a target ($0) that
    // trivially "hits" on any non-negative P/L. targetPrice stays a number
    // (the Position type's existing contract) but is 0 and inert; hitTarget
    // is forced false so no take-profit recommendation can fire off it.
    // Same forcing applies to a crossed leg -- see anyLegCrossed above.
    const targetPrice = !entryEconomicsComplete || isNetDebit ? 0 : Math.abs(creditReceived) * profitTarget;
    const hitTarget = entryEconomicsComplete && !isNetDebit && !anyLegCrossed && hasCurrentPrices && pnl != null && pnl >= Math.abs(creditReceived) * profitTarget;
    const entryPriceEffect: Position['entryPriceEffect'] = !entryEconomicsComplete ? 'Unknown' : (isNetDebit ? 'Debit' : 'Credit');

    const shortLegForPolicyKey = positionLegs.find(l => l.direction === 'Short');
    const recordedStopPolicy = shortLegForPolicyKey
      ? stopPolicies[positionStopPolicyKey(accountNumber, shortLegForPolicyKey.symbol)] ?? null
      : null;
    const stopLoss = classifyPositionStopLoss(
      {
        accountNumber,
        legs: positionLegs,
        creditReceived: Math.abs(creditReceived),
        entryCredit,
        entryEconomicsComplete,
        entryPriceEffect,
        quantity: canonicalQuantity,
        identity,
        structureAmbiguous,
      },
      stopOrderEvidence,
      recordedStopPolicy,
      {
        completeness: {
          liveOrdersAvailable: source.rawLiveOrders !== null,
          complexOrdersAvailable: source.rawComplexOrders !== null,
        },
        debitObservationEnabled: DEBIT_STOP_OBSERVE_ENABLED,
        debitQuote: positionLegs.length === 1 ? {
          executableBid: oneSidedSymbols.has(positionLegs[0].symbol.replace(/\s+/g, '')) ? null : currentBids[positionLegs[0].symbol.replace(/\s+/g, '')] ?? null,
          ask: oneSidedSymbols.has(positionLegs[0].symbol.replace(/\s+/g, '')) ? null : currentAsks[positionLegs[0].symbol.replace(/\s+/g, '')] ?? null,
          quoteTime: quoteCapturedAtBySymbol[positionLegs[0].symbol.replace(/\s+/g, '')] ?? null,
        } : { executableBid: null, ask: null, quoteTime: null },
      },
    );

    // Only treat earnings as relevant if it occurs on or before this position's expiration.
    // Tastytrade market-metrics can return the next earnings date within ~60 days;
    // that is NOT the same as "earnings within expiry."
    const rawEarningsDate = earningsMap[symbol] ?? null;
    // Display only (never a risk input): a leveraged single-stock fund has no earnings of its own, so show its stock's.
    const earningsStock = rawEarningsDate ? null : underlyingStockFor(symbol);
    const displayEarningsDate = rawEarningsDate ?? (earningsStock ? earningsMap[earningsStock] ?? null : null);
    // EARNINGS-DATEBASIS-0001: New York calendar date via the shared helper (was the UTC date,
    // which dropped earnings-day risk from 20:00 ET). Bad data yields null.
    const earningsWithinExpiry =
      rawEarningsDate && earningsOnOrBeforeExpiration(rawEarningsDate, expDate) === true
        ? rawEarningsDate
        : null;

    const brokerGreeks = aggregateBrokerPositionGreeks(legs, {
      theta: thetaMap, gamma: gammaMap, delta: deltaMap, vega: vegaMap,
    });
    const resolvedEntryCredit = entryEconomicsComplete && signedNetPremium != null ? Math.abs(signedNetPremium) : null;
    const supportedCreditEntry =
      entryEconomicsComplete &&
      entryPriceEffect === 'Credit' &&
      resolvedEntryCredit != null &&
      resolvedEntryCredit > 0;

    return {
      key, symbol, expDate, dte, strategy, legs: positionLegs,
      quantity: canonicalQuantity,
      identity,
      structureAmbiguous,
      structureBlockMessage,
      // PAIR-0001: default; the real value can only be known once the full
      // Position[] array exists (a long call's paired short call lives in a
      // separate Position record -- different underlying::expiration bucket
      // -- never in this position's own legs). Overwritten in a second pass
      // below, after this .map() completes and `positions` is fully built.
      pairedShortCallKey: null,
      // PM-0001 corrective round: explicit, honest tag distinguishing a
      // genuine net-credit structure from a detected net-debit one --
      // `creditReceived` below is floored to $0.00 for the debit case and
      // must never be read as though it were a real zero-credit entry.
      entryPriceEffect,
      entryCredit: resolvedEntryCredit,
      entryEconomicsComplete,
      creditReceived: Math.abs(creditReceived),
      currentValue: hasCurrentPrices ? Math.abs(currentValue) : null,
      closeValue: hasCloseValue ? Math.abs(closeValue) : null,
      equityEffectMid: hasCurrentPrices ? -currentValue : null,
      equityEffectClose: hasCloseValue ? -closeValue : null,
      closeNowPnl: supportedCreditEntry && entryEconomicsComplete && resolvedEntryCredit != null && hasCloseValue
        ? (isNetDebit ? Math.abs(closeValue) - resolvedEntryCredit : resolvedEntryCredit - Math.abs(closeValue))
        : null,
      pnl, pnlPct, pnlReliable, intent, targetPrice, profitTarget, hitTarget,
      plOpen: plBySymbol[key] != null ? Math.round(plBySymbol[key] * 100) / 100 : null,
      maxRisk: calculateMaxRisk(positionLegs, creditReceived, strategy),
      maxRiskReliable: supportedCreditEntry,
      entryDte, entryDate: openedAt,
      // needsClose (the hard 21-DTE close-or-roll rule) applies ONLY to
      // defined-risk spreads. A CSP is never "close now" — assignment is a valid
      // outcome (especially under acquire intent), so CSPs get their own banner.
      needsClose: (() => {
        const puts = positionLegs.filter(l => l.optionType === 'P');
        const calls = positionLegs.filter(l => l.optionType === 'C');
        const shortPuts = puts.filter(l => l.direction === 'Short');
        const isCsp = shortPuts.length > 0 && puts.filter(l => l.direction === 'Long').length === 0 && calls.length === 0;
        return !isCsp && entryDte > 21 && dte <= 21;
      })(),
      accountNumber,
      ivr: ivrMap[symbol] ?? null,
      iv: ivMap[symbol] ?? null,
      hv30: hv30Map[symbol] ?? null,
      beta: betaMap[symbol] ?? null,
      // PM-0001: canonicalQuantity is passed explicitly (never inferred from
      // an arbitrary leg's own quantity -- see calcPositionPop's doc
      // comment), and POP is never computed off a net-debit structure's
      // floored $0.00 "credit" (isNetDebit guard).
      pop: !entryEconomicsComplete || isNetDebit ? null : calcPositionPop(strategy, positionLegs, stockPrices[symbol] ?? null, creditReceived, canonicalQuantity, dte, ivMap[symbol] ?? null),
      // POP-0001: same lognormal engine as `pop` above, but the threshold is
      // the raw short strike instead of the credit-adjusted breakeven --
      // "will price finish beyond my strike at expiration" rather than
      // "will I keep my credit" (the terminal probability, not a
      // touch/barrier probability -- KEEP-CREDIT-0001 Dane review item 1).
      // Gated the same as `pop` (entry economics + not-a-debit) so
      // the two numbers have identical availability -- no surprise case
      // where one shows and the other doesn't.
      popVsStrike: !entryEconomicsComplete || isNetDebit ? null : calcPositionPopVsStrike(strategy, positionLegs, stockPrices[symbol] ?? null, dte, ivMap[symbol] ?? null),
      earningsDate: earningsWithinExpiry,
      // Display only: the next earnings date whether or not it falls inside this position's life (earningsDate above stays the risk input).
      nextEarningsDate: displayEarningsDate,
      nextEarningsEstimated: (earningsStock && displayEarningsDate ? earningsEstimatedMap[earningsStock] : earningsEstimatedMap[symbol]) ?? null,
      nextEarningsUnderlying: earningsStock && displayEarningsDate ? earningsStock : null,
      // GTC-SCOPE-0001: all four gtc* fields now derive from ONE
      // position-scoped, profit-target-only match instead of two
      // independent (and differently-scoped) lookups. Previously hasGtc
      // came from a symbol-wide Set (gtcSymbols.has(symbol)) -- true for
      // ANY live GTC order anywhere in the account on the same underlying
      // ticker, including ones on a completely different position -- while
      // gtcOrderId/gtcComplexOrderId/gtcOrderPrice already correctly used
      // findProfitGtcOrder's position-scoped, profit-target-only match.
      // That mismatch is exactly what let hasGtc be true (driving a green
      // "Live" badge in the UI) while gtcOrderId was null for THIS
      // position. Every other consumer of pos.hasGtc in this codebase
      // (see app/portfolio/page.tsx, e.g. "GTC order: ... profit target
      // working") already assumes hasGtc means "this position's own
      // profit-target order is live" -- this fix makes the field actually
      // match that assumed meaning, everywhere it's read, not just here.
      ...(() => {
        const profitGtcMatch = findProfitGtcOrder(positionLegs, gtcOrders);
        return {
          hasGtc: profitGtcMatch != null,
          gtcOrderId: profitGtcMatch?.id ?? null,
          gtcComplexOrderId: profitGtcMatch?.complexOrderId ?? null,
          gtcOrderPrice: profitGtcMatch ? parseFloat(profitGtcMatch.price) || null : null,
        };
      })(),
      stopLossStatus: stopLoss.status, stopLossPrice: stopLoss.price,
      stopLossPolicy: stopLoss.policy, stopLossDisplayPolicy: stopLoss.displayPolicy,
      stopLossClassification: stopLoss.classification,
      stopAssessment: stopLoss.assessment,
      stopLossOrderStatus: stopLoss.orderStatus,
      quoteWidthEvidence,
      quoteCapturedAt,
      stockPrice: stockPrices[symbol] ?? null,
      // PM-0001: side-specific buffer evidence. Short put/call strikes are
      // resolved via findShortLegStrikes() -- the SAME exported pure
      // function the leg-order-invariance wiring test calls directly, not
      // `legs[0]`/`shorts[0]` -- so the result is independent of broker
      // leg-array ordering. `buffer` is the canonical collapsed value:
      // put-only -> put side, call-only -> call side, IC -> MINIMUM of both
      // sides, but ONLY when both are valid (PM-0001 corrective round: an
      // IC can never be declared safe/breached from one-sided evidence --
      // see computeCanonicalBuffer). `putBufferPct`/`callBufferPct` are
      // retained on the Position for explanation UI and tests even though
      // the collapsed card only shows `buffer`.
      ...(() => {
        const stock = stockPrices[symbol] ?? null;
        const { shortPutStrike, shortCallStrike } = findShortLegStrikes(positionLegs);
        const { putBufferPct, callBufferPct } = computeSideBuffers(stock, shortPutStrike, shortCallStrike);
        return {
          putBufferPct,
          callBufferPct,
          buffer: computeCanonicalBuffer(strategy, putBufferPct, callBufferPct),
        };
      })(),
      theta: brokerGreeks.theta,
      gamma: brokerGreeks.gamma,
      netDelta: brokerGreeks.delta,
      netVega: brokerGreeks.vega,
    };
  });

  positions = await attachEntrySnapshots(positions);

  // PAIR-0001: run after the full Position[] array is fully built and
  // finalized (not mid-loop) -- Quinn's note: a long call must not be
  // matched against a short call that hasn't been constructed yet depending
  // on iteration order. See pmccPairDetection.ts for the matching logic.
  const pairedKeys = positions.map(position => findPairedShortCall(position, positions)?.key ?? null);
  const pmccShortKeys = new Set(pairedKeys.filter((k): k is string => k != null));
  positions = positions.map((position, i) => ({
    ...position,
    pairedShortCallKey: pairedKeys[i],
    isPmccShortLeg: pmccShortKeys.has(position.key),
  }));

  positions.sort((a, b) => {
    if (a.needsClose && !b.needsClose) return -1;
    if (!a.needsClose && b.needsClose) return 1;
    return a.dte - b.dte;
  });
  return { positions, pendingOrders };
}


// PI-0003.5: reuses the exact same account-lookup pattern as loadPositions()
// above and app/engine/page.tsx's capital calculator -- same endpoint
// (/accounts/{account}/balances) both of those already call independently.
// Parsing is delegated entirely to buildPortfolioFinancialContext() (pure,
// testable, lives in lib/portfolio-intelligence) so this function is just
// "fetch the raw payload, hand it to the parser."
export async function loadAccountBalances(): Promise<PortfolioFinancialContext> {
  const token = await getAccessToken();
  const accountNumber = await requireActiveBrokerAccount(token, ttFetch, { forceValidation: true });

  const balData = await ttFetch(`/accounts/${accountNumber}/balances`, token);
  return buildPortfolioFinancialContext(balData?.data ?? {});
}


// Returns true when this was intentionally entered as a short-dated trade
export function isShortDateEntry(pos: Position): boolean {
  return pos.entryDte <= 21;
}


export function getRecommendation(pos: Position, trend: TrendResult | null): Recommendation {
  const supportedCreditEntry = hasSupportedCreditEntryEconomics(pos);
  if (!supportedCreditEntry) {
    return { action: 'MANAGE', detail: 'Credit-derived recommendation unavailable — supported net-credit entry economics are not established' };
  }
  const entryCredit = pos.entryCredit!;
  const pnlPct = pos.pnl != null && entryCredit != null ? (pos.pnl / entryCredit) * 100 : 0;
  const targetPct = pos.profitTarget * 100;
  const trendAgainst = trend && ((pos.strategy === 'BPS' && trend.trend === 'downtrend') || (pos.strategy === 'BCS' && trend.trend === 'uptrend'));
  const trendAligns = trend && ((pos.strategy === 'BPS' && trend.trend === 'uptrend') || (pos.strategy === 'BCS' && trend.trend === 'downtrend') || (pos.strategy === 'IC' && trend.trend === 'sideways'));
  const shortDate = isShortDateEntry(pos);
  const breached = pos.buffer != null && pos.buffer <= 0;
  const criticalBuffer = pos.buffer != null && pos.buffer < 2;
  // PI-0014: marketable/executable pnl% -- see computeMarketablePnlPct's
  // doc comment above. Null when closeValue is unavailable.
  const marketablePnlPct = computeMarketablePnlPct(pos);
  // PI-0014C: marketable pricing may contribute to a hard action only after
  // the canonical pricing evidence contract marks it decision-eligible.
  // Midpoint evidence remains unchanged. Unknown/degraded/stale marketable
  // values are observational and route to Verify Pricing instead.
  const marketableHardActionEligible = pos.pricingDecisionEvidence?.marketableDecisionEligible === true;
  const veryLargeLoss = pnlPct <= -200 ||
    (marketableHardActionEligible && marketablePnlPct != null && marketablePnlPct <= -200);
  const pricingNeedsVerification = pos.pricingDecisionEvidence?.status === 'VERIFY_PRICING';
  const shortQty = pos.quantity; // ES-0001: canonical quantity, not an arbitrary leg
  // TE-0002 corrective round: replaces the old `stopLossBreachedMid ||
  // stopLossBreachedMarketable` OR rule, which let EITHER a single noisy
  // midpoint tick OR a single wide-market marketable estimate independently
  // fire CUT_LOSSES. A stop is now only treated as breached when either the
  // broker itself reports the stop order triggered/filled (authoritative,
  // no grace period), or a sustained streak of confirming observations
  // clears the required confirmation count -- see
  // lib/portfolio/stopLossPolicy.ts's evaluateStopBreach. A single/
  // unconfirmed/wide-market-only reading downgrades to a MANAGE "verify
  // stop" recommendation instead of an emergency exit.
  // TE-0002 corrective round 3: `pos.stopLossPolicy` is now the
  // enforcement-trust-gated field (see Position.stopLossPolicy's doc
  // comment) -- non-null ONLY for ALIGNED/TOO_LOOSE, provenance-validated
  // policies. Passing it straight into evaluateStopBreach() is therefore
  // safe: an untrusted/unmatched broker order (TOO_TIGHT, UNKNOWN_
  // PROVENANCE, INVALID, NO_STOP) can never reach this call, so it can
  // never produce CONFIRMED_BREACH / CUT_LOSSES from a threshold TradeEdge
  // didn't set and hasn't verified.
  const stopBreachEvaluation = evaluateStopBreach({
    policy: pos.stopLossPolicy,
    quantity: shortQty,
    observations: buildStopBreachObservations(pos),
    brokerStopStatus: mapBrokerStopStatus(pos.stopLossOrderStatus),
    quoteQuality: derivePositionQuoteQuality(pos),
  });
  const stopLossConfirmedBreach = stopBreachEvaluation.state === 'CONFIRMED_BREACH';

  // Production incident (TE-0002 corrective round 3): a working broker stop
  // that is TOO_TIGHT or UNKNOWN_PROVENANCE still deserves the trader's
  // attention -- it's either materially tighter than the documented policy,
  // or an order TradeEdge doesn't recognize at all -- but it must NEVER be
  // capable of confirming a hard exit off a threshold TradeEdge never set.
  // This advisory evaluation runs against the DISPLAY-only policy (which
  // still carries the raw, unverified trigger price) purely to decide
  // whether to surface a MANAGE "verify stop" recommendation; its result is
  // deliberately never read into `stopLossConfirmedBreach` above, so even a
  // CONFIRMED_BREACH-shaped result here can only ever downgrade to MANAGE,
  // never escalate to CUT_LOSSES.
  const untrustedWorkingStop =
    pos.stopLossPolicy == null &&
    (pos.stopLossClassification === 'TOO_TIGHT' || pos.stopLossClassification === 'UNKNOWN_PROVENANCE') &&
    pos.stopLossDisplayPolicy != null;
  const displayStopEvaluation = untrustedWorkingStop
    ? evaluateStopBreach({
        policy: pos.stopLossDisplayPolicy,
        quantity: shortQty,
        observations: buildStopBreachObservations(pos),
        brokerStopStatus: mapBrokerStopStatus(pos.stopLossOrderStatus),
        quoteQuality: derivePositionQuoteQuality(pos),
      })
    : null;
  const displayStopNeedsAttention =
    displayStopEvaluation != null &&
    displayStopEvaluation.state !== 'NOT_BREACHED' &&
    displayStopEvaluation.state !== 'NO_STOP';

  const stopLossNeedsVerification =
    stopBreachEvaluation.state === 'VERIFY_STOP' ||
    stopBreachEvaluation.state === 'PENDING_CONFIRMATION' ||
    displayStopNeedsAttention;
  // Which explanation to surface in the MANAGE detail line below -- prefer
  // the trusted-policy evaluation's own message when IT is what triggered
  // verification; otherwise attribute the message to the untrusted/tight
  // working stop so the trader knows this isn't a TradeEdge-set threshold.
  const stopVerifyExplanation =
    stopBreachEvaluation.state === 'VERIFY_STOP' || stopBreachEvaluation.state === 'PENDING_CONFIRMATION'
      ? stopBreachEvaluation.explanation
      : displayStopEvaluation
        ? `Working stop is ${pos.stopLossClassification === 'TOO_TIGHT' ? 'tighter than the documented policy' : 'of unknown provenance (not created by TradeEdge)'} — ${displayStopEvaluation.explanation}`
        : stopBreachEvaluation.explanation;

  // needsClose only fires for standard entries (entryDte > 21) — short-dated entries skip this
  if (pos.needsClose && pnlPct >= 0) return { action: 'CLOSE_ROLL', detail: `${pos.dte} DTE — close or roll to next expiry` };
  if (pos.needsClose && pnlPct < 0)  return { action: 'MANAGE', detail: `${pos.dte} DTE with loss — review close/roll, don't auto-cut` };

  // Acquisition-intent CSP: ITM / paper loss is the plan working, not a risk signal.
  // Skip all breach/stop/loss-based hard exits — hold to expiration for assignment.
  // POSITION-INTENT-0001 (Dean, 2026-09-25): a put meant to be assigned, either to own the shares (Acquire) or to
  // start a wheel, gets no strong close or cut action from paper losses.
  const isAcquisitionCsp = pos.strategy === 'PUT' && (pos.intent === 'acquisition' || pos.intent === 'wheel');
  if (isAcquisitionCsp) {
    if (breached) return { action: 'HOLD', detail: `ITM — on track for assignment, holding to expiration` };
    return { action: 'HOLD', detail: `${pnlPct.toFixed(0)}% paper — ${pos.intent === 'wheel' ? 'wheel' : 'acquisition'} intent, hold for assignment or expiry` };
  }

  // Hard exits: breached strike, confirmed stop breach, or very large loss.
  if (breached) return { action: 'CUT_LOSSES', detail: `Short strike breached — exit or roll immediately` };
  if (stopLossConfirmedBreach) return { action: 'CUT_LOSSES', detail: `Stop threshold reached — ${stopBreachEvaluation.explanation}` };
  // Breach evidence exists but isn't confirmed (no broker fill, insufficient
  // observation history, or only a wide-market/degraded-quote reading) --
  // never escalate a single noisy snapshot straight to CUT_LOSSES.
  if (stopLossNeedsVerification) return { action: 'MANAGE', detail: `Verify stop — ${stopVerifyExplanation}` };
  if (pricingNeedsVerification) return {
    action: 'MANAGE',
    detail: `Verify pricing — midpoint and marketable valuations conflict, but the marketable quote is not fresh and reliable enough to control a hard action`,
  };
  if (veryLargeLoss && trendAgainst) return { action: 'CUT_LOSSES', detail: `Down ${Math.abs(pnlPct).toFixed(0)}% and trend is adverse — exit or roll` };

  // Short-dated entry: maximize profit, but do not treat ordinary red P/L as a failure.
  if (shortDate) {
    if (pos.hitTarget) return { action: 'TAKE_PROFIT', detail: `${Math.round(targetPct)}% target hit — take it, no time to wait` };
    if (pnlPct >= 30 && pos.dte <= 7)  return { action: 'TAKE_PROFIT', detail: `${pnlPct.toFixed(0)}% profit at ${pos.dte} DTE — take profit now, gamma risk rising` };
    if (pnlPct >= 40)                  return { action: 'TAKE_PROFIT', detail: `${pnlPct.toFixed(0)}% profit — solid capture for short-dated trade` };
    if (!pos.hasGtc)                   return { action: 'PLACE_GTC', detail: 'Short-dated trade — place GTC immediately' };
    if (criticalBuffer && pnlPct < 0)  return { action: 'MANAGE', detail: `${pos.buffer?.toFixed(1)}% buffer with ${pos.dte} DTE — manage closely, not automatic cut` };
    if (pnlPct < -100 && trendAgainst) return { action: 'MANAGE', detail: `Down ${Math.abs(pnlPct).toFixed(0)}% + adverse trend — review exit/roll` };
    if (pos.dte <= 3)                  return { action: 'TAKE_PROFIT', detail: `${pos.dte} DTE — expiry imminent, close to avoid pin/assignment risk` };
    if (trendAgainst)                  return { action: 'MANAGE', detail: `Trend against position with only ${pos.dte} DTE — watch closely` };
    if (pnlPct < 0)                    return { action: 'HOLD', detail: `Down ${Math.abs(pnlPct).toFixed(0)}% — ${pos.dte} DTE, monitor buffer/theta` };
    return { action: 'HOLD', detail: `${pnlPct.toFixed(0)}% profit — ${pos.dte} DTE, short-dated, let theta work` };
  }

  // Standard entry
  if (pos.hitTarget)                  return { action: 'TAKE_PROFIT', detail: `${Math.round(targetPct)}% target — lock in $${pos.pnl?.toFixed(2)}` };
  if (!pos.hasGtc)                    return { action: 'PLACE_GTC', detail: 'No GTC order set — place profit target' };
  if (pnlPct < -150 && trendAgainst) return { action: 'CUT_LOSSES', detail: `Down ${Math.abs(pnlPct).toFixed(0)}% + adverse trend confirms — exit` };
  if (pnlPct < -50 && trendAgainst)  return { action: 'MANAGE', detail: `Down ${Math.abs(pnlPct).toFixed(0)}% with adverse trend — manage actively` };
  if (pnlPct < -50)                  return { action: 'MANAGE', detail: `Down ${Math.abs(pnlPct).toFixed(0)}% — manage actively` };
  if (pnlPct >= targetPct)           return { action: 'TAKE_PROFIT', detail: `${pnlPct.toFixed(0)}% profit` };
  if (pnlPct < 0 && trendAgainst)    return { action: 'MANAGE', detail: `Down ${Math.abs(pnlPct).toFixed(0)}% with adverse trend` };
  if (trendAligns)                   return { action: 'HOLD', detail: `Trend confirms ${pos.strategy} — ${pnlPct.toFixed(0)}% profit` };
  return { action: 'HOLD', detail: `${pnlPct.toFixed(0)}% profit — ${pos.dte} DTE remaining` };
}


export function normalizePercentValue(value: number | null | undefined): number | null {
  if (value == null || !Number.isFinite(value)) return null;
  // Some APIs store probability as 0.78, others as 78.
  return Math.abs(value) <= 1 ? value * 100 : value;
}


export function getCurrentPop(pos: Position): number | null {
  const raw =
    (pos as any).pop ??
    (pos as any).probabilityOfProfit ??
    (pos as any).probabilityOfProfitPct ??
    (pos as any).popPct ??
    null;

  return normalizePercentValue(raw);
}


// ── Net Daily Edge (theta vs gamma) ────────────────────────────────────────
// The dollars/day you collect from decay (theta) minus the expected dollars/day
// gamma costs you via price movement. Positive = paid to hold; approaching $0 =
// gamma catching up (get-out signal); negative = gamma winning.
//
// theta and gamma here are already whole-position, per-contract * qty dollar
// figures (see loadPositions), and on the same unit basis, so NO x100 multiplier
// is applied. Treat the absolute value as a directional estimate; the peak/trend
// behavior is robust to any constant scaling.
export const TRADING_DAYS = 252;


export function netEdgeFrom(
  theta: number | null,
  gamma: number | null,
  iv: number | null,
  stockPrice: number | null,
): number | null {
  if (theta == null || gamma == null || iv == null || stockPrice == null) return null;
  // theta and gamma are stored as RAW per-share Greeks (x qty). To get whole-
  // position dollars they must be multiplied by the 100 option multiplier — the
  // same x100 the Theta column applies for display. Without it, net edge
  // collapses to ~$0 for every position.
  const MULT = 100;
  // 1-sigma daily dollar move from IV (iv is a whole-number percent, e.g. 41).
  const dailyMove = stockPrice * (iv / 100) * Math.sqrt(1 / TRADING_DAYS);
  const thetaDollars = theta * MULT;
  const gammaCostDollars = 0.5 * Math.abs(gamma) * dailyMove * dailyMove * MULT;
  return thetaDollars - gammaCostDollars;
}


export function netEdgeLive(pos: Position): number | null {
  return netEdgeFrom(pos.theta, pos.gamma, pos.iv, pos.stockPrice);
}


// Net edge over this position's snapshot history, oldest-first, nulls dropped.
export function netEdgeSeries(pos: Position): { date: string; value: number }[] {
  const hist = pos.snapshotHistory ?? [];
  const out: { date: string; value: number }[] = [];
  for (const s of hist) {
    const v = netEdgeFrom(s.theta, s.gamma, s.iv, s.stockPrice);
    if (v != null) out.push({ date: s.date, value: v });
  }
  return out;
}


// Peak net edge this position has ever reached (history + today's live value).
export function netEdgePeak(pos: Position): number | null {
  const series = netEdgeSeries(pos).map(p => p.value);
  const live = netEdgeLive(pos);
  if (live != null) series.push(live);
  if (series.length === 0) return null;
  return Math.max(...series);
}

// PW-0001: moved from app/portfolio/page.tsx (was unexported/local) so
// Positions Workspace v2 can reuse the same peak/rollover/color logic as
// the legacy PositionCard view instead of reimplementing it a second time.
export function todayLocalDateString(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

// Yesterday's (most recent snapshot strictly before today) net edge, for the
// day-over-day delta. Excludes any snapshot dated today -- if the page has
// already captured today's snapshot before this render, that entry would
// otherwise land last in the array and get compared against itself.
export function netEdgePrior(pos: Position): number | null {
  const today = todayLocalDateString();
  const series = netEdgeSeries(pos).filter(p => p.date < today);
  if (series.length === 0) return null;
  return series[series.length - 1].value;
}

// Percent change today vs prior snapshot. null if no prior or prior ~ 0.
export function netEdgeDayChangePct(pos: Position): number | null {
  const live = netEdgeLive(pos);
  const prior = netEdgePrior(pos);
  if (live == null || prior == null || Math.abs(prior) < 0.01) return null;
  return ((live - prior) / Math.abs(prior)) * 100;
}

// PW-0003: shared trip line between netEdgeColor's amber threshold and
// netEdgeRolledOver's hysteresis below -- one definition of "meaningfully
// off peak," not two different hardcoded 0.15s that could drift apart.
const NET_EDGE_OFF_PEAK_TRIP_PCT = 0.15;
// Separate, looser recovery line for the rolled-over alarm's hysteresis
// only (netEdgeColor is unaffected -- it stays a same-day, instantaneous
// read of "where do you stand right now"). Deliberately different from the
// trip line so a position oscillating right around 15% can't flicker the
// alarm on and off -- see PW-0003 implementation notes below.
const NET_EDGE_OFF_PEAK_CLEAR_PCT = 0.08;

// Net-edge color, keyed off this position's own peak:
//  - green  : within 15% of peak (at/near peak efficiency)
//  - amber  : fallen >15% off peak but still positive
//  - red    : at or below $0 (gamma winning)
export function netEdgeColor(pos: Position, fallback: string): string {
  const live = netEdgeLive(pos);
  if (live == null) return fallback;
  if (live <= 0) return 'text-red-400';
  const peak = netEdgePeak(pos);
  if (peak == null || peak <= 0) return 'text-emerald-400';
  const offPeak = (live - peak) / peak; // <= 0
  if (offPeak >= -NET_EDGE_OFF_PEAK_TRIP_PCT) return 'text-emerald-400';
  return 'text-amber-400';
}

// Number of distinct days of snapshot history backing this position's peak.
// Low counts mean the peak is not yet trustworthy.
export function netEdgeDaysTracked(pos: Position): number {
  return netEdgeSeries(pos).length;
}

// PW-0003: replaces the original "any decline vs. all-time-past peak"
// check, which fired on single-day noise (a $0.10 wiggle) and could
// disagree with netEdgeColor -- a position could sit green (within 15% of
// peak) while this alarm independently said "rolled over," because the two
// used different, unrelated thresholds (color: 15%, this: "any decline").
//
// Fixed with hysteresis over the position's full tracked history, walked
// chronologically with a RUNNING peak-to-date (not the final peak of the
// whole series -- using the eventual peak would be look-ahead bias, since
// on any given day in the walk the position didn't yet know its own
// future). Trips at the same 15% line netEdgeColor uses; clears only once
// recovered to within 8%, not back at 15% -- two different lines, so a
// position oscillating right around one boundary can't flicker the flag on
// and off the way a single shared threshold would.
//
// No new persisted field needed for this -- netEdgeSeries() already
// returns the full chronological history, and hysteresis is a deterministic
// function of a sequence, not independent state that needs storing
// elsewhere. Turned out simpler than initially scoped (a new Position field,
// PAIR-0001-style) once the existing data was actually walked end to end.
//
// Known, accepted tradeoff: because this is now deliberately "sticky," it
// CAN still show alongside a green netEdgeColor -- e.g. a position tripped
// yesterday at 20% off peak, recovers to 12% off peak today (green, above
// the 15% trip line) but hasn't yet reached the 8% clear line, so the alarm
// correctly stays on. This is intentional, not the same bug as before: the
// color answers "where do you stand right now," the alarm now answers "has
// this shown a sustained decline pattern" -- two different, complementary
// questions that can legitimately disagree, unlike the old version where
// disagreement was pure noise with no meaning behind it.
export function netEdgeRolledOver(pos: Position): boolean {
  const series = netEdgeSeries(pos);
  const live = netEdgeLive(pos);
  const values = live != null ? [...series.map(s => s.value), live] : series.map(s => s.value);
  if (values.length < 2) return false;

  let runningPeak = values[0];
  let rolledOver = false;
  for (let i = 1; i < values.length; i++) {
    const v = values[i];
    if (runningPeak > 0) {
      const decline = (runningPeak - v) / runningPeak;
      if (!rolledOver && decline > NET_EDGE_OFF_PEAK_TRIP_PCT) rolledOver = true;
      else if (rolledOver && decline <= NET_EDGE_OFF_PEAK_CLEAR_PCT) rolledOver = false;
    }
    runningPeak = Math.max(runningPeak, v);
  }
  return rolledOver;
}
