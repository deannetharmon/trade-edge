// path: app/screener/page.tsx

'use client';
import { isPdfFile, renderPdfPages } from '@/lib/ai/pdfAttachments';
import { AppHeader } from '@/components/nav/AppHeader';
import { useState, useRef, useEffect, useCallback, useMemo } from 'react';
import Link from 'next/link';
import { createPortal } from 'react-dom';
import { injectAccentStyle } from '@/lib/theme';

// ── TE-0005A: extracted to lib/scans/ ───────────────────────────────────────
// Mechanical extraction — moved, not rewritten. See docs/reviews/TE-0005A-Implementation-Report.md
import type {
  CheckResult, SpreadCandidate, TrendResult, ScreenResult,
  RankConfig, DimensionScore, RawScanEntry,
} from '@/lib/scans/types';
import type { RulesType, CspRulesType, CcRulesType } from '@/lib/scans/constants';
import { assessOiLiquidity } from '@/lib/scans/oiLiquidity';
import { SpreadsScanModal } from '@/features/screener/components/SpreadsScanModal';
import { DEFAULT_SPREAD_WIDTH_RANGE, SPREAD_WIDTH_CHOICES, scanWidths, matchesDisplayedWidth, type SpreadWidthRange } from '@/lib/scans/spreadWidthSelection';
import { computeExpectedMove } from '@/lib/scans/expectedMove';
import {
  INDEX_IVR_MIN, RANK_SCAN_DTE_MIN, RANK_SCAN_DTE_MAX,
  DEFAULT_RULES, DEFAULT_ETF_RULES, DEFAULT_CSP_RULES, DEFAULT_CC_RULES, YAHOO_INDEX_CHART_MAP,
  BASE, CLIENT_ID, LS_ACCESS_TOKEN, LS_ACCESS_TOKEN_EXPIRY,
  ESTIMATED_EARNINGS_CYCLE_DAYS,
} from '@/lib/scans/constants';
import {
  daysUntil, normalCdf, calcSpreadPop, normalizeIv, formatDisplayDate,
  estimateNextEarningsDate, normalizeTickerToken, getWidthSteps, getBidAskMax,
} from '@/lib/scans/scan-utils';
import {
  classificationCache, ttFetch, getAccessToken, classifyUnderlying,
  getMarketMetrics, getQuote, getChain, getCspCapitalContext, getExecutableOptionQuotes,
  getCoveredCallCapacityReport, type CspCapitalContext,
} from '@/lib/scans/tastytrade-client';
import {
  trySpreadAtWidth, findBestSpread, tryICSideAtWidth, findBestIC,
  findBestSpreadUnfiltered, findBestICUnfiltered, findBestTargetedICWithCreditRatioFloor, calculateTargetedConservativeCredit,
} from '@/lib/scans/spread-finder';
import { findBestCsp, findAllCsp } from '@/lib/scans/csp-finder';
import { MAX_OCR_IMAGES, extractTickerCandidatesFromImages, describeOcrBatch, describeOcrProgress, progressPercent, type OcrPhase, type OcrStatus } from '@/lib/screener/ocrBatch';
import { DEFAULT_HELD_PMCC_MIN_ABOVE_PRICE_PCT, DEFAULT_HELD_PMCC_SHORT_DELTA, DEFAULT_HELD_PMCC_SHORT_DTE, DEFAULT_PMCC_DTE_RANGES, isValidPmccDteRanges } from '@/lib/scans/pmccDteRanges';
import { LEAP_ENTRY_DTE_TARGET, LEAPS_DTE_MAX_CHIPS, LEAPS_DTE_MIN_CHIPS } from '@/lib/scans/leapsEntryTargets';
import { getPmccChain } from '@/lib/scans/pmccChainClient';
import { buildCreditSpreadEntryFacts } from '@/lib/entry-context/analysis';
import { availableEvidence, unavailableEvidence } from '@/lib/entry-context/types';
import { buildPmccFailureAuditResult, derivePmccMarketSession, runPmccSymbolProduction } from '@/lib/scans/pmccProduction';
import {
  DEFAULT_PMCC_LONG_DELTA_RANGE,
  DEFAULT_PMCC_SHORT_DELTA_RANGE,
  DEFAULT_PMCC_LONG_OI_MIN,
  DEFAULT_PMCC_SHORT_OI_MIN,
  DEFAULT_PMCC_PAIRING_LIMITS,
  DEFAULT_PMCC_QUOTE_POLICY,
} from '@/lib/scans/pmccConfig';
import type { PmccScanSnapshot, PmccPairResult, PmccOnDemandResult, PmccLegRejection } from '@/lib/scans/pmccTypes';
import { selectHeldPmccLongCandidates, selectHeldPmccLongCandidatesFromPositions } from '@/lib/scans/pmccHeldLeaps';
import { buildPreModalReadFailure, heldOutcomeForPair, orderHeldGroup, planHeldPmccDisplay, selectDeltaRemovedNotice, selectEarningsRemovedBanner, type HeldDisplayPlan, type PreModalReadFailure } from '@/lib/scans/pmccHeldOutcomeDisplay';
import { earningsRemovalReceipt } from '@/lib/scans/pmccEarningsRemoval';
import { pmccScanStatusSuffix } from '@/lib/scans/pmccScanStatusSuffix';
import { earningsAfterExpiryTag } from '@/lib/scans/earningsExpiryZone';
import { PMCC_REVIEW_HANDOFF_STORAGE_KEY, isPmccReviewHandoff } from '@/lib/scans/pmccReviewHandoff';
import { buildNewPmccEntryOrderLegs, buildHeldLeapsShortCallOrderLegs } from '@/lib/scans/pmccOrderIntent';
import { evaluatePmccPairOnDemand } from '@/lib/scans/pmccPairing';
import { HELD_COST_FLOOR_GATE, heldLongKey as pmccHeldLongKey, readHeldBasis as readPmccHeldBasis } from '@/lib/scans/pmccHeldBreakeven';
import { adaptPmccChain } from '@/lib/scans/pmccChainAdapter';
import { computeLeapsScore } from '@/lib/scans/leapsScore';
import { evaluateLeapsEntry } from '@/lib/scans/leapsEntryQualification';
import { leapsReviewTradeDisabledReason } from '@/lib/leaps-analysis/tradeQualification';
import { computePmccScore } from '@/lib/scans/pmccScore';
import { PMCC_DECISION_POLICY_VERSION, pmccDecisionRankEligible, unavailablePmccDecision } from '@/lib/scans/pmccDecision';
import { evaluatePreTrade, runPreTradeChecks, type PreTradeCheckResult } from '@/lib/scans/preTradeChecks';
import { browserPreTradeDeps } from '@/lib/scans/preTradeChecksBrowser';
import { computePmccBestFit, describePmccBestFitComparison, type PmccBestFitProfile } from '@/lib/scans/pmccBestFit';
import { summarizePmccLegRejections } from '@/lib/scans/pmccAuditSummary';
import { HeldCompareForPairs } from '@/features/screener/components/HeldCompareCard';
import { heldIncomeSummary, heldStrikeBelowLeapLine, excludedContractPremiumText, heldLeapOtmTag, selectLongLegBlockerLine, isUncoveredHeldShort, heldUncoveredSkippedLine, preferenceNoteGates } from '@/lib/scans/pmccHeldUnderwaterDisplay';
import { PmccPairLookupModal } from '@/features/screener/components/PmccPairLookupModal';
import { TradeLookupModal } from '@/features/screener/components/TradeLookupModal';
import { defaultLookupDeps } from '@/lib/tradeLookup/defaultDeps';
import { CcTradeModal, type CcOrderInput } from '@/features/screener/components/CcTradeModal';
import { defaultCcOrderDeps } from '@/lib/scans/ccOrderDeps';
import { summarizeFailReasons } from '@/lib/screener/failReasonSummary';
import { ccOrderInputFromScanResult, ccOrderInputFromCell } from '@/lib/scans/ccScanOrderInput';
import { calculateCspScore } from '@/lib/scans/cspScore';
import { scoreBand, capScoreBandByReturn, returnCapNote, type ScoreBandFloors } from '@/lib/scans/scoreBands';
import { CspScoreBadge, CspScoreBreakdownPanel, SCORE_BAND_BORDER_L } from '@/features/screener/components/CspScoreBreakdown';
import { calculateCspReturnThisCycle, CSP_RETURN_STATUS_META, sortCspByThirtyDayEquivalent } from '@/lib/scans/cspReturnThisCycle';
import { splitCspByDte, cspSortLabel, cspEmptyBucketNotes } from '@/lib/scans/cspDteBuckets';
import { CSP_INTENT_KEY, CSP_HIGH_IVR, DEFAULT_CSP_INTENT, WHEEL_DELTA_BAND, applyIntentToView, parseCspIntent, type CspIntent } from '@/lib/scans/cspIntent';
import { CSP_VIEW_PRESETS, DEFAULT_CSP_VIEW_PRESET, cspScanRules, cspViewFromPreset, detectCspPreset, regradeCspResults, cspWithinViewWindow, type CspView, type CspViewPresetKey } from '@/lib/scans/cspView';
import { isMarketQualified, isBestOpportunitiesEligible, isOverallCspQualified, classifyCspLiquidity } from '@/lib/scans/cspQualification';
import { buildCspRuleSnapshot } from '@/lib/scans/cspRuleSnapshot';
import { daysUntilNy, earningsOnOrBeforeExpiration, evaluateEarningsPrecheck, EARNINGS_MIN_DAYS_AFTER_EXPIRY } from '@/lib/scans/earningsPrecheck';
// TE-0007 — Unified Screener Launcher. One canonical Opportunity Universe
// (normalized, deduped, ordered ticker list) replaces the separate CSP and
// PMCC ticker boxes; every strategy launcher button reads this same array.
import {
  normalizeUniverse, saveOpportunityUniverse, parseLegacyCommaList,
  hasCanonicalUniverse, migratePrimaryTickers,
} from '@/lib/screener/opportunityUniverse';
// TE-0007C — Covered Call as a first-class Screener strategy.
import { resolveCcBasis, applyTypedBasis } from '@/lib/ccBasis/ccBasisSettings';
import { computeAdjustedBasis, hasOpenLongCall } from '@/lib/ccBasis/adjustedBasis';
import { listCcBlockedCalls } from '@/lib/scans/ccBlocked';
import { fetchAndReconstructTrades } from '@/lib/tradeLog/reconstructTrades';
import { fetchCcBasisSettings } from '@/features/screener/useCcBasisSettings';
import { findBestCoveredCall, findNearestCoveredCall, diagnoseCcExclusions, formatCcExclusionSummary, formatCcHiddenNote, buildCcGrid } from '@/lib/scans/covered-call-finder';
import { ccStrikeFloor, ccStrikeFloorMessage } from '@/lib/scans/ccStrikeFloor';
import { DEFAULT_CC_VIEW, buildCcPool, ccScanRules, ccViewFromPreset, ccViewRules, ccViewWith, countCcViewHidden, listCcViewHidden, type CcView } from '@/lib/scans/ccView';
import { CcViewControls } from '@/features/screener/components/CcViewControls';
import { resolveResearchEntry, buildResearchCapacity, researchEntryLabel } from '@/lib/scans/ccResearch';
import { CcBasisLine } from '@/features/screener/components/CcBasisLine';
import { useCcMinPay } from '@/features/screener/useCcMinPay';
import { ccCellVerdict, ccStrikeLabel, ccExpirationLabel, ccGapLimitCents } from '@/lib/scans/ccGuidance';
import { CcStrikeGrid } from '@/features/screener/components/CcStrikeGrid';
import { CcCallsCard } from '@/features/screener/components/CcCallsCard';
import { ccRsiBand } from '@/lib/scans/ccRsiBand';
import { CcAllCallsButton } from '@/features/screener/components/CcAllCallsModal';
import type { CcGridCell } from '@/lib/scans/ccGridTypes';
import { ccRsiChip } from '@/lib/scans/ccRsiChip';
import { ccBriefReason } from '@/lib/scans/ccBrief';
import type { CommittedCallsBySymbol } from '@/lib/portfolio-snapshot/committedCalls';
import { CommittedCallsLine } from '@/features/screener/components/CommittedCallsLine';
import { LiveRsiCallsChips, RsiCallsChips } from '@/features/screener/components/RsiCallsChips';
import { useCcRsiCutoff, readCcRsiCutoff } from '@/features/screener/useCcRsiCutoff';
import { useRsiGuard } from '@/features/screener/components/RsiStopDialog';
import { ccRankValue } from '@/lib/scans/ccRank';
import { CcRsiCutoffControl } from '@/features/screener/components/CcRsiCutoffControl';
import { buildCcOiCheck } from '@/lib/scans/ccOiDisplay';
import type { CoveredCallCapacity } from '@/lib/scans/covered-call-capacity';
import type { PortfolioSnapshot } from '@/lib/portfolio-snapshot/types';
import type { Position } from '@/lib/portfolio-data/types';
import { useOptionalPortfolioData } from '@/components/portfolio-data/PortfolioDataProvider';
import { emitCoveredCallCapacityShadow, isCcCapacityShadowEnabled } from '@/lib/portfolio-snapshot/shadowParity';
import { computePmccStartPrice } from '@/lib/scans/pmccStartPrice';
import { parseOccSymbol } from '@/lib/optionSymbol';
import { CalloutList, LeapsAnalysisDashboard } from '@/features/screener/components/LeapsAnalysisDashboard';
import { LeapsAdvisorPickCard } from '@/features/screener/components/LeapsAdvisorPickCard';
import { buildCcPickSummary, buildPmccPickSummary, ccAdvisorFacts } from '@/lib/scans/advisorCards';
import type { LeapsPickSummary, LeapsPlan } from '@/lib/leaps-analysis/dashboard';
import { buildConcentrationCallout, buildLeapsDashboard, buildLeapsPickSummary, LEAPS_PLAN_LABELS, leapsPlanToServerIntent, sortPicksByScore } from '@/lib/leaps-analysis/dashboard';
import { collectCoveredCallCapacityShadow } from '@/lib/portfolio-snapshot/shadowTelemetry';
import { runChecklist } from '@/lib/scans/checklist';
import { scoreBuffer, scoreCandidate, exploreAllCandidatesForRank, getOtmWarningThreshold, getOiLiquidityLabel } from '@/lib/scans/rank-scoring';
import { getTrend } from '@/lib/scans/trend';
import { useRankedScan } from '@/features/screener/hooks/useRankedScan';
import { RankedScoreTierSummary } from '@/features/screener/components/RankedScoreTierSummary';
import { QualificationCounts, ScanProvenanceChip } from '@/features/screener/components/ScanHeaderParts';
import { QualificationBadge } from '@/features/screener/components/QualificationBadge';
import { OrderOverrideAcknowledgment, qualificationGateBlocking, reasonText } from '@/features/screener/components/OrderOverrideAcknowledgment';
import { buildEntryQualification } from '@/lib/entry-context/entryQualification';
import { entryEvidenceAsOf } from '@/lib/entry-context/evidenceAsOf';
import type { QualificationDerivation } from '@/lib/scans/qualificationState';
import { countQualificationStates, deriveCspQualification, deriveSpreadQualification } from '@/lib/scans/qualificationState';
import {
  startScreenerJob, updateScreenerJob, completeScreenerJob, failScreenerJob,
  getScreenerJobState, useScreenerJobState,
} from '@/lib/screener/screenerJobStore';
// SCREENER-OI-0001 — canonical minimum-relevant-leg-OI filter + two-level
// sort, shared by Ranked, Filtered, and Targeted result panels. See
// lib/screener/screenerResultOrdering.ts for the full pure implementation
// and docs/tickets/SCREENER-OI-0001-oi-and-sort.md for the ticket.
import {
  buildSpreadSortMetrics, SPREAD_SORT_FIELDS, computeRelevantLegOI, evaluateOiEligibility, extractOiLegsFromSpreadCandidate,
  sortItems, setPrimarySortField, setSecondarySortField, OI_PRESETS, MIN_OI_LABEL,
  MIN_OI_HELPER_TEXT, SORT_FIELDS, SORT_FIELD_LABELS,
  CREDIT_RATIO_PRESETS, MIN_CREDIT_RATIO_LABEL, MIN_CREDIT_RATIO_HELPER_TEXT,
} from '@/lib/screener/screenerResultOrdering';
// SCAN-RATE-LIMIT-0001 (Ian/Paul-approved pilot, spreads scans only) --
// see lib/screener/rateLimitedFetch.ts for why this is not wired into
// ttFetch itself.
import { createReadRateLimiter, withRetry } from '@/lib/screener/rateLimitedFetch';
import { requireActiveBrokerAccount } from '@/lib/tastytrade/accountSelection';
import { buildCreditEntryOtoco } from '@/lib/screener/entryBracket';
import { WalkCheckbox, WalkProgress, useEntryWalk } from '@/components/EntryWalk';
import { buildWalkLadder } from '@/lib/entry-walk/ladder';
import { bracketForPrice, describeOrderPrices } from '@/lib/entry-walk/bracket';
import { netQuoteFromLegs } from '@/lib/entry-walk/broker';
import { buildFillRecord, recordWalkFill } from '@/lib/entry-walk/fillLog';
import { tickTableFromNestedChain, snapEntryCredit, stepByTick, type TickTable } from '@/lib/portfolio/tickSize';
import { effectiveTickTable, learnedBrokerTick, optionRootOf } from '@/lib/portfolio/brokerTick';
import { postWithTickHeal, describeHeal, describeLearnedTick } from '@/lib/entry-walk/tickHeal';
import { invalidateAccessToken, isTokenRejection, sendWithTokenRetry } from '@/lib/auth/tokenRetry';
import { LS_RULES, LS_RULES_ETF, getSavedRules, getSavedEtfRules } from '@/lib/scans/savedRules';
import BuyingPowerLine from '@/features/screener/components/BuyingPowerLine';
import MarketLinksMenu from '@/features/screener/components/MarketLinksMenu';
import { buildCspOrderLeg, computeCspMaxLoss } from '@/lib/scans/cspOrderMath';
import { cspEntryLimitPerShare, cspPerShareToContractDollars, cspBreakevenPerShare, buildCspEntryPayload } from '@/lib/scans/cspEntryUnits';
import { guardCspOrder } from '@/lib/scans/cspOrderSubmission';
import AssignmentCashPanel from '@/features/screener/components/AssignmentCashPanel';
import { evaluateAssignmentCash, guardAssignmentCash, type AssignmentCashResult, type ProposedOrder } from '@/lib/scans/assignmentCash';
import { loadAssignmentCashSnapshot } from '@/lib/scans/assignmentCashLoader';
import { loadAssignmentCashSettings, type AssignmentCashSettings } from '@/lib/scans/assignmentCashSettings';
import { buildCspCardFunding, fundingFailReasons } from '@/lib/scans/cspCardFunding';
import { CspFundingLine } from '@/features/screener/components/CspFundingLine';
import type {
  SortField, SecondarySortField, SortSpec, SortableMetrics, OiEligibilityResult,
} from '@/lib/screener/screenerResultOrdering';

// SCREENER-RESULTS-0001 — canonical scan-session model. This page owns the
// single `activeSession` React state (see the block right after the other
// top-level useState declarations below); scanSession.ts owns the shape and
// the validated transitions. See lib/screener/scanSession.ts's module
// header for the full set of invariants this wiring must honor.
import {
  createScanSession, recordSymbolEvaluated, recordSymbolFailed, recordSymbolSkipped,
  completeSession, stopSession, errorSession, isSessionStale,
  shouldGenerateRecommendationsForSession,
  computeSessionAccounting,
  validateSessionData, normalizeSymbols,
  ScanSessionConstructionError, ScanSessionTransitionError,
} from '@/lib/screener/scanSession';
import type {
  ScreenerScanSession, ScreenerScanMode, ScreenerRequestedStrategy, ScreenerScanScope,
  ScreenerReasonCode, ScreenerSessionAccounting,
  TargetedScanLaunchSnapshot,
} from '@/lib/screener/scanSession';
import { persistScanSession, restoreScanSession, clearScanSessionCache, persistLeapsSession, restoreLeapsSession, clearLeapsSessionCache, consumeScanSessionRestoreNotice } from '@/lib/screener/scanSessionCache';
import { computeLeapsAdvisorResultSetHash, persistLeapsAdvisorSession, restoreLeapsAdvisorSession, clearLeapsAdvisorSession, type LeapsAdvisorSession, type LeapsAdvisorMessage } from '@/lib/screener/leapsAdvisorCache';
import { computeAdvisorResultSetHash, persistAdvisorSession, restoreAdvisorSession, clearAdvisorSession, type AdvisorSession, type AdvisorMessage, type AdvisorStrategy } from '@/lib/screener/advisorCache';

// ── OE-0002A: Opportunity Engine Activation ─────────────────────────────────
// Wires this page's already-real, in-memory ScreenResult[] through the
// existing, unmodified production pipeline:
//   ScreenResult[] --(POST /api/autopilot/recommendations, existing route)-->
//   DecisionAnalysis[] --(buildOpportunityRecommendations, existing TC-0001
//   adapter+ranker wrapper, unmodified)--> OpportunityRecommendation[] -->
//   BestOpportunitiesShortlist (SCREENER-UX-0001; previously
//   BestOpportunitiesPanel, OE-0001).
// No new persistence: recommendations are held in plain component state,
// derived fresh from whatever `results` currently holds, and discarded on
// unmount/navigation -- the same lifecycle `results` itself already has.
import type { OpportunityRecommendation } from '@/lib/opportunity-engine';
import type { DecisionAnalysis } from '@/lib/decision-engine';
import { opportunityRecommendationsFromApiResponse, type RecommendationsApiResponseSkippedEntry } from '@/lib/command-center/screenerOpportunityRecommendations';
// SCREENER-UX-0001: results-presentation redesign. Filtered/Ranked
// hierarchy fix (filters/OI/sort relocated above Best Opportunities) plus
// the new scan-identity, accounting, best-opportunities-shortlist,
// disqualified, and symbol-outcomes presentation components.
// BestOpportunitiesPanel (OE-0001) is no longer imported here -- every
// mode that can show Best Opportunities now uses the collapsed
// BestOpportunitiesShortlist instead; Targeted mode has no
// OpportunityRecommendation source and shows neither. See
// docs/tickets/SCREENER-UX-0001-results-presentation.md.
import { ScanIdentityHeader } from '@/features/screener/components/ScanIdentityHeader';
import { AccountingSummaryBar } from '@/features/screener/components/AccountingSummaryBar';
import { FilteredResultControls, type FilterStrategy } from '@/features/screener/components/FilteredResultControls';
import { pickTopOpportunityIds } from '@/features/screener/components/BestOpportunitiesShortlist';
import { TopOpportunityFrame } from '@/features/screener/components/TopOpportunityFrame';
import { RankedListHeader } from '@/features/screener/components/RankedListHeader';
import { buildBestOpportunityRows, excludeHiddenSymbols, createRankFrameClaimer } from '@/features/screener/lib/bestOpportunityRows';
import { DisqualifiedSection } from '@/features/screener/components/DisqualifiedSection';
import { CspFundamentalsRow } from '@/features/screener/components/CspFundamentalsRow';
import { SymbolOutcomesDisclosure } from '@/features/screener/components/SymbolOutcomesDisclosure';
// SCREENER-LAUNCHER-0001: one consistent visual model (transparent+outlined
// when unselected, solid-fill+white-text when selected) for every enabled
// strategy-launch button, replacing four separately drifting conditional
// class strings. Selection is computed inline below from
// activeSession?.requestedStrategy -- never tracked as separate state.
import { LauncherButton, type LauncherStrategyId } from '@/features/screener/components/LauncherButton';
import { CspScanModal, type CspScanRequest, type CspScanRequestsByMode } from '@/features/screener/components/CspScanModal';
import { CcScanModal, type CcScanRequest } from '@/features/screener/components/CcScanModal';
import { ActiveCcRules } from '@/features/screener/components/ActiveCcRules';
import { ActivePmccRules } from '@/features/screener/components/ActivePmccRules';
import { pmccScanEntryMode } from '@/lib/scans/pmccActiveRules';
import { PmccScanModal, type PmccScanRequest } from '@/features/screener/components/PmccScanModal';
import { LeapsScanModal, type LeapsScanRequest } from '@/features/screener/components/LeapsScanModal';
import { DeferredNumberInput } from '@/features/screener/components/DeferredNumberInput';
import { CspViewControls } from '@/features/screener/components/CspViewControls';
import { ActiveCspRules } from '@/features/screener/components/ActiveCspRules';
import { CollapsiblePanel } from '@/features/screener/components/CollapsiblePanel';
import { CleanCspLine, CleanCspDetails } from '@/features/screener/components/CleanCspCard';
import { CardViewToggle } from '@/features/screener/components/CardViewToggle';
import { useCardView } from '@/features/screener/lib/useCardView';
import { allocationFor, type AllocBook } from '@/lib/scans/cleanCard';
import { buildAllocBook } from '@/lib/scans/cleanCardBook';
import { trendRsiForDisplay } from '@/lib/scans/trendRsi';
import { evaluateCspIvr } from '@/lib/scans/cspIvrPolicy';
import { summarizeCspResults } from '@/lib/screener/scanConfig/cspRegistry';
import { summarizeCcResults } from '@/lib/screener/scanConfig/ccRegistry';
import { buildCspCsv } from '@/features/screener/lib/cspCsv';
import { buildLeapsExportReport, buildScanExportReport, type LeapsExportLayout, type ScanExportScope } from '@/features/screener/lib/scanPdfExport';
import { printScanPdfReport } from '@/features/screener/lib/printScanPdfReport';
import { ExpirationDisclosure } from '@/features/screener/components/ExpirationDisclosure';
import { PmccTickerDisclosure } from '@/features/screener/components/PmccTickerDisclosure';
import { ScanModalShell, ScanModeRadioGroup, type ScanMode } from '@/features/screener/components/ScanModalShell';
// CES-0001 (OE-0002B): this page is a producer, not the owner, of the
// current recommendation set -- see lib/recommendations/RecommendationService.ts.
import { publishRecommendations, clearRecommendations, failRecommendationsEvaluation, evaluateScreenResultsInBatches } from '@/lib/recommendations';
import { RsiLine } from '@/components/RsiLine';
import { ChartLinkButton } from '@/components/ChartLinkButton';
import TradeMapLink from '@/features/trade-map/TradeMapLink';
import { buildOrderLegs } from '@/lib/orders/entryLegs';

// NOTE: accent-style and DM-Sans-font <head> injection used to live here
// as module-level side effects (`if (typeof document !== 'undefined') {...}`).
// That ran document.head.appendChild() the instant the client bundle
// evaluated — i.e. during/before React's hydration pass over this same
// page. Direct DOM mutation outside React during the hydration window is
// a known cause of React error #418/#423 hydration mismatches, which can
// leave the page's event handling broken even though it looks normal.
// Moved into a useEffect inside Home() (search "ensureHeadAssets") so it
// runs strictly after React commits the initial tree.

// ── Theme ──────────────────────────────────────────────────────────────────
type Theme = 'dark' | 'medium' | 'light';
const LS_THEME = 'hunter-theme';

// ── Accent Colors ──────────────────────────────────────────────────────────
const LS_ACCENT = 'hunter-accent';

const ACCENTS = {
  electric: { hex: '#3b82f6', label: 'Electric',  tw: 'blue' },
  emerald:  { hex: '#10b981', label: 'Emerald',   tw: 'emerald' },
  amber:    { hex: '#f59e0b', label: 'Amber',     tw: 'amber' },
  violet:   { hex: '#8b5cf6', label: 'Violet',    tw: 'violet' },
  rose:     { hex: '#f43f5e', label: 'Rose',      tw: 'rose' },
  slate:    { hex: '#64748b', label: 'Slate',     tw: 'slate' },
} as const;
type Accent = keyof typeof ACCENTS;

function getSavedAccent(): Accent {
  try { const a = localStorage.getItem(LS_ACCENT); return (a && a in ACCENTS) ? a as Accent : 'electric'; }
  catch { return 'electric'; }
}

// Inject accent CSS variable into document root
function applyAccent(accent: Accent) {
  const hex = ACCENTS[accent].hex;
  if (typeof document !== 'undefined') {
    document.documentElement.style.setProperty('--accent', hex);
    // Parse hex to RGB for rgba() usage
    const r = parseInt(hex.slice(1,3),16);
    const g = parseInt(hex.slice(3,5),16);
    const b = parseInt(hex.slice(5,7),16);
    document.documentElement.style.setProperty('--accent-r', String(r));
    document.documentElement.style.setProperty('--accent-g', String(g));
    document.documentElement.style.setProperty('--accent-b', String(b));
  }
}

const THEMES: Record<Theme, {
  bg: string; sidebar: string; card: string; cardQualified: string;
  border: string; borderLight: string; header: string;
  text: string; textMuted: string; textFaint: string;
  input: string; inputBorder: string; tag: string;
  label: string;
}> = {
  dark: { bg: 'bg-[#0a0a0a]', sidebar: 'bg-[#0f0f0f]', card: 'bg-[#171717]', cardQualified: 'bg-[#1c1c1c]', border: 'border-[#2c2c2c]', borderLight: 'border-[#202020]', header: 'bg-[#0f0f0f]', text: 'text-white', textMuted: 'text-[#e0e0e0]', textFaint: 'text-[#808080]', input: 'bg-[#141414]', inputBorder: 'border-[#353535]', tag: 'bg-[#222222]', label: 'text-[#aaaaaa]' },
  medium: { bg: 'bg-[#141414]', sidebar: 'bg-[#1a1a1a]', card: 'bg-[#202020]', cardQualified: 'bg-[#252525]', border: 'border-[#333333]', borderLight: 'border-[#282828]', header: 'bg-[#1a1a1a]', text: 'text-white', textMuted: 'text-[#d8d8d8]', textFaint: 'text-[#777777]', input: 'bg-[#1e1e1e]', inputBorder: 'border-[#3a3a3a]', tag: 'bg-[#2a2a2a]', label: 'text-[#999999]' },
  light: { bg: 'bg-[#f5f5f5]', sidebar: 'bg-white', card: 'bg-white', cardQualified: 'bg-white', border: 'border-[#e0e0e0]', borderLight: 'border-[#ebebeb]', header: 'bg-[#111111]', text: 'text-[#111111]', textMuted: 'text-[#1a1a1a]', textFaint: 'text-[#666666]', input: 'bg-white', inputBorder: 'border-[#cccccc]', tag: 'bg-[#f0f0f0]', label: 'text-[#444444]' },
};

// ── Types ──────────────────────────────────────────────────────────────────



interface ExistingPosition {
  symbol: string;
  strategy: string;
  expDate: string;
  strikes: string;   // human-readable e.g. "450P/440P" or "450P/440P · 470C/480C"
  qty: number;
}

// ── Sector map ────────────────────────────────────────────────────────────
const SECTOR_MAP: Record<string, string> = {
  // Technology
  AAPL:'Technology', MSFT:'Technology', NVDA:'Technology', AMD:'Technology', INTC:'Technology',
  GOOGL:'Technology', GOOG:'Technology', META:'Technology', TSLA:'Technology', AVGO:'Technology',
  QCOM:'Technology', TXN:'Technology', MU:'Technology', AMAT:'Technology', LRCX:'Technology',
  KLAC:'Technology', MRVL:'Technology', ADBE:'Technology', CRM:'Technology', NOW:'Technology',
  ORCL:'Technology', IBM:'Technology', HPE:'Technology', DELL:'Technology', SNOW:'Technology',
  PLTR:'Technology', CRWD:'Technology', ZS:'Technology', PANW:'Technology', FTNT:'Technology',
  NET:'Technology', DDOG:'Technology', MDB:'Technology', TEAM:'Technology', SHOP:'Technology',
  // Financials
  JPM:'Financials', BAC:'Financials', GS:'Financials', MS:'Financials', WFC:'Financials',
  C:'Financials', BLK:'Financials', AXP:'Financials', V:'Financials', MA:'Financials',
  // Healthcare
  JNJ:'Healthcare', UNH:'Healthcare', PFE:'Healthcare', ABBV:'Healthcare', MRK:'Healthcare',
  LLY:'Healthcare', BMY:'Healthcare', AMGN:'Healthcare', GILD:'Healthcare', CVS:'Healthcare',
  // Consumer
  AMZN:'Consumer', WMT:'Consumer', HD:'Consumer', TGT:'Consumer', COST:'Consumer',
  NKE:'Consumer', MCD:'Consumer', SBUX:'Consumer', DIS:'Consumer', NFLX:'Consumer',
  // Energy
  XOM:'Energy', CVX:'Energy', COP:'Energy', OXY:'Energy', SLB:'Energy',
  // Industrials
  BA:'Industrials', CAT:'Industrials', GE:'Industrials', HON:'Industrials', UPS:'Industrials',
  // ETFs / Indexes (no sector concentration concern)
  SPY:'Index', QQQ:'Index', IWM:'Index', DIA:'Index', SMH:'Technology', SOXX:'Technology',
  XLF:'Financials', XLK:'Technology', XLE:'Energy', XLV:'Healthcare', XLI:'Industrials',
  XLP:'Consumer', XLY:'Consumer', GLD:'Commodity', SLV:'Commodity', TLT:'Bonds',
  // Index symbols traded directly (per project's documented index mappings:
  // SPX/NDX/RUT/VIX) — same "Index" bucket as their SPY/QQQ/IWM ETF cousins.
  SPX:'Index', NDX:'Index', RUT:'Index', VIX:'Index',
  // Leveraged ETFs — bucketed by underlying sector/index exposure, same as
  // their unleveraged cousins already above. Added after SOXL repeatedly hit
  // the live Yahoo lookup that used to live in getSector() below (removed —
  // see comment there).
  SOXL:'Technology', SOXS:'Technology', TQQQ:'Index', SQQQ:'Index',
  UPRO:'Index', SPXU:'Index', SPXL:'Index', TNA:'Index', TZA:'Index',
};

// Sector classification is static enough (SOXL doesn't change industries)
// that a live lookup isn't worth the cost or failure modes. This used to
// fall back to a direct browser call to Yahoo Finance for any symbol not in
// SECTOR_MAP, which Yahoo blocks via CORS — every miss logged a console
// error for purely cosmetic, non-blocking sector-concentration display.
// Unmapped symbols now just resolve to 'Unknown', same as a failed lookup
// always did anyway. Add new tickers to SECTOR_MAP above as they come up.
async function getSector(symbol: string): Promise<string> {
  return SECTOR_MAP[symbol] ?? 'Unknown';
}

// ── Portfolio context ──────────────────────────────────────────────────────
// Plain factual awareness only — no severity grading, no dismiss flow, no
// recommendation copy. The goal is just "don't get mixed up about what you
// already hold," not a graded risk warning system. Existing-position detail
// (strategy/strikes/expiration/qty) is shown separately by the always-visible
// "Open Position" banner — this only covers what that banner doesn't: broader
// sector concentration across the whole portfolio.
interface PortfolioRisk {
  sameSymbolCount: number;       // open positions on this exact symbol
  sectorName: string;
  sectorCount: number;           // open positions in the same sector (excluding this symbol)
}

function checkPortfolioRisk(
  symbol: string,
  candidate: SpreadCandidate | null,
  existingPositions: ExistingPosition[],
  sectorName: string,
  allSectorCounts: Record<string, number>,
): PortfolioRisk {
  const sameSymbolPositions = existingPositions.filter(p => p.symbol === symbol);
  const sectorCount = allSectorCounts[sectorName] ?? 0;
  return { sameSymbolCount: sameSymbolPositions.length, sectorName, sectorCount };
}

interface FilterSuggestion {
  priority: number; rule: keyof RulesType; currentValue: number; suggestedValue: number;
  label: string; rationale: string; tradeoff: string; wouldQualify: number;
}
interface WatchlistTicker {
  symbol: string;
  classification: 'index' | 'etf' | 'stock' | 'pending' | 'unsupported';
  active: boolean;
}
type SavedFilters = Record<string, string[]>;
type GlobalFilters = Record<string, { bps: string[]; bcs: string[]; ic: string[] }>;
type SavedWatchlists = Record<string, WatchlistTicker[]>;
interface LoadPromptState {
  show: boolean; name: string; type: 'strategy' | 'global'; onLoad?: (merge: boolean) => void;
}

// ── Helper Functions ───────────────────────────────────────────────────────

function getCreditColor(candidate: SpreadCandidate, isEtfOrIndex: boolean): string {
  // Visual quality standard: green = ideal, yellow = acceptable, red = weak.
  // Equity best practice: ideal 33%, acceptable 25%.
  // ETF/Index best practice: ideal 25%, acceptable 20%.
  const ideal = isEtfOrIndex ? 0.25 : 0.33;
  const acceptable = isEtfOrIndex ? 0.20 : 0.25;
  const ratio = candidate.creditRatio;

  if (ratio >= ideal) return 'text-emerald-400';
  if (ratio >= acceptable) return 'text-yellow-400';
  return 'text-red-400';
}

function getOiColor(legOi: number | undefined, oiMin: number): string {
  // Each leg is colored independently on its own OI — a 600/80 reading shows
  // green/red side by side, not one blended color for the whole field. This
  // keeps the display honest: a thin long leg doesn't get hidden behind a
  // liquid short leg, and vice versa.
  const oi = legOi ?? 0;
  if (oi >= oiMin) return 'text-emerald-400';
  if (oi >= oiMin * 0.6) return 'text-yellow-400';
  return 'text-red-400';
}



function getRocColor(candidate: SpreadCandidate, isEtfOrIndex: boolean): string {
  // Visual quality standard: green = ideal, yellow = acceptable, red = weak.
  // Equity best practice: ideal 33%, acceptable 25%.
  // ETF/Index best practice: ideal 25%, acceptable 20%.
  const ideal = isEtfOrIndex ? 25 : 33;
  const acceptable = isEtfOrIndex ? 20 : 25;
  const roc = candidate.roc;

  if (roc >= ideal) return 'text-emerald-400';
  if (roc >= acceptable) return 'text-yellow-400';
  return 'text-red-400';
}

function getOtmColor(otmPct: number | null, ivr: number | null, isEtfOrIndex: boolean): string {
  if (otmPct == null) return 'text-slate-500';

  const baseTarget = isEtfOrIndex ? 4 : 7;
  const ivrBoost = ivr != null && ivr >= 60 ? 2 : ivr != null && ivr >= 40 ? 1 : 0;
  const target = baseTarget + ivrBoost;

  if (otmPct >= target) return 'text-emerald-400';
  if (otmPct >= target * 0.75) return 'text-yellow-400';
  return 'text-red-400';
}

function getRsiColor(rsi: number | null | undefined): string {
  if (rsi == null) return 'text-slate-500';
  if (rsi >= 70) return 'text-red-400';
  if (rsi <= 30) return 'text-emerald-400';
  return 'text-slate-300';
}

function getIvxColor(ivx: number | null | undefined): string {
  if (ivx == null) return 'text-slate-500';
  if (ivx > 100) return 'text-red-400';       // extreme — likely binary event
  if (ivx > 70)  return 'text-yellow-400';    // elevated — verify no event
  if (ivx >= 40) return 'text-emerald-400';   // sweet spot for premium selling
  if (ivx >= 20) return 'text-slate-300';     // moderate
  return 'text-slate-500';                     // quiet — thin premium
}

function calcEmClearancePct(result: { price: number | null; bestCandidate: SpreadCandidate | null }): number | null {
  const c = result.bestCandidate;
  if (!c || (c.strategy !== 'BPS' && c.strategy !== 'BCS')) return null;
  return buildCreditSpreadEntryFacts({
    strategy: c.strategy,
    underlyingPrice: result.price,
    shortStrike: c.shortStrike,
    expectedMove: c.expectedMove ?? null,
  }).expectedMoveClearancePct;
}


function formatGreek(
  value: number | null | undefined,
  greek: 'delta' | 'gamma' | 'theta' | 'vega' | 'rho' | 'iv' = 'delta'
): string {
  if (value == null || Number.isNaN(value)) return '—';

  switch (greek) {
    case 'gamma':
      return value.toFixed(3);

    case 'iv':
      return value.toFixed(1);

    case 'delta':
    case 'theta':
    case 'vega':
    case 'rho':
    default:
      return value.toFixed(2);
  }
}

function findRankModeCandidatesForSymbol(
  symbol: string,
  strategy: 'BPS' | 'BCS' | 'IC',
  metrics: any,
  chainData: { expirations: string[]; chains: Record<string, any[]>; isEtfOrIndex: boolean },
  price: number | null,
  sRules: RulesType,
  trendResult: TrendResult | undefined,
  sLabel: string | undefined,
  eRules: RulesType,
  eLabel: string | undefined,
  rankConfig: RankConfig,
  strictOnly = false
): TargetedScanEntry[] {
  const results = runChecklistAllExpirations(
    symbol,
    strategy,
    metrics,
    chainData,
    price,
    sRules,
    trendResult,
    sLabel,
    eRules,
    eLabel,
    strictOnly
  );

  const entries: TargetedScanEntry[] = [];

  for (const result of results) {
    if (!result.bestCandidate) continue;

    const scored = scoreCandidate(result, rankConfig);
    const candidate = result.bestCandidate;

    entries.push({
      symbol,
      primaryStrategy: strategy,
      expiration: candidate.expiration,
      dte: candidate.dte,
      strategy,
      candidate,
      screenResult: {
        ...result,
        qualified: true,
        bestCandidate: {
          ...candidate,
          shortIv: normalizeIv(candidate.shortIv),
        },
        checks: result.checks,
        failReasons: result.failReasons.filter(
          r =>
            !r.includes('qualifying strikes') &&
            !r.includes('No 30–45 DTE')
        ),
      },
      pop: candidate.pop ?? 0,
      score: scored?.score ?? 0,
      ivr: metrics.ivRank ?? null,
      price,
      isEtf: chainData.isEtfOrIndex,
      trendResult,
      cachedEntry: {
        symbol,
        strategy,
        metrics,
        chainData,
        price,
        trendResult,
        rules: sRules,
        etfRules: eRules,
      },
      allStrategies: [],
    });
  }

  return entries.sort((a, b) => b.score - a.score);
}

function getSavedTheme(): Theme {
  try { const t = localStorage.getItem(LS_THEME); return (t === 'dark' || t === 'medium' || t === 'light') ? t as Theme : 'dark'; }
  catch { return 'dark'; }
}



function addBusinessDays(dateStr: string, days: number): Date {
const date = new Date(`${dateStr}T12:00:00`);  let added = 0;
  while (added < days) {
    date.setDate(date.getDate() + 1);
    const dow = date.getDay();
    if (dow !== 0 && dow !== 6) added++;
  }
  return date;
}

function formatCalDate(date: Date): string {
  return `${date.getFullYear()}${String(date.getMonth() + 1).padStart(2, '0')}${String(date.getDate()).padStart(2, '0')}`;
}


function toIsoDate(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function getPostEarningsRescreenDate(earningsDate: string): Date {
  return addBusinessDays(earningsDate, POST_EARNINGS_RESCREEN_DAYS);
}


function buildEarningsCalUrl(symbol: string, strategy: string, earningsDate: string, ivr: number | null): string {
  const followUp = getPostEarningsRescreenDate(earningsDate);
  const end = new Date(followUp); end.setDate(end.getDate() + 1);
  const title = encodeURIComponent(`Re-screen ${symbol}`);
  const details = encodeURIComponent(`Re-screen ${symbol} ${POST_EARNINGS_RESCREEN_DAYS} trading days after earnings (${earningsDate}). Strategy: ${strategy}${ivr != null ? ` · IVR: ${ivr.toFixed(1)}%` : ''}`);
  return `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${title}&dates=${formatCalDate(followUp)}/${formatCalDate(end)}&details=${details}`;
}

function buildEntryCalUrl(result: ScreenResult, businessDays: number, directDate?: Date): string {
  const followUp = directDate ?? addBusinessDays(new Date().toISOString().split('T')[0], businessDays);
  const end = new Date(followUp); end.setDate(end.getDate() + 1);
  const title = encodeURIComponent(`Enter ${result.symbol}`);
  const details = encodeURIComponent(`Re-screen & enter ${result.symbol} — ${result.strategy} ${result.bestCandidate?.shortStrike}/${result.bestCandidate?.longStrike}`);
  return `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${title}&dates=${formatCalDate(followUp)}/${formatCalDate(end)}&details=${details}`;
}

// OCR + merge helpers
//
// Important design rule:
// - Manual user-entered ticker boxes should NOT use a blacklist. If the user types KO, C, F, T, X, etc., allow it.
// - OCR should extract ticker-shaped candidates, then validate them against market data instead of guessing with a brittle blacklist.
//
// This prevents real tickers like KO, MO, C, F, T, X, V from being blocked while still keeping OCR imports clean.


function normalizeTickerInput(input: string): string[] {
  const cleaned = input
    .toUpperCase()
    .replace(/[–—]/g, '-')
    .replace(/\bBRK\s*[-.]?\s*B\b/g, 'BRK-B')
    .replace(/\bBF\s*[-.]?\s*B\b/g, 'BF-B');

  return Array.from(new Set(
    cleaned
      .split(/[,\s]+/)
      .map(normalizeTickerToken)
      .filter((t): t is string => Boolean(t))
  ));
}

async function validateTickersWithMarketData(
  tickers: string[],
  onProgress?: (done: number, total: number) => void,
): Promise<string[]> {
  const unique = Array.from(new Set(tickers));
  if (unique.length === 0) return [];

  let token: string;
  try {
    token = await getAccessToken();
  } catch {
    // If auth is unavailable, fall back to shape-valid candidates rather than dropping everything.
    return unique;
  }

  const valid: string[] = [];

  // Validate sequentially to avoid blasting the API when OCR produces noisy text.
  // This is intentionally conservative and deterministic.
  onProgress?.(0, unique.length);
  for (let i = 0; i < unique.length; i++) {
    const symbol = unique[i];
    try {
      const quote = await getQuote(symbol, token);
      if (quote != null && quote > 0) valid.push(symbol);
    } catch {
      // Invalid/no-data symbols are ignored.
    }
    onProgress?.(i + 1, unique.length);
  }

  return valid;
}

async function extractTickersFromImage(file: File): Promise<string[]> {
  // OCR is allowed to capture short real tickers like KO, C, F, T, X, V.
  // Market-data validation decides what is actually real.
  return validateTickersWithMarketData(await extractTickerCandidatesFromImage(file));
}

// OCR only, no market-data validation -- multi-image imports validate the
// merged candidate set once instead of once per image.
async function extractTickerCandidatesFromImage(file: File): Promise<string[]> {
  // Convert file to base64
  const base64 = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = reader.result as string;
      resolve(result.split(',')[1]);
    };
    reader.onerror = () => reject(new Error('Failed to read image file'));
    reader.readAsDataURL(file);
  });

  const mediaType = file.type || 'image/png';

  const response = await fetch('/api/ocr', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ base64, mediaType }),
  });

  if (!response.ok) {
    const err = await response.json().catch(() => ({}));
    throw new Error(err?.error ?? `OCR request failed: ${response.status}`);
  }

  const data = await response.json();
  const rawText: string = data?.text ?? '';

  const candidates: string[] = [];
  for (const line of rawText.split('\n')) {
    // Split each line into tokens to handle grid/badge layouts (multiple tickers per line).
    for (const token of line.split(/[\s,|•·]+/)) {
      const ticker = normalizeTickerToken(token.trim());
      if (ticker) candidates.push(ticker);
    }
  }

  return candidates;
}

function mergeTickers(existing: string, newTickers: string[]): string {
  const existingList = normalizeTickerInput(existing);
  const normalizedNew = newTickers.map(normalizeTickerToken).filter((t): t is string => Boolean(t));
  const existingSet = new Set(existingList);
  const toAdd = normalizedNew.filter(t => !existingSet.has(t));
  return [...existingList, ...toAdd].join(', ');
}

function tickersToString(tickers: string[]): string { return tickers.join(', '); }

function generateSuggestions(results: ScreenResult[], rules: RulesType): FilterSuggestion[] {
  const suggestions: FilterSuggestion[] = [];
  const disqualified = results.filter(r => !r.qualified);
  if (disqualified.length === 0) return [];

  // Count how many fail each specific rule (excluding earnings which is a hard gate)
  const failedCredit = disqualified.filter(r => r.failReasons.some(f => f.includes('Credit') || f.includes('credit'))).length;
  const failedOI = disqualified.filter(r => r.failReasons.some(f => f.includes('OI') || f.includes('qualifying strikes'))).length;
  const failedROC = disqualified.filter(r => r.failReasons.some(f => f.includes('ROC') || f.includes('roc'))).length;
  const failedIVR = disqualified.filter(r => r.failReasons.some(f => f.includes('IVR'))).length;

  // Credit ratio suggestion
  if (failedCredit > 0 && rules.CREDIT_RATIO_MIN > 0.20) {
    const relaxed = rules.CREDIT_RATIO_MIN === 0.33 ? 0.25 : 0.20;
    suggestions.push({
      priority: 1,
      rule: 'CREDIT_RATIO_MIN',
      currentValue: rules.CREDIT_RATIO_MIN,
      suggestedValue: relaxed,
      label: `Relax credit ratio to ${(relaxed * 100).toFixed(0)}% of width`,
      rationale: `${failedCredit} stock${failedCredit !== 1 ? 's' : ''} failed credit minimum. Current premium environment is thin — ${(relaxed * 100).toFixed(0)}% is the ${relaxed === 0.25 ? 'professional floor' : 'absolute minimum'}.`,
      tradeoff: relaxed === 0.25 ? 'Slightly less cushion but mathematically sound. Still profitable if POP holds.' : 'Risk/reward becomes marginal. Only use in high IVR environments.',
      wouldQualify: failedCredit,
    });
  }

  // OI suggestion
  if (failedOI > 0 && rules.OI_MIN > 200) {
    const relaxed = rules.OI_MIN === 500 ? 300 : 200;
    suggestions.push({
      priority: 2,
      rule: 'OI_MIN',
      currentValue: rules.OI_MIN,
      suggestedValue: relaxed,
      label: `Relax OI minimum to ${relaxed}`,
      rationale: `${failedOI} stock${failedOI !== 1 ? 's' : ''} failed OI check. Lower OI means wider bid-ask fills — acceptable for smaller position sizes.`,
      tradeoff: 'Wider bid-ask spreads on entry/exit. Keep position size to 1 contract until liquidity improves.',
      wouldQualify: failedOI,
    });
  }

  // ROC suggestion
  if (failedROC > 0 && rules.ROC_MIN_SPREAD > 15) {
    const relaxed = Math.max(15, rules.ROC_MIN_SPREAD - 5);
    suggestions.push({
      priority: 3,
      rule: 'ROC_MIN_SPREAD',
      currentValue: rules.ROC_MIN_SPREAD,
      suggestedValue: relaxed,
      label: `Relax min ROC to ${relaxed}%`,
      rationale: `${failedROC} stock${failedROC !== 1 ? 's' : ''} failed ROC minimum. Current market conditions compress returns.`,
      tradeoff: 'Lower return per dollar at risk. Only worthwhile if POP is high (70%+).',
      wouldQualify: failedROC,
    });
  }

  // IVR suggestion
  if (failedIVR > 0 && rules.IVR_MIN > 20) {
    const relaxed = Math.max(20, rules.IVR_MIN - 5);
    suggestions.push({
      priority: 4,
      rule: 'IVR_MIN',
      currentValue: rules.IVR_MIN,
      suggestedValue: relaxed,
      label: `Relax IVR floor to ${relaxed}%`,
      rationale: `${failedIVR} stock${failedIVR !== 1 ? 's' : ''} failed IVR minimum. Low IV environment — less premium available across the board.`,
      tradeoff: 'Selling premium when IV is low means less cushion and smaller credits. Use smaller position sizes.',
      wouldQualify: failedIVR,
    });
  }

  return suggestions.sort((a, b) => a.priority - b.priority);
}

// ── Persistent Saved Filters (LocalStorage + API fallback) ─────────────────
async function loadFilters(strategy: string): Promise<SavedFilters | GlobalFilters | SavedWatchlists> {
  const lsKey = strategy === 'global' ? LS_GLOBAL_SESSIONS : LS_SAVED_FILTERS;
  try {
    const saved = localStorage.getItem(lsKey);
    if (saved) return JSON.parse(saved);
  } catch {}
  try {
    const res = await fetch(`/api/filters?strategy=${strategy}`);
    if (!res.ok) return {};
    const data = await res.json();
    const filters = data.filters ?? {};
    localStorage.setItem(lsKey, JSON.stringify(filters));
    return filters;
  } catch {
    return {};
  }
}

async function saveFilter(
  strategy: string,
  name: string,
  payload: { tickers?: string[] | WatchlistTicker[]; bps?: string[]; bcs?: string[]; ic?: string[] },
  replace = false
): Promise<{ success?: boolean; conflict?: boolean; message?: string }> {
  const lsKey = strategy === 'global' ? LS_GLOBAL_SESSIONS : LS_SAVED_FILTERS;
  try {
    const res = await fetch('/api/filters', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ strategy, name, replace, ...payload })
    });
    const result = await res.json();
    if (result.success) {
      const current = await loadFilters(strategy) as any;
      if (strategy === 'global') {
        current[name] = { bps: payload.bps || [], bcs: payload.bcs || [], ic: payload.ic || [] };
      } else {
        current[name] = payload.tickers || [];
      }
      localStorage.setItem(lsKey, JSON.stringify(current));
    }
    return result;
  } catch {
    try {
      const current = await loadFilters(strategy) as any;
      if (strategy === 'global') {
        current[name] = { bps: payload.bps || [], bcs: payload.bcs || [], ic: payload.ic || [] };
      } else {
        current[name] = payload.tickers || [];
      }
      localStorage.setItem(lsKey, JSON.stringify(current));
      return { success: true };
    } catch (e) {
      return { success: false, message: 'Failed to save' };
    }
  }
}

async function deleteFilter(strategy: string, name: string): Promise<void> {
  const lsKey = strategy === 'global' ? LS_GLOBAL_SESSIONS : LS_SAVED_FILTERS;
  try {
    await fetch('/api/filters', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ strategy, name })
    });
  } catch {}
  try {
    const current = await loadFilters(strategy);
    delete current[name];
    localStorage.setItem(lsKey, JSON.stringify(current));
  } catch {}
}

// ── Underlying classification ────────────────────────────────────────────
// Pure API-based classification — no hardcoded ticker lists.
// Calls TastyTrade's /instruments/equities/{symbol} endpoint, which returns
// is-index and is-etf booleans. A 404 means the symbol isn't an equity at
// all (true cash-settled indexes like SPX/VIX have no shares), so we treat
// a 404 as 'index'. Results are cached in-memory for the session.



// Buffer thresholds by underlying type and DTE bucket.
// Returns a 0–1 normalized score; caller multiplies by weightBuffer.
// Negative raw score (-10pt) for critically under-buffered entries.
// ── Rules ──────────────────────────────────────────────────────────────────
// CHANGE 1: Added EARNINGS_BUFFER_DAYS and CREDIT_MIN_ABS


const PMCC_SHORT_DTE_MIN = DEFAULT_PMCC_DTE_RANGES.shortMin;
const PMCC_SHORT_DTE_MAX = DEFAULT_PMCC_DTE_RANGES.shortMax;
// PMCC-HELD-UNDERWATER-0001B: the held-LEAP short-call scan opens at 7-10 DTE (new-entry estimates keep the 30-45 constants above).
const PMCC_HELD_SHORT_DTE_MIN = DEFAULT_HELD_PMCC_SHORT_DTE.min;
const PMCC_HELD_SHORT_DTE_MAX = DEFAULT_HELD_PMCC_SHORT_DTE.max;

// The LEAPS screen's starting filter is the new-entry target (12 to 18 months), not the wide bounds
// used to evaluate LEAPS already held (DEFAULT_PMCC_DTE_RANGES.longMin/longMax).
const PMCC_LONG_DTE_MIN = LEAP_ENTRY_DTE_TARGET.min;
const PMCC_LONG_DTE_MAX = LEAP_ENTRY_DTE_TARGET.max;


const RULE_PRESETS = [
  { key: 'course',    label: 'Course',     desc: 'Exact course rules',             color: 'ac-btn bg-blue-600/10',        rules: { IVR_MIN: 30, OI_MIN: 500, BID_ASK_MAX: 0.10, CREDIT_RATIO_MIN: 0.33, ROC_MIN_SPREAD: 20, ROC_MIN_IC: 30 } },
  { key: 'relaxed',   label: 'Relaxed',    desc: 'Wider net, still disciplined',   color: 'border-emerald-600 text-emerald-400 bg-emerald-600/10', rules: { IVR_MIN: 25, OI_MIN: 300, BID_ASK_MAX: 0.15, CREDIT_RATIO_MIN: 0.28, ROC_MIN_SPREAD: 15, ROC_MIN_IC: 25 } },
  { key: 'lowvol',    label: 'Low Vol',    desc: 'Crushed IV environments',        color: 'border-yellow-600 text-yellow-400 bg-yellow-600/10',   rules: { IVR_MIN: 20, OI_MIN: 200, BID_ASK_MAX: 0.20, CREDIT_RATIO_MIN: 0.22, ROC_MIN_SPREAD: 12, ROC_MIN_IC: 20 } },
  { key: 'strict',    label: 'Strict',     desc: 'A+ setups only',                 color: 'border-red-600 text-red-400 bg-red-600/10',            rules: { IVR_MIN: 40, OI_MIN: 500, BID_ASK_MAX: 0.10, CREDIT_RATIO_MIN: 0.35, ROC_MIN_SPREAD: 25, ROC_MIN_IC: 35 } },
  { key: 'shortterm',    label: 'Short Term',    desc: '7-14 DTE · very active management',  color: 'border-orange-500 text-orange-400 bg-orange-500/10',  rules: { IVR_MIN: 35, OI_MIN: 500, BID_ASK_MAX: 0.10, CREDIT_RATIO_MIN: 0.30, ROC_MIN_SPREAD: 15, ROC_MIN_IC: 22, DTE_MIN: 7,  DTE_MAX: 14 } },
  { key: 'intermediate', label: 'Intermediate',  desc: '15-29 DTE · active management',      color: 'border-amber-500 text-amber-400 bg-amber-500/10',     rules: { IVR_MIN: 35, OI_MIN: 500, BID_ASK_MAX: 0.10, CREDIT_RATIO_MIN: 0.30, ROC_MIN_SPREAD: 15, ROC_MIN_IC: 22, DTE_MIN: 15, DTE_MAX: 29 } },
] as const;

const RULE_LABELS: Record<string, string> = {
  IVR_MIN: 'IVR Min % (floor)',
  IVR_IC_MAX: 'IVR Max % (IC only)',
  OI_MIN: 'Open Interest Min (per leg)',
  BID_ASK_MAX: 'Bid-Ask Max $ (per leg)',
  CREDIT_RATIO_MIN: 'Min Credit — % of Width  (0.33 = course · 0.25 = floor · 0.20 = danger)',
  SPREAD_DELTA_MIN: 'Spread Delta Min',
  SPREAD_DELTA_MAX: 'Spread Delta Max',
  IC_DELTA_MIN: 'IC Delta Min',
  IC_DELTA_MAX: 'IC Delta Max',
  DTE_MIN: 'DTE Min (days)',
  DTE_MAX: 'DTE Max (days)',
  MAX_SPREAD_WIDTH: 'Max Spread Width $ (optimizer cap)',
  ROC_MIN_SPREAD: 'Min ROC % (Spread)',
  ROC_MIN_IC: 'Min ROC % (IC)',
  POP_MIN: 'Min POP % (Probability of Profit)',
};

// Saved scan criteria (LS_RULES, LS_RULES_ETF, getSavedRules, getSavedEtfRules) live in lib/scans/savedRules.ts so Trade Map reads the same values.
const LS_RULES_PRESET = 'hunter-rules-preset';
const LS_ACTIVE_PRESET = 'hunter-active-preset';
const LS_ACTIVE_PRESET_ETF = 'hunter-active-preset-etf';


function saveRulesToStorage(rules: RulesType) {
  try { localStorage.setItem(LS_RULES, JSON.stringify(rules)); } catch {}
}

function saveEtfRulesToStorage(rules: RulesType) {
  try { localStorage.setItem(LS_RULES_ETF, JSON.stringify(rules)); } catch {}
}
// TE-0007: LS_PMCC/LS_CSP are legacy-only as of the unified Opportunity
// Universe — read once during the one-time migration (the "universe
// migration" useEffect below, which calls migratePrimaryTickers() from
// lib/screener/opportunityUniverse.ts), never written to again. Kept
// defined (rather than deleted) purely so the migration's exact legacy
// inputs stay traceable from this file.
const LS_PMCC = 'hunter-tickers-pmcc';
const LS_PMCC_DTE = 'hunter-pmcc-dte-ranges';
const LS_CSP = 'hunter-tickers-csp';
const LS_CSP_CASH = 'hunter-csp-available-cash';
const LS_CAL = 'hunter-cal-scheduled'; // legacy — superseded by LS_FOLLOWUPS, kept only so old presence flags don't error on read
const LS_CAL_ENTRY = 'hunter-cal-entry'; // legacy — superseded by LS_FOLLOWUPS
const LS_FOLLOWUPS = 'hunter-followups';

// ── Follow-ups — unified "remind me about this candidate" record ───────────
// Replaces the old earnings-only CalendarButton + qualified-only EntryCalendarButton
// split. A follow-up can be set on any row, for any reason, regardless of mode or
// qualified status. Storage is localStorage today; the load/save functions below are
// the only place that needs to change to move this to Redis (mirror the
// /api/trading-memory route pattern — same userId-scoped GET/POST of one JSON blob).
interface FollowUp {
  id: string;
  symbol: string;
  strategy: string;
  expiration: string | null;
  shortStrike: number | null;
  longStrike: number | null;
  credit: number | null;
  pop: number | null;
  reason: string;       // optional freeform note, blank in most cases
  scheduledFor: string; // ISO date (YYYY-MM-DD)
  createdAt: string;    // ISO date
}

function loadFollowUps(): FollowUp[] {
  try {
    const raw = localStorage.getItem(LS_FOLLOWUPS);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

function saveFollowUps(list: FollowUp[]): void {
  try { localStorage.setItem(LS_FOLLOWUPS, JSON.stringify(list)); } catch {}
}

function followUpKey(symbol: string, strategy: string, expiration: string | null): string {
  return `${symbol}-${strategy}-${expiration ?? 'none'}`;
}

// Same symbol + strategy + expiration already has a standing follow-up — nothing new
// to schedule, so the button should not reappear for this exact candidate.
function findExistingFollowUp(list: FollowUp[], symbol: string, strategy: string, expiration: string | null): FollowUp | null {
  const key = followUpKey(symbol, strategy, expiration);
  return list.find(f => followUpKey(f.symbol, f.strategy, f.expiration) === key) ?? null;
}

function addFollowUp(fu: Omit<FollowUp, 'id' | 'createdAt'>): FollowUp {
  const list = loadFollowUps();
  const record: FollowUp = { ...fu, id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`, createdAt: toIsoDate(new Date()) };
  list.push(record);
  saveFollowUps(list);
  return record;
}

function removeFollowUp(id: string): void {
  saveFollowUps(loadFollowUps().filter(f => f.id !== id));
}

function buildFollowUpCalUrl(fu: FollowUp): string {
  const followUp = new Date(`${fu.scheduledFor}T09:00:00`);
  const end = new Date(followUp); end.setHours(end.getHours() + 1);
  const strikes = fu.longStrike != null ? `${fu.shortStrike}/${fu.longStrike}` : fu.shortStrike != null ? `${fu.shortStrike}` : '';
  const title = encodeURIComponent(`Follow up: ${fu.symbol}${strikes ? ` ${strikes}` : ''}`);
  const detailParts = [
    `${fu.symbol} — ${fu.strategy}${strikes ? ` ${strikes}` : ''}`,
    fu.expiration ? `Exp ${fu.expiration}` : null,
    fu.credit != null ? `Credit $${fu.credit.toFixed(2)}` : null,
    fu.pop != null ? `POP ${fu.pop.toFixed(0)}%` : null,
    fu.reason ? `Note: ${fu.reason}` : null,
  ].filter(Boolean);
  const details = encodeURIComponent(detailParts.join(' · '));
  return `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${title}&dates=${formatCalDate(followUp)}/${formatCalDate(end)}&details=${details}`;
}
const DTE_ALERT_THRESHOLD = 25;
const POST_EARNINGS_RESCREEN_DAYS = 3;
const HUNTER_URL = 'https://options-HUNTER-dun.vercel.app';
const LS_SAVED_FILTERS = 'hunter-saved-filters';
const LS_GLOBAL_SESSIONS = 'hunter-global-sessions';
const LS_SCREEN_MODE = 'hunter-screen-mode';
const LS_CSP_VIEW_PRESET = 'hunter-csp-view-preset';
const LS_CSP_GROUP_EXP = 'hunter-csp-group-by-expiration';
const LS_RANK_CONFIG = 'hunter-rank-config';
const LS_RESULTS_CACHE = 'hunter-results-cache';
const LS_RAW_SCAN_CACHE = 'hunter-raw-scan-cache'; // legacy localStorage key — no longer written to; rawScanCache now lives in IndexedDB (see idbGet/idbSet below) because full options-chain data can exceed localStorage's quota
const LS_RESULTS_CACHE_AT = 'hunter-results-cache-at';
const LS_TARGETED_RESULTS_CACHE_AT = 'hunter-targeted-results-cache-at'; // mirrors LS_RESULTS_CACHE_AT for Targeted mode's own freshness badge timestamp
const LS_TARGETED_MIN_CREDIT_RATIO = 'hunter-targeted-min-credit-ratio';

// ── IndexedDB helper for rawScanCache ───────────────────────────────────────
// rawScanCache holds the full options chain per scanned symbol, which can
// comfortably exceed localStorage's ~5-10MB origin quota across a watchlist
// scan. A quota-exceeded write throws, and (prior to this fix) that error
// was silently swallowed, so results would appear to save successfully but
// vanish on next page load. IndexedDB has a much larger practical quota and
// is the right tool for this size of structured data.
const IDB_DB_NAME = 'hunter-db';
const IDB_STORE_NAME = 'kv';
const IDB_RAW_SCAN_KEY = 'rawScanCache';
const IDB_RESULTS_KEY = 'results'; // Rank mode's exhaustive result set can also exceed localStorage's quota
const IDB_TARGETED_RESULTS_KEY = 'targetedResults'; // Targeted mode never had any persistence at all — added here

function idbOpen(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB_DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_STORE_NAME)) {
        db.createObjectStore(IDB_STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function idbSet(key: string, value: unknown): Promise<void> {
  try {
    const db = await idbOpen();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE_NAME, 'readwrite');
      tx.objectStore(IDB_STORE_NAME).put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch (e) {
    console.error('idbSet failed (non-blocking):', e);
  }
}

async function idbGet<T>(key: string): Promise<T | null> {
  try {
    const db = await idbOpen();
    const result = await new Promise<T | null>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE_NAME, 'readonly');
      const req = tx.objectStore(IDB_STORE_NAME).get(key);
      req.onsuccess = () => resolve(req.result ?? null);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return result;
  } catch (e) {
    console.error('idbGet failed (non-blocking):', e);
    return null;
  }
}

async function idbDel(key: string): Promise<void> {
  try {
    const db = await idbOpen();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE_NAME, 'readwrite');
      tx.objectStore(IDB_STORE_NAME).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch (e) {
    console.error('idbDel failed (non-blocking):', e);
  }
}

const DEFAULT_RANK_CONFIG: RankConfig = {
  weightMomentum: 25, weightIvr: 15, weightEmClearance: 15, weightRange: 15, weightTechnical: 10, weightLiquidity: 10, weightBuffer: 10,
  dteSweetSpot: 38, dteRange: 7,
  thresholdGreen: 75, thresholdYellow: 55, thresholdOrange: 35,
  weightCredit: 25, weightRoc: 20, weightPop: 15, weightDte: 15,
};

function getSavedRankConfig(): RankConfig {
  try { const s = localStorage.getItem(LS_RANK_CONFIG); return s ? { ...DEFAULT_RANK_CONFIG, ...JSON.parse(s) } : { ...DEFAULT_RANK_CONFIG }; }
  catch { return { ...DEFAULT_RANK_CONFIG }; }
}



function trafficLight(score: number, cfg: RankConfig): { emoji: string; label: string; color: string; border: string; bg: string } {
  if (score >= cfg.thresholdGreen)  return { emoji: '🟢', label: 'Strong',     color: 'text-emerald-400', border: 'border-emerald-600', bg: 'bg-emerald-500/10' };
  if (score >= cfg.thresholdYellow) return { emoji: '🟡', label: 'Acceptable', color: 'text-yellow-400',  border: 'border-yellow-600',  bg: 'bg-yellow-500/10'  };
  if (score >= cfg.thresholdOrange) return { emoji: '🟠', label: 'Marginal',   color: 'text-orange-400',  border: 'border-orange-600',  bg: 'bg-orange-500/10'  };
  return                                    { emoji: '🔴', label: 'Avoid',      color: 'text-red-400',     border: 'border-red-700',     bg: 'bg-red-500/5'      };
}

// ── TastyTrade API ─────────────────────────────────────────────────────────




async function loadPortfolioTickers(): Promise<{ current: string[]; historical: string[] }> {
  const token = await getAccessToken();

  // ── Current positions ─────────────────────────────────────────────────
  const current: string[] = [];
  try {
    const accountNumber = await requireActiveBrokerAccount(token, ttFetch);
    if (accountNumber) {
      const posData = await ttFetch(`/accounts/${accountNumber}/positions`, token);
      for (const p of posData?.data?.items ?? []) {
        const sym = p['underlying-symbol'];
        if (sym && !current.includes(sym)) current.push(sym);
      }
    }
  } catch { /* current positions optional */ }

  // ── Historical positions (transactions) ───────────────────────────────
  const historical: string[] = [];
  try {
    const accountNumber = await requireActiveBrokerAccount(token, ttFetch);
    if (accountNumber) {
      // Fetch last 2 years of transactions
      const startDate = new Date();
      startDate.setFullYear(startDate.getFullYear() - 2);
      const startStr = startDate.toISOString().split('T')[0];
      const txData = await ttFetch(`/accounts/${accountNumber}/transactions?start-date=${startStr}&per-page=500`, token);
      for (const tx of txData?.data?.items ?? []) {
        const sym = tx['underlying-symbol'] ?? tx['symbol'];
        if (sym && !historical.includes(sym) && !current.includes(sym)) {
          historical.push(sym);
        }
      }
    }
  } catch { /* historical optional */ }

  return { current, historical };
}

// Parses an OCC option symbol into components needed for position display
function parseOccForDisplay(occ: string): { optionType: 'P' | 'C' | null; strike: number } {
  const cleaned = occ.replace(/\s+/g, '');
  const m = cleaned.match(/^[A-Z]+(\d{6})([CP])(\d{8})$/);
  if (!m) return { optionType: null, strike: 0 };
  return { optionType: m[2] as 'P' | 'C', strike: parseInt(m[3], 10) / 1000 };
}

// CLEAN-CARD-0001: account value + what is already committed per symbol, for the ALLOC field. Read-only, browser-side.
// Any failure returns null and the field shows an em dash; nothing is guessed.
async function loadAllocBook(): Promise<AllocBook | null> {
  try {
    const token = await getAccessToken();
    const accountNumber = await requireActiveBrokerAccount(token, ttFetch);
    if (!accountNumber) return null;
    const [bal, pos] = await Promise.all([
      ttFetch(`/accounts/${accountNumber}/balances`, token),
      ttFetch(`/accounts/${accountNumber}/positions`, token),
    ]);
    return buildAllocBook(bal?.data, pos?.data?.items);
  } catch { return null; }
}

async function loadExistingPositions(): Promise<ExistingPosition[]> {
  try {
    const token = await getAccessToken();
    const accountNumber = await requireActiveBrokerAccount(token, ttFetch);
    if (!accountNumber) return [];
    const posData = await ttFetch(`/accounts/${accountNumber}/positions`, token);
    const rawPositions: any[] = posData?.data?.items ?? [];
    const optionLegs = rawPositions.filter((p: any) =>
      p['instrument-type'] === 'Equity Option' || p['instrument-type'] === 'Index Option'
    );
    const groups: Record<string, any[]> = {};
    for (const leg of optionLegs) {
      const sym = leg['underlying-symbol'];
      const exp = (leg['expires-at'] ?? leg['expiration-date'] ?? 'unknown').slice(0, 10);
      const key = `${sym}::${exp}`;
      if (!groups[key]) groups[key] = [];
      groups[key].push(leg);
    }
    const positions: ExistingPosition[] = [];
    for (const [key, legs] of Object.entries(groups)) {
      const [symbol, expDate] = key.split('::');
      const shortLeg = legs.find(l => l['quantity-direction'] === 'Short');
      const qty = shortLeg ? parseInt(shortLeg['quantity'] ?? '1', 10) : 1;
      const parsed = legs.map(l => ({ ...parseOccForDisplay(l.symbol), dir: l['quantity-direction'] as string }));
      const putLegs  = parsed.filter(l => l.optionType === 'P');
      const callLegs = parsed.filter(l => l.optionType === 'C');
      let strategy = 'SPREAD';
      if (putLegs.length >= 2 && callLegs.length === 0) strategy = 'BPS';
      else if (callLegs.length >= 2 && putLegs.length === 0) strategy = 'BCS';
      else if (putLegs.length >= 2 && callLegs.length >= 2) strategy = 'IC';
      // Single-leg positions aren't spreads at all — most commonly a cash-secured put
      // (CSP) or a lone covered/naked call. These previously fell through to the
      // generic 'SPREAD' default since they don't match any 2+-leg shape above,
      // which mislabeled them in the existing-position banner.
      else if (putLegs.length === 1 && callLegs.length === 0) {
        strategy = putLegs[0].dir === 'Short' ? 'CSP' : 'LONG_PUT';
      } else if (callLegs.length === 1 && putLegs.length === 0) {
        strategy = callLegs[0].dir === 'Short' ? 'CC' : 'LONG_CALL';
      }
      const sortedPuts  = putLegs.map(l => l.strike).sort((a, b) => b - a);
      const sortedCalls = callLegs.map(l => l.strike).sort((a, b) => a - b);
      let strikes = '';
      if (strategy === 'BPS' && sortedPuts.length >= 2)
        strikes = `${sortedPuts[0]}P/${sortedPuts[1]}P`;
      else if (strategy === 'BCS' && sortedCalls.length >= 2)
        strikes = `${sortedCalls[0]}C/${sortedCalls[1]}C`;
      else if (strategy === 'IC' && sortedPuts.length >= 2 && sortedCalls.length >= 2)
        strikes = `${sortedPuts[0]}P/${sortedPuts[1]}P · ${sortedCalls[0]}C/${sortedCalls[1]}C`;
      else
        strikes = parsed.map(l => `${l.strike}${l.optionType}`).join('/');
      positions.push({ symbol, strategy, expDate, strikes, qty });
    }
    return positions;
  } catch { return []; }
}



// ── HUNTER Logic ─────────────────────────────────────────────────────────



// ── Rank Mode — Unfiltered Spread Finder ──────────────────────────────────
// In rank mode we always want to show the best available spread regardless
// of rules. Only gates: delta must exist, long leg must exist, credit > 0.
// Whole New York calendar days from an expiration to the earnings date (positive = earnings after expiry).
function earningsGapAfterExpiry(earningsDate: unknown, expiration: string): number {
  const e = daysUntilNy(earningsDate);
  const x = daysUntilNy(expiration);
  return e == null || x == null ? 0 : e - x;
}

function buildEarningsPrecheckCheck(
  earningsInput: unknown,
  expirations: string[],
  rules: Pick<RulesType, 'DTE_MIN' | 'DTE_MAX'>,
): CheckResult {
  const result = evaluateEarningsPrecheck({ earningsInput, expirations, dteMin: rules.DTE_MIN, dteMax: rules.DTE_MAX, minDaysAfterExpiry: EARNINGS_MIN_DAYS_AFTER_EXPIRY });
  if (result.kind === 'none') return { status: 'pass', value: 'None found', reason: 'Safe to trade' };
  if (result.kind === 'past') return { status: 'pass', value: `${result.earningsDate} (past)`, reason: `Already reported · next est. ${formatDisplayDate(estimateNextEarningsDate(result.earningsDate!))}` };
  if (result.kind === 'outside-window') return { status: 'pass', value: `${result.daysUntil}d (${result.earningsDate})`, reason: 'Outside earnings window' };
  if (result.kind === 'no-eligible-expiration') return { status: 'warn', value: `${result.daysUntil}d (${result.earningsDate})`, reason: `Earnings in ${result.daysUntil}d (${result.earningsDate}) leave no expiry in the ${rules.DTE_MIN}-${rules.DTE_MAX}d window at least ${EARNINGS_MIN_DAYS_AFTER_EXPIRY} days before the report: no eligible expiration.` };
  if (result.kind === 'advisory') return { status: 'warn', value: `${result.daysUntil}d (${result.earningsDate})`, reason: `Earnings in ${result.daysUntil}d (${result.earningsDate}): expirations within ${EARNINGS_MIN_DAYS_AFTER_EXPIRY} days before ${result.earningsDate}, or after it, are excluded; earlier expirations remain.` };
  return { status: 'warn', value: 'Unavailable', reason: 'Could not compare earnings and expiration dates' };
}

function runCspChecklist(
  symbol: string,
  chainData: { expirations: string[]; chains: Record<string, any[]>; isEtfOrIndex: boolean; classification?: 'index' | 'etf' | 'stock' },
  price: number | null,
  metrics: any,
  cspRules: CspRulesType,
  // CSP-WORKFLOW-0001 core-correction (BLOCKER-02) — the structured
  // capital context (real account identifier + separately-verified
  // optionBuyingPower/cashBalance), replacing the deprecated single
  // availableCash number in the production path. findAllCsp() computes
  // min(optionBuyingPower, cashBalance) itself; this function never derives
  // capital math on its own.
  capital: CspCapitalContext,
  trendResult?: TrendResult
): ScreenResult[] {
  const ivrValue = metrics.ivRank;
  const earningsDate = metrics.earningsExpectedDate;

  // IVR — CSP is undefined-risk (assignment), so per the Prosper rule set it
  // has a hard upper cap at 70, unlike spreads which have no cap. This is
  // now a per-symbol MARKET-QUALIFICATION classifier, not a discovery gate.
  const ivrEvaluation = evaluateCspIvr(ivrValue, cspRules.IVR_MIN, cspRules.IVR_MAX);
  const ivrCheck: CheckResult = { status: ivrEvaluation.status, value: ivrEvaluation.value, reason: ivrEvaluation.reason };
  const ivrMarketDisqualified = ivrEvaluation.marketDisqualified;

  const earningsCheck = buildEarningsPrecheckCheck(earningsDate, chainData.expirations, cspRules);
  // CSP-WORKFLOW-0001 — the search ALWAYS runs now (discovery before
  // classification); IVR/earnings gates are passed in so every discovered
  // candidate is correctly classified DISQUALIFIED_IVR / DISQUALIFIED_EARNINGS
  // rather than never being looked for.
  const cspFindAll = findAllCsp(chainData, price, {
    rules: cspRules, contracts: 1,
    capital: {
      accountSelected: capital.accountSelected,
      accountId: capital.accountId,
      optionBuyingPower: capital.optionBuyingPower,
      cashBalance: capital.cashBalance,
    },
    underlyingSymbol: symbol,
    ivrMarketDisqualified, ivrUnavailableDisqualified: ivrEvaluation.unavailable, earningsDate, ivr: ivrValue,
  });

  if (cspFindAll.results.length === 0) {
    // Nothing structurally discoverable at all (no expiration/delta/valid
    // quote match) — exactly one truthful ScreenResult, matching prior
    // one-per-symbol behavior for the true "nothing exists" case.
    const failReasons = [cspFindAll.disqualificationReason ?? `No put expiration found in the ${cspRules.DTE_MIN}-${cspRules.DTE_MAX} DTE window.`];
    return [{
      symbol, strategy: 'CSP', price, ivr: ivrValue,
      ivx: null, ivx30: null, ivHv30Diff: null, liquidityRating: null,
      qualified: false, bestCandidate: null, failReasons,
      earningsDate, trendResult, isEtf: chainData.isEtfOrIndex ?? false,
      underlyingType: chainData.classification ?? 'stock', ruleSetApplied: 'CSP',
      checks: { ivr: ivrCheck, earnings: earningsCheck, oi: { status: 'fail', value: 'None', reason: failReasons[0] }, delta: { status: 'pending', value: '—', reason: 'No candidate' }, credit: { status: 'pending', value: '—', reason: 'No candidate' }, roc: { status: 'pending', value: '—', reason: 'No candidate' }, pop: { status: 'pending', value: '—', reason: 'No candidate' }, iv: { status: 'pending' as const, value: '—', reason: 'N/A for CSP' }, emClearance: { status: 'pending' as const, value: '—', reason: 'N/A for CSP' } },
    }];
  }

  // One ScreenResult per discovered candidate — the core multi-candidate fix.
  return cspFindAll.results.map((r): ScreenResult => {
    const c = r.candidate;
    // The broker's expiration map is keyed by the exact contract expiration.
    // This is display/filter context only: raw IVX does not qualify or
    // disqualify a CSP.
    const expirationIvx = metrics.expirationIvxMap?.[c.expiration] ?? null;
    c.expirationIvx = expirationIvx;
    c.expectedMove = expirationIvx != null && price != null && c.dte > 0
      ? price * (expirationIvx / 100) * Math.sqrt(c.dte / 365)
      : null;

    // CSP-WORKFLOW-0001 — attach the CSP-specific score (lib/scans/cspScore.ts).
    // Every input is candidate-specific (this contract's own strike/OI/ROC/
    // liquidity), so two contracts on the same symbol score independently.
    // Fails closed: technicalFit/ivr/eventRisk are null (not fabricated
    // neutral values) whenever the underlying data isn't available.
    const otmPct = (price != null && Number.isFinite(price) && price > 0 && Number.isFinite(c.shortStrike))
      ? ((price - c.shortStrike) / price) * 100
      : null;
    // CSP-SCORE-EXTRINSIC-0001 — the score's premium-efficiency dimension is
    // fed extrinsic-value-only ROC, not the full cash-flow ROC shown on the
    // card (c.roc/c.annualizedRoc are untouched everywhere else). A deep-ITM
    // put's premium is mostly the cost of near-certain assignment, not real
    // option income, and must not be able to out-score a genuine premium
    // sale by looking artificially "efficient."
    const cspRawScoreInputs = {
      pop: c.pop ?? null,
      otmPct,
      periodRocPct: Number.isFinite(c.cspExtrinsicRoc ?? NaN) ? (c.cspExtrinsicRoc as number) : null,
      annualizedRocPct: c.cspExtrinsicAnnualizedRoc ?? null,
      liquidityClass: c.cspLiquidityClass ?? null,
      openInterest: Number.isFinite(c.shortOI) ? c.shortOI : null,
      technicalFit: trendResult?.scores?.total ?? null,
      ivr: ivrValue ?? null,
      earningsWithinExpiration: r.earningsWithinExpiration,
    };
    // SCAN-SIMPLIFY-0001 — raw inputs ride on the candidate so the results view can re-score.
    c.cspScoreInputs = cspRawScoreInputs;
    c.cspScore = calculateCspScore({
      ...cspRawScoreInputs,
      oiMin: cspRules.OI_MIN,
      ivrMin: cspRules.IVR_MIN,
      ivrMax: cspRules.IVR_MAX,
    });

    const failReasons: string[] = [];
    if (!c.cspDeltaTargetPassing) {
      failReasons.push(`Delta ${Math.abs(c.shortDelta).toFixed(2)} is outside the preferred ${cspRules.DELTA_MIN.toFixed(2)}-${cspRules.DELTA_MAX.toFixed(2)} range`);
    }
    if (r.marketQualification === 'DISQUALIFIED_IVR') failReasons.push(`IVR ${ivrValue?.toFixed?.(1) ?? '—'}% exceeds the ${cspRules.IVR_MAX}% CSP risk cap`);
    if (r.marketQualification === 'DISQUALIFIED_IVR_UNAVAILABLE') failReasons.push('IV rank is unavailable, so the IVR cap cannot be verified (undefined risk)');
    if (r.marketQualification === 'DISQUALIFIED_EARNINGS') failReasons.push('Earnings within expiry window — assignment risk into a binary event');
    if (r.marketQualification === 'DISQUALIFIED_POOR_LIQUIDITY') failReasons.push(c.cspLiquidityReason ?? 'Poor liquidity');
    if (r.marketQualification === 'DISQUALIFIED_FOUNDATION_INELIGIBLE') failReasons.push('Underlying market-state evidence contradicts a cash-secured put thesis for this horizon.');
    if (r.marketQualification === 'DISQUALIFIED_FOUNDATION_INSUFFICIENT_EVIDENCE') failReasons.push('Insufficient underlying market-state evidence to evaluate a cash-secured put thesis for this horizon.');
    if (r.accountEligibility === 'INSUFFICIENT_CAPITAL') failReasons.push(c.capitalWarning ?? 'Insufficient cash for this CSP');
    if (r.accountEligibility === 'CAPITAL_UNVERIFIED') {
      failReasons.push(capital.accountResolutionStatus === 'balance_unavailable'
        ? 'The active account is selected, but its balances are temporarily unavailable.'
        : 'Capital could not be verified for the active account.');
    }
    if (r.accountEligibility === 'ACCOUNT_UNSELECTED') {
      const reasonByStatus: Partial<Record<NonNullable<CspCapitalContext['accountResolutionStatus']>, string>> = {
        selection_required: 'Choose an active broker account once using the app account control.',
        selected_account_missing: 'The saved broker account is no longer available. Choose another account.',
        authorization_required: 'Broker authorization expired. Sign in again.',
        account_fetch_failed: 'Broker accounts are temporarily unavailable.',
        no_accounts: 'No broker accounts were found.',
      };
      failReasons.push((capital.accountResolutionStatus && reasonByStatus[capital.accountResolutionStatus])
        || 'No active account selected — capital could not be verified.');
    }
    failReasons.push(...r.advisoryWarnings);

    const oiCheck: CheckResult = c.cspOiPassing
      ? { status: 'pass', value: `${c.shortOI}`, reason: `≥ ${cspRules.OI_MIN} minimum` }
      : { status: 'warn', value: `${c.shortOI}`, reason: c.cspOiWarning ?? `Below ${cspRules.OI_MIN} — fills may be difficult` };
    const deltaCheck: CheckResult = c.cspDeltaTargetPassing
      ? { status: 'pass', value: `Δ${c.shortDelta.toFixed(2)}`, reason: `Within preferred ${cspRules.DELTA_MIN}-${cspRules.DELTA_MAX}` }
      : { status: 'warn', value: `Δ${c.shortDelta.toFixed(2)}`, reason: `Outside preferred ${cspRules.DELTA_MIN}-${cspRules.DELTA_MAX}` };
    const creditCheck: CheckResult = { status: 'pass', value: `$${c.credit.toFixed(2)}`, reason: `Requires $${c.requiredCash?.toLocaleString() ?? '—'} cash` };
    const rocCheck: CheckResult = { status: c.roc >= 1 ? 'pass' : 'warn', value: `${c.roc.toFixed(1)}%`, reason: `Annualized ${c.annualizedRoc?.toFixed(0) ?? '—'}%` };
    const popCheck: CheckResult = { status: (c.pop ?? 0) >= 65 ? 'pass' : 'warn', value: `${c.pop?.toFixed(0) ?? '—'}%`, reason: '1 − |delta|, put side' };

    // CSP-WORKFLOW-0001 core-correction (BLOCKER-01) — `qualified` is now
    // MARKET qualification ONLY (QUALIFIED or QUALIFIED_WITH_LIQUIDITY_
    // WARNING), never conflated with account eligibility. A market-
    // qualified-but-unaffordable/unverified/no-account-selected candidate
    // remains in the qualified opportunity result set (bestCandidate is
    // never null here) with a clear account-status label carried on
    // `bestCandidate.cspAccountEligibility` — it must NOT be mislabeled as
    // market-disqualified by falling into the `!qualified` disqualified
    // bucket. Best-Opportunities-grade eligibility (strong market
    // qualification AND verified account eligibility) is a stricter,
    // separate boundary enforced downstream (see
    // isBestOpportunitiesEligible() in lib/scans/cspQualification.ts and its
    // callers) — never by this field alone.
    const qualified = isMarketQualified(r.marketQualification) && c.cspDeltaTargetPassing === true;
    const candidateEarningsCheck: CheckResult = r.earningsWithinExpiration === true
      ? { status: 'fail', value: `${earningsDate ?? '—'} · expires ${c.expiration}`, reason: earningsGapAfterExpiry(earningsDate, c.expiration) > 0 ? `Earnings ${earningsDate ?? '—'} is only ${earningsGapAfterExpiry(earningsDate, c.expiration)}d after this ${c.dte}d expiry, inside the ${EARNINGS_MIN_DAYS_AFTER_EXPIRY}-day buffer (earnings dates are estimates and can move earlier).` : `Earnings ${earningsDate ?? '—'} falls on or before this ${c.dte}d expiry: assignment risk into a binary event.` }
      : r.earningsWithinExpiration === false
        ? { status: 'pass', value: earningsDate ? `${earningsDate} · expires ${c.expiration}` : 'None found', reason: earningsDate ? 'Earnings after this contract expires' : 'Safe to trade' }
        : { status: 'warn', value: earningsDate ?? '—', reason: 'Could not compare earnings and expiration dates' };

    return {
      symbol, strategy: 'CSP', price, ivr: ivrValue,
      ivx: expirationIvx, ivx30: null, ivHv30Diff: null, liquidityRating: null,
      qualified, bestCandidate: c, failReasons,
      earningsDate, trendResult, isEtf: chainData.isEtfOrIndex ?? false,
      underlyingType: chainData.classification ?? 'stock', ruleSetApplied: 'CSP',
      candidateId: r.candidateId,
      checks: { ivr: ivrCheck, earnings: candidateEarningsCheck, oi: oiCheck, delta: deltaCheck, credit: creditCheck, roc: rocCheck, pop: popCheck, iv: { status: 'pending' as const, value: '—', reason: 'N/A for CSP' }, emClearance: { status: 'pending' as const, value: '—', reason: 'N/A for CSP' } },
    };
  });
}


// ── CC — Covered Call (TE-0007C) ────────────────────────────────────────────
// Same pattern as runCspChecklist above: a dedicated checklist builder, not
// forced through the spread-shaped runChecklist(). Unlike CSP, eligibility is
// gated by share-coverage CAPACITY (computed server-side by
// /api/covered-call-capacity, passed in here), not by an IVR band -- CC has
// no IVR floor/ceiling of its own. The capacity check is reported through the
// shared `checks.ivr` slot (ScreenResult's checks shape is fixed and shared
// across every strategy card; repurposing this slot avoids widening that
// shared type for a single strategy's one extra concept, and the UI's
// row-4 label already renders whatever `reason` text is supplied here).
function runCcChecklist(
  symbol: string,
  chainData: { expirations: string[]; chains: Record<string, any[]>; isEtfOrIndex: boolean; classification?: 'index' | 'etf' | 'stock' },
  price: number | null,
  metrics: any,
  ccRules: CcRulesType,
  capacity: CoveredCallCapacity,
  trendResult?: TrendResult,
  basisOpts?: { basisSource?: 'typed' | 'adjusted' | 'broker' | null },
  // CC-SIMPLIFY-0001 Phase 2: the scan grades wide open (ccRules) so the results-screen view can re-pick; the strike
  // grid and the "left out" counts keep the user's own rules.
  gridRules: CcRulesType = ccRules,
): ScreenResult {
  const failReasons: string[] = [];
  const ivrValue = metrics.ivRank;
  const earningsDate = metrics.earningsExpectedDate;

  const capacityCheck: CheckResult = capacity.availableCoveredContracts > 0
    ? { status: 'pass', value: `${capacity.availableCoveredContracts}`, reason: `${capacity.sharesOwned} shares owned` }
    : (() => {
        failReasons.push(capacity.oversubscribed
          ? 'Existing/working short calls already exceed share coverage'
          : 'No available covered-call capacity — shares already fully covered');
        return { status: 'fail' as const, value: '0', reason: 'No available capacity' };
      })();

  // CC-EARNINGS-DTE-0001 (Ian/Paul approved) — this pre-candidate check no
  // longer feeds findBestCoveredCall at all (CC-EARNINGS-SEARCH-0002 moved
  // that to a per-candidate filter inside the finder itself, against each
  // candidate's own dte). It also no longer pushes a failReason here —
  // the real, corrected failReason (if any) is pushed below once the
  // actual selected contract's DTE is known.
  let earningsCheck = buildEarningsPrecheckCheck(earningsDate, chainData.expirations, ccRules);

  // CC-SIMPLIFY-0001E: only a call inside the active delta range can be the best pick. When none qualifies the ticker
  // is not qualified (no closest-call fallback); the nearest valid call below is information, not a pick.
  // The same finder re-picks from the pool when a results-screen chip changes.
  const bestCandidate = capacityCheck.status !== 'fail'
    ? findBestCoveredCall(chainData, { rules: ccRules, capacity, stockPrice: price, earningsDate })
    : null;
  const nearestCandidate = !bestCandidate && capacityCheck.status !== 'fail'
    ? findNearestCoveredCall(chainData, { rules: ccRules, capacity, stockPrice: price, earningsDate })
    : null;

  // Contract eligibility is determined only against this selected expiry.
  if (bestCandidate && earningsDate) {
    if (earningsOnOrBeforeExpiration(earningsDate, bestCandidate.expiration, undefined, EARNINGS_MIN_DAYS_AFTER_EXPIRY) === true) {
      earningsCheck = { status: 'fail', value: `${earningsDate} · expires ${bestCandidate.expiration}`, reason: earningsGapAfterExpiry(earningsDate, bestCandidate.expiration) > 0 ? `Earnings ${earningsDate} is only ${earningsGapAfterExpiry(earningsDate, bestCandidate.expiration)}d after this ${bestCandidate.dte}d expiry, inside the ${EARNINGS_MIN_DAYS_AFTER_EXPIRY}-day buffer (earnings dates are estimates and can move earlier).` : `Earnings ${earningsDate} falls on or before this ${bestCandidate.dte}d expiry: assignment risk into a binary event.` };
    }
  }
  // CC-WHEEL-0001 S1: the finder fails closed when the cost basis (or price) is unknown; say so instead of
  // the generic "no qualifying call" text, which would read as a delta/DTE problem.
  const ccFloor = ccStrikeFloor(price, capacity.costBasis);
  if (!bestCandidate && !failReasons.length && ccFloor.floor === null) failReasons.push(ccStrikeFloorMessage(ccFloor.missing));
  else if (!bestCandidate && !failReasons.length) failReasons.push(earningsCheck.reason.includes('no eligible expiration')
    ? earningsCheck.reason
    : `No qualifying call found in delta ${ccRules.DELTA_MIN}-${ccRules.DELTA_MAX} / DTE ${ccRules.DTE_MIN}-${ccRules.DTE_MAX} window above stock price / cost basis. ${formatCcExclusionSummary(diagnoseCcExclusions(chainData, { rules: ccRules, capacity, stockPrice: price, earningsDate }), ccRules)}${nearestCandidate ? ` Nearest valid call: $${nearestCandidate.shortStrike} ${nearestCandidate.expiration}, Δ${nearestCandidate.shortDelta.toFixed(2)}${ccFloor.floor !== null && price != null && ccFloor.floor > price ? ` (lowest allowed strike is $${ccFloor.floor.toFixed(2)}, your cost basis)` : ''}. Shown for information only, not a pick.` : ''}`);
  if (earningsCheck.status === 'fail') failReasons.push(earningsCheck.reason);

  const oiCheck: CheckResult = !bestCandidate
    ? { status: 'fail', value: 'None', reason: failReasons[failReasons.length - 1] || 'No candidate' }
    : buildCcOiCheck(bestCandidate.shortOI, ccRules.OI_MIN);

  const deltaCheck: CheckResult = bestCandidate
    ? { status: 'pass', value: `Δ${bestCandidate.shortDelta.toFixed(2)}`, reason: `Target ${ccRules.DELTA_MIN}-${ccRules.DELTA_MAX}` }
    : { status: 'pending', value: '—', reason: 'No candidate' };

  const creditCheck: CheckResult = bestCandidate
    ? { status: 'pass', value: `$${bestCandidate.credit.toFixed(2)}`, reason: `${capacity.availableCoveredContracts} contract(s) · $${bestCandidate.ccPremiumPerContract?.toFixed(2) ?? '—'}/contract` }
    : { status: 'pending', value: '—', reason: 'No candidate' };

  const rocCheck: CheckResult = bestCandidate
    ? { status: (bestCandidate.ccPeriodYieldOnShares ?? 0) >= 0.5 ? 'pass' : 'warn', value: `${bestCandidate.ccPeriodYieldOnShares?.toFixed(2) ?? '—'}%`, reason: `Annualized ${bestCandidate.ccAnnualizedYieldOnShares?.toFixed(0) ?? '—'}%` }
    : { status: 'pending', value: '—', reason: 'No candidate' };

  const popCheck: CheckResult = bestCandidate
    ? { status: (bestCandidate.pop ?? 0) >= 65 ? 'pass' : 'warn', value: `${bestCandidate.pop?.toFixed(0) ?? '—'}%`, reason: '1 − |delta|, call side' }
    : { status: 'pending', value: '—', reason: 'No candidate' };

  const qualified = capacityCheck.status === 'pass'
    && earningsCheck.status !== 'fail'
    && oiCheck.status !== 'fail'
    && bestCandidate !== null;

  // CC-IVR-IVX-PARITY-0001: CC already had ivr (metrics.ivRank), but ivx
  // was hardcoded to null even though the same getMarketMetrics call that
  // supplies ivrValue also carries expirationIvxMap -- CSP/LEAPS/PMCC all
  // already look this up for their own candidate's specific expiration;
  // CC was the one place still missing it.
  const ivxValue: number | null = bestCandidate ? (metrics.expirationIvxMap?.[bestCandidate.expiration] ?? null) : null;
  const ccGridBuilt = capacityCheck.status !== 'fail' ? buildCcGrid(chainData, { rules: gridRules, capacity, stockPrice: price, earningsDate }) : undefined;
  // CC-PMCC-GUIDANCE-0001: calls inside the POP range that fail only on price gap, so the reason line names the real blocker.
  // Counts the same calls the "Show the calls" table lists (thin open interest included), so the line and the table agree.
  const widePopCells = (ccGridBuilt?.cells ?? []).filter(g => g.wide && Math.abs(g.delta) >= ccRules.DELTA_MIN && Math.abs(g.delta) <= ccRules.DELTA_MAX);
  const widePopInRange = widePopCells.length;
  // The wide call closest to passing (smallest gap against what is allowed), so the line can say how far off it is.
  const wideNearest = widePopCells.map(g => ({ strike: g.strike, gapCents: Math.round((g.ask - g.bid) * 100), limitCents: ccGapLimitCents(g.bid, g.ask) }))
    .sort((a, b) => a.gapCents / Math.max(1, a.limitCents) - b.gapCents / Math.max(1, b.limitCents))[0] ?? null;
  return {
    symbol, strategy: 'CC', price, ivr: ivrValue,
    ivx: ivxValue, ivx30: null, ivHv30Diff: null, liquidityRating: null,
    ccBrief: bestCandidate || earningsCheck.reason.includes('no eligible expiration') ? undefined : ccBriefReason({
      capacityBlocked: capacityCheck.status === 'fail', oversubscribed: capacity.oversubscribed === true, floorMissing: ccFloor.floor === null,
      deltaMin: ccRules.DELTA_MIN, deltaMax: ccRules.DELTA_MAX,
      nearest: nearestCandidate ? { strike: nearestCandidate.shortStrike, delta: nearestCandidate.shortDelta } : null, widePopInRange, wideNearest, floor: ccFloor.floor, price,
    }),
    ccFloorInfo: { floor: ccFloor.floor, price },
    ccBasis: { basis: capacity.costBasis ?? null, source: basisOpts?.basisSource ?? null },
    ccGrid: ccGridBuilt,
    ccExclusionNote: bestCandidate && capacityCheck.status !== 'fail'
      ? formatCcHiddenNote(diagnoseCcExclusions(chainData, { rules: gridRules, capacity, stockPrice: price, earningsDate }), gridRules)
      : null,
    qualified,
    bestCandidate: bestCandidate ? { ...bestCandidate, ccBasisSource: basisOpts?.basisSource ?? null } : bestCandidate,
    failReasons,
    earningsDate, trendResult, isEtf: chainData.isEtfOrIndex ?? false,
    underlyingType: chainData.classification ?? 'stock', ruleSetApplied: 'CC',
    checks: { ivr: capacityCheck, earnings: earningsCheck, oi: oiCheck, delta: deltaCheck, credit: creditCheck, roc: rocCheck, pop: popCheck, iv: { status: 'pending' as const, value: '—', reason: 'N/A for CC' }, emClearance: { status: 'pending' as const, value: '—', reason: 'N/A for CC' } },
  };
}


// CC-SIMPLIFY-0001 Phase 2: re-pick one covered-call result for the active delta/width view. The same checklist (and
// the same finder, no fallback) runs on the pool of calls the safety gates let through, so the pick at the
// default view equals the pick the old pre-scan rules made. Only the pick-derived fields change; the strike grid, the
// scan-time record and everything else stay as scanned.
function regradeCcResult(r: ScreenResult, view: CcView): ScreenResult {
  const g = r.ccRegrade;
  if (!g || r.strategy !== 'CC') return r;
  const next = runCcChecklist(
    r.symbol,
    { expirations: g.pool.expirations, chains: g.pool.chains, isEtfOrIndex: g.isEtfOrIndex, classification: g.classification },
    g.price, g.metrics, ccViewRules(g.baseRules, view), g.capacity, r.trendResult, g.basisOpts,
  );
  const hidden = countCcViewHidden(g.pool, view, {
    dteMin: g.baseRules.DTE_MIN, dteMax: g.baseRules.DTE_MAX, stockPrice: g.price, costBasis: g.capacity.costBasis,
  });
  return {
    ...r,
    bestCandidate: next.bestCandidate,
    qualified: next.qualified,
    failReasons: next.failReasons,
    ccBrief: next.ccBrief,
    ccFloorInfo: next.ccFloorInfo,
    checks: next.checks,
    ivx: next.ivx,
    ccExclusionNote: null, // the "N hidden by result filters" banner replaces the scan-time "left out" line
    ccViewHidden: hidden,
  };
}

// ── UI Helpers ─────────────────────────────────────────────────────────────
const statusColor = (s: string) => s === 'pass' ? 'text-emerald-500' : s === 'fail' ? 'text-red-500' : s === 'warn' ? 'text-yellow-500' : 'text-slate-400';
const statusIcon = (s: string) => s === 'pass' ? '✓' : s === 'fail' ? '✗' : s === 'warn' ? '⚠' : '—';
const trendColor = (t: string) => t === 'uptrend' ? 'text-emerald-500' : t === 'downtrend' ? 'text-red-500' : t === 'sideways' ? 'text-blue-500' : 'text-slate-400';
const trendIcon = (t: string) => t === 'uptrend' ? '↑' : t === 'downtrend' ? '↓' : t === 'sideways' ? '→' : '?';
// LEAPS-0003 (Diane): drop the decimal only when it's exactly .00 --
// $119,385.00 becomes $119,385 (nobody's deciding off a penny on a
// six-figure cost), but $7,943.85 stays exactly as-is (real cents on a
// smaller number matter). Comma separators always included -- $119385 is
// genuinely hard to scan; $119,385 isn't. Not a general-purpose replacement
// for the many other ad-hoc `$${x.toFixed(2)}` call sites in this file --
// scoped to LEAPS-0003's rows specifically, per what was actually asked.
function formatMoneyDropExactZeroCents(value: number): string {
  const rounded = Math.round(value * 100) / 100;
  const hasCents = Math.abs(rounded - Math.round(rounded)) > 0.001;
  return `$${rounded.toLocaleString('en-US', { minimumFractionDigits: hasCents ? 2 : 0, maximumFractionDigits: 2 })}`;
}
function dteBadgeColor(dte: number): string {
  if (dte < 7)  return 'text-red-500 border-red-700 bg-red-500/10';
  if (dte < 14) return 'text-orange-500 border-orange-700 bg-orange-500/10';
  if (dte < 21) return 'text-orange-400 border-orange-600 bg-orange-400/10';
  if (dte < 31) return 'text-yellow-400 border-yellow-600 bg-yellow-400/10';
  if (dte <= 45) return 'text-emerald-400 border-emerald-700 bg-emerald-500/10';
  return 'text-blue-400 border-blue-700 bg-blue-500/10';
}

// ── Targeted Scan Types ────────────────────────────────────────────────────
interface TargetedScanEntry {
  symbol: string;
  primaryStrategy: 'BPS' | 'BCS' | 'IC';
  expiration: string;
  dte: number;
  strategy: 'BPS' | 'BCS' | 'IC';
  candidate: SpreadCandidate;
  screenResult: ScreenResult;
  pop: number;
  score: number;
  ivr: number | null;
  price: number | null;
  isEtf: boolean;
  trendResult?: TrendResult;
  cachedEntry: RawScanEntry;
  allStrategies: { strategy: 'BPS' | 'BCS' | 'IC'; candidate: SpreadCandidate; pop: number; score: number }[];
  // Immutable launch snapshot carried with cards/cache so a restored result
  // can never imply that a lower display filter would recreate exclusions.
  scanMinimumCreditRatio?: number;
  scanPreset?: string;
  creditRatioOverride?: boolean;
}

function runChecklistAllExpirations(
  symbol: string, strategy: 'BPS' | 'BCS' | 'IC',
  metrics: any, chainData: { expirations: string[]; chains: Record<string, any[]>; isEtfOrIndex: boolean },
  price: number | null, sRules: RulesType, trendResult: TrendResult | undefined,
  sLabel: string | undefined, eRules: RulesType, eLabel: string | undefined,
  strictOnly = false
): ScreenResult[] {
  const validExpirations = chainData.expirations.filter(exp => daysUntil(exp) >= 7);
  const results: ScreenResult[] = [];
  for (const exp of validExpirations) {
    try {
      const singleExpChainData = { ...chainData, expirations: [exp] };
      const result = runChecklist(symbol, strategy, metrics, singleExpChainData, price, sRules, trendResult, sLabel, eRules, eLabel, strictOnly);
      if (result.bestCandidate) results.push(result);
    } catch {}
  }
  return results;
}

// ── Rank Mode — Exhaustive Candidate Exploration ───────────────────────────
// "Ranked" means every qualifying candidate, scored and sorted — not a
// single best-pick per symbol. This explores all 3 strategies (BPS/BCS/IC),
// every unique short strike, and every expiration in the rank scan window,
// the same exploration shape runTargetedScan already uses for Targeted mode
// — but with NO hard POP/OTM/credit-ratio floors. Score does the filtering;
// a weak candidate still appears, just low in the ranked list, rather than
// disappearing before you ever see it. Only two structural sanity bounds
// apply (not quality opinions): credit must be > 0 (a negative/zero-credit
// "spread" isn't a real premium-selling trade), and delta stays within
// 0.05–0.60 (outside that, it's not recognizably a credit spread anymore —
// either illiquid far-OTM or effectively stock-like deep ITM).

const strategyAccent = (s: string) => s === 'BPS' ? 'border-l-4 border-l-emerald-500' : s === 'BCS' ? 'border-l-4 border-l-red-500' : 'border-l-4 border-l-blue-500';

// ── Theme Toggle ───────────────────────────────────────────────────────────
function ThemeToggle({ theme, setTheme, accent, setAccent }: {
  theme: Theme; setTheme: (t: Theme) => void;
  accent: Accent; setAccent: (a: Accent) => void;
}) {
  const options: { value: Theme; icon: string; label: string }[] = [
    { value: 'light', icon: '☀', label: 'Light' },
    { value: 'medium', icon: '◐', label: 'Dim' },
    { value: 'dark', icon: '☾', label: 'Dark' },
  ];
  return (
    <div className="flex items-center gap-2">
      {/* Accent swatches */}
      <div className="flex items-center gap-1">
        {(Object.entries(ACCENTS) as [Accent, typeof ACCENTS[Accent]][]).map(([key, val]) => (
          <button key={key} onClick={() => { setAccent(key); applyAccent(key); try { localStorage.setItem(LS_ACCENT, key); } catch {} }}
            title={val.label}
            className={`w-3.5 h-3.5 rounded-full transition-all ${accent === key ? 'ring-2 ring-white/60 ring-offset-1 ring-offset-black scale-125' : 'opacity-60 hover:opacity-100'}`}
            style={{ backgroundColor: val.hex }}
          />
        ))}
      </div>
      <div className="w-px h-4 bg-white/20" />
      {/* Theme buttons */}
      <div className="flex items-center gap-1 bg-black/20 rounded-lg p-1">
        {options.map(o => (
          <button key={o.value} onClick={() => { setTheme(o.value); try { localStorage.setItem(LS_THEME, o.value); } catch {} }}
            title={o.label}
            className={`text-sm px-2 py-1 rounded transition-all ${theme === o.value ? 'bg-white/20 text-white' : 'text-white/50 hover:text-white/80'}`}>
            {o.icon}
          </button>
        ))}
      </div>
    </div>
  );
}

// ── Calendar Buttons ───────────────────────────────────────────────────────
function CalendarButton({ symbol, strategy, earningsDate, ivr, th }: { symbol: string; strategy: string; earningsDate: string; ivr: number | null; th: typeof THEMES[Theme] }) {
  const followUpDate = getPostEarningsRescreenDate(earningsDate);
  const followUpIso = toIsoDate(followUpDate);
  const key = `${symbol}-${earningsDate}-${followUpIso}`;
  const [scheduled, setScheduled] = useState(() => { try { const s = localStorage.getItem(LS_CAL); return s ? JSON.parse(s)[key] === true : false; } catch { return false; } });
  const handleClick = () => {
    window.open(buildEarningsCalUrl(symbol, strategy, earningsDate, ivr), '_blank');
    try { const s = localStorage.getItem(LS_CAL); const all = s ? JSON.parse(s) : {}; all[key] = true; localStorage.setItem(LS_CAL, JSON.stringify(all)); } catch {}
    setScheduled(true);
  };
  if (scheduled) return <span className="text-[9px] text-emerald-500 border border-emerald-600 rounded px-1.5 py-0.5 font-medium">✓ scheduled {formatDisplayDate(followUpDate)}</span>;
  return <button onClick={handleClick} className={`text-[9px] px-1.5 py-0.5 border ${th.inputBorder} rounded ${th.textMuted} ac-hover-border ac-hover-text transition-colors font-medium`} title={`Schedule re-screen ${POST_EARNINGS_RESCREEN_DAYS} trading days after earnings (${followUpIso})`}>📅 +{POST_EARNINGS_RESCREEN_DAYS}D post earnings · {formatDisplayDate(followUpDate)}</button>;
}
// EARNINGS-PRECHECK-0001 close-out (Ian, 2026-09-24): a covered call with no eligible expiration because
// earnings precede every in-window expiry is an earnings block; its collapsed disqualified row offers the
// same post-earnings re-screen as the card path. Scoped to CC.
function renderCcEarningsRescreen(result: ScreenResult, th: typeof THEMES[Theme]) {
  if (result.strategy !== 'CC' || !result.earningsDate || earningsIsPastNy(result.earningsDate)) return null;
  if (!result.failReasons.some(f => f.includes('Earnings'))) return null;
  return <CalendarButton symbol={result.symbol} strategy={result.strategy} earningsDate={result.earningsDate} ivr={result.ivr} th={th} />;
}
function EntryCalendarButton({ result, th }: { result: ScreenResult; th: typeof THEMES[Theme]; rules: RulesType; }) {
  const key = `entry-${result.symbol}-${result.bestCandidate?.expiration}`;
  const [scheduled, setScheduled] = useState<string | null>(() => {
    try { const s = localStorage.getItem(LS_CAL_ENTRY); const all = s ? JSON.parse(s) : {}; return all[key] || null; } catch { return null; }
  });
  const [open, setOpen] = useState(false);
  const btnRef = useRef<HTMLButtonElement>(null);
  const dateInputRef = useRef<HTMLInputElement>(null);
  const [popoverStyle, setPopoverStyle] = useState<React.CSSProperties>({});
  const postEarningsDate = result.earningsDate && earningsIsPastNy(result.earningsDate)
    ? getPostEarningsRescreenDate(result.earningsDate)
    : null;

  const [selectedDate, setSelectedDate] = useState<string>(() => {
    const d = postEarningsDate ?? addBusinessDays(new Date().toISOString().split('T')[0], 2);
    return toIsoDate(d);
  });

  const presets: { label: string; days: number; hint: string; directDate?: Date }[] = [
    { label: '+1d',  days: 1,  hint: 'Tomorrow' },
    { label: '+2d',  days: 2,  hint: 'Revisit soon' },
    ...(postEarningsDate ? [{ label: `+${POST_EARNINGS_RESCREEN_DAYS}D Post Earnings`, days: 0, hint: formatDisplayDate(postEarningsDate), directDate: postEarningsDate }] : []),
    { label: '+1wk', days: 5,  hint: 'One trading week' },
    { label: '+2wk', days: 10, hint: 'Two trading weeks' },
  ];

  const handleOpen = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!open && btnRef.current) {
      const rect = btnRef.current.getBoundingClientRect();
      setPopoverStyle({
        position: 'fixed',
        top: rect.bottom + 6,
        left: rect.left,
        zIndex: 9999,
      });
    }
    setOpen(!open);
  };

  const handleSchedule = (days: number, label: string, directDate?: Date) => {
    const url = buildEntryCalUrl(result, days, directDate);
    const scheduledValue = directDate ? `${label} ${toIsoDate(directDate)}` : label;
    if (directDate) setSelectedDate(toIsoDate(directDate));
    const a = document.createElement('a'); a.href = url; a.target = '_blank'; a.rel = 'noopener noreferrer';
    document.body.appendChild(a); a.click(); setTimeout(() => document.body.removeChild(a), 100);
    try { const s = localStorage.getItem(LS_CAL_ENTRY); const all = s ? JSON.parse(s) : {}; all[key] = scheduledValue; localStorage.setItem(LS_CAL_ENTRY, JSON.stringify(all)); } catch {}
    setScheduled(scheduledValue);
    setTimeout(() => setOpen(false), 150);
  };

  const handleDatePick = (dateStr: string) => {
    if (!dateStr) return;
    setSelectedDate(dateStr);
    const d = new Date(dateStr + 'T12:00:00');
    const url = buildEntryCalUrl(result, 0, d);
    // Create anchor, append, click, then defer removal so the tab opens before DOM cleanup
    const a = document.createElement('a'); a.href = url; a.target = '_blank'; a.rel = 'noopener noreferrer';
    document.body.appendChild(a); a.click(); setTimeout(() => document.body.removeChild(a), 100);
    try { const s = localStorage.getItem(LS_CAL_ENTRY); const all = s ? JSON.parse(s) : {}; all[key] = dateStr; localStorage.setItem(LS_CAL_ENTRY, JSON.stringify(all)); } catch {}
    setScheduled(dateStr);
    setTimeout(() => setOpen(false), 150);
  };

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (btnRef.current && btnRef.current.contains(e.target as Node)) return;
      setOpen(false);
    };
    document.addEventListener('click', close);
    return () => document.removeEventListener('click', close);
  }, [open]);

  if (scheduled) return (
    <span
      className="text-[9px] text-emerald-500 border border-emerald-600 rounded px-1.5 py-0.5 font-medium cursor-pointer hover:border-emerald-400"
      onClick={(e) => { e.stopPropagation(); setScheduled(null); }}
      title="Click to reset"
    >
      ✓ re-screen {scheduled}
    </span>
  );

  return (
    <>
      <button
        ref={btnRef}
        onClick={handleOpen}
        className={`text-[9px] px-1.5 py-0.5 border ${th.inputBorder} rounded ${th.textMuted} hover:border-emerald-500 hover:text-emerald-400 transition-colors font-medium`}
      >
        📅 re-screen
      </button>
      {open && (
        <div
          onClick={e => e.stopPropagation()}
          style={popoverStyle}
          className={`${th.sidebar} border ${th.border} rounded-lg shadow-2xl p-3 w-52`}
        >
          <p className={`text-[8px] ${th.textFaint} tracking-widest mb-2 uppercase`}>Re-screen in:</p>
          {presets.map(p => (
            <button
              key={p.label}
              onClick={() => handleSchedule(p.days, p.label, p.directDate)}
              className={`w-full text-left px-2 py-2 rounded hover:bg-emerald-500/10 border border-transparent hover:border-emerald-700 transition-colors mb-1`}
            >
              <span className="text-emerald-400 font-bold text-xs">{p.label}</span>
              <span className={`text-[9px] ${th.textFaint} ml-2`}>{p.hint}</span>
            </button>
          ))}
          <div className={`mt-2 pt-2 border-t ${th.border}`}>
            <p className={`text-[8px] ${th.textFaint} tracking-widest mb-1.5 uppercase`}>Pick a date:</p>
            <label className="flex gap-1 items-center cursor-pointer">
              <input
                ref={dateInputRef}
                type="date"
                min={new Date().toISOString().split('T')[0]}
                value={selectedDate}
                onChange={e => handleDatePick(e.target.value)}
                onClick={e => e.stopPropagation()}
                className={`flex-1 ${th.input} border ${th.inputBorder} rounded px-2 py-1.5 text-xs ${th.text} focus:outline-none focus:border-emerald-500 cursor-pointer`}
              />
              <span
                onClick={e => { e.stopPropagation(); try { dateInputRef.current?.showPicker(); } catch { dateInputRef.current?.focus(); } }}
                className={`px-1.5 py-1.5 border ${th.inputBorder} rounded ${th.textFaint} hover:text-emerald-400 hover:border-emerald-600 transition-colors text-xs cursor-pointer`}
                title="Open calendar"
              >📅</span>
            </label>
          </div>
        </div>
      )}
    </>
  );
}

// ── DTE Alert Banner ───────────────────────────────────────────────────────
function DTEAlertBanner({ results, rules }: { results: ScreenResult[], rules: RulesType }) {
  const isShortTerm = rules.DTE_MAX <= 29;
  const alertThreshold = isShortTerm ? rules.DTE_MIN - 1 : 25;
  const closeTarget = isShortTerm ? Math.floor(rules.DTE_MIN / 2) : 21;
  const approaching = results.filter(r => r.qualified && r.bestCandidate && r.bestCandidate.dte <= alertThreshold);
  if (approaching.length === 0) return null;
  return (
    <div className="border border-yellow-500/50 bg-yellow-500/10 rounded-lg px-4 py-3 flex items-start gap-3">
      <span className="text-yellow-400 text-base mt-0.5">⚠</span>
      <div className="flex-1">
        <p className="text-xs text-yellow-400 font-bold tracking-wider mb-1">
          {isShortTerm ? `APPROACHING ${rules.DTE_MIN} DTE — ACTIVE MANAGEMENT REQUIRED` : 'APPROACHING 21 DTE — ACTION REQUIRED'}
        </p>
        <p className="text-[10px] text-yellow-300 mb-2">
          {isShortTerm
            ? `Short term rules active (${rules.DTE_MIN}–${rules.DTE_MAX} DTE). Monitor closely — consider closing at 50% profit or ${closeTarget} DTE.`
            : 'Close these positions regardless of profit/loss when they hit 21 DTE.'}
        </p>
        <div className="flex flex-wrap gap-2">
          {approaching.map(r => (
            <span key={r.symbol} className="text-[10px] bg-yellow-500/10 border border-yellow-600 rounded px-2 py-0.5 text-yellow-300 font-medium">
              {r.symbol} {r.bestCandidate?.expiration} — <span className={r.bestCandidate!.dte <= closeTarget ? 'text-red-400 font-bold' : 'text-yellow-400'}>{r.bestCandidate?.dte}d</span>
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}

// ── Smart Suggestions Panel ────────────────────────────────────────────────
function SmartSuggestionsPanel({ results, rules, th, onApplyAndRerun }: { results: ScreenResult[]; rules: RulesType; th: typeof THEMES[Theme]; onApplyAndRerun: (r: RulesType) => void }) {
  const [expanded, setExpanded] = useState(false);
  const disqualified = results.filter(r => !r.qualified);
  const earningsFails = disqualified.filter(r => r.failReasons.some(f => f.includes('Earnings'))).length;
  if (disqualified.length === 0 || results.length === 0) return null;
  const suggestions = generateSuggestions(results, rules);
  if (suggestions.length === 0 && earningsFails === 0) return null;
  return (
    <div className={`border ${th.border} ${th.card} rounded-lg overflow-hidden`}>
      <button onClick={() => setExpanded(!expanded)} className={`w-full px-4 py-3 flex items-center justify-between ac-hover-bg/5 transition-colors`}>
        <div className="flex items-center gap-2">
          <span className="text-blue-400 text-sm">◈</span>
          <div className="text-left">
            <p className={`text-xs font-bold tracking-wider ${th.text}`}>FILTER SUGGESTIONS</p>
            <p className={`text-[9px] ${th.textFaint}`}>{suggestions.length} suggestion{suggestions.length !== 1 ? 's' : ''} · {disqualified.length} disqualified stocks analyzed</p>
          </div>
        </div>
        <span className={`${th.textFaint} text-xs`}>{expanded ? '▲' : '▼'}</span>
      </button>
      {expanded && (
        <div className={`border-t ${th.border} px-4 py-3 space-y-3`}>
          {earningsFails > 0 && (
            <div className={`flex items-start gap-2 p-2 ${th.tag} rounded border ${th.borderLight}`}>
              <span className={`${th.textFaint} text-xs mt-0.5`}>ℹ</span>
              <div>
                <p className={`text-[10px] ${th.textMuted} font-medium`}>{earningsFails} stock{earningsFails !== 1 ? 's' : ''} blocked by upcoming earnings</p>
                <p className={`text-[9px] ${th.textFaint}`}>Earnings filter is a hard rule. Use the 📅 follow up button to schedule a re-screen.</p>
              </div>
            </div>
          )}
          {suggestions.map((s, i) => (
            <div key={i} className={`border ${th.border} rounded p-3 space-y-2`}>
              <div className="flex items-start justify-between gap-2">
                <div className="flex-1">
                  <div className="flex items-center gap-2 mb-1">
                    <span className="text-[9px] ac-bg-20 text-blue-400 border ac-border rounded px-1.5 py-0.5 font-medium">#{s.priority}</span>
                    <p className={`text-xs ${th.text} font-medium`}>{s.label}</p>
                  </div>
                  <p className={`text-[10px] ${th.textMuted} mb-1`}>{s.rationale}</p>
                  <p className={`text-[9px] ${th.textFaint} italic`}>⚖ {s.tradeoff}</p>
                </div>
                <div className="text-right shrink-0">
                  <p className={`text-[9px] ${th.textFaint}`}>{RULE_LABELS[s.rule]}</p>
                  <p className={`text-xs ${th.textFaint} line-through`}>{s.currentValue}</p>
                  <p className="text-xs text-emerald-500 font-bold">→ {s.suggestedValue}</p>
                  <p className={`text-[9px] ${th.textFaint}`}>+{s.wouldQualify} stocks</p>
                </div>
              </div>
              <button onClick={() => onApplyAndRerun({ ...rules, [s.rule]: s.suggestedValue })} className="w-full text-[9px] py-1.5 border ac-btn rounded hover:ac-bg-10 transition-colors font-medium tracking-wider">APPLY & RE-RUN</button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ── Load Prompt Modal ──────────────────────────────────────────────────────
function LoadPromptModal({ state, onClose, th }: { state: LoadPromptState; onClose: () => void; th: typeof THEMES[Theme] }) {
  if (!state.show) return null;
  return (
    <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50">
      <div className={`${th.sidebar} border ${th.border} rounded-xl p-5 w-80 shadow-2xl`}>
        <h3 className={`text-xs font-bold ${th.text} mb-1 tracking-wider`}>LOAD {state.type === 'global' ? 'SESSION' : 'FILTER'}</h3>
        <p className={`text-[10px] ${th.textMuted} mb-4`}>Load <span className={`${th.text} font-medium`}>"{state.name}"</span> — how should it be applied?</p>
        <div className="space-y-2 mb-4">
          <button onClick={() => { state.onLoad?.(false); onClose(); }} className={`w-full text-left px-3 py-2.5 border ${th.border} rounded-lg hover:ac-bg-10 ac-hover-border transition-colors`}>
            <p className={`text-xs ${th.text} font-medium`}>Replace</p>
            <p className={`text-[9px] ${th.textFaint} mt-0.5`}>Clear current tickers and load this {state.type === 'global' ? 'session' : 'filter'}</p>
          </button>
          <button onClick={() => { state.onLoad?.(true); onClose(); }} className={`w-full text-left px-3 py-2.5 border ${th.border} rounded-lg hover:ac-bg-10 ac-hover-border transition-colors`}>
            <p className={`text-xs ${th.text} font-medium`}>Merge</p>
            <p className={`text-[9px] ${th.textFaint} mt-0.5`}>Add tickers from this {state.type === 'global' ? 'session' : 'filter'} to existing ones</p>
          </button>
        </div>
        <button onClick={onClose} className={`w-full text-[10px] ${th.textFaint} hover:${th.textMuted} transition-colors py-1`}>Cancel</button>
      </div>
    </div>
  );
}

// ── Sessions Panel ─────────────────────────────────────────────────────────
function SessionsPanel({ tickers, onLoadAll, onLoadPrompt, th }: {
  tickers: WatchlistTicker[];
  onLoadAll: (tickers: WatchlistTicker[]) => void;
  onLoadPrompt: (state: Omit<LoadPromptState, 'show'>) => void;
  th: typeof THEMES[Theme];
}) {
  const [savedWatchlists, setSavedWatchlists] = useState<SavedWatchlists>({});
  const [showSave, setShowSave] = useState(false);
  const [showLoad, setShowLoad] = useState(false);
  const [saveName, setSaveName] = useState('');
  const [saveError, setSaveError] = useState('');
  const [loadingPortfolio, setLoadingPortfolio] = useState(false);
  const [portfolioStatus, setPortfolioStatus] = useState('');

  const handleLoadFromPortfolio = async () => {
    setLoadingPortfolio(true);
    setPortfolioStatus('Fetching positions...');
    try {
      const { current, historical } = await loadPortfolioTickers();
      const all = [...current, ...historical];
      if (all.length === 0) { setPortfolioStatus('No positions found'); setTimeout(() => setPortfolioStatus(''), 3000); return; }
      setPortfolioStatus(`Found ${current.length} current · ${historical.length} historical`);
      setTimeout(() => setPortfolioStatus(''), 4000);
      const token = await getAccessToken();
      if (tickers.length > 0) {
        onLoadPrompt({
          name: `${all.length} tickers from portfolio`,
          type: 'strategy',
          onLoad: async (doMerge: boolean) => {
            if (doMerge) onLoadAll(await mergeTickerLists(tickers, all, token));
            else onLoadAll(await mergeTickerLists([], all, token));
          },
        });
      } else {
        onLoadAll(await mergeTickerLists([], all, token));
      }
    } catch (e: any) {
      setPortfolioStatus(`Error: ${e.message}`);
      setTimeout(() => setPortfolioStatus(''), 4000);
    }
    setLoadingPortfolio(false);
  };

  const refreshWatchlists = useCallback(async () => { const w = await loadWatchlists(); setSavedWatchlists(w); }, []);
  useEffect(() => { refreshWatchlists(); }, [refreshWatchlists]);

  const handleSave = async (replace = false) => {
    if (!saveName.trim()) { setSaveError('Enter a session name'); return; }
    if (tickers.length === 0) { setSaveError('No tickers to save'); return; }
    const result = await saveWatchlistPreset(saveName.trim(), tickers, replace);
    if (result.conflict) { setSaveError(`"${saveName}" exists — replace?`); return; }
    await refreshWatchlists(); setShowSave(false); setSaveName(''); setSaveError('');
  };

  const handleLoadSelect = (name: string) => {
    const session = savedWatchlists[name]; if (!session) return; setShowLoad(false);
    if (tickers.length === 0) { onLoadAll(session); return; }
    onLoadPrompt({
      name,
      type: 'strategy',
      onLoad: async (doMerge: boolean) => {
        if (doMerge) {
          const token = await getAccessToken();
          onLoadAll(await mergeTickerLists(tickers, session.map(t => t.symbol), token));
        } else onLoadAll(session);
      },
    });
  };

  const handleDelete = async (name: string) => { await deleteWatchlistPreset(name); await refreshWatchlists(); };
  const sessionNames = Object.keys(savedWatchlists);
  return (
    <div className={`border-t ${th.border} pt-3`}>
      <p className={`text-[9px] ${th.textMuted} tracking-widest font-medium mb-2`}>TICKER LISTS</p>

      <div className="flex gap-2 mb-2">
        <button
          onClick={handleLoadFromPortfolio}
          disabled={loadingPortfolio}
          className={`w-full text-[9px] px-2 py-1.5 border border-purple-700 rounded-lg text-purple-400 hover:border-purple-500 hover:text-purple-300 transition-colors font-medium flex items-center justify-center gap-1 disabled:opacity-40`}>
          {loadingPortfolio ? '⟳ Loading...' : '📊 Load from Portfolio'}
        </button>
      </div>
      {portfolioStatus && <p className={`text-[9px] ${portfolioStatus.startsWith('Error') ? 'text-red-400' : 'text-emerald-400'} mb-2`}>{portfolioStatus}</p>}
      <div className="flex gap-2">
        <button onClick={() => onLoadAll([])} className={`text-[9px] px-2 py-1.5 border border-red-800 rounded-lg text-red-500 hover:border-red-500 hover:text-red-400 transition-colors font-medium flex items-center justify-center gap-1 shrink-0`}>✕ Clear</button>
        <div className="relative flex-1">
          <button onClick={() => { setShowSave(!showSave); setShowLoad(false); setSaveError(''); }} className={`w-full text-[9px] px-2 py-1.5 border ${th.inputBorder} rounded-lg ${th.textMuted} ac-hover-border ac-hover-text transition-colors font-medium flex items-center justify-center gap-1`}>💾 Save List</button>
          {showSave && (
            <div className={`absolute top-8 left-0 z-40 ${th.sidebar} border ${th.border} rounded-lg p-2 w-56 shadow-xl`}>
              <p className={`text-[9px] ${th.textFaint} mb-1.5`}>Saves the current watchlist as one session</p>
              <div className="flex gap-1 mb-1">
                <input type="text" value={saveName} onChange={e => { setSaveName(e.target.value); setSaveError(''); }} placeholder="Session name..." onKeyDown={e => e.key === 'Enter' && handleSave()}
                  className={`flex-1 ${th.input} border ${th.inputBorder} rounded px-2 py-1 text-[10px] ${th.text} focus:outline-none ac-focus placeholder-slate-500`} />
                <button onClick={() => handleSave()} className="text-[9px] px-2 py-1 ac-btn-solid text-white rounded font-medium transition-colors">Save</button>
              </div>
              {saveError && (<div className="flex gap-1 items-center mt-1"><span className="text-[9px] text-yellow-400">{saveError}</span>{saveError.includes('exists') && <button onClick={() => handleSave(true)} className="text-[9px] px-1.5 py-0.5 bg-yellow-600 hover:bg-yellow-500 text-white rounded font-medium">Replace</button>}</div>)}
            </div>
          )}
        </div>
        <div className="flex-1">
          <button onClick={() => { setShowLoad(!showLoad); setShowSave(false); if (!showLoad) refreshWatchlists(); }} className={`w-full text-[9px] px-2 py-1.5 border ${th.inputBorder} rounded-lg ${th.textMuted} ac-hover-border ac-hover-text transition-colors font-medium flex items-center justify-center gap-1`}>▼ Load List</button>
        </div>
      </div>
      {showLoad && (
        <div data-testid="saved-list-menu" className={`mt-2 w-full ${th.sidebar} border ${th.border} rounded-lg overflow-hidden shadow-xl`}>
          {sessionNames.length === 0 ? <p className={`text-[9px] ${th.textFaint} px-3 py-2`}>No saved sessions yet</p>
            : sessionNames.map(name => (
              <div key={name} className={`flex items-center justify-between px-3 py-2 hover:ac-bg-10 group cursor-pointer`}>
                <button onClick={() => handleLoadSelect(name)} className={`text-[10px] ${th.textMuted} hover:${th.text} text-left flex-1 font-medium`}>{name}</button>
                <button onClick={() => handleDelete(name)} className="text-[9px] text-slate-500 hover:text-red-500 ml-2 opacity-0 group-hover:opacity-100 transition-opacity">✕</button>
              </div>
            ))}
        </div>
      )}
    </div>
  );
}

// ── Strategy Box ──────────────────────────────────────────────────────────
// TE-0007: no longer used by the Screener page (the separate CSP/PMCC
// ticker cards it powered were replaced by the unified Opportunity
// Universe card, which reuses WatchlistBox instead). Left defined,
// unexported and dead, rather than deleted outright -- it's a nontrivial,
// working, self-contained component (OCR + named save/load over a plain
// string ticker list) that's cheap to keep for now in case a future
// strategy-specific settings panel wants the same free-form-list pattern;
// deleting it is a trivial follow-up if it's confirmed unneeded.
function StrategyBox({ label, badge, badgeColor, borderFocus, value, onChange, strategy, disabled, onLoadPrompt, th }: {
  label: string;
  badge: string;
  badgeColor: string;
  borderFocus: string;
  value: string;
  onChange: (v: string) => void;
  strategy: 'BPS' | 'BCS' | 'IC' | 'broken';
  disabled?: boolean;
  onLoadPrompt: (state: Omit<LoadPromptState, 'show'>) => void;
  th: typeof THEMES[Theme]
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const pendingTickersRef = useRef<string[]>([]);
  const [scanning, setScanning] = useState(false);
  const [savedFilters, setSavedFilters] = useState<SavedFilters>({});
  const [showSaveInput, setShowSaveInput] = useState(false);
  const [saveName, setSaveName] = useState('');
  const [saveError, setSaveError] = useState('');
  const [showLoad, setShowLoad] = useState(false);
  const [loadingFilters, setLoadingFilters] = useState(false);
  const parseTickers = normalizeTickerInput;
  const refreshFilters = useCallback(async () => { setLoadingFilters(true); const f = await loadFilters(strategy) as SavedFilters; setSavedFilters(f); setLoadingFilters(false); }, [strategy]);
  useEffect(() => { refreshFilters(); }, [refreshFilters]);

  const handleImgClick = () => {
    if (fileRef.current) fileRef.current.value = '';
    fileRef.current?.click();
  };

  const handleOCR = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]; if (!file) return; setScanning(true);
    try {
      const tickers = await extractTickersFromImage(file);
      if (tickers.length > 0) {
        const hasExisting = parseTickers(value).length > 0;
        if (hasExisting) {
          pendingTickersRef.current = tickers;
          onLoadPrompt({
            name: `${tickers.length} ticker${tickers.length !== 1 ? 's' : ''} from image`,
            type: 'strategy',
            onLoad: (doMerge: boolean) => {
              if (doMerge) onChange(mergeTickers(value, pendingTickersRef.current));
              else onChange(tickersToString(pendingTickersRef.current));
            },
          });
        } else {
          onChange(tickersToString(tickers));
        }
      } else {
        onChange('⚠ No tickers found in image');
        setTimeout(() => onChange(''), 2500);
      }
    } catch (err: any) {
      console.error(err);
      onChange(`⚠ OCR error: ${err?.message ?? 'unknown'}`);
      setTimeout(() => onChange(''), 3500);
    }
    setScanning(false);
  };

  const handleSave = async (replace = false) => {
    if (!saveName.trim()) { setSaveError('Enter a name'); return; }
    const tickers = parseTickers(value); if (tickers.length === 0) { setSaveError('No tickers to save'); return; }
    const result = await saveFilter(strategy, saveName.trim(), { tickers }, replace);
    if (result.conflict) { setSaveError(`"${saveName}" exists — replace?`); return; }
    await refreshFilters(); setShowSaveInput(false); setSaveName(''); setSaveError('');
  };
  const handleLoadSelect = (name: string) => {
    const tickers = savedFilters[name] ?? []; setShowLoad(false);
    if (!hasValue) { onChange(tickersToString(tickers)); return; }
    onLoadPrompt({ name, type: 'strategy', onLoad: (doMerge: boolean) => { if (doMerge) onChange(mergeTickers(value, tickers)); else onChange(tickersToString(tickers)); } });
  };
  const handleDelete = async (name: string) => { await deleteFilter(strategy, name); await refreshFilters(); };
  const filterNames = Object.keys(savedFilters);
  const hasValue = parseTickers(value).length > 0;

  return (
    <div>
      <div className="flex items-center justify-between mb-1">
        <div className="flex items-center gap-1.5">
          <span className={`text-[9px] px-1.5 py-0.5 border rounded-md tracking-wider font-bold ${badgeColor}`}>{badge}</span>
          <span className={`text-[10px] ${th.textMuted} font-medium tracking-wider`}>{label}</span>
        </div>
        <div className="flex items-center gap-1">
          <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={handleOCR} />
          <button onClick={handleImgClick} disabled={disabled || scanning} className={`text-[9px] px-1.5 py-0.5 border ${th.inputBorder} rounded ${th.textMuted} ac-hover-border ac-hover-text transition-colors disabled:opacity-40`}>{scanning ? '⟳' : '↑ img'}</button>
          <div className="relative">
            <button onClick={() => { setShowSaveInput(!showSaveInput); setShowLoad(false); setSaveError(''); }} disabled={disabled || !hasValue} className={`text-[9px] px-1.5 py-0.5 border ${th.inputBorder} rounded ${th.textMuted} ac-hover-border ac-hover-text transition-colors disabled:opacity-40`}>💾</button>
            {showSaveInput && (
              <div className={`absolute top-6 right-0 z-40 ${th.sidebar} border ${th.border} rounded-lg p-2 w-44 shadow-xl`}>
                <div className="flex gap-1 mb-1">
                  <input type="text" value={saveName} onChange={e => { setSaveName(e.target.value); setSaveError(''); }} placeholder="Filter name..." onKeyDown={e => e.key === 'Enter' && handleSave()}
                    className={`flex-1 ${th.input} border ${th.inputBorder} rounded px-2 py-1 text-[10px] ${th.text} focus:outline-none ac-focus placeholder-slate-500`} />
                  <button onClick={() => handleSave()} className="text-[9px] px-1.5 py-1 ac-btn-solid text-white rounded font-medium">Save</button>
                </div>
                {saveError && (<div className="flex gap-1 items-center"><span className="text-[9px] text-yellow-400">{saveError}</span>{saveError.includes('exists') && <button onClick={() => handleSave(true)} className="text-[9px] px-1 py-0.5 bg-yellow-600 text-white rounded">Replace</button>}</div>)}
              </div>
            )}
          </div>
          <div className="relative">
            <button onClick={() => { setShowLoad(!showLoad); setShowSaveInput(false); if (!showLoad) refreshFilters(); }} disabled={disabled} className={`text-[9px] px-1.5 py-0.5 border ${th.inputBorder} rounded ${th.textMuted} ac-hover-border ac-hover-text transition-colors disabled:opacity-40`}>▼</button>
            {showLoad && (
              <div className={`absolute top-6 right-0 z-40 ${th.sidebar} border ${th.border} rounded-lg overflow-hidden w-44 shadow-xl`}>
                {loadingFilters ? <p className={`text-[9px] ${th.textFaint} px-3 py-2`}>Loading...</p>
                  : filterNames.length === 0 ? <p className={`text-[9px] ${th.textFaint} px-3 py-2`}>No saved filters yet</p>
                  : filterNames.map(name => (
                    <div key={name} className={`flex items-center justify-between px-3 py-2 hover:ac-bg-10 group cursor-pointer`}>
                      <button onClick={() => handleLoadSelect(name)} className={`text-[10px] ${th.textMuted} text-left flex-1 font-medium`}>{name}</button>
                      <button onClick={() => handleDelete(name)} className="text-[9px] text-slate-500 hover:text-red-500 ml-2 opacity-0 group-hover:opacity-100 transition-opacity">✕</button>
                    </div>
                  ))}
              </div>
            )}
          </div>
        </div>
      </div>
      <textarea
        value={value}
        onChange={e => onChange(e.target.value)}
        disabled={disabled}
        placeholder={`${label} tickers...`}
        className={`w-full ${th.input} border ${th.inputBorder} rounded-lg p-2 text-xs ${th.text} h-14 resize-none focus:outline-none ${borderFocus} placeholder-slate-500 leading-relaxed disabled:opacity-40`}
      />
    </div>
  );
}

// ── Unified watchlist persistence (live list) ──────────────────────────────
// Talks to the authenticated /api/watchlist route (per-user, Redis-backed).
// Falls back to localStorage only as a read-through cache for snappy reloads;
// the server is the source of truth.
const LS_WATCHLIST = 'hunter-watchlist';

async function loadWatchlist(): Promise<WatchlistTicker[]> {
  let stored: WatchlistTicker[] = [];
  try {
    const res = await fetch('/api/watchlist');
    if (!res.ok) throw new Error(`Failed to load watchlist: ${res.status}`);
    const data = await res.json();
    stored = data?.tickers ?? [];
  } catch {
    try {
      const cached = localStorage.getItem(LS_WATCHLIST);
      if (cached) stored = JSON.parse(cached);
    } catch {}
  }
  if (stored.length === 0) return [];

  // Classification is never trusted from storage — always re-derived live
  // from TastyTrade on load, so a stale/wrong saved value can never persist
  // as the displayed truth. Symbol and active state are the only things
  // that actually need to survive a reload.
  try {
    const token = await getAccessToken();
    const classified = await Promise.all(
      stored.map(async t => ({
        symbol: t.symbol,
        active: t.active,
        classification: await classifyUnderlying(t.symbol, token).catch(() => 'stock' as const),
      }))
    );
    try { localStorage.setItem(LS_WATCHLIST, JSON.stringify(classified)); } catch {}
    return classified;
  } catch {
    // No token / offline — show stored data as-is rather than nothing,
    // but it will be re-verified the moment a token is available again.
    return stored;
  }
}

async function persistWatchlist(tickers: WatchlistTicker[]): Promise<boolean> {
  try { localStorage.setItem(LS_WATCHLIST, JSON.stringify(tickers)); } catch {}
  try {
    const res = await fetch('/api/watchlist', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tickers }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

// ── Saved watchlist presets (named, reuses existing /api/filters route) ──
// Stored under strategy key 'watchlist'. Same save/load/delete mechanics as
// the existing BPS/BCS/IC saved filters, just with the richer object shape.
async function loadWatchlists(): Promise<SavedWatchlists> {
  return (await loadFilters('watchlist')) as SavedWatchlists;
}

async function saveWatchlistPreset(
  name: string,
  tickers: WatchlistTicker[],
  replace = false
): Promise<{ success?: boolean; conflict?: boolean; message?: string }> {
  return saveFilter('watchlist', name, { tickers }, replace);
}

async function deleteWatchlistPreset(name: string): Promise<void> {
  return deleteFilter('watchlist', name);
}

// ── Merge helper (array-native replacement for mergeTickers/tickersToString) ──
// New symbols are classified automatically and added active. TE-0007: this
// used to default new tickers to inactive (opt-in via a second click)
// before the Opportunity Universe existed. Now that this same list IS the
// canonical universe every strategy button reads ("enter the companies
// you are willing to evaluate, then choose a strategy"), a ticker you just
// typed in needs to be immediately part of that universe -- requiring a
// separate activation click for something you just explicitly added would
// contradict the ticket's stated UX intent. The `active` checkbox remains
// available afterward to opt a ticker back out without removing it.
async function mergeTickerLists(existing: WatchlistTicker[], newSymbols: string[], token: string): Promise<WatchlistTicker[]> {
  const existingSymbols = new Set(existing.map(t => t.symbol));
  const symbolsToAdd = normalizeTickerInput(newSymbols.join(',')).filter(s => !existingSymbols.has(s));
  const classifications = await Promise.all(
    symbolsToAdd.map(symbol => classifyUnderlying(symbol, token).catch(() => 'stock' as const))
  );
  const toAdd: WatchlistTicker[] = symbolsToAdd.map((symbol, i) => ({
    symbol,
    classification: classifications[i],
    active: true,
  }));
  return [...existing, ...toAdd];
}

// ── WatchlistBox component ────────────────────────────────────────────────
// Replaces the three StrategyBox instances (BPS/BCS/IC). One flat list,
// grouped visually by Index/ETF/Stock classification, with a per-ticker
// active checkbox driving scan inclusion. No strategy routing here —
// strategy selection happens at scan time via trend detection (smart-skip).

function WatchlistBox({
  tickers,
  onChange,
  disabled,
  onLoadPrompt,
  sessionsPanel,
  th,
}: {
  tickers: WatchlistTicker[];
  onChange: (tickers: WatchlistTicker[]) => void;
  disabled?: boolean;
  onLoadPrompt: (state: Omit<LoadPromptState, 'show'>) => void;
  sessionsPanel?: React.ReactNode;
  th: typeof THEMES[Theme];
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const pendingSymbolsRef = useRef<string[]>([]);
  const [scanning, setScanning] = useState(false);
  const [ocrProgress, setOcrProgress] = useState<{ phase: OcrPhase; done: number; total: number } | null>(null);
  const [ocrNotice, setOcrNotice] = useState<OcrStatus | null>(null);
  const [inputValue, setInputValue] = useState('');
  const [savedWatchlists, setSavedWatchlists] = useState<SavedWatchlists>({});
  const [showSaveInput, setShowSaveInput] = useState(false);
  const [saveName, setSaveName] = useState('');
  const [saveError, setSaveError] = useState('');
  const [showLoad, setShowLoad] = useState(false);
  const [loadingPresets, setLoadingPresets] = useState(false);

  const refreshPresets = useCallback(async () => {
    setLoadingPresets(true);
    const presets = await loadWatchlists();
    setSavedWatchlists(presets);
    setLoadingPresets(false);
  }, []);
  useEffect(() => { refreshPresets(); }, [refreshPresets]);

  const handleAdd = async () => {
    if (!inputValue.trim()) return;
    const symbols = normalizeTickerInput(inputValue);
    if (symbols.length === 0) return;
    const token = await getAccessToken();
    onChange(await mergeTickerLists(tickers, symbols, token));
    setInputValue('');
  };

  // One-time fix for tickers whose classification was saved before the live
  // TastyTrade lookup existed (or saved while it was wrong). Re-runs the real
  // lookup for every ticker currently in the list and overwrites stored values.
  const [reclassifying, setReclassifying] = useState(false);
  const handleReclassifyAll = async () => {
    if (tickers.length === 0) return;
    setReclassifying(true);
    try {
      const token = await getAccessToken();
      const updated = await Promise.all(
        tickers.map(async t => ({
          ...t,
          classification: await classifyUnderlying(t.symbol, token).catch(() => t.classification),
        }))
      );
      onChange(updated);
    } finally {
      setReclassifying(false);
    }
  };

  const handleToggleActive = (symbol: string) => {
    onChange(tickers.map(t => t.symbol === symbol ? { ...t, active: !t.active } : t));
  };

  const handleRemove = (symbol: string) => {
    onChange(tickers.filter(t => t.symbol !== symbol));
  };

// Bulk select/deselect for a classification group (Indexes, ETFs, or Equities).
// Only flips `active` for tickers in the targeted group — other groups are untouched.
  const setGroupActive = (group: 'index' | 'etf' | 'stock', active: boolean) => {
    onChange(tickers.map(t => t.classification === group ? { ...t, active } : t));
  };
  const handleImgClick = () => {
    if (fileRef.current) fileRef.current.value = '';
    fileRef.current?.click();
  };

  const handleOCR = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []); if (files.length === 0) return;
    setScanning(true); setOcrNotice(null);
    setOcrProgress({ phase: 'reading', done: 0, total: Math.min(files.length, MAX_OCR_IMAGES) });
    try {
      const batch = await extractTickerCandidatesFromImages(files, extractTickerCandidatesFromImage, {
        onProgress: (done, total) => setOcrProgress({ phase: 'reading', done, total }),
      });
      const symbols = await validateTickersWithMarketData(batch.candidates,
        (done, total) => setOcrProgress({ phase: 'verifying', done, total }));
      setOcrNotice(describeOcrBatch(batch, symbols.length));
      if (symbols.length > 0) {
        const token = await getAccessToken();
        if (tickers.length > 0) {
          pendingSymbolsRef.current = symbols;
          onLoadPrompt({
            name: `${symbols.length} ticker${symbols.length !== 1 ? 's' : ''} from image`,
            type: 'strategy',
            onLoad: async (doMerge: boolean) => {
              if (doMerge) onChange(await mergeTickerLists(tickers, pendingSymbolsRef.current, token));
              else onChange(await mergeTickerLists([], pendingSymbolsRef.current, token));
            },
          });
        } else {
          onChange(await mergeTickerLists([], symbols, token));
        }
      }
    } catch (err: any) {
      console.error('OCR error:', err?.message ?? err);
      setOcrNotice({ tone: 'error', text: `⚠ OCR error: ${err?.message ?? 'unknown'}` });
    }
    setScanning(false); setOcrProgress(null);
  };

  const handleSave = async (replace = false) => {
    if (!saveName.trim()) { setSaveError('Enter a name'); return; }
    if (tickers.length === 0) { setSaveError('No tickers to save'); return; }
    const result = await saveWatchlistPreset(saveName.trim(), tickers, replace);
    if (result.conflict) { setSaveError(`"${saveName}" exists — replace?`); return; }
    await refreshPresets(); setShowSaveInput(false); setSaveName(''); setSaveError('');
  };

  const handleLoadSelect = (name: string) => {
    const preset = savedWatchlists[name] ?? []; setShowLoad(false);
    if (tickers.length === 0) { onChange(preset); return; }
    onLoadPrompt({
      name,
      type: 'strategy',
      onLoad: async (doMerge: boolean) => {
        if (doMerge) {
          const token = await getAccessToken();
          onChange(await mergeTickerLists(tickers, preset.map(t => t.symbol), token));
        } else onChange(preset);
      },
    });
  };

  const handleDeletePreset = async (name: string) => { await deleteWatchlistPreset(name); await refreshPresets(); };
  const presetNames = Object.keys(savedWatchlists);

  const indexesOnly = tickers.filter(t => t.classification === 'index');
  const etfsOnly = tickers.filter(t => t.classification === 'etf');
  const equities = tickers.filter(t => t.classification === 'stock');
  const pending = tickers.filter(t => t.classification === 'pending');
  // Genuinely not a valid TastyTrade instrument (e.g. a foreign-exchange
  // ticker) -- flagged in red rather than silently guessed as an index.
  const unsupported = tickers.filter(t => t.classification === 'unsupported');

  const TickerChip = ({ t }: { t: WatchlistTicker }) => (
    <div
      className={`flex items-center gap-1.5 px-2 py-1 border rounded-md ${
        t.classification === 'unsupported' ? 'border-red-600' : th.inputBorder
      }`}
      title={t.classification === 'unsupported' ? 'Not a valid TastyTrade instrument -- can\'t be scanned' : undefined}
    >
      <input
        type="checkbox"
        checked={t.active}
        onChange={() => handleToggleActive(t.symbol)}
        disabled={disabled || t.classification === 'pending'}
        className="cursor-pointer shrink-0"
      />
      <span className={`text-[11px] font-medium flex-1 ${
        t.classification === 'unsupported' ? 'text-red-500' : t.active ? th.text : th.textMuted
      }`}>
        {t.symbol}{t.classification === 'pending' && <span className={`ml-1 ${th.textFaint}`}>⟳</span>}
      </span>
      <button
        onClick={() => handleRemove(t.symbol)}
        disabled={disabled}
        className="text-[10px] text-slate-500 hover:text-red-500 transition-colors shrink-0"
      >✕</button>
    </div>
  );

  const GroupHeader = ({
    label,
    count,
    group,
  }: {
    label: string;
    count: number;
    group: 'index' | 'etf' | 'stock';
    }) => (
      <div className="flex items-center justify-between mb-1">
      <p className={`text-[9px] ${th.textFaint} uppercase tracking-widest`}>{label} ({count})</p>
      <div className="flex items-center gap-1.5">
        <button
          onClick={() => setGroupActive(group, true)}
          disabled={disabled}
          className={`text-[9px] ${th.textMuted} ac-hover-text transition-colors disabled:opacity-40`}
        >Select All</button>
        <span className={`text-[9px] ${th.textFaint}`}>|</span>
        <button
          onClick={() => setGroupActive(group, false)}
          disabled={disabled}
          className={`text-[9px] ${th.textMuted} ac-hover-text transition-colors disabled:opacity-40`}
        >Deselect All</button>
      </div>
    </div>
  );

  return (
    <div>
      <div className="mb-2 flex items-center justify-between">
        <span className={`text-[10px] ${th.textMuted} font-medium tracking-wider`}>WATCHLIST</span>
        <button onClick={handleReclassifyAll} disabled={disabled || reclassifying || tickers.length === 0}
          title="Re-check Index/ETF/Stock type for every ticker against TastyTrade — fixes stale classifications"
          className={`text-[9px] ${th.textFaint} ac-hover-text transition-colors disabled:opacity-40`}>
          {reclassifying ? '⟳ Reclassifying...' : '↻ Reclassify All'}
        </button>
      </div>
      
      <div className={`border ${th.border} rounded-lg p-2 mb-2`}>
        <p className={`text-[9px] ${th.textMuted} tracking-widest font-medium mb-2`}>IMPORT TICKER LIST FROM IMAGE OR ADD MANUALLY</p>
        <div className="flex items-center gap-1">
          <input ref={fileRef} type="file" accept="image/*" multiple className="hidden" onChange={handleOCR} />
          <button onClick={handleImgClick} disabled={disabled || scanning} title={`Upload up to ${MAX_OCR_IMAGES} screenshots at once`} className={`text-[9px] px-1.5 py-0.5 border ${th.inputBorder} rounded ${th.textMuted} ac-hover-border ac-hover-text transition-colors disabled:opacity-40`}>{scanning ? '⟳ img' : '↑ img'}</button>
          <div className="relative">
            <button onClick={() => { setShowSaveInput(!showSaveInput); setShowLoad(false); setSaveError(''); }} disabled={disabled || tickers.length === 0} className={`text-[9px] px-1.5 py-0.5 border ${th.inputBorder} rounded ${th.textMuted} ac-hover-border ac-hover-text transition-colors disabled:opacity-40`}>💾</button>
            {showSaveInput && (
              <div className={`absolute top-6 right-0 z-40 ${th.sidebar} border ${th.border} rounded-lg p-2 w-44 shadow-xl`}>
                <div className="flex gap-1 mb-1">
                  <input type="text" value={saveName} onChange={e => { setSaveName(e.target.value); setSaveError(''); }} placeholder="Watchlist name..." onKeyDown={e => e.key === 'Enter' && handleSave()}
                    className={`flex-1 ${th.input} border ${th.inputBorder} rounded px-2 py-1 text-[10px] ${th.text} focus:outline-none ac-focus placeholder-slate-500`} />
                  <button onClick={() => handleSave()} className="text-[9px] px-1.5 py-1 ac-btn-solid text-white rounded font-medium">Save</button>
                </div>
                {saveError && (<div className="flex gap-1 items-center"><span className="text-[9px] text-yellow-400">{saveError}</span>{saveError.includes('exists') && <button onClick={() => handleSave(true)} className="text-[9px] px-1 py-0.5 bg-yellow-600 text-white rounded">Replace</button>}</div>)}
              </div>
            )}
          </div>
          <div>
            <button onClick={() => { setShowLoad(!showLoad); setShowSaveInput(false); if (!showLoad) refreshPresets(); }} disabled={disabled} className={`text-[9px] px-1.5 py-0.5 border ${th.inputBorder} rounded ${th.textMuted} ac-hover-border ac-hover-text transition-colors disabled:opacity-40`}>▼</button>
          </div>
        </div>
        {scanning && ocrProgress && (
          <div className="mt-1.5 flex items-center gap-2" role="status" aria-live="polite">
            <p className={`text-[10px] ${th.textMuted} whitespace-nowrap`}>{describeOcrProgress(ocrProgress.phase, ocrProgress.done, ocrProgress.total)}</p>
            {/* Inline colors: the screener's accent <style> block doesn't define .ac-bg / .ac-bg-20. */}
            <div className="flex-1 min-w-[60px] h-1.5 rounded-full overflow-hidden" style={{ backgroundColor: 'rgba(var(--accent-r, 59), var(--accent-g, 130), var(--accent-b, 246), 0.2)' }}>
              <div className="h-full rounded-full transition-[width] duration-300" style={{ width: `${progressPercent(ocrProgress.done, ocrProgress.total)}%`, backgroundColor: 'var(--accent, #3b82f6)' }} />
            </div>
            <span className={`text-[10px] ${th.textFaint} tabular-nums w-8 text-right`}>{progressPercent(ocrProgress.done, ocrProgress.total)}%</span>
          </div>
        )}
        {!scanning && ocrNotice && (
          <div className="mt-1.5 flex items-start justify-between gap-2" role="status">
            <p className={`text-[10px] ${ocrNotice.tone === 'ok' ? 'text-emerald-500' : ocrNotice.tone === 'error' ? 'text-red-500' : 'text-amber-500'}`}>{ocrNotice.text}</p>
            <button onClick={() => setOcrNotice(null)} className="text-[9px] text-slate-500 hover:text-red-500 shrink-0">✕</button>
          </div>
        )}
        {showLoad && (
          <div data-testid="watchlist-preset-menu" className={`mt-2 w-full ${th.sidebar} border ${th.border} rounded-lg overflow-hidden shadow-xl`}>
            {loadingPresets ? <p className={`text-[9px] ${th.textFaint} px-3 py-2`}>Loading...</p>
              : presetNames.length === 0 ? <p className={`text-[9px] ${th.textFaint} px-3 py-2`}>No saved watchlists yet</p>
              : presetNames.map(name => (
                <div key={name} className={`flex items-center justify-between px-3 py-2 hover:ac-bg-10 group cursor-pointer`}>
                  <button onClick={() => handleLoadSelect(name)} className={`text-[10px] ${th.textMuted} text-left flex-1 font-medium`}>{name}</button>
                  <button onClick={() => handleDeletePreset(name)} className="text-[9px] text-slate-500 hover:text-red-500 ml-2 opacity-0 group-hover:opacity-100 transition-opacity">✕</button>
                </div>
              ))}
          </div>
        )}
      </div>

      <div className="flex gap-1 mb-2">
        <input
          type="text"
          value={inputValue}
          onChange={e => setInputValue(e.target.value)}
          onKeyDown={e => e.key === 'Enter' && handleAdd()}
          disabled={disabled}
          placeholder="Add tickers (comma-separated)..."
          className={`flex-1 ${th.input} border ${th.inputBorder} rounded-lg px-2 py-1.5 text-xs ${th.text} focus:outline-none ac-focus placeholder-slate-500 disabled:opacity-40`}
        />
        <button onClick={handleAdd} disabled={disabled || !inputValue.trim()} className="text-[10px] px-3 py-1.5 ac-btn-solid text-white rounded-lg font-medium disabled:opacity-40">Add</button>
      </div>

      {sessionsPanel && (
        <div className="mb-2">
          {sessionsPanel}
        </div>
      )}

      {tickers.length === 0 ? (
        <p className={`text-[10px] ${th.textFaint} py-3 text-center`}>No tickers yet. Add some above to get started.</p>
      ) : (
        <div className="space-y-2">
          {pending.length > 0 && (
            <div>
              <p className={`text-[9px] ${th.textFaint} uppercase tracking-widest mb-1`}>Classifying ({pending.length})</p>
              <div className="grid grid-cols-3 gap-1">
                {pending.map(t => <TickerChip key={t.symbol} t={t} />)}
              </div>
            </div>
          )}
          {indexesOnly.length > 0 && (
            <div>
              <GroupHeader label="Indexes" count={indexesOnly.length} group="index" />
              <div className="grid grid-cols-3 gap-1">
                {indexesOnly.map(t => <TickerChip key={t.symbol} t={t} />)}
              </div>
            </div>
          )}
          {etfsOnly.length > 0 && (
            <div>
              <GroupHeader label="ETFs" count={etfsOnly.length} group="etf" />
              <div className="grid grid-cols-3 gap-1">
                {etfsOnly.map(t => <TickerChip key={t.symbol} t={t} />)}
              </div>
            </div>
          )}
          {equities.length > 0 && (
            <div>
              <GroupHeader label="Equities" count={equities.length} group="stock" />
              <div className="grid grid-cols-3 gap-1">
                {equities.map(t => <TickerChip key={t.symbol} t={t} />)}
              </div>
            </div>
          )}
          {unsupported.length > 0 && (
            <div>
              <p className="text-[9px] text-red-500 uppercase tracking-widest mb-1">
                Not Supported ({unsupported.length}) -- not a valid TastyTrade instrument
              </p>
              <div className="grid grid-cols-3 gap-1">
                {unsupported.map(t => <TickerChip key={t.symbol} t={t} />)}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// app/screener/page.tsx

// ── Result Card ────────────────────────────────────────────────────────────

function InfoTooltip({ th, text }: { th: typeof THEMES[Theme]; text: string }) {
  const [open, setOpen] = useState(false);
  return (
    <span className="relative inline-flex items-center" onClick={e => e.stopPropagation()}>
      <button
        onMouseEnter={() => setOpen(true)}
        onMouseLeave={() => setOpen(false)}
        onClick={() => setOpen(v => !v)}
        className={`text-[9px] ${th.textFaint} hover:text-blue-400 ml-0.5 leading-none`}
      >ⓘ</button>
      {open && (
        <div className={`absolute bottom-full left-0 mb-1 z-50 ${th.sidebar} border ${th.border} rounded-lg p-2 shadow-xl`}
          style={{ width: '220px' }}>
          <p className={`text-[10px] ${th.textMuted} leading-relaxed`}>{text}</p>
        </div>
      )}
    </span>
  );
}

function StrikesDisplay({ c, th }: { c: SpreadCandidate; th: typeof THEMES[Theme] }) {
  const widthTag = (w: number) => <span className={`${th.textFaint} mx-0.5`}>{`·${w}·`}</span>;
  if (c.strategy === 'CSP') {
    return (
      <div className="text-xs shrink-0">
        <span className={th.label}>Put </span><span className={`${th.text} font-medium`}>{c.shortStrike}</span>
      </div>
    );
  }
  if (c.strategy === 'CC') {
    return (
      <div className="text-xs shrink-0">
        <span className={th.label}>Call </span><span className={`${th.text} font-medium`}>{c.shortStrike}</span>
      </div>
    );
  }
  if (c.strategy === 'PMCC') {
    return (
      <div className="text-xs shrink-0">
        <span className={th.label}>Long </span>
        <span className={`${th.text} font-medium`}>{c.longStrike}C</span>
        <span className="text-[10px] text-emerald-400 font-sans ml-0.5">
          (Δ{c.longDelta != null ? c.longDelta.toFixed(2) : '—'})
        </span>
        <span className={`${th.textFaint} mx-1`}>→</span>
        <span className={th.label}>Short </span>
        <span className={`${th.text} font-medium`}>{c.shortStrike}C</span>
        <span className="text-[10px] text-amber-400 font-sans ml-0.5">
          (Δ{c.shortDelta != null ? c.shortDelta.toFixed(2) : '—'})
        </span>
      </div>
    );
  }
  if (c.strategy === 'IC' && c.shortCallStrike != null && c.longCallStrike != null) {
    return (
      <div className="text-xs shrink-0">
        <span className={th.label}>Strikes </span>
        <span className={`${th.text} font-medium`}>{c.shortStrike}/{c.longStrike}</span>
        {widthTag(c.spreadWidth)}
        <br />
        <span className={`${th.text} font-medium`}>{c.shortCallStrike}/{c.longCallStrike}</span>
        {widthTag(c.callWidth ?? c.spreadWidth)}
      </div>
    );
  }
  return <div className="text-xs shrink-0"><span className={th.label}>Strikes </span><span className={`${th.text} font-medium`}>{c.shortStrike}/{c.longStrike}</span>{widthTag(c.spreadWidth)}</div>;
}


// ── Order Placement ────────────────────────────────────────────────────────
async function getAccountNumber(): Promise<string> {
  const token = await getAccessToken();
  return requireActiveBrokerAccount(token, ttFetch, { forceValidation: true });
}

// CSP-UNITS-0001: TastyTrade nests the real reason under error.errors[]; the top-level message alone
// ("One or more preflight checks failed") hid it. Show both.
function brokerErrorText(data: any, fallback: string): string {
  const parts: string[] = [];
  const top = data?.error?.message;
  if (top) parts.push(String(top));
  const details = Array.isArray(data?.error?.errors) ? data.error.errors : Array.isArray(data?.errors) ? data.errors : [];
  for (const d of details) {
    const m = d?.message ?? d?.code;
    if (m && !parts.includes(String(m))) parts.push(String(m));
  }
  return parts.length ? parts.join(' — ') : fallback;
}

// CSP-ORDERS-0001 -- single-leg CSP order placement, a dedicated modal per
// Quinn's call (matching the existing PMCC precedent of its own
// PmccTradeModal, rather than a 12th branch in the already-dense generic
// TradeModal, whose max-loss formula and leg-builder assume a multi-leg
// spread and would be wrong for a CSP). Diane's mock (2026-09-22): reuses
// TradeModal's confirm -> dry run -> placing -> done/error flow, quantity
// stepper, entry-limit field and GTC%/stop-multiple controls unchanged;
// differs only in the strike line (reused from the CSP result card), "Cash
// Required" as the headline risk figure instead of "Max Loss", the card's
// own assignment-warning sentence carried verbatim, and a freshly re-fetched
// collateral figure shown immediately before the Place button.
function CspTradeModal({ result, th, onClose, qualification, onPlaced }: {
  result: ScreenResult; th: typeof THEMES[Theme]; onClose: () => void;
  /** TRADE-LOOKUP-0001: called once when the order has been submitted, so a caller that opened this from Trade Lookup can close the lookup too. */
  onPlaced?: () => void;
  /** QUAL-STATES-0001 phase 3: the scan's verdict on this CSP; anything but Qualified must be acknowledged. */
  qualification?: { derivation: QualificationDerivation; checks: Record<string, CheckResult> } | null;
}) {
  const c = result.bestCandidate!;
  const [qualAcknowledged, setQualAcknowledged] = useState(false);
  const qualGateBlocking = qualificationGateBlocking(qualification?.derivation, qualAcknowledged);
  const [entryNoteWarning, setEntryNoteWarning] = useState('');
  const [quantity, setQuantity] = useState(1);
  const [phase, setPhase] = useState<'confirm' | 'dryrun' | 'placing' | 'done' | 'error'>('confirm');
  const [dryRunResult, setDryRunResult] = useState<any>(null);
  const [error, setError] = useState('');
  const [orderId, setOrderId] = useState<string>('');
  const [quoteValidation, setQuoteValidation] = useState<{ at: number; executableCredit: number } | null>(null);
  const [validationNow, setValidationNow] = useState(Date.now());
  const [freshCapital, setFreshCapital] = useState<{ label: string; ok: boolean } | null>(null);
  // ASSIGN-CASH-0001: total assignment obligation against usable cash. The panel reports its evaluation here so the Place
  // button can wait on it; until the first evaluation arrives the order is treated as unverified.
  const [assignmentCash, setAssignmentCash] = useState<{ result: AssignmentCashResult; settings: AssignmentCashSettings } | null>(null);
  const [assignmentAck, setAssignmentAck] = useState(false);
  const [assignmentBorrowOk, setAssignmentBorrowOk] = useState(false);
  const onAssignmentEvaluation = useCallback((result: AssignmentCashResult, settings: AssignmentCashSettings) => setAssignmentCash({ result, settings }), []);
  const proposedAssignment = useMemo<ProposedOrder>(() => ({ opens: [{ strike: c.shortStrike, contracts: quantity }], closes: [] }), [c.shortStrike, quantity]);
  const assignmentGate = assignmentCash ? guardAssignmentCash(assignmentCash.result, { acknowledged: assignmentAck, borrowingConfirmed: assignmentBorrowOk }) : null;
  const assignmentGateBlocking = !assignmentGate || !assignmentGate.allowed;
  // ENTRY-WALK-0001: opt-in per order, off by default.
  const [walkOn, setWalkOn] = useState(false);
  const walk = useEntryWalk();
  useEffect(() => { if (phase === 'done') onPlaced?.(); }, [phase]); // eslint-disable-line react-hooks/exhaustive-deps
  // ORDER-TICK-0001: the option root's tick table, so the profit target and stop are sent at prices the exchange accepts
  // (a 2x stop on a $2.48 credit is $4.96, and prices at or above $3.00 sit on a $0.05 tick).
  const [chainTickTable, setChainTickTable] = useState<TickTable | null>(null);
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const token = await getAccessToken();
        const table = tickTableFromNestedChain(await ttFetch(`/option-chains/${encodeURIComponent(result.symbol)}/nested`, token), String(c.shortOccSymbol ?? ''));
        if (!cancelled) setChainTickTable(table);
      } catch { if (!cancelled) setChainTickTable(null); }
    })();
    return () => { cancelled = true; };
  }, [result.symbol, c.shortOccSymbol]);
  // TICK-0002: the broker is the source of truth for tick size. A tick it names in a rejection is remembered per option root and
  // becomes a floor under the chain's table (NVDL: chain said $0.01 below $3, broker demanded $0.05). Everything below that
  // used the tick table now uses this effective table.
  const tickRoot = optionRootOf(String(c.shortOccSymbol ?? ''));
  const [learnedTick, setLearnedTick] = useState<number | null>(() => learnedBrokerTick(tickRoot));
  const tickTable = useMemo(() => effectiveTickTable(chainTickTable, tickRoot), [chainTickTable, tickRoot, learnedTick]); // eslint-disable-line react-hooks/exhaustive-deps
  const [tickNote, setTickNote] = useState('');
  /** A rejected LIVE order is never resent automatically; the broker's tick is only remembered, and the trader is told. */
  const liveRejection = (data: any, fallback: string): string => {
    const base = brokerErrorText(data, fallback);
    if (isTokenRejection(null, base)) { invalidateAccessToken(); return `${base} Your session was refreshed; nothing was resent. Review the order and place it again.`; }
    const note = describeLearnedTick(tickRoot, base);
    setLearnedTick(learnedBrokerTick(tickRoot));
    return note ? `${base} ${note}` : base;
  };

  // CSP-UNITS-0001: entryLimit is PER SHARE (what the broker takes); c.credit is total dollars.
  const [entryLimit, setEntryLimit] = useState(cspEntryLimitPerShare(c));
  // TICK-0002: the entry shown is the entry sent, so it is snapped (down) to the tick in force whenever that table changes.
  useEffect(() => { setEntryLimit(v => snapEntryCredit(v, tickTable)); }, [tickTable]);
  const [gtcPct, setGtcPct] = useState(50); // Ian, 2026-09-22: same defaults as spreads -- no CSP-specific default needed.
  const [stopMultiple, setStopMultiple] = useState(2);
  // CSP-STOP-0001: a cash-secured put has NO stop unless the trader opts in (assignment is acceptable, DECIDE-0001).
  const [stopEnabled, setStopEnabled] = useState(false);

  useEffect(() => {
    if (!quoteValidation) return;
    const timer = window.setInterval(() => setValidationNow(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, [quoteValidation]);
  const validationFresh = quoteValidation != null && validationNow - quoteValidation.at <= 15_000;

  const exitCredit = entryLimit;
  const { profitBuyback: gtcBuyback, stopTrigger, stopLimit } = bracketForPrice(exitCredit, gtcPct, stopMultiple, tickTable);

  const legBuild = buildCspOrderLeg(c.shortOccSymbol, quantity, result.underlyingType === 'index');
  const maxLoss = computeCspMaxLoss(c.shortStrike, cspPerShareToContractDollars(entryLimit), quantity);
  const requiredCash = c.shortStrike * 100 * quantity;

  const buildOtocoPayload = () => {
    if (!legBuild.ok) throw new Error(legBuild.reason);
    return buildCspEntryPayload({ entryPerShare: entryLimit, gtcPct, stopMultiple, quantity, leg: legBuild.leg, tickTable, stopEnabled });
  };

  const refreshExecutionQuote = async (expectedCredit?: number) => {
    if (derivePmccMarketSession(new Date()) !== 'open') {
      throw new Error('Market is closed. Live executable quotes cannot be validated. Refresh during regular market hours before placing this order.');
    }
    if (!legBuild.ok) throw new Error(legBuild.reason);
    const token = await getAccessToken();
    const quotes = await getExecutableOptionQuotes([legBuild.leg.symbol], token);
    const quote = quotes[0];
    if (quote?.bid == null || quote.ask == null || quote.bid <= 0 || quote.ask < quote.bid || quote.ageSeconds == null || quote.ageSeconds > 15) {
      throw new Error('Live quote is unavailable, crossed, or older than 15 seconds. This order cannot be placed from stale scan data.');
    }
    const executableCredit = Number(quote.bid.toFixed(2));
    if (expectedCredit != null && Math.abs(executableCredit - expectedCredit) >= 0.01) {
      throw new Error(`Market moved from the last validation ($${expectedCredit.toFixed(2)} to $${executableCredit.toFixed(2)} executable credit). Refresh and validate again.`);
    }
    setQuoteValidation({ at: Date.now(), executableCredit });
    return executableCredit;
  };

  // Diane's mock: a freshly re-fetched collateral figure shown right before
  // Place, distinct from -- and never trusted from -- whatever the screen
  // showed when this modal opened.
  const refreshCapital = async (creditPerContract: number = cspPerShareToContractDollars(entryLimit)): Promise<boolean> => {
    const token = await getAccessToken();
    const capital = await getCspCapitalContext(token);
    const guard = guardCspOrder(capital, { strike: c.shortStrike, creditPerContract, quantity });
    if (!guard.allowed) {
      setFreshCapital({ label: guard.reason, ok: false });
      return false;
    }
    // ASSIGN-CASH-0001: the cumulative check, re-fetched here at submit time and never trusted from the panel's snapshot.
    // Cash, open positions and working orders are loaded again; any source that fails to load blocks the order.
    const assignmentSnapshot = await loadAssignmentCashSnapshot();
    const assignmentSettings = loadAssignmentCashSettings();
    const assignmentResult = evaluateAssignmentCash({
      cashBalance: assignmentSnapshot.cashBalance, reserve: assignmentSettings.reserve,
      positions: assignmentSnapshot.positions, pendingOrders: assignmentSnapshot.pendingOrders,
      proposed: { opens: [{ strike: c.shortStrike, contracts: quantity }], closes: [] },
      marginBackedEnabled: assignmentSettings.marginBackedEnabled,
    });
    const assignmentGuard = guardAssignmentCash(assignmentResult, { acknowledged: assignmentAck, borrowingConfirmed: assignmentBorrowOk });
    if (!assignmentGuard.allowed) {
      setFreshCapital({ label: assignmentGuard.reason, ok: false });
      return false;
    }
    setFreshCapital({ label: `$${guard.requiredCash.toLocaleString()} available and reserved`, ok: true });
    return true;
  };

  const runDryRun = async () => {
    setPhase('dryrun'); setError(''); setTickNote('');
    try {
      await refreshExecutionQuote();
      if (!legBuild.ok) throw new Error(legBuild.reason);
      const dryRunLeg = legBuild.leg;
      const token = await getAccessToken();
      const accountNumber = await getAccountNumber();
      // TICK-0002: a dry run the broker rejects for its tick is retried ONCE at the tick it names (lib/entry-walk/tickHeal).
      // A dry run places nothing, so the retry is safe; a live order is never resent automatically.
      const healed = await postWithTickHeal({
        root: tickRoot, chainTable: chainTickTable, entry: entryLimit,
        build: (entry, table) => buildCspEntryPayload({ entryPerShare: entry, gtcPct, stopMultiple, quantity, leg: dryRunLeg, tickTable: table, stopEnabled }),
        post: async payload => {
          // TOKEN-0001: a token the broker refuses is replaced and this dry run is sent once more (a dry run places nothing).
          const { response } = await sendWithTokenRetry(async tk => {
            const res = await fetch(`https://api.tastytrade.com/accounts/${accountNumber}/complex-orders/dry-run`, {
              method: 'POST', headers: { Authorization: `Bearer ${tk}`, 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
            });
            const data = await res.json();
            const message = res.ok ? '' : brokerErrorText(data, `Dry run failed (${res.status})`);
            return { response: { ok: res.ok, message, data }, tokenRejected: !res.ok && isTokenRejection(res.status, message) };
          }, { getToken: getAccessToken });
          return response;
        },
      });
      setLearnedTick(learnedBrokerTick(tickRoot));
      setEntryLimit(healed.entry);
      if (!healed.ok) {
        const detail = healed.firstMessage ? `${healed.firstMessage} Retried once at the broker's tick: ${healed.message}` : healed.message;
        throw new Error(`${detail} ${describeOrderPrices(healed.payload, healed.table)}`);
      }
      setTickNote(describeHeal(tickRoot, healed.healed) ?? '');
      setDryRunResult((healed.data as any)?.data);
      setPhase('confirm');
    } catch (e: any) {
      setError(e.message); setPhase('error');
    }
  };

  // ENTRY-WALK-0001: first order near the ask, then steps toward the mid (see lib/entry-walk). With "Walk the price" off
  // nothing here runs. The bid-equality "market moved" check does not apply to a walk (it sits above the bid on purpose);
  // each step re-checks a fresh quote against the walk's own floor, and a quote older than 15 seconds still stops it.
  const placeWalkedOrder = async () => {
    setPhase('placing'); setError('');
    try {
      if (qualGateBlocking) throw new Error('Acknowledge the scan warnings before placing this order.');
      if (!quoteValidation || Date.now() - quoteValidation.at > 15_000) throw new Error('Validation has expired. Refresh and validate the current market before placing this order.');
      if (derivePmccMarketSession(new Date()) !== 'open') throw new Error('Market is closed. Live executable quotes cannot be validated. Refresh during regular market hours before placing this order.');
      if (!legBuild.ok) throw new Error(legBuild.reason);
      const walkLegs = [{ symbol: String(legBuild.leg.symbol), action: String(legBuild.leg.action) }];
      const token = await getAccessToken();
      const quote = netQuoteFromLegs(walkLegs, await getExecutableOptionQuotes([walkLegs[0].symbol], token));
      if (!quote || quote.ageSeconds == null || quote.ageSeconds > 15) throw new Error('Live quote is unavailable, crossed, or older than 15 seconds. This order cannot be placed from stale scan data.');
      let fetchedTickTable: TickTable | null = null;
      try { fetchedTickTable = tickTableFromNestedChain(await ttFetch(`/option-chains/${encodeURIComponent(result.symbol)}/nested`, token), walkLegs[0].symbol); } catch { fetchedTickTable = null; }
      const tickTable = effectiveTickTable(fetchedTickTable, tickRoot); // TICK-0002: the chain's table with the broker's learned tick as a floor
      // WALK-WIDTH-0001: the CSP scan qualifies a put up to 15% of its mid-price wide, so the walk accepts the same width.
      const cspMid = (quote.netBid + quote.netAsk) / 2;
      const ladder = buildWalkLadder({ side: 'credit', netBid: quote.netBid, netAsk: quote.netAsk, legSpreads: quote.legSpreads, minCredit: null, tickTable, maxLegSpread: classifyCspLiquidity(quote.legSpreads[0] ?? 0, cspMid).thresholds.poorLimitDollars });
      if (!ladder.ok) throw new Error(`Price walking is off for this order. ${ladder.message} Untick "Walk the price" to place it normally.`);
      const firstPrice = ladder.prices[0];
      const capitalOk = await refreshCapital(cspPerShareToContractDollars(firstPrice));
      if (!capitalOk) throw new Error('Collateral is no longer sufficient for this order. Refresh and try a smaller quantity.');
      const accountNumber = await getAccountNumber();
      const walkLeg = legBuild.leg;
      // CSP-STOP-0001: the walk uses the same builder as the normal and dry-run paths, so it cannot attach a stop on its own.
      const buildPayload = (price: number) => buildCspEntryPayload({ entryPerShare: price, gtcPct, stopMultiple, quantity, leg: walkLeg, tickTable, stopEnabled });
      // Same Trade Log note as the normal path, re-saved for each new order id so the live order always has its verdict.
      const saveNote = async (response: any) => {
        const id = String(response?.data?.['complex-order']?.id ?? response?.data?.order?.id ?? 'submitted');
        setOrderId(id);
        if (!qualification) return;
        try {
          const triggerOrderId = response?.data?.['complex-order']?.['trigger-order']?.id;
          const openingOrderIds = triggerOrderId == null ? [] : [String(triggerOrderId)];
          if (openingOrderIds.length === 0) throw new Error('no opening order id');
          const noteResponse = await fetch('/api/entry-context/notes', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              accountId: accountNumber, brokerOrderId: id, openingOrderIds, submittedAt: new Date().toISOString(),
              strategy: 'CSP', symbol: result.symbol, expiration: c.expiration, strike: c.shortStrike, quantity,
              entryQualification: buildEntryQualification({
                state: qualification.derivation.state,
                failing: qualification.derivation.failing,
                warning: qualification.derivation.warning,
                reasonFor: key => reasonText(key, qualification.checks),
                acknowledged: qualAcknowledged,
                at: new Date().toISOString(),
                scanMode: null,
              }),
            }),
          });
          if (!noteResponse.ok) throw new Error(`entry note save failed (${noteResponse.status})`);
        } catch (noteError) {
          console.warn(noteError);
          setEntryNoteWarning('Order submitted, but the scan verdict could not be saved for the Trade Log.');
        }
      };
      const res = await fetch(`https://api.tastytrade.com/accounts/${accountNumber}/complex-orders`, {
        method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(buildPayload(firstPrice)),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(liveRejection(data, `Order failed (${res.status})`));
      const firstOrderId = data?.data?.['complex-order']?.id;
      if (firstOrderId == null) throw new Error('The broker did not return an order id. Check Pending orders before trying again.');
      await saveNote(data);
      setPhase('done');
      const outcome = await walk.start({
        ladder: ladder.prices,
        firstOrderId: String(firstOrderId),
        config: {
          accountNumber, legs: walkLegs, tickTable, getToken: getAccessToken, fetchQuotes: getExecutableOptionQuotes,
          buildPayload, onSubmitted: saveNote,
        },
      });
      if (outcome.kind === 'filled') {
        recordWalkFill(buildFillRecord({
          symbol: result.symbol, strategy: 'CSP', quantity, fillPrice: outcome.price,
          bid: quote.netBid, mid: (quote.netBid + quote.netAsk) / 2, firstPrice,
        }));
      }
    } catch (e: any) {
      setError(e.message); setPhase('error');
    }
  };

  const placeOrder = async () => {
    if (walkOn) { await placeWalkedOrder(); return; }
    setPhase('placing'); setError('');
    try {
      if (qualGateBlocking) throw new Error('Acknowledge the scan warnings before placing this order.');
      if (!quoteValidation || Date.now() - quoteValidation.at > 15_000) throw new Error('Validation has expired. Refresh and validate the current market before placing this order.');
      // Submit-time collateral re-check (Quinn/Ian, 2026-09-22): re-resolved
      // fresh here, never trusted from freshCapital's earlier display state.
      const capitalOk = await refreshCapital();
      if (!capitalOk) throw new Error('Collateral is no longer sufficient for this order. Refresh and try a smaller quantity.');
      await refreshExecutionQuote(quoteValidation.executableCredit);
      const token = await getAccessToken();
      const accountNumber = await getAccountNumber();
      const payload = buildOtocoPayload();
      const res = await fetch(`https://api.tastytrade.com/accounts/${accountNumber}/complex-orders`, {
        method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(liveRejection(data, `Order failed (${res.status})`));
      const submittedOrderId = data?.data?.['complex-order']?.id ?? data?.data?.order?.id ?? 'submitted';
      setOrderId(submittedOrderId);
      // QUAL-STATES-0001 phase 3: record what the screener said about this put and whether the trader
      // overrode it, so the Trade Log can show it once the broker confirms the fill. The order is already
      // placed, so a failure here is only a warning.
      if (qualification) {
        try {
          const triggerOrderId = data?.data?.['complex-order']?.['trigger-order']?.id;
          const openingOrderIds = triggerOrderId == null ? [] : [String(triggerOrderId)];
          if (openingOrderIds.length === 0) throw new Error('no opening order id');
          const noteResponse = await fetch('/api/entry-context/notes', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              accountId: accountNumber, brokerOrderId: String(submittedOrderId), openingOrderIds, submittedAt: new Date().toISOString(),
              strategy: 'CSP', symbol: result.symbol, expiration: c.expiration, strike: c.shortStrike, quantity,
              entryQualification: buildEntryQualification({
                state: qualification.derivation.state,
                failing: qualification.derivation.failing,
                warning: qualification.derivation.warning,
                reasonFor: key => reasonText(key, qualification.checks),
                acknowledged: qualAcknowledged,
                at: new Date().toISOString(),
                scanMode: null,
              }),
            }),
          });
          if (!noteResponse.ok) throw new Error(`entry note save failed (${noteResponse.status})`);
        } catch (noteError) {
          console.warn(noteError);
          setEntryNoteWarning('Order submitted, but the scan verdict could not be saved for the Trade Log.');
        }
      }
      setPhase('done');
    } catch (e: any) {
      setError(e.message); setPhase('error');
    }
  };

  const bpEffect = dryRunResult?.['buying-power-effect'];

  return (
    <div className="fixed inset-0 bg-black/80 flex items-center justify-center z-[70] p-4">
      <div className={`${th.sidebar} border ${th.border} rounded-2xl p-6 w-full max-w-xl max-h-[92vh] overflow-y-auto`} onClick={e => e.stopPropagation()}>
        <div className="flex justify-between items-center mb-4">
          <h2 className={`text-sm font-bold ${th.text} tracking-widest`}>PLACE CSP ORDER — {result.symbol}</h2>
          <MarketLinksMenu />
          <button onClick={onClose} disabled={walk.running} className="text-slate-400 hover:text-white text-xl disabled:opacity-30">✕</button>
        </div>

        {!legBuild.ok && (
          <div className="p-3 bg-yellow-500/10 border border-yellow-600 rounded-lg mb-4">
            <p className="text-xs text-yellow-400">{legBuild.reason}</p>
          </div>
        )}

        <div className={`${th.card} border ${th.border} rounded-xl p-4 mb-4 space-y-2`}>
          {/* Diane: one strike line, reusing the CSP result card's own format. */}
          <div className="flex justify-between text-xs">
            <span className={th.textFaint}>Put</span>
            <span className={th.text}>{c.shortStrike}P exp {c.expiration} ({c.dte}d) · Δ{c.shortDelta.toFixed(2)}</span>
          </div>
          <RsiLine symbol={result.symbol} th={th} />
          <div className="flex justify-between text-xs items-center">
            <span className={th.textFaint}>Entry limit / share <span className="text-[10px]">(${cspPerShareToContractDollars(entryLimit).toLocaleString()} / contract)</span></span>
            <div className="flex items-center gap-1">
              <button onClick={() => setEntryLimit(v => stepByTick(v, -1, tickTable))} className={`w-5 h-5 rounded border ${th.border} ${th.textMuted} text-xs`}>−</button>
              <span className="text-emerald-400 font-bold text-xs w-12 text-center">${entryLimit.toFixed(2)}</span>
              <button onClick={() => setEntryLimit(v => stepByTick(v, 1, tickTable))} className={`w-5 h-5 rounded border ${th.border} ${th.textMuted} text-xs`}>+</button>
            </div>
          </div>
          {tickNote && <div className="text-[10px] text-amber-300" data-testid="tick-note">{tickNote}</div>}
          <div className="flex justify-between text-xs">
            <span className={th.textFaint}>Order type</span>
            <span className={th.text}>Net Credit Limit · GTC</span>
          </div>
          <div className="flex justify-between text-xs">
            <span className={th.textFaint}>Quantity</span>
            <div className="flex items-center gap-1">
              <button onClick={() => setQuantity(q => Math.max(1, q - 1))} className={`w-6 h-6 rounded border ${th.border} ${th.textMuted} text-xs`}>−</button>
              <span className={`${th.text} font-bold text-xs w-6 text-center`}>{quantity}</span>
              <button onClick={() => setQuantity(q => Math.min(20, q + 1))} className={`w-6 h-6 rounded border ${th.border} ${th.textMuted} text-xs`}>+</button>
            </div>
          </div>
          {/* Diane: "Cash Required," not "Max Loss" -- a CSP's real commitment is the full cash-secured collateral. */}
          <div className="flex justify-between text-xs">
            <span className={th.textFaint}>Cash Required</span>
            <span className={th.text}>${requiredCash.toLocaleString()}</span>
          </div>
          <BuyingPowerLine required={requiredCash} labelClass={th.textFaint} valueClass={th.text} />
          <AssignmentCashPanel
            proposed={proposedAssignment} labelClass={th.textFaint} valueClass={th.text}
            disabled={phase === 'placing' || phase === 'dryrun'}
            acknowledged={assignmentAck} onAcknowledgedChange={setAssignmentAck}
            borrowingConfirmed={assignmentBorrowOk} onBorrowingConfirmedChange={setAssignmentBorrowOk}
            onEvaluation={onAssignmentEvaluation}
          />
          <div className="flex justify-between text-xs">
            <span className={th.textFaint}>Max Loss if assigned</span>
            <span className="text-amber-300">${maxLoss.toLocaleString()}</span>
          </div>
          <div className="flex justify-between text-[10px] pt-1">
            <span className={th.textFaint}>Execution evidence</span>
            <span className={validationFresh ? 'text-emerald-400' : 'text-amber-300'}>
              {validationFresh ? `Validated just now · $${quoteValidation!.executableCredit.toFixed(2)} executable credit` : 'Quotes from scan · refresh required before order'}
            </span>
          </div>
        </div>

        {/* Diane: the card's own assignment-warning sentence, carried verbatim. */}
        <p className="text-[10px] text-amber-300 mb-4">
          Cash-secured — assignment would mean buying 100 shares/contract at ${c.shortStrike}. Only enter if owning the stock at this price is acceptable.
        </p>

        {phase !== 'done' && <WalkCheckbox checked={walkOn} onChange={setWalkOn} disabled={phase === 'placing'} />}

        <div className={`${th.card} border ${th.border} rounded-xl p-4 mb-4 space-y-2`}>
          <p className={`text-[10px] font-bold ${th.textMuted} uppercase tracking-wider`}>GTC Profit Target</p>
          <input type="range" min={10} max={90} step={5} value={gtcPct} onChange={e => setGtcPct(Number(e.target.value))} className="w-full" />
          <div className="flex justify-between text-[10px]"><span className={th.textFaint}>{gtcPct}% of credit</span><span className={th.text}>Buyback ${gtcBuyback.toFixed(2)}</span></div>
          {/* CSP-STOP-0001 (Ian): no stop by default; the stop is an explicit opt-in to close for a loss instead of taking assignment. */}
          <label className="flex items-center gap-2 pt-2 cursor-pointer">
            <input type="checkbox" data-testid="csp-stop-toggle" checked={stopEnabled} onChange={e => setStopEnabled(e.target.checked)} disabled={phase === 'placing'} />
            <span className={`text-[10px] font-bold ${th.textMuted} uppercase tracking-wider`}>Close for a loss instead of taking assignment</span>
          </label>
          {!stopEnabled && <p className={`text-[10px] ${th.textFaint}`} data-testid="csp-no-stop-note">No stop on this order. If the put finishes in the money you take assignment.</p>}
          {stopEnabled && (
            <div data-testid="csp-stop-controls" className="space-y-2">
              <input type="range" min={1.5} max={4} step={0.5} value={stopMultiple} onChange={e => setStopMultiple(Number(e.target.value))} className="w-full" />
              <div className="flex justify-between text-[10px]"><span className={th.textFaint}>{stopMultiple}× credit</span><span className={th.text}>Trigger ${stopTrigger.toFixed(2)} · Limit ${stopLimit.toFixed(2)}</span></div>
              <div className="flex justify-between text-[10px]"><span className={th.textFaint}>Breakeven (stock price, not an order)</span><span className={th.text} data-testid="csp-breakeven">${cspBreakevenPerShare(c.shortStrike, entryLimit).toFixed(2)}</span></div>
              <p className="text-[10px] text-amber-300">This stop closes the put at a loss if the option reaches ${stopTrigger.toFixed(2)}. You will not take assignment.</p>
            </div>
          )}
        </div>

        {phase === 'confirm' && dryRunResult && bpEffect && (
          <div className={`${th.card} border ${th.border} rounded-xl p-3 mb-4 text-[10px] space-y-1`}>
            <p className={`font-bold ${th.textMuted} uppercase tracking-wider`}>Dry Run Result</p>
            <div className="flex justify-between"><span className={th.textFaint}>Buying power effect</span><span className={th.text}>{bpEffect['change-in-buying-power']} {bpEffect['change-in-buying-power-effect']}</span></div>
          </div>
        )}

        {qualification && phase !== 'done' && (
          <OrderOverrideAcknowledgment derivation={qualification.derivation} checks={qualification.checks} acknowledged={qualAcknowledged} onChange={setQualAcknowledged} />
        )}
        {freshCapital && (
          <p className={`text-[10px] mb-2 ${freshCapital.ok ? 'text-emerald-400' : 'text-red-400'}`}>{freshCapital.label}</p>
        )}
        {error && <p role="alert" className="text-xs text-red-400 mb-3">{error}</p>}
        {phase === 'done' && (
          <p className="text-xs text-emerald-400 mb-3" role="status">Order submitted. Broker order id: {orderId}</p>
        )}
        {phase === 'done' && entryNoteWarning && <p className="text-[10px] text-amber-300 mb-3">{entryNoteWarning}</p>}
        <WalkProgress log={walk.log} running={walk.running} outcome={walk.outcome} onCancel={walk.cancel} />

        <div className="flex gap-2">
          <button onClick={onClose} disabled={walk.running} className="flex-1 py-2.5 border border-slate-700 rounded-xl text-xs font-bold tracking-widest disabled:opacity-40">
            {phase === 'done' ? 'CLOSE' : 'CANCEL'}
          </button>
          {phase !== 'done' && (
            <button
              disabled={!legBuild.ok || phase === 'placing' || phase === 'dryrun' || qualGateBlocking || assignmentGateBlocking}
              onClick={() => (dryRunResult ? placeOrder() : runDryRun())}
              className="flex-1 py-2.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl text-xs font-bold tracking-widest disabled:opacity-50"
            >
              {phase === 'placing' ? 'PLACING...' : phase === 'dryrun' ? 'VALIDATING...' : qualGateBlocking ? 'ACKNOWLEDGE TO CONTINUE' : assignmentGateBlocking ? 'FUNDING CHECK' : dryRunResult ? 'PLACE + GTC' : 'DRY RUN'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

// LEAPS-0001: a genuinely new, purpose-built modal, not an adaptation of
// TradeModal -- checked buildOrderLegs/buildOrderPayload first, and both
// are hard-coded per multi-leg strategy (PMCC/BPS/BCS/IC), with no case
// for a bare single long-call leg. A single Buy-to-Open leg is simpler
// than any of those (no spread width, no OTM gate, no credit-based GTC
// buyback) -- reuses the same dry-run/place-order endpoint pattern
// (getAccountNumber, TastyTrade's own /orders/dry-run and order-submission
// routes), just without the multi-leg complexity those don't need here.
// LEAPS-0002: extracted so each row can own its own expand/chart state,
// matching how PmccResultCard/GenericResultCard already work -- a flat
// array of candidates has nowhere to hang per-row local state otherwise.
// LEAPS-IVR-COLOR-0001 -- FIRST-PASS THRESHOLDS, NOT YET VALIDATED.
// Drawn from one afternoon's real candidates across MSFT/QQQ/SPY/AAPL/
// GOOGL/JPM (IVR observed 10-43%, IVx observed 19.6-36.8%), the same
// provisional status the Extrinsic% ceiling had before real data across
// more tickers confirmed 20% as the actual line. Revisit both once more
// symbols have been run through FIND LEAPS.
const LEAPS_IVR_LOW_MAX = 25;
const LEAPS_IVR_ELEVATED_MIN = 40;
const LEAPS_IVX_LOW_MAX = 25;
const LEAPS_IVX_ELEVATED_MIN = 30;

type LeapsIvSignal = 'low' | 'elevated' | 'mid';
function leapsIvSignal(value: number | null, lowMax: number, elevatedMin: number): LeapsIvSignal {
  if (value == null) return 'mid';
  if (value <= lowMax) return 'low';
  if (value >= elevatedMin) return 'elevated';
  return 'mid';
}

// Ian: the color only fires when IVR and IVx AGREE -- that's what makes
// it a real combined signal rather than two numbers separately painted.
// One low + one mid/elevated stays plain; it isn't a clean read either way.
function leapsIvCombinedClass(ivRankSignal: LeapsIvSignal, ivxSignal: LeapsIvSignal): string | undefined {
  if (ivRankSignal === 'low' && ivxSignal === 'low') return 'text-emerald-400 font-bold';
  if (ivRankSignal === 'elevated' && ivxSignal === 'elevated') return 'text-amber-400 font-bold';
  return undefined;
}

// LEAPS-ADVISOR-0001B: cross-ticker recommendation + persistent chat,
// scoped to the currently-filtered LEAPS candidate set. Self-contained
// state (session/loading/chat input) since nothing outside this panel
// needs to read it -- same reasoning LeapsResultRow's own header comment
// gives for owning its per-row state locally.
function LeapsAdvisorPanel({ th, candidates, filters, onClose, onVerify, pmccShortDeltaMax = DEFAULT_PMCC_SHORT_DELTA_RANGE.max, pmccShortDteMin = PMCC_SHORT_DTE_MIN }: {
  th: typeof THEMES[Theme];
  candidates: Array<{
    symbol: string; occSymbol: string | null; strike: number; expiration: string; dte: number;
    delta: number | null; underlyingPrice: number | null; extrinsicValue: number | null;
    bid: number | null; ask: number | null; score: number | null;
    // LEAPS-DASH-0003: present on the real result rows; the advisor cards use them for their tiles and callouts.
    spreadPct?: number | null; ivx?: number | null; ivRank?: number | null;
  }>;
  // The trader's own PMCC short-call settings, for the PMCC start tile.
  pmccShortDeltaMax?: number;
  pmccShortDteMin?: number;
  filters: { deltaMin: number; deltaMax: number; dteMin: number; dteMax: number; oiMin: number; extrinsicPctMax: number };
  onClose: () => void;
  // LEAPS-ADVISOR-VERIFY-LINK-0001: scrolls to and opens the matching
  // row's own Analyze with AI panel -- see the state comment near
  // leapsVerifyTarget for the full mechanism.
  onVerify: (occSymbol: string) => void;
}) {
  const [session, setSession] = useState<LeapsAdvisorSession | null>(null);
  const [stale, setStale] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [objective, setObjective] = useState('');
  const [chatInput, setChatInput] = useState('');
  const currentHash = useMemo(() => computeLeapsAdvisorResultSetHash(candidates, filters), [candidates, filters]);

  useEffect(() => {
    restoreLeapsAdvisorSession().then(restored => {
      if (!restored) return;
      if (restored.resultSetHash !== currentHash) {
        // Quinn: a mismatched hash means the candidate set OR the active
        // filters changed since this chat was saved -- never silently
        // reattach a stale conversation to a different result set.
        setStale(true);
        return;
      }
      setSession(restored);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const summarize = () => candidates.map(c => {
    const mid = c.bid != null && c.ask != null ? (c.bid + c.ask) / 2 : null;
    const totalCost = mid != null ? mid * 100 : null;
    const intrinsic = c.underlyingPrice != null ? Math.max(c.underlyingPrice - c.strike, 0) : null;
    const breakeven = mid != null ? c.strike + mid : null;
    return {
      symbol: c.symbol, occSymbol: c.occSymbol, strike: c.strike, expiration: c.expiration, dte: c.dte,
      delta: c.delta, underlyingPrice: c.underlyingPrice, extrinsicValue: c.extrinsicValue,
      totalCost, breakeven, score: c.score,
    };
  });

  const send = async (userMessage: string | null) => {
    setLoading(true); setError('');
    const priorMessages: LeapsAdvisorMessage[] = session?.messages ?? [];
    const outgoing = userMessage != null
      ? [...priorMessages, { role: 'user' as const, content: userMessage, ts: Date.now() }]
      : priorMessages;
    try {
      const res = await fetch('/api/leaps-advisor', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          candidates: summarize(), objective,
          // Alan: the model was never told the actual configured DTE
          // window (e.g. 180-730), only individual candidates' raw dte
          // values -- it had to guess what "your selected window" even
          // was, and guessed wrong. Sending it explicitly lets the model
          // correctly say "of your 180-730 day window, what passed your
          // other filters clusters under 365 days" instead of just
          // asserting something that contradicts the trader's own chips.
          scanFilters: filters,
          messages: outgoing.map(m => ({ role: m.role, content: m.content })),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(typeof data?.error === 'string' ? data.error : 'LEAPS Advisor is unavailable.');
      const nextMessages: LeapsAdvisorMessage[] = [...outgoing, { role: 'assistant', content: data.reply, ts: Date.now() }];
      const nextSession: LeapsAdvisorSession = {
        resultSetHash: currentHash, disclosure: data.disclosure, gatedOut: data.gatedOut ?? [],
        recommendation: data.recommendation ?? null, sizingNote: data.sizingNote ?? null,
        messages: nextMessages, cachedAt: Date.now(),
      };
      setSession(nextSession); setStale(false);
      void persistLeapsAdvisorSession(nextSession);
    } catch (e: any) {
      setError(e.message ?? 'LEAPS Advisor is unavailable.');
    } finally {
      setLoading(false);
    }
  };

  const startFresh = () => {
    void clearLeapsAdvisorSession();
    setSession(null); setStale(false); setError('');
  };

  return (
    <div className="mb-4 rounded-xl border border-violet-500/30 bg-violet-500/5 p-3" data-testid="leaps-advisor-panel">
      <div className="flex items-center justify-between">
        <p className="text-[11px] font-bold text-violet-300">LEAPS ADVISOR</p>
        <button onClick={onClose} className="text-[10px] text-neutral-400 hover:text-white">Close</button>
      </div>

      {stale && (
        <div className="mt-2 rounded-lg border border-amber-500/30 bg-amber-500/10 p-2 text-[10px] text-amber-300">
          ⚠ Your saved conversation is from a different candidate set or filter selection and has been archived. Starting a new recommendation will begin a fresh conversation.
          <button onClick={startFresh} className="ml-2 underline">Discard and start fresh</button>
        </div>
      )}

      {!session && !stale && (
        <div className="mt-2 flex flex-wrap items-end gap-2">
          <label className="flex flex-col gap-1 text-[10px] text-neutral-400">
            Objective (optional)
            <input value={objective} onChange={e => setObjective(e.target.value)} placeholder="What are you trying to accomplish?"
              className="w-72 rounded border border-neutral-700 bg-neutral-900 px-2 py-1.5 text-xs text-white" />
          </label>
          <button onClick={() => void send(null)} disabled={loading}
            className="rounded-lg border border-violet-500 bg-violet-500/10 px-3 py-1.5 text-[11px] font-bold text-violet-300 disabled:cursor-not-allowed disabled:opacity-40">
            {loading ? `Reviewing ${candidates.length} candidates...` : 'Get Recommendation'}
          </button>
        </div>
      )}

      {error && <p className="mt-2 text-[10px] text-red-400">{error}</p>}

      {session && (
        <div className="mt-3 space-y-2 text-[11px]">
          <p className="text-neutral-400 italic">{session.disclosure}</p>

          {session.gatedOut.length > 0 && (
            <details className="rounded border border-neutral-800 bg-neutral-900/40 p-2">
              <summary className="cursor-pointer text-[10px] font-bold text-neutral-400">
                Gated out ({session.gatedOut.length})
              </summary>
              <ul className="mt-1 list-disc list-inside text-[10px] text-neutral-400">
                {session.gatedOut.map((g, i) => <li key={i}>{g.symbol}: {g.reason}</li>)}
              </ul>
            </details>
          )}

          {session.recommendation && session.recommendation.length > 0 && (() => {
            // LEAPS-DASH-0003: picks are shown as dashboard cards ordered by TradeEdge score; tiles and callouts are computed by
            // rule from scan-time data. The advisor's AI text only chose the picks and explains them (collapsed under each).
            const picks = sortPicksByScore(session.recommendation.map(r => {
              const pick = candidates.find(c => c.occSymbol === r.occSymbol) ?? null;
              return { r, pick, score: pick?.score ?? null };
            }));
            const concentration = buildConcentrationCallout(picks.map(entry => entry.r.symbol));
            return (
              <div className="space-y-2">
                {/* Ian: Advisor compares scan-time data; Analyze with AI re-verifies live quotes right before a trade. */}
                <p className="text-[10px] italic text-neutral-400">Ordered by TradeEdge score. Numbers and callouts are computed from scan-time data. Run Analyze with AI on your final pick to re-verify live quotes before trading.</p>
                {picks.map(({ r, pick, score }, i) => {
                  const parsedContract = parseOccSymbol(r.occSymbol);
                  const contractLabel = parsedContract.strikePrice != null && parsedContract.expiry != null
                    ? `${formatMoneyDropExactZeroCents(parsedContract.strikePrice)} C · ${parsedContract.expiry}`
                    : r.occSymbol;
                  return (
                    <LeapsAdvisorPickCard
                      key={i}
                      th={th}
                      symbol={r.symbol}
                      contractLabel={contractLabel}
                      score={score}
                      summary={pick ? buildLeapsPickSummary({ candidate: pick, pmccShortDeltaMax, pmccShortDteMin }) : null}
                      reasoning={r.reasoning}
                      verifyEnabled={pick != null}
                      onVerify={() => pick && onVerify(r.occSymbol)}
                    />
                  );
                })}
                {concentration && <CalloutList callouts={[concentration]} th={th} />}
              </div>
            );
          })()}

          <details className="rounded border border-neutral-800 bg-neutral-900/40 p-2" open={session.messages.length > 1}>
            <summary className="cursor-pointer text-[10px] font-bold text-neutral-400">Advisor's notes and conversation ({session.messages.length})</summary>
            <div className="mt-2 space-y-1.5">
              {session.sizingNote && <p className="text-amber-200">{session.sizingNote}</p>}
              {session.messages.map((m, i) => (
                <p key={i} className={m.role === 'user' ? 'text-cyan-300' : 'text-neutral-200'}>
                  <b>{m.role === 'user' ? 'You' : 'Advisor'}:</b> {m.content}
                </p>
              ))}
            </div>
          </details>

          <div className="flex items-end gap-2">
            <input value={chatInput} onChange={e => setChatInput(e.target.value)} placeholder="Ask a follow-up..."
              onKeyDown={e => { if (e.key === 'Enter' && chatInput.trim() && !loading) { void send(chatInput.trim()); setChatInput(''); } }}
              className="flex-1 rounded border border-neutral-700 bg-neutral-900 px-2 py-1.5 text-xs text-white" />
            <button
              onClick={() => { if (chatInput.trim() && !loading) { void send(chatInput.trim()); setChatInput(''); } }}
              disabled={loading || !chatInput.trim()}
              className="rounded-lg border border-violet-500 bg-violet-500/10 px-3 py-1.5 text-[11px] font-bold text-violet-300 disabled:cursor-not-allowed disabled:opacity-40">
              {loading ? '...' : 'Send'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

// ADVISOR-PARITY-0001: shared panel shell for PMCC and CC Advisor --
// same UI structure as LeapsAdvisorPanel, generalized so it isn't
// duplicated a third time. `summarize` is supplied per-caller since
// PMCC's pmccPair shape and CC's bestCandidate shape are genuinely
// different data, not something worth forcing into one shape.
// Diane (2026-09-20): Covered Call and PMCC advisor picks arrive as internal identifiers ("AAPL-230-2026-10-16",
// "AAPL 270617C00150000-AAPL 261016C00230000"). Show them the way the result cards write a contract
// ("$230 C · 2026-10-16"); anything unrecognised is shown as received.
function formatAdvisorPickLabel(strategy: string, identifier: string): string {
  const contract = (occ: string) => {
    const parsed = parseOccSymbol(occ);
    return parsed.strikePrice != null && parsed.expiry != null ? `${formatMoneyDropExactZeroCents(parsed.strikePrice)} C · ${parsed.expiry}` : null;
  };
  if (strategy === 'PMCC') {
    const parts = identifier.split('-');
    const longLabel = parts.length === 2 ? contract(parts[0]) : null;
    const shortLabel = parts.length === 2 ? contract(parts[1]) : null;
    return longLabel && shortLabel ? `Long ${longLabel}  ▸  Short ${shortLabel}` : identifier;
  }
  const cc = identifier.match(/^.+?-(\d+(?:\.\d+)?)-(\d{4}-\d{2}-\d{2})$/);
  return cc ? `Short ${formatMoneyDropExactZeroCents(Number(cc[1]))} C · ${cc[2]}` : identifier;
}

function AdvisorPanel({ th, strategy, resultIdentifiers, filters, summarize, onClose, describePick }: {
  th: typeof THEMES[Theme];
  strategy: AdvisorStrategy;
  resultIdentifiers: string[];
  filters: Record<string, unknown>;
  summarize: () => unknown[];
  onClose: () => void;
  // LEAPS-DASH-0004: tiles and callouts for a pick, computed by rule from the scan result it refers to (null when it is no longer in the results).
  describePick?: (identifier: string) => LeapsPickSummary | null;
}) {
  const [session, setSession] = useState<AdvisorSession | null>(null);
  const [stale, setStale] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [objective, setObjective] = useState('');
  const [chatInput, setChatInput] = useState('');
  const currentHash = useMemo(() => computeAdvisorResultSetHash(resultIdentifiers, filters), [resultIdentifiers, filters]);

  useEffect(() => {
    restoreAdvisorSession(strategy).then(restored => {
      if (!restored) return;
      if (restored.resultSetHash !== currentHash) { setStale(true); return; }
      setSession(restored);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const send = async (userMessage: string | null) => {
    setLoading(true); setError('');
    const priorMessages: AdvisorMessage[] = session?.messages ?? [];
    const outgoing = userMessage != null
      ? [...priorMessages, { role: 'user' as const, content: userMessage, ts: Date.now() }]
      : priorMessages;
    try {
      const res = await fetch('/api/advisor', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          strategy, candidates: summarize(), objective, scanFilters: filters,
          messages: outgoing.map(m => ({ role: m.role, content: m.content })),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(typeof data?.error === 'string' ? data.error : `${strategy.toUpperCase()} Advisor is unavailable.`);
      const nextMessages: AdvisorMessage[] = [...outgoing, { role: 'assistant', content: data.reply, ts: Date.now() }];
      const nextSession: AdvisorSession = {
        resultSetHash: currentHash, disclosure: data.disclosure, gatedOut: data.gatedOut ?? [],
        recommendation: data.recommendation ?? null, sizingNote: data.sizingNote ?? null,
        messages: nextMessages, cachedAt: Date.now(),
      };
      setSession(nextSession); setStale(false);
      void persistAdvisorSession(strategy, nextSession);
    } catch (e: any) {
      setError(e.message ?? `${strategy.toUpperCase()} Advisor is unavailable.`);
    } finally {
      setLoading(false);
    }
  };

  const startFresh = () => { void clearAdvisorSession(strategy); setSession(null); setStale(false); setError(''); };

  return (
    <div className="mb-4 rounded-xl border border-violet-500/30 bg-violet-500/5 p-3" data-testid={`${strategy}-advisor-panel`}>
      <div className="flex items-center justify-between">
        <p className="text-[11px] font-bold text-violet-300">{strategy.toUpperCase()} ADVISOR</p>
        <button onClick={onClose} className="text-[10px] text-neutral-400 hover:text-white">Close</button>
      </div>

      {stale && (
        <div className="mt-2 rounded-lg border border-amber-500/30 bg-amber-500/10 p-2 text-[10px] text-amber-300">
          ⚠ Your saved conversation is from a different candidate set or filter selection and has been archived.
          <button onClick={startFresh} className="ml-2 underline">Discard and start fresh</button>
        </div>
      )}

      {!session && !stale && (
        <div className="mt-2 flex flex-wrap items-end gap-2">
          <label className="flex flex-col gap-1 text-[10px] text-neutral-400">
            Objective (optional)
            <input value={objective} onChange={e => setObjective(e.target.value)} placeholder="What are you trying to accomplish?"
              className="w-72 rounded border border-neutral-700 bg-neutral-900 px-2 py-1.5 text-xs text-white" />
          </label>
          <button onClick={() => void send(null)} disabled={loading}
            className="rounded-lg border border-violet-500 bg-violet-500/10 px-3 py-1.5 text-[11px] font-bold text-violet-300 disabled:cursor-not-allowed disabled:opacity-40">
            {loading ? `Reviewing ${resultIdentifiers.length} candidates...` : 'Get Recommendation'}
          </button>
        </div>
      )}

      {error && <p className="mt-2 text-[10px] text-red-400">{error}</p>}

      {session && (
        <div className="mt-3 space-y-2 text-[11px]">
          <p className="text-neutral-400 italic">{session.disclosure}</p>

          {session.gatedOut.length > 0 && (
            <details className="rounded border border-neutral-800 bg-neutral-900/40 p-2">
              <summary className="cursor-pointer text-[10px] font-bold text-neutral-400">Gated out ({session.gatedOut.length})</summary>
              <ul className="mt-1 list-disc list-inside text-[10px] text-neutral-400">
                {session.gatedOut.map((g, i) => <li key={i}>{g.symbol}: {g.reason}</li>)}
              </ul>
            </details>
          )}

          {session.recommendation && session.recommendation.length > 0 && (
            <div className="space-y-2">
              {/* LEAPS-DASH-0004: dashboard cards; numbers and callouts are computed from the scan results, the advisor's reasoning is collapsed under each pick. */}
              <p className="text-[10px] italic text-neutral-400">In the advisor's order. Numbers and callouts are computed from your scan results; the advisor's reasoning is under each pick.</p>
              {session.recommendation.map((r, i) => (
                <LeapsAdvisorPickCard
                  key={i}
                  th={th}
                  symbol={r.symbol}
                  contractLabel={formatAdvisorPickLabel(strategy, r.identifier)}
                  score={null}
                  showScore={false}
                  summary={describePick ? describePick(r.identifier) : null}
                  reasoning={r.reasoning}
                />
              ))}
              {(() => { const concentration = buildConcentrationCallout(session.recommendation.map(r => r.symbol)); return concentration ? <CalloutList callouts={[concentration]} th={th} /> : null; })()}
            </div>
          )}

          <details className="rounded border border-neutral-800 bg-neutral-900/40 p-2" open={session.messages.length > 1}>
            <summary className="cursor-pointer text-[10px] font-bold text-neutral-400">Advisor's notes and conversation ({session.messages.length})</summary>
            <div className="mt-2 space-y-1.5">
              {session.sizingNote && <p className="text-amber-200">{session.sizingNote}</p>}
              {session.messages.map((m, i) => (
                <p key={i} className={m.role === 'user' ? 'text-cyan-300' : 'text-neutral-200'}>
                  <b>{m.role === 'user' ? 'You' : 'Advisor'}:</b> {m.content}
                </p>
              ))}
            </div>
          </details>

          <div className="flex items-end gap-2">
            <input value={chatInput} onChange={e => setChatInput(e.target.value)} placeholder="Ask a follow-up..."
              onKeyDown={e => { if (e.key === 'Enter' && chatInput.trim() && !loading) { void send(chatInput.trim()); setChatInput(''); } }}
              className="flex-1 rounded border border-neutral-700 bg-neutral-900 px-2 py-1.5 text-xs text-white" />
            <button
              onClick={() => { if (chatInput.trim() && !loading) { void send(chatInput.trim()); setChatInput(''); } }}
              disabled={loading || !chatInput.trim()}
              className="rounded-lg border border-violet-500 bg-violet-500/10 px-3 py-1.5 text-[11px] font-bold text-violet-300 disabled:cursor-not-allowed disabled:opacity-40">
              {loading ? '...' : 'Send'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function LeapsResultRow({ candidate, th, deltaMin, deltaMax, dteMin, dteMax, oiMin, extrinsicPctMax, pmccShortDeltaMax = DEFAULT_PMCC_SHORT_DELTA_RANGE.max, pmccShortDteMin = PMCC_SHORT_DTE_MIN, onTrade, autoOpenAnalysis, onAutoOpenConsumed, rowRef }: {
  candidate: {
    symbol: string; expiration: string; dte: number; strike: number; delta: number | null;
    openInterest: number | null; bid: number | null; ask: number | null; occSymbol: string | null;
    underlyingPrice: number | null; spreadPct: number | null; extrinsicValue: number | null;
    score: number | null; scoreIncomplete: boolean; ivRank: number | null; ivx: number | null;
  };
  th: typeof THEMES[Theme];
  deltaMin: number;
  deltaMax: number;
  dteMin: number;
  dteMax: number;
  oiMin: number;
  extrinsicPctMax: number;
  // LEAPS-PMCC-START-0001: the trader's own PMCC short-call settings (highest short delta, shortest short DTE).
  pmccShortDeltaMax?: number;
  pmccShortDteMin?: number;
  onTrade: () => void;
  // LEAPS-ADVISOR-VERIFY-LINK-0001: set true (by a parent, keyed on
  // occSymbol) to programmatically open this row's own Analyze with AI
  // panel from outside -- e.g. the Advisor panel's "Verify before
  // trading" button. Not a new analysis path; this just triggers the
  // exact same local analysisOpen state the row's own button already
  // sets.
  autoOpenAnalysis?: boolean;
  onAutoOpenConsumed?: () => void;
  rowRef?: (el: HTMLDivElement | null) => void;
}) {
  // LEAPS-0003: no expand/collapse -- Diane's finding was that LEAPS only
  // needed hiding content behind a click because it was trapped in a
  // ~900px modal; at full page width (this now renders inline, same
  // container as Targeted Scan) there's room for every field on one row,
  // same as Targeted's own cards already do. Chart stays a click-to-reveal
  // popover (same ChartLinkButton component, same behavior as everywhere
  // else it's used) since a sparkline genuinely can't live inline in a
  // text row -- that's a different kind of disclosure than hiding numbers.
  const [showChart, setShowChart] = useState(false);
  const [sparkData, setSparkData] = useState<number[] | null>(null);
  const [sparkLoading, setSparkLoading] = useState(false);
  const [analysisOpen, setAnalysisOpen] = useState(false);
  const [analysisLoading, setAnalysisLoading] = useState(false);
  const [analysisError, setAnalysisError] = useState('');
  const [analysis, setAnalysis] = useState<any>(null);
  // LEAPS-DASH-0002: the dashboard's numbers load on open with no model call; the AI explanation is a separate button.
  const [facts, setFacts] = useState<any>(null);
  const [factsLoading, setFactsLoading] = useState(false);
  const [factsError, setFactsError] = useState('');
  // POSITION-INTENT-0001: the plan for this LEAP (Hold / PMCC / Undecided). It decides which notes the dashboard shows and is sent with the review.
  const [analysisPlan, setAnalysisPlan] = useState<LeapsPlan>('undecided');
  const [analysisQuantity, setAnalysisQuantity] = useState(1);
  const [analysisObjective, setAnalysisObjective] = useState('');
  const analysisEnabled = process.env.NEXT_PUBLIC_LEAPS_ANALYSIS_ENABLED !== 'false';

  useEffect(() => {
    if (autoOpenAnalysis) {
      setAnalysisOpen(true);
      onAutoOpenConsumed?.();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoOpenAnalysis]);

  const mid = candidate.bid != null && candidate.ask != null ? (candidate.bid + candidate.ask) / 2 : null;
  const totalCost = mid != null ? mid * 100 : null;
  const breakeven = mid != null ? candidate.strike + mid : null;
  // Ian: decision numbers (cost, breakeven, extrinsic%) get top billing --
  // bigger, bolder; confirmations (delta vs. range, DTE, spread%, OI) are
  // smaller and muted below. One row does not mean one visual weight --
  // full width solves fitting everything, this is what keeps it readable
  // once it fits.
  const breakevenPctFromPrice = breakeven != null && candidate.underlyingPrice != null && candidate.underlyingPrice > 0
    ? ((breakeven - candidate.underlyingPrice) / candidate.underlyingPrice) * 100
    : null;
  const extrinsicPctOfCost = candidate.extrinsicValue != null && totalCost != null && totalCost > 0
    ? (candidate.extrinsicValue * 100 / totalCost) * 100
    : null;
  // LEAPS-PMCC-START-0001: estimated stock price from which every call in the trader's PMCC short-call range clears this LEAPS's breakeven.
  const pmccStart = computePmccStartPrice({ spot: candidate.underlyingPrice, breakeven, ivxPct: candidate.ivx, shortDeltaMax: pmccShortDeltaMax, shortDteMin: pmccShortDteMin });
  const pmccStartTitle = `Estimate: the stock price from which every call in your PMCC short-call range (delta up to ${pmccShortDeltaMax.toFixed(2)}, at least ${pmccShortDteMin} DTE) sits at or above this LEAPS's breakeven, so a first call cannot lock in a loss. Uses the underlying's IVx${candidate.ivx != null ? ` (${candidate.ivx.toFixed(1)}%)` : ''} and a 4% rate. Check the live call chain before selling.`;
  // Ian: %ITM/%OTM belongs in the identity line, not the confirmations
  // row -- it changes what the candidate *is* (stock-replacement vs.
  // speculative leverage), not a pass/fail range check like delta/spread.
  // Long call: positive = in-the-money, negative = out-of-the-money.
  const itmOtmPct = candidate.underlyingPrice != null && candidate.underlyingPrice > 0
    ? ((candidate.underlyingPrice - candidate.strike) / candidate.strike) * 100
    : null;
  const qualification = evaluateLeapsEntry({
    occSymbol: candidate.occSymbol, strike: candidate.strike, dte: candidate.dte,
    delta: candidate.delta, openInterest: candidate.openInterest, bid: candidate.bid,
    ask: candidate.ask, underlyingPrice: candidate.underlyingPrice,
  }, {
    deltaMin, deltaMax, dteMin, dteMax, oiMin, extrinsicPctMax: extrinsicPctMax || null,
    spreadPctMax: 10, policyVersion: 'leaps-entry-v1',
  });
  const qualificationMeta = {
    CONTRACT_QUALIFIED: 'text-emerald-400 border-emerald-700/70',
    REVIEW_REQUIRED: 'text-amber-300 border-amber-700/70',
    NOT_QUALIFIED: 'text-red-400 border-red-700/70',
    DATA_UNAVAILABLE: 'text-amber-300 border-amber-700/70',
  }[qualification.status];
  const reviewTradeDisabledReason = leapsReviewTradeDisabledReason(qualification);
  const deltaInRange = candidate.delta != null && candidate.delta >= deltaMin && candidate.delta <= deltaMax;
  // LEAPS-0004: score badge color -- same rough good/ok/weak banding
  // language already used elsewhere in this app for a 0-100 score
  // (nothing precise here, just "does this read as strong at a glance").
  const scoreColor = candidate.score == null ? th.textMuted
    : candidate.score >= 70 ? 'text-emerald-400 border-emerald-600 bg-emerald-500/10'
    : candidate.score >= 45 ? 'text-yellow-400 border-yellow-600 bg-yellow-500/10'
    : 'text-red-400 border-red-600 bg-red-500/10';

  const loadFacts = async () => {
    if (!candidate.occSymbol || factsLoading) return;
    setFactsLoading(true); setFactsError('');
    try {
      const response = await fetch('/api/leaps-analysis', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'facts', underlyingSymbol: candidate.symbol, occSymbol: candidate.occSymbol, intent: leapsPlanToServerIntent(analysisPlan), quantity: analysisQuantity, objective: '', deltaMin, deltaMax, dteMin, dteMax, oiMin, extrinsicPctMax }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(typeof body?.error === 'string' ? body.error : body?.error?.message ?? `Could not load numbers (${response.status})`);
      setFacts(body);
    } catch (error) { setFactsError(error instanceof Error ? error.message : 'Numbers are unavailable.'); }
    finally { setFactsLoading(false); }
  };

  // Opening the panel loads the numbers once; nothing here calls the model.
  useEffect(() => {
    if (analysisOpen && !facts && !analysis) void loadFacts();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [analysisOpen]);

  // The dashboard shows whichever snapshot is newest (the numbers refresh, or the AI run's own snapshot).
  const shownSnapshot = [facts?.snapshot, analysis?.snapshot].filter(Boolean).sort((a: any, b: any) => String(b.createdAt).localeCompare(String(a.createdAt)))[0] ?? null;

  const runAnalysis = async () => {
    if (!candidate.occSymbol || analysisLoading) return;
    setAnalysisOpen(true); setAnalysisLoading(true); setAnalysisError('');
    try {
      const response = await fetch('/api/leaps-analysis', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ underlyingSymbol: candidate.symbol, occSymbol: candidate.occSymbol, intent: leapsPlanToServerIntent(analysisPlan), quantity: analysisQuantity, objective: analysisObjective, idempotencyKey: crypto.randomUUID(), deltaMin, deltaMax, dteMin, dteMax, oiMin, extrinsicPctMax }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(typeof body?.error === 'string' ? body.error : body?.error?.message ?? `Analysis failed (${response.status})`);
      setAnalysis(body);
    } catch (error) { setAnalysisError(error instanceof Error ? error.message : 'Analysis is unavailable.'); }
    finally { setAnalysisLoading(false); }
  };

  return (
    <div ref={rowRef} className={`rounded-xl border-l-4 border-l-emerald-600 border ${th.border} p-3`}>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
        <div className="flex items-center gap-2 text-[11px] shrink-0">
          {/* Dean (2026-09-20): the ticker leads the row, with the chart link directly under it --
              the ticker was buried after the status badge and hard to find in a long list. */}
          <div className="flex flex-col items-start gap-1" data-testid="leaps-result-ticker-column">
            <span className={`${th.text} text-[14px] font-bold tracking-wide`} data-testid="leaps-result-ticker">{candidate.symbol}</span>
            <ScreenerChartLink symbol={candidate.symbol} th={th} showChart={showChart} setShowChart={setShowChart}
              sparkData={sparkData} setSparkData={setSparkData} sparkLoading={sparkLoading} setSparkLoading={setSparkLoading} />
          </div>
          {/* LEAPS-0004: the score is the first thing after the ticker -- Ian's own composite ranking
              number, the single "how good is this candidate overall"
              signal, gets top billing ahead of the status/price
              identification, same prominence PMCC's own score already
              gets on its cards. */}
          <div className="flex flex-col items-start gap-1" data-testid="leaps-result-score-column">
            {candidate.score != null ? (
              <span className={`text-[12px] font-bold px-2 py-0.5 rounded border ${scoreColor}`} title={candidate.scoreIncomplete ? 'Score computed from partial data' : undefined}>
                {candidate.score}{candidate.scoreIncomplete && '*'}
              </span>
            ) : (
              <span className={`text-[9px] px-2 py-0.5 rounded border ${th.border} ${th.textMuted}`} title="Score unavailable -- delta or open interest missing">—</span>
            )}
          </div>
          <span className={`text-[9px] px-1.5 py-0.5 rounded border font-bold ${qualificationMeta}`}>
            {qualification.status.replaceAll('_', ' ')}
          </span>
          {candidate.underlyingPrice != null && <span className={th.textMuted}>${candidate.underlyingPrice.toFixed(2)}</span>}
          {/* Dean: moved next to current price, not strike/expiration -- it's
              a price-vs-strike relationship, reads more naturally here. */}
          {itmOtmPct != null ? (
            <span className={`text-[10px] font-bold ${itmOtmPct >= 0 ? 'text-emerald-400' : 'text-amber-400'}`}>
              {Math.abs(itmOtmPct).toFixed(1)}% {itmOtmPct >= 0 ? 'ITM' : 'OTM'}
            </span>
          ) : (
            <span className={`text-[10px] ${th.textMuted}`} title="Underlying price unavailable">ITM/OTM —</span>
          )}
          <span className={`text-[9px] px-1.5 py-0.5 border rounded font-bold ${th.border} ${th.textMuted}`}>{candidate.dte}d</span>
          {/* Alan: space restored between strike and option type -- "$6750.00C" read as one garbled token. */}
          <span className={th.text}>{formatMoneyDropExactZeroCents(candidate.strike)} C · {candidate.expiration}</span>
        </div>

        {/* Decision numbers -- Ian's priority order, largest/boldest */}
        <div className="flex flex-wrap items-baseline gap-x-5 text-[13px]">
          <span>
            <span className={`text-[9px] ${th.textMuted} mr-1`}>Cost</span>
            <b className={th.text}>{totalCost != null ? formatMoneyDropExactZeroCents(totalCost) : 'unavailable'}</b>
          </span>
          <span>
            <span className={`text-[9px] ${th.textMuted} mr-1`}>Breakeven</span>
            <b className={th.text}>{breakeven != null ? formatMoneyDropExactZeroCents(breakeven) : 'unavailable'}</b>
            {breakevenPctFromPrice != null && (
              <span className={`ml-1 text-[10px] font-normal ${breakevenPctFromPrice > 0 ? 'text-amber-400' : 'text-emerald-400'}`}>
                ({breakevenPctFromPrice > 0 ? '+' : ''}{breakevenPctFromPrice.toFixed(1)}% {breakevenPctFromPrice > 0 ? 'above' : 'below'} current)
              </span>
            )}
            {breakeven != null && candidate.underlyingPrice == null && <span className="ml-1 text-[10px] font-normal text-amber-400">(% vs. current unavailable)</span>}
          </span>
          {/* LEAPS-PMCC-START-0001 (Ian): when the first call can be sold without locking in a loss. Always an estimate. */}
          <span data-testid="leaps-pmcc-start-price" title={pmccStartTitle}>
            <span className={`text-[9px] ${th.textMuted} mr-1`}>PMCC start ≥</span>
            {pmccStart.status === 'unavailable' ? (
              <span className={`text-[10px] ${th.textMuted}`}>—</span>
            ) : (
              <>
                <b className={th.text}>{formatMoneyDropExactZeroCents(pmccStart.startPrice!)}</b>
                <span className="ml-1 text-[10px] font-normal text-slate-400">est.</span>
                {pmccStart.status === 'above' ? (
                  <span className="ml-1 text-[10px] font-normal text-emerald-400">✓ stock above</span>
                ) : (
                  <span className="ml-1 text-[10px] font-normal text-amber-400">needs +{pmccStart.pctToStart!.toFixed(1)}%</span>
                )}
              </>
            )}
          </span>
          <span>
            <span className={`text-[9px] ${th.textMuted} mr-1`}>Extrinsic</span>
            <b className={th.text}>{candidate.extrinsicValue != null ? formatMoneyDropExactZeroCents(candidate.extrinsicValue) : 'unavailable'}</b>
            {extrinsicPctOfCost != null && <span className="ml-1 text-[10px] font-normal text-cyan-300">({extrinsicPctOfCost.toFixed(1)}% of cost)</span>}
          </span>
        </div>

        <div className="ml-auto flex shrink-0 items-center gap-2">
          <button
            onClick={() => { setAnalysisOpen(open => !open); }}
            disabled={!analysisEnabled || !candidate.occSymbol}
            title={!analysisEnabled ? 'LEAPS AI analysis is disabled.' : !candidate.occSymbol ? 'A valid OCC identity is required for a current provider lookup.' : 'Review this contract using a new server-side evidence snapshot.'}
            className="rounded-lg border border-violet-500 bg-violet-500/10 px-3 py-1.5 text-[11px] font-bold text-violet-300 disabled:cursor-not-allowed disabled:opacity-40">
            Analyze
          </button>
          <button onClick={onTrade} disabled={!candidate.occSymbol || reviewTradeDisabledReason != null}
            title={!candidate.occSymbol ? 'A valid OCC identity is required.' : reviewTradeDisabledReason ?? undefined}
            aria-label={reviewTradeDisabledReason ? `Review trade unavailable: ${reviewTradeDisabledReason}` : 'Review trade'}
            className="rounded-lg border border-cyan-500 bg-cyan-500/10 px-4 py-1.5 text-[11px] font-bold text-cyan-300 disabled:cursor-not-allowed disabled:opacity-40">
            Review trade
          </button>
        </div>
      </div>

      {/* Confirmations -- already satisfied by the active filter, shown for reference not judgment */}
      <div className={`mt-2 flex flex-wrap items-center gap-4 text-[10px] ${th.textMuted}`}>
        {reviewTradeDisabledReason && <span className="text-amber-300">Review trade unavailable: {reviewTradeDisabledReason}</span>}
        <span>Δ {candidate.delta?.toFixed(2) ?? '—'} {candidate.delta != null && (deltaInRange ? <span className="text-emerald-400">✓ within {deltaMin.toFixed(2)}–{deltaMax.toFixed(2)}</span> : <span className="text-amber-400">outside {deltaMin.toFixed(2)}–{deltaMax.toFixed(2)}</span>)}</span>
        <span>Spread {candidate.spreadPct != null ? `${candidate.spreadPct.toFixed(1)}%` : '—'}</span>
        {/* LEAPS-IVR-0001: entry-timing signals, not ongoing monitors --
            IVR/IVx matter at the moment you buy, not across a multi-year
            hold. 40% IVx threshold is a first-draft line, not yet
            Ian-reviewed against real candidate spread. */}
        <span className={leapsIvCombinedClass(
          leapsIvSignal(candidate.ivRank, LEAPS_IVR_LOW_MAX, LEAPS_IVR_ELEVATED_MIN),
          leapsIvSignal(candidate.ivx, LEAPS_IVX_LOW_MAX, LEAPS_IVX_ELEVATED_MIN),
        )}>
          IVR {candidate.ivRank != null ? `${candidate.ivRank.toFixed(0)}%` : '—'}
          {' '}·{' '}
          IVx {candidate.ivx != null ? `${candidate.ivx.toFixed(1)}%` : '—'}
        </span>
        <span>OI {candidate.openInterest ?? '—'}</span>
        <span>Bid {candidate.bid != null ? formatMoneyDropExactZeroCents(candidate.bid) : '—'} / Ask {candidate.ask != null ? formatMoneyDropExactZeroCents(candidate.ask) : '—'}</span>
      </div>

      {analysisOpen && (
        <div className="mt-3 rounded-lg border border-violet-500/30 bg-violet-500/5 p-3" data-testid="leaps-ai-analysis-panel">
          <div className="flex flex-wrap items-end gap-3">
            <div role="radiogroup" aria-label="Intent for this LEAP" className={`text-[9px] ${th.textMuted}`} data-testid="leaps-plan">
              Intent
              <div className={`mt-1 flex overflow-hidden rounded border ${th.inputBorder}`}>
                {(['hold', 'pmcc', 'undecided'] as const).map(plan => (
                  <button key={plan} type="button" role="radio" aria-checked={analysisPlan === plan} onClick={() => setAnalysisPlan(plan)}
                    className={`px-3 py-1 text-[10px] focus:outline-none focus:ring-2 focus:ring-inset focus:ring-teal-400 ${analysisPlan === plan ? 'bg-teal-500/20 font-bold text-teal-300' : th.textMuted}`}>{LEAPS_PLAN_LABELS[plan]}</button>
                ))}
              </div>
            </div>
            <label className={`text-[9px] ${th.textMuted}`}>Contracts
              <input type="number" min={1} max={100} value={analysisQuantity} onChange={event => setAnalysisQuantity(Math.max(1, Math.min(100, Number(event.target.value) || 1)))} className={`mt-1 block w-20 rounded border ${th.inputBorder} ${th.input} px-2 py-1 text-[10px] ${th.text}`} />
            </label>
            <label className={`min-w-[220px] flex-1 text-[9px] ${th.textMuted}`}>Objective (optional)
              <input maxLength={240} value={analysisObjective} onChange={event => setAnalysisObjective(event.target.value)} placeholder="What mechanics should this review focus on?" className={`mt-1 block w-full rounded border ${th.inputBorder} ${th.input} px-2 py-1 text-[10px] ${th.text}`} />
            </label>
            <button onClick={runAnalysis} disabled={analysisLoading} className="rounded border border-violet-500 px-3 py-1.5 text-[10px] font-bold text-violet-300 disabled:opacity-40">{analysisLoading ? 'Analyzing…' : analysis ? 'Refresh AI explanation' : 'Explain with AI'}</button>
            <button onClick={loadFacts} disabled={factsLoading} className={`rounded border ${th.border} px-3 py-1.5 text-[10px] font-bold ${th.text} disabled:opacity-40`}>{factsLoading ? 'Loading…' : 'Refresh numbers'}</button>
            <button onClick={() => setAnalysisOpen(false)} className={`px-2 py-1.5 text-[10px] ${th.textMuted}`}>Close</button>
          </div>
          {analysisError && <p className="mt-3 text-[10px] text-red-400">{analysisError}</p>}
          {factsError && <p className="mt-3 text-[10px] text-red-400">{factsError}</p>}
          {(shownSnapshot || analysis) && (
            <div className="mt-3 space-y-2 text-[10px]">
              {/* LEAPS-DASH-0001: tiles and callouts are computed by rule from the snapshot (lib/leaps-analysis/dashboard.ts); no AI involved. */}
              {shownSnapshot && (
                <LeapsAnalysisDashboard
                  th={th}
                  dashboard={buildLeapsDashboard({
                    snapshot: shownSnapshot, current: shownSnapshot === analysis?.snapshot ? analysis?.current !== false : true,
                    ivRank: candidate.ivRank, ivx: candidate.ivx, pmccStart, intent: analysisPlan,
                    formatTimestamp: (iso: string) => new Date(iso).toLocaleString(),
                  })}
                />
              )}
              {analysis?.output && (
                <details className="rounded border border-violet-500/30 p-2" data-testid="leaps-full-analysis">
                  <summary className="cursor-pointer text-[10px] font-bold text-violet-300">Read full analysis · AI review: {String(analysis.output?.posture ?? analysis.status).replaceAll('_', ' ')}{analysis.snapshot?.createdAt !== shownSnapshot?.createdAt ? ' · explains an earlier snapshot' : ''}</summary>
                  <div className="mt-2 space-y-2">
                <p className={th.text}><b>Mechanics:</b> {analysis.output.mechanics}</p>
                <p className={th.text}><b>Tradeoffs:</b> {analysis.output.tradeoffs}</p>
                {analysis.output.evidence?.length > 0 && <div><b className={th.text}>Evidence</b><ul className={`ml-4 list-disc ${th.textMuted}`}>{analysis.output.evidence.map((item: any, index: number) => <li key={index}>{item.field}: {item.fact}</li>)}</ul></div>}
                {analysis.output.inferences?.length > 0 && <div><b className={th.text}>Bounded inferences</b><ul className={`ml-4 list-disc ${th.textMuted}`}>{analysis.output.inferences.map((item: any, index: number) => <li key={index}>{item.statement} <span className="text-amber-300">({item.uncertainty})</span></li>)}</ul></div>}
                {analysis.output.cautions?.length > 0 && <p className="text-amber-300"><b>Cautions:</b> {analysis.output.cautions.join(' · ')}</p>}
                {analysis.output.missing?.length > 0 && <p className={th.textMuted}><b>Missing:</b> {analysis.output.missing.join(' · ')}</p>}
                  </div>
                </details>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// Dean: the dry-run/submit gate previously failed silently ("Dry run
// failed (409)") even though the server always sends back exactly which
// gate(s) failed and why in review.qualification.gates. This surfaces
// that real reason instead of a generic status-code message.
function describeQualificationFailure(review: any): string | null {
  const gates = review?.qualification?.gates;
  if (!Array.isArray(gates)) return null;
  const problems = gates.filter((g: any) => g.status === 'fail' || g.status === 'unavailable');
  if (!problems.length) return null;
  return problems.map((g: any) => g.message).join(' · ');
}

function LeapsTradeModal({ candidate, th, deltaMin, deltaMax, dteMin, dteMax, oiMin, extrinsicPctMax, onClose }: {
  candidate: { symbol: string; expiration: string; dte: number; strike: number; delta: number | null; bid: number | null; ask: number | null; occSymbol: string | null };
  th: typeof THEMES[Theme];
  deltaMin: number;
  deltaMax: number;
  dteMin: number;
  dteMax: number;
  oiMin: number;
  extrinsicPctMax: number;
  onClose: () => void;
}) {
  const [quantity, setQuantity] = useState(1);
  const mid = candidate.bid != null && candidate.ask != null ? (candidate.bid + candidate.ask) / 2 : candidate.ask ?? candidate.bid ?? 0;
  const [entryLimit, setEntryLimit] = useState(parseFloat(mid.toFixed(2)));
  const [phase, setPhase] = useState<'confirm' | 'dryrun' | 'placing' | 'done' | 'error'>('confirm');
  const [dryRunResult, setDryRunResult] = useState<any>(null);
  const [error, setError] = useState('');
  const [orderId, setOrderId] = useState('');

  const buildLeg = (qty: number) => ({
    'instrument-type': 'Equity Option', symbol: candidate.occSymbol!, quantity: qty, action: 'Buy to Open',
  });

  const runDryRun = async () => {
    setPhase('dryrun'); setError('');
    try {
      const accountNumber = await getAccountNumber();
      const res = await fetch('/api/leaps-analysis/trade-review', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mode: 'dry-run', accountLocator: accountNumber, underlyingSymbol: candidate.symbol, occSymbol: candidate.occSymbol, quantity, limitPrice: entryLimit, deltaMin, deltaMax, dteMin, dteMax, oiMin, extrinsicPctMax }) });
      const data = await res.json();
      if (!res.ok) throw new Error(
        typeof data?.error === 'string' ? data.error
          : data?.error?.message ?? data?.errors?.[0]?.message
          ?? describeQualificationFailure(data?.review)
          ?? `Dry run failed (${res.status})`,
      );
      setDryRunResult(data?.order);
      setPhase('confirm');
    } catch (e: any) {
      setError(e.message); setPhase('error');
    }
  };

  const placeOrder = async () => {
    setPhase('placing'); setError('');
    try {
      const accountNumber = await getAccountNumber();
      const res = await fetch('/api/leaps-analysis/trade-review', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mode: 'submit', accountLocator: accountNumber, underlyingSymbol: candidate.symbol, occSymbol: candidate.occSymbol, quantity, limitPrice: entryLimit, deltaMin, deltaMax, dteMin, dteMax, oiMin, extrinsicPctMax }) });
      const data = await res.json();
      if (!res.ok) throw new Error(
        typeof data?.error === 'string' ? data.error
          : data?.error?.message ?? data?.errors?.[0]?.message
          ?? describeQualificationFailure(data?.review)
          ?? `Order failed (${res.status})`,
      );
      setOrderId(data?.order?.order?.id ?? data?.order?.id ?? 'submitted');
      setPhase('done');
    } catch (e: any) {
      setError(e.message); setPhase('error');
    }
  };

  const bpEffect = dryRunResult?.['buying-power-effect'];
  const bpChange = bpEffect?.['change-in-buying-power'];
  const cost = entryLimit * quantity * 100;

  return (
    <div className="fixed inset-0 bg-black/80 flex items-center justify-center z-[80] p-4" onClick={onClose}>
      <div className={`${th.sidebar} border ${th.border} rounded-2xl p-6 w-full max-w-xl`} onClick={e => e.stopPropagation()}>
        <div className="flex justify-between items-center mb-4">
          <h2 className={`text-sm font-bold ${th.text} tracking-widest`}>BUY LEAPS — {candidate.symbol}</h2>
          <button onClick={onClose} className="text-slate-400 hover:text-white text-xl">✕</button>
        </div>

        {!candidate.occSymbol && (
          <div className="p-3 bg-yellow-500/10 border border-yellow-600 rounded-lg mb-4">
            <p className="text-xs text-yellow-400">OCC symbol not available for this candidate — rescan to populate it.</p>
          </div>
        )}

        <div className="space-y-2 text-xs mb-4">
          <p><b>{candidate.strike.toFixed(2)}C</b> · {candidate.expiration} · {candidate.dte} DTE · Δ{candidate.delta?.toFixed(2) ?? '—'}</p>
          <p className={th.textMuted}>Bid {candidate.bid?.toFixed(2) ?? '—'} · Ask {candidate.ask?.toFixed(2) ?? '—'}</p>
        </div>

        {phase !== 'done' && (
          <>
            <label className="block text-[10px] text-neutral-400 mb-1">Quantity (contracts)</label>
            <input type="number" min={1} value={quantity} onChange={e => setQuantity(Math.max(1, parseInt(e.target.value) || 1))}
              className="w-full mb-3 rounded border border-neutral-700 bg-neutral-900 px-2 py-1.5 text-xs text-white" />
            <label className="block text-[10px] text-neutral-400 mb-1">Limit price (debit per contract)</label>
            <input type="number" step="0.01" value={entryLimit} onChange={e => setEntryLimit(parseFloat(e.target.value) || 0)}
              className="w-full mb-3 rounded border border-neutral-700 bg-neutral-900 px-2 py-1.5 text-xs text-white" />
            <p className={`text-xs mb-4 ${th.textMuted}`}>Est. cost: <b className={th.text}>${cost.toFixed(2)}</b></p>
          </>
        )}

        {error && <p className="text-xs text-red-400 mb-3">Error: {error}</p>}

        {dryRunResult && phase === 'confirm' && (
          <div className="p-3 bg-neutral-900 rounded-lg mb-4 text-xs space-y-1">
            <p className={th.textMuted}>Buying power effect: <b className={th.text}>{bpChange != null ? `$${bpChange}` : '—'}</b></p>
          </div>
        )}

        {phase === 'done' ? (
          <div className="text-center">
            <p className="text-emerald-400 font-bold mb-2">Order submitted</p>
            <p className={`text-xs ${th.textMuted} mb-4`}>Order ID: {orderId}</p>
            <button onClick={onClose} className="w-full py-2 rounded-lg border border-neutral-700 text-xs font-bold">Close</button>
          </div>
        ) : (
          <div className="flex gap-2">
            <button onClick={onClose} className="flex-1 py-2 rounded-lg border border-neutral-700 text-xs font-bold">Cancel</button>
            {!dryRunResult ? (
              <button onClick={runDryRun} disabled={!candidate.occSymbol || phase === 'dryrun'}
                className="flex-1 py-2 rounded-lg border border-cyan-500 text-cyan-300 text-xs font-bold disabled:opacity-40">
                {phase === 'dryrun' ? 'Checking...' : 'Review Order'}
              </button>
            ) : (
              <button onClick={placeOrder} disabled={phase === 'placing'}
                className="flex-1 py-2 rounded-lg border border-emerald-500 bg-emerald-500/10 text-emerald-300 text-xs font-bold disabled:opacity-40">
                {phase === 'placing' ? 'Submitting...' : 'Submit Order'}
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function TradeModal({ result, th, onClose, qualification, scanCompletedAt }: {
  result: ScreenResult; th: typeof THEMES[Theme]; onClose: () => void;
  /** When the scan that produced this result completed; the entry snapshot's evidence time when the candidate has no quote time. */
  scanCompletedAt?: number | null;
  /** QUAL-STATES-0001: the scan's verdict on this trade (Ranked and Targeted spreads); anything but Qualified must be acknowledged. */
  qualification?: { derivation: QualificationDerivation; checks: ScreenResult['checks']; scanMode: 'rank' | 'targeted' } | null;
}) {
  const c = result.bestCandidate!;
  const [qualAcknowledged, setQualAcknowledged] = useState(false);
  const qualGateBlocking = qualificationGateBlocking(qualification?.derivation, qualAcknowledged);
  const entryQualificationRecord = () => qualification
    ? buildEntryQualification({
        state: qualification.derivation.state,
        failing: qualification.derivation.failing,
        warning: qualification.derivation.warning,
        reasonFor: key => reasonText(key, qualification.checks),
        acknowledged: qualAcknowledged,
        at: new Date().toISOString(),
        scanMode: qualification.scanMode,
      })
    : undefined;
  const [quantity, setQuantity] = useState(1);
  const [phase, setPhase] = useState<'confirm' | 'dryrun' | 'placing' | 'done' | 'error'>('confirm');
  const [dryRunResult, setDryRunResult] = useState<any>(null);
  const [error, setError] = useState('');
  const [orderId, setOrderId] = useState<string>('');
  const [entryContextWarning, setEntryContextWarning] = useState('');
  // ENTRY-WALK-0001: opt-in per order, off by default; credit spreads only (PMCC is a debit and is not walked in v1).
  const [walkOn, setWalkOn] = useState(false);
  const walk = useEntryWalk();
  // ORDER-TICK-0001: the option root's tick table, so the profit target and stop are sent at prices the exchange accepts.
  const [chainTickTable, setChainTickTable] = useState<TickTable | null>(null);
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const token = await getAccessToken();
        const firstLegSymbol = String(buildOrderLegs(result, c)[0]?.symbol ?? '');
        const table = tickTableFromNestedChain(await ttFetch(`/option-chains/${encodeURIComponent(result.symbol)}/nested`, token), firstLegSymbol);
        if (!cancelled) setChainTickTable(table);
      } catch { if (!cancelled) setChainTickTable(null); }
    })();
    return () => { cancelled = true; };
  }, [result.symbol, c.shortOccSymbol]);
  // TICK-0002: the broker's stated tick is remembered per option root and is a floor under the chain's table. PMCC (a debit) is
  // left exactly as it was.
  const tickRoot = optionRootOf(String(buildOrderLegs(result, c)[0]?.symbol ?? ''));
  const [learnedTick, setLearnedTick] = useState<number | null>(() => learnedBrokerTick(tickRoot));
  const tickTable = useMemo(() => effectiveTickTable(chainTickTable, tickRoot), [chainTickTable, tickRoot, learnedTick]); // eslint-disable-line react-hooks/exhaustive-deps
  const [tickNote, setTickNote] = useState('');
  /** A rejected LIVE order is never resent automatically; the broker's tick is only remembered, and the trader is told. */
  const liveRejection = (data: any, fallback: string): string => {
    const base = data?.error?.message ?? data?.errors?.[0]?.message ?? fallback;
    if (isTokenRejection(null, base)) { invalidateAccessToken(); return `${base} Your session was refreshed; nothing was resent. Review the order and place it again.`; }
    const note = describeLearnedTick(tickRoot, base);
    setLearnedTick(learnedBrokerTick(tickRoot));
    return note ? `${base} ${note}` : base;
  };
  const [quoteValidation, setQuoteValidation] = useState<{ at: number; executableCredit: number; maxAgeSeconds: number } | null>(null);
  const [validationNow, setValidationNow] = useState(Date.now());
  const isPMCC = c.strategy === 'PMCC';

  const defaultEntryPrice = isPMCC ? (c.netDebit ?? 0) : (c.totalCredit ?? c.credit);
  const [entryLimit, setEntryLimit] = useState(parseFloat(defaultEntryPrice.toFixed(2)));
  // TICK-0002: a credit entry shown is the entry sent, so it is snapped (down) to the tick in force when that table changes.
  useEffect(() => { if (!isPMCC) setEntryLimit(v => snapEntryCredit(v, tickTable)); }, [tickTable]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!quoteValidation) return;
    const timer = window.setInterval(() => setValidationNow(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, [quoteValidation]);

  const validationFresh = quoteValidation != null && validationNow - quoteValidation.at <= 15_000;

  const [gtcPct, setGtcPct] = useState(50);
  const [stopMultiple, setStopMultiple] = useState(2);
  // Exits must be based on the order's actual entry limit, not the scan's
  // original quote. If the trader adjusts the entry price, the bracket stays
  // aligned with the credit they are asking the broker to fill.
  const exitCredit = entryLimit;
  const { profitBuyback: gtcBuyback, stopTrigger, stopLimit } = bracketForPrice(exitCredit, gtcPct, stopMultiple, tickTable);
  const stopCreditPct = Math.round(stopMultiple * 100);
  const stopPnlPct = Math.round((1 - stopMultiple) * 100);

  const otmPct = (() => {
    if (result.price == null) return null;
    const price = result.price;
    if (c.strategy === 'BCS') return ((c.shortStrike - price) / price) * 100;
    if (c.strategy === 'BPS') return ((price - c.shortStrike) / price) * 100;
    if (c.strategy === 'IC' && c.shortCallStrike != null) {
      return Math.min(
        ((price - c.shortStrike) / price) * 100,
        ((c.shortCallStrike - price) / price) * 100
      );
    }
    return null;
  })();
  // ENTRY-0001: no standalone OTM percentage threshold is approved for entry
  // advice. Show the raw cushion with delta/DTE instead of deriving a pass/fail.
  const otmGateBlocking = false;
  const emClearancePct = calcEmClearancePct(result);
  const earningsWithinExpiry = (() => {
    if (!result.earningsDate || !c.expiration) return false;
    // EARNINGS-DATEBASIS-0001: New York calendar basis (bad data stays false).
    return earningsOnOrBeforeExpiration(result.earningsDate, c.expiration) === true;
  })();

  const hasOccSymbols = isPMCC 
    ? !!((c.shortOccSymbolPMCC || c.shortOccSymbol) && (c.longOccSymbolPMCC || c.longOccSymbol))
    : !!(c.shortOccSymbol && c.longOccSymbol && (c.strategy !== 'IC' || (c.shortCallOccSymbol && c.longCallOccSymbol)));

  const tradeCostOrCredit = entryLimit * quantity;
  const maxLoss = isPMCC 
    ? tradeCostOrCredit * 100 
    : (c.spreadWidth - (c.totalCredit ?? c.credit)) * quantity * 100;

  const buildOtocoPayload = (qty: number, entry: number = entryLimit, table: TickTable | null = tickTable) => {
    const bracket = entry === entryLimit && table === tickTable ? { profitBuyback: gtcBuyback, stopTrigger, stopLimit } : bracketForPrice(entry, gtcPct, stopMultiple, table);
    return buildCreditEntryOtoco({
      entryCredit: entry,
      profitBuyback: bracket.profitBuyback,
      stopTrigger: bracket.stopTrigger,
      stopLimit: bracket.stopLimit,
      quantity: qty,
      legs: buildOrderLegs(result, c),
    });
  };

  // Scan-time prices are ideas, not executable evidence. This reads the exact
  // option legs at validation time and uses natural-side pricing so a ticket
  // never presents a midpoint-only credit as current execution evidence.
  const refreshExecutionQuotes = async (expectedCredit?: number) => {
    // Options cannot be reliably refreshed outside the regular session. Say
    // that plainly instead of making a trader infer a market closure from an
    // otherwise ambiguous stale-quote error.
    if (derivePmccMarketSession(new Date()) !== 'open') {
      throw new Error('Market is closed. Live executable quotes cannot be validated. Refresh during regular market hours before placing this order.');
    }
    const legs = buildOrderLegs(result, c);
    const symbols = legs.map(leg => String(leg.symbol)).filter(Boolean);
    if (symbols.length !== legs.length) throw new Error('Exact option symbols are required to refresh this order. Rescan the candidate.');
    const token = await getAccessToken();
    const quotes = await getExecutableOptionQuotes(symbols, token);
    const quoteBySymbol = new Map(quotes.map(quote => [quote.symbol, quote]));
    let executableCredit = 0;
    let maxAgeSeconds = 0;
    for (const leg of legs) {
      const quote = quoteBySymbol.get(String(leg.symbol));
      if (quote?.bid == null || quote.ask == null || quote.bid <= 0 || quote.ask < quote.bid || quote.ageSeconds == null || quote.ageSeconds > 15) {
        throw new Error('Live quotes are unavailable, crossed, or older than 15 seconds. This order cannot be placed from stale scan data.');
      }
      maxAgeSeconds = Math.max(maxAgeSeconds, quote.ageSeconds);
      executableCredit += String(leg.action).startsWith('Sell') ? quote.bid : -quote.ask;
    }
    executableCredit = Number(executableCredit.toFixed(2));
    if (expectedCredit != null && Math.abs(executableCredit - expectedCredit) >= 0.01) {
      throw new Error(`Market moved from the last validation ($${expectedCredit.toFixed(2)} to $${executableCredit.toFixed(2)} executable credit). Refresh and validate again.`);
    }
    setQuoteValidation({ at: Date.now(), executableCredit, maxAgeSeconds });
    return executableCredit;
  };

  // TRADE-ENTRY-SNAPSHOT-0001 -- Iron Condor capture, parallel to the
  // BPS/BCS path below but its own separate function per Ian's decision.
  // Known real gap: the current candidate structure (SpreadCandidate)
  // only tracks one shared shortDelta/shortIv/shortBid/shortAsk for IC,
  // not separate put-side and call-side values -- those fields go here
  // (put side, since that's what's actually populated), and the
  // call-side-specific evidence fields are honestly marked unavailable
  // rather than guessed. Capturing real call-side quote/delta/IV data
  // would need its own separate scan-pipeline enhancement.
  const persistPendingIronCondorEntry = async (accountId: string, brokerOrderId: string, openingOrderIds: string[], plan?: { gtcBuyback: number; stopTrigger: number }) => {
    if (c.strategy !== 'IC') return;
    const at = new Date().toISOString();
    const quoteAt = entryEvidenceAsOf(c.quoteFetchedAt, scanCompletedAt);
    const evidence = (value: number | null | undefined, source: string, asOf: string | null = quoteAt) => value == null || !asOf ? unavailableEvidence<number>('Entry quote timestamp unavailable') : availableEvidence(value, source, asOf);
    const scored = scoreCandidate(result, getSavedRankConfig());
    const scoreEvidence = (value: number | undefined) => scored && value != null ? availableEvidence(value, 'scoreCandidate at entry', at) : unavailableEvidence<number>('Score could not be computed at entry');
    const response = await fetch('/api/entry-context/pending-ic', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        accountId, brokerOrderId, openingOrderIds, submittedAt: at, strategy: 'IC', symbol: result.symbol, expiration: c.expiration,
        putShortStrike: c.shortStrike, putLongStrike: c.longStrike,
        callShortStrike: c.shortCallStrike, callLongStrike: c.longCallStrike, quantity,
        fillPrice: unavailableEvidence('Aggregate spread fill is unavailable until broker execution evidence is captured'),
        underlyingPrice: evidence(result.price, 'scan underlying quote'),
        putShortDelta: evidence(c.shortDelta, 'scan option chain'),
        callShortDelta: unavailableEvidence('Call-side delta is not separately tracked by the current scan pipeline'),
        putShortLegIv: evidence(c.shortIv, 'scan option chain'),
        callShortLegIv: unavailableEvidence('Call-side IV is not separately tracked by the current scan pipeline'),
        ivr: evidence(result.ivr, 'market metrics'), underlyingIv: unavailableEvidence('Underlying IV was not supplied by the scan result'),
        expectedMove: evidence(c.expectedMove, 'scan expected-move formula'),
        earningsDate: result.earningsDate && quoteAt ? availableEvidence(result.earningsDate, 'market metrics', quoteAt) : unavailableEvidence('Earnings date or timestamp unavailable'),
        putQuoteBid: evidence(c.shortBid, 'scan option chain'), putQuoteAsk: evidence(c.shortAsk, 'scan option chain'),
        callQuoteBid: unavailableEvidence('Call-side quote is not separately tracked by the current scan pipeline'),
        callQuoteAsk: unavailableEvidence('Call-side quote is not separately tracked by the current scan pipeline'),
        scoreMomentum: scoreEvidence(scored?.dims.momentum), scoreIvr: scoreEvidence(scored?.dims.ivr),
        scoreEmClearance: scoreEvidence(scored?.dims.emClearance), scoreRange: scoreEvidence(scored?.dims.range),
        scoreTechnical: scoreEvidence(scored?.dims.technical), scoreLiquidity: scoreEvidence(scored?.dims.liquidity),
        scoreBuffer: scoreEvidence(scored?.dims.buffer), scoreStrategyAlignment: scoreEvidence(scored?.dims.strategyAlignment),
        scoreDeltaQuality: scoreEvidence(scored?.dims.deltaQuality), scoreComposite: scoreEvidence(scored?.score),
        profitTarget: availableEvidence(plan?.gtcBuyback ?? gtcBuyback, 'order plan at entry', at),
        stopLoss: availableEvidence(plan?.stopTrigger ?? stopTrigger, 'order plan at entry', at),
        stopLossPct: availableEvidence(stopPnlPct, 'order plan at entry', at),
        entryQualification: entryQualificationRecord(),
      }),
    });
    if (!response.ok) throw new Error('Order was accepted, but entry context could not be saved.');
  };

  const persistPendingEntry = async (accountId: string, brokerOrderId: string, openingOrderIds: string[], plan?: { gtcBuyback: number; stopTrigger: number }) => {
    if (c.strategy !== 'BPS' && c.strategy !== 'BCS') return;
    const at = new Date().toISOString();
    const quoteAt = entryEvidenceAsOf(c.quoteFetchedAt, scanCompletedAt);
    const evidence = (value: number | null | undefined, source: string, asOf: string | null = quoteAt) => value == null || !asOf ? unavailableEvidence<number>('Entry quote timestamp unavailable') : availableEvidence(value, source, asOf);
    // TRADE-ENTRY-SNAPSHOT-0001 -- compute the engine's own score breakdown
    // at the moment of entry, regardless of which scan mode the trade was
    // browsed under (Filter/Rank/Targeted all use the same underlying
    // scoreCandidate, matching the existing scoreCandidateLocal pattern
    // used elsewhere in this file). This is what the engine said about
    // this specific trade when it was actually placed -- not recomputed
    // later, and not skipped just because the trade came from a mode that
    // doesn't display a composite score.
    const scored = scoreCandidate(result, getSavedRankConfig());
    const scoreEvidence = (value: number | undefined) => scored && value != null ? availableEvidence(value, 'scoreCandidate at entry', at) : unavailableEvidence<number>('Score could not be computed at entry');
    const response = await fetch('/api/entry-context/pending', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        accountId, brokerOrderId, openingOrderIds, submittedAt: at, strategy: c.strategy, symbol: result.symbol, expiration: c.expiration,
        shortStrike: c.shortStrike, longStrike: c.longStrike, quantity,
        // A submitted limit is planning evidence, not a broker-confirmed fill.
        // Do not relabel it during later snapshot promotion.
        fillPrice: unavailableEvidence('Aggregate spread fill is unavailable until broker execution evidence is captured'), underlyingPrice: evidence(result.price, 'scan underlying quote'),
        shortDelta: evidence(c.shortDelta, 'scan option chain'), shortLegIv: evidence(c.shortIv, 'scan option chain'),
        ivr: evidence(result.ivr, 'market metrics'), underlyingIv: unavailableEvidence('Underlying IV was not supplied by the scan result'),
        expectedMove: evidence(c.expectedMove, 'scan expected-move formula'),
        earningsDate: result.earningsDate && quoteAt ? availableEvidence(result.earningsDate, 'market metrics', quoteAt) : unavailableEvidence('Earnings date or timestamp unavailable'),
        quoteBid: evidence(c.shortBid, 'scan option chain'), quoteAsk: evidence(c.shortAsk, 'scan option chain'),
        quoteMid: c.shortBid != null && c.shortAsk != null ? availableEvidence((c.shortBid + c.shortAsk) / 2, 'scan option chain', at) : unavailableEvidence('Short-leg quote unavailable'),
        scoreMomentum: scoreEvidence(scored?.dims.momentum), scoreIvr: scoreEvidence(scored?.dims.ivr),
        scoreEmClearance: scoreEvidence(scored?.dims.emClearance), scoreRange: scoreEvidence(scored?.dims.range),
        scoreTechnical: scoreEvidence(scored?.dims.technical), scoreLiquidity: scoreEvidence(scored?.dims.liquidity),
        scoreBuffer: scoreEvidence(scored?.dims.buffer), scoreStrategyAlignment: scoreEvidence(scored?.dims.strategyAlignment),
        scoreDeltaQuality: scoreEvidence(scored?.dims.deltaQuality), scoreComposite: scoreEvidence(scored?.score),
        profitTarget: availableEvidence(plan?.gtcBuyback ?? gtcBuyback, 'order plan at entry', at),
        stopLoss: availableEvidence(plan?.stopTrigger ?? stopTrigger, 'order plan at entry', at),
        stopLossPct: availableEvidence(stopPnlPct, 'order plan at entry', at),
        entryQualification: entryQualificationRecord(),
      }),
    });
    if (!response.ok) throw new Error('Order was accepted, but entry context could not be saved.');
  };

  const runDryRun = async () => {
    setPhase('dryrun'); setError(''); setTickNote('');
    try {
      await refreshExecutionQuotes();
      const token = await getAccessToken();
      const accountNumber = await getAccountNumber();
      const dryRunUrl = `https://api.tastytrade.com/accounts/${accountNumber}/complex-orders/dry-run`;
      const dryRunInit = (payload: unknown, accessToken: string = token) => ({
        method: 'POST', headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
      });
      if (isPMCC) {
        const payload = buildOtocoPayload(quantity);
        const res = await fetch(dryRunUrl, dryRunInit(payload));
        const data = await res.json();
        if (!res.ok) throw new Error(`${brokerErrorText(data, `Dry run failed (${res.status})`)} ${describeOrderPrices(payload, tickTable)}`);
        setDryRunResult(data?.data);
        setPhase('confirm');
        return;
      }
      // TICK-0002: a dry run the broker rejects for its tick is retried ONCE at the tick it names. A dry run places nothing, so the
      // retry is safe; a live order is never resent automatically.
      const healed = await postWithTickHeal({
        root: tickRoot, chainTable: chainTickTable, entry: entryLimit,
        build: (entry, table) => buildOtocoPayload(quantity, entry, table),
        post: async payload => {
          // TOKEN-0001: a token the broker refuses is replaced and this dry run is sent once more (a dry run places nothing).
          const { response } = await sendWithTokenRetry(async tk => {
            const res = await fetch(dryRunUrl, dryRunInit(payload, tk));
            const data = await res.json();
            const message = res.ok ? '' : brokerErrorText(data, `Dry run failed (${res.status})`);
            return { response: { ok: res.ok, message, data }, tokenRejected: !res.ok && isTokenRejection(res.status, message) };
          }, { getToken: getAccessToken });
          return response;
        },
      });
      setLearnedTick(learnedBrokerTick(tickRoot));
      setEntryLimit(healed.entry);
      if (!healed.ok) {
        const detail = healed.firstMessage ? `${healed.firstMessage} Retried once at the broker's tick: ${healed.message}` : healed.message;
        throw new Error(`${detail} ${describeOrderPrices(healed.payload, healed.table)}`);
      }
      setTickNote(describeHeal(tickRoot, healed.healed) ?? '');
      setDryRunResult((healed.data as any)?.data);
      setPhase('confirm');
    } catch (e: any) {
      setError(e.message); setPhase('error');
    }
  };

  // ENTRY-WALK-0001: places the first order near the ask, then steps toward the mid (see lib/entry-walk). The normal
  // placeOrder below is untouched; with "Walk the price" off nothing here runs. The "market moved" equality check against
  // the bid does not apply to a walk (it sits above the bid on purpose): each step instead re-checks a fresh quote against
  // the walk's own floor, and a quote older than 15 seconds still stops it.
  const placeWalkedOrder = async () => {
    setPhase('placing'); setError('');
    try {
      if (qualGateBlocking) throw new Error('Acknowledge the scan warnings before placing this order.');
      if (!quoteValidation || Date.now() - quoteValidation.at > 15_000) throw new Error('Validation has expired. Refresh and validate the current market before placing this order.');
      if (derivePmccMarketSession(new Date()) !== 'open') throw new Error('Market is closed. Live executable quotes cannot be validated. Refresh during regular market hours before placing this order.');
      const legs = buildOrderLegs(result, c);
      const walkLegs = legs.map(leg => ({ symbol: String(leg.symbol), action: String(leg.action) }));
      if (walkLegs.some(leg => !leg.symbol)) throw new Error('Exact option symbols are required to refresh this order. Rescan the candidate.');
      const token = await getAccessToken();
      const quote = netQuoteFromLegs(walkLegs, await getExecutableOptionQuotes(walkLegs.map(leg => leg.symbol), token));
      if (!quote || quote.ageSeconds == null || quote.ageSeconds > 15) throw new Error('Live quotes are unavailable, crossed, or older than 15 seconds. This order cannot be placed from stale scan data.');
      let fetchedTickTable: TickTable | null = null;
      try { fetchedTickTable = tickTableFromNestedChain(await ttFetch(`/option-chains/${encodeURIComponent(result.symbol)}/nested`, token), walkLegs[0].symbol); } catch { fetchedTickTable = null; }
      const tickTable = effectiveTickTable(fetchedTickTable, tickRoot); // TICK-0002: the chain's table with the broker's learned tick as a floor
      // WALK-WIDTH-0001: spreads use the scan's own price-based width limit (a $0.50 limit on $100+ stocks), not a flat $0.10.
      const ladder = buildWalkLadder({ side: 'credit', netBid: quote.netBid, netAsk: quote.netAsk, legSpreads: quote.legSpreads, minCredit: null, tickTable, maxLegSpread: result.price != null ? getBidAskMax(result.price) : null });
      if (!ladder.ok) throw new Error(`Price walking is off for this order. ${ladder.message} Untick "Walk the price" to place it normally.`);
      const accountNumber = await getAccountNumber();
      const buildPayload = (price: number) => buildCreditEntryOtoco({ ...bracketForPrice(price, gtcPct, stopMultiple, tickTable), quantity, legs });
      const persist = async (response: any, price: number) => {
        const id = String(response?.data?.['complex-order']?.id ?? response?.data?.order?.id ?? 'submitted');
        const triggerId = response?.data?.['complex-order']?.['trigger-order']?.id;
        const openingOrderIds = triggerId == null ? [] : [String(triggerId)];
        const bracket = bracketForPrice(price, gtcPct, stopMultiple, tickTable);
        const plan = { gtcBuyback: bracket.profitBuyback, stopTrigger: bracket.stopTrigger };
        setOrderId(id);
        try { await persistPendingEntry(accountNumber, id, openingOrderIds, plan); await persistPendingIronCondorEntry(accountNumber, id, openingOrderIds, plan); }
        catch (entryContextError) {
          console.warn(entryContextError);
          setEntryContextWarning('Order submitted, but entry context could not be saved. No snapshot will be claimed unless broker evidence is later captured.');
        }
      };
      const firstPrice = ladder.prices[0];
      const res = await fetch(`https://api.tastytrade.com/accounts/${accountNumber}/complex-orders`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(buildPayload(firstPrice)),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(liveRejection(data, `Order failed (${res.status})`));
      const firstOrderId = data?.data?.['complex-order']?.id;
      if (firstOrderId == null) throw new Error('The broker did not return an order id. Check Pending orders before trying again.');
      await persist(data, firstPrice);
      setPhase('done');
      const outcome = await walk.start({
        ladder: ladder.prices,
        firstOrderId: String(firstOrderId),
        config: {
          accountNumber, legs: walkLegs, tickTable, getToken: getAccessToken, fetchQuotes: getExecutableOptionQuotes,
          buildPayload, onSubmitted: persist,
        },
      });
      if (outcome.kind === 'filled') {
        recordWalkFill(buildFillRecord({
          symbol: result.symbol, strategy: c.strategy, quantity, fillPrice: outcome.price,
          bid: quote.netBid, mid: (quote.netBid + quote.netAsk) / 2, firstPrice,
        }));
      }
    } catch (e: any) {
      setError(e.message); setPhase('error');
    }
  };

  const placeOrder = async () => {
    if (walkOn && !isPMCC) { await placeWalkedOrder(); return; }
    setPhase('placing'); setError('');
    try {
      if (qualGateBlocking) throw new Error('Acknowledge the scan warnings before placing this order.');
      if (!quoteValidation || Date.now() - quoteValidation.at > 15_000) throw new Error('Validation has expired. Refresh and validate the current market before placing this order.');
      await refreshExecutionQuotes(quoteValidation.executableCredit);
      const token = await getAccessToken();
      const accountNumber = await getAccountNumber();
      const payload = buildOtocoPayload(quantity);
      const res = await fetch(`https://api.tastytrade.com/accounts/${accountNumber}/complex-orders`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(liveRejection(data, `Order failed (${res.status})`));
      const submittedOrderId = data?.data?.['complex-order']?.id ?? data?.data?.order?.id ?? 'submitted';
      const acknowledgedComplexOrder = data?.data?.['complex-order'];
      // OTO's trigger order is the entry; `orders` are contingent exits and
      // must never be treated as opening-fill evidence.
      const openingOrderIds = [acknowledgedComplexOrder?.['trigger-order']]
        .map((order: { id?: string | number }) => order?.id == null ? null : String(order.id))
        .filter((id: string | null): id is string => Boolean(id));
      setOrderId(submittedOrderId);
      // ENTRY-0001A: this records planning/quote evidence only. The immutable
      // trade snapshot is still created later, only after broker fills confirm.
      try { await persistPendingEntry(accountNumber, String(submittedOrderId), openingOrderIds); await persistPendingIronCondorEntry(accountNumber, String(submittedOrderId), openingOrderIds); }
      catch (entryContextError) {
        console.warn(entryContextError);
        setEntryContextWarning('Order submitted, but entry context could not be saved. No snapshot will be claimed unless broker evidence is later captured.');
      }
      setPhase('done');
    } catch (e: any) {
      setError(e.message); setPhase('error');
    }
  };

  const bpEffect = dryRunResult?.['buying-power-effect'];
  const bpChange = bpEffect?.['change-in-buying-power'];
  const bpEffect2 = bpEffect?.['change-in-buying-power-effect'];
  const marginReq = bpEffect?.['change-in-margin-requirement'];

  return (
    <div className="fixed inset-0 bg-black/80 flex items-center justify-center z-[70] p-4">
      <div className={`${th.sidebar} border ${th.border} rounded-2xl p-6 w-full max-w-xl max-h-[92vh] overflow-y-auto`} onClick={e => e.stopPropagation()}>
        <div className="flex justify-between items-center mb-4">
          <h2 className={`text-sm font-bold ${th.text} tracking-widest`}>PLACE ORDER — {result.symbol}</h2>
          <MarketLinksMenu />
          <button onClick={onClose} disabled={walk.running} className="text-slate-400 hover:text-white text-xl disabled:opacity-30">✕</button>
        </div>

        {!hasOccSymbols && (
          <div className="p-3 bg-yellow-500/10 border border-yellow-600 rounded-lg mb-4">
            <p className="text-xs text-yellow-400">OCC symbols not available for this setup — rescan to populate them.</p>
          </div>
        )}

        <div className={`${th.card} border ${th.border} rounded-xl p-4 mb-4 space-y-2`}>
          <div className="flex justify-between text-xs">
            <span className={th.textFaint}>Strategy</span>
            <span className={`font-bold ${c.strategy === 'BPS' ? 'text-emerald-400' : c.strategy === 'BCS' ? 'text-red-400' : 'text-purple-400'}`}>{c.strategy}</span>
          </div>
          <div className="flex justify-between text-xs">
            <span className={th.textFaint}>Strikes</span>
            <span className={th.text}>{c.shortStrike} / {c.longStrike}{c.strategy === 'IC' ? ` · ${c.shortCallStrike} / ${c.longCallStrike}` : ''}</span>
          </div>
          <div className="flex justify-between text-xs">
            <span className={th.textFaint}>Expiry</span>
            <span className={th.text}>{c.expiration} ({c.dte}d)</span>
          </div>
          <div className="flex justify-between text-xs items-center">
            <span className={th.textFaint}>Entry limit / contract</span>
            <div className="flex items-center gap-1">
              <button onClick={() => setEntryLimit(v => isPMCC ? parseFloat(Math.max(0.01, v - 0.05).toFixed(2)) : stepByTick(v, -1, tickTable))} className={`w-5 h-5 rounded border ${th.border} ${th.textMuted} text-xs ac-hover-border`}>−</button>
              <span className={`${isPMCC ? 'text-red-400' : 'text-emerald-400'} font-bold text-xs w-12 text-center`}>${entryLimit.toFixed(2)}</span>
              <button onClick={() => setEntryLimit(v => isPMCC ? parseFloat((v + 0.05).toFixed(2)) : stepByTick(v, 1, tickTable))} className={`w-5 h-5 rounded border ${th.border} ${th.textMuted} text-xs ac-hover-border`}>+</button>
            </div>
          </div>
          {tickNote && <div className="text-[10px] text-amber-300" data-testid="tick-note">{tickNote}</div>}
          <div className="flex justify-between text-xs">
            <span className={th.textFaint}>Order type</span>
            <span className={th.text}>{isPMCC ? 'Net Debit' : 'Net Credit'} Limit · GTC</span>
          </div>
          <div className="flex justify-between text-[10px] pt-1">
            <span className={th.textFaint}>Execution evidence</span>
            <span className={validationFresh ? 'text-emerald-400' : 'text-amber-300'}>
              {validationFresh
                ? `Validated just now · $${quoteValidation.executableCredit.toFixed(2)} executable credit`
                : 'Quotes from scan · refresh required before order'}
            </span>
          </div>
        </div>

        {!isPMCC && phase !== 'done' && (
          <WalkCheckbox checked={walkOn} onChange={setWalkOn} disabled={phase === 'placing'} />
        )}

        {!isPMCC && (c.strategy === 'BPS' || c.strategy === 'BCS') && (
          <div className={`${th.card} border ${th.border} rounded-xl p-4 mb-4 space-y-2`}>
            <p className="text-[10px] font-bold tracking-widest text-cyan-300">ENTRY CONTEXT · ADVISORY</p>
            <div className="flex justify-between text-xs"><span className={th.textFaint}>Short-strike cushion</span><span className={otmPct == null ? th.textFaint : getOtmColor(otmPct, result.ivr, result.underlyingType === 'etf' || result.underlyingType === 'index')}>{otmPct == null ? 'Unavailable' : `${otmPct.toFixed(1)}% OTM`}</span></div>
            <div className="flex justify-between text-xs"><span className={th.textFaint}>Expected move (1 SD)</span><span className={th.textMuted}>{c.expectedMove == null || result.price == null || result.price <= 0 ? 'Unavailable' : `±${(c.expectedMove / result.price * 100).toFixed(1)}%${emClearancePct == null ? '' : ` · strike ${Math.abs(emClearancePct).toFixed(1)}% ${emClearancePct >= 0 ? 'outside' : 'inside'}`}`}</span></div>
            <RsiLine symbol={result.symbol} th={th} />
            <div className="flex justify-between text-xs"><span className={th.textFaint}>Short delta / DTE</span><span className={th.text}>{c.shortDelta != null ? `${Math.abs(c.shortDelta).toFixed(2)} / ${c.dte}d` : `Unavailable / ${c.dte}d`}</span></div>
            <div className="flex justify-between text-xs"><span className={th.textFaint}>IVR</span><span className={result.ivr == null ? th.textFaint : th.text}>{result.ivr == null ? 'Unavailable' : `${result.ivr.toFixed(0)}%`}</span></div>
            <div className="flex justify-between text-xs"><span className={th.textFaint}>Earnings</span><span className={result.checks?.earnings && result.checks.earnings.status !== 'pass' ? 'text-amber-300' : th.textFaint}>{result.checks?.earnings?.value ?? (result.earningsDate ?? 'Unavailable')}</span></div>
            <div className="flex justify-between text-xs"><span className={th.textFaint}>Quote evidence</span><span className={c.shortBid != null && c.shortAsk != null && c.longBid != null && c.longAsk != null ? th.text : th.textFaint}>{c.shortBid != null && c.shortAsk != null && c.longBid != null && c.longAsk != null ? 'Both legs quoted' : 'Unavailable'}</span></div>
            {earningsWithinExpiry && <p className="text-[9px] text-amber-300">Advisory: earnings falls within this position’s expiration window.</p>}
            <p className={`text-[9px] ${th.textFaint}`}>Context informs the entry; it does not predict outcome or block the order.</p>
          </div>
        )}

        <div className="flex items-center gap-3 mb-4">
          <span className={`text-xs ${th.textFaint}`}>Contracts</span>
          <div className="flex items-center gap-2">
            <button onClick={() => setQuantity(q => Math.max(1, q - 1))} className={`w-7 h-7 rounded border ${th.border} ${th.textMuted} ac-hover-border text-sm`}>−</button>
            <span className={`text-sm font-bold ${th.text} w-6 text-center`}>{quantity}</span>
            <button onClick={() => setQuantity(q => Math.min(20, q + 1))} className={`w-7 h-7 rounded border ${th.border} ${th.textMuted} ac-hover-border text-sm`}>+</button>
          </div>
          <div className="ml-auto text-right">
            <p className={`${isPMCC ? 'text-red-400' : 'text-emerald-400'} font-bold text-sm`}>${tradeCostOrCredit.toFixed(2)} {isPMCC ? 'debit' : 'credit'}</p>
            <p className={`text-[10px] ${th.textFaint}`}>Max loss ~${maxLoss.toFixed(0)}</p>
          </div>
        </div>
        {/* OBP-LINE-0001: a defined-risk spread ties up about its max loss; a PMCC debit costs the debit. */}
        <BuyingPowerLine required={maxLoss} labelClass={th.textFaint} valueClass={th.text} />

        {/* GTC Profit Target */}
        <div className={`${th.card} border ${th.border} rounded-xl p-4 mb-3`}>
          <div className="flex items-center justify-between mb-2">
            <p className="text-[10px] font-bold tracking-widest text-emerald-400">OCO EXIT ORDERS</p>
            <span className={`text-[9px] ${th.textFaint}`}>closes at ${gtcBuyback.toFixed(2)} debit</span>
          </div>
          <p className={`mb-2 text-[9px] ${th.textFaint}`}>Both exits are contingent on the entry filling; when either exit fills, the other cancels.</p>
          <p className="text-[10px] font-bold tracking-widest text-emerald-400">PROFIT TARGET</p>
          <div className="flex items-center gap-2">
            {[25, 50, 65, 75].map(pct => (
              <button key={pct} onClick={() => setGtcPct(pct)}
                className={`flex-1 py-1.5 rounded text-[10px] font-bold border transition-colors ${gtcPct === pct ? 'bg-emerald-600 border-emerald-500 text-white' : `${th.border} ${th.textFaint} hover:border-emerald-600`}`}>
                {pct}%
              </button>
            ))}
          </div>
          <p className={`text-[9px] ${th.textFaint} mt-2`}>Buy to close at ${gtcBuyback.toFixed(2)} · {gtcPct}% profit captured from ${exitCredit.toFixed(2)} entry credit</p>
          <div className={`my-3 border-t ${th.border}`} />
          <div className="flex items-center justify-between gap-2">
            <p className="text-[10px] font-bold tracking-widest text-orange-400">STOP LOSS</p>
            <span className={`text-[9px] ${th.textFaint}`}>trigger ${stopTrigger.toFixed(2)} · {stopCreditPct}% credit</span>
          </div>
          <div className="mt-2 flex items-center gap-2">
            {[1.5, 2, 2.5].map(multiple => (
              <button key={multiple} onClick={() => setStopMultiple(multiple)}
                className={`flex-1 py-1.5 rounded text-[10px] font-bold border transition-colors ${stopMultiple === multiple ? 'bg-orange-600 border-orange-500 text-white' : `${th.border} ${th.textFaint} hover:border-orange-600`}`}>
                {multiple.toFixed(1)}×
              </button>
            ))}
            <label className="sr-only" htmlFor="entry-stop-multiple">Stop multiple of entry credit</label>
            <input id="entry-stop-multiple" type="number" min="1.5" max="3" step="0.1" value={stopMultiple}
              onChange={event => setStopMultiple(Math.min(3, Math.max(1.5, Number(event.target.value) || 2)))}
              className={`w-16 rounded border ${th.border} ${th.input} px-2 py-1.5 text-[10px] text-orange-300 focus:outline-none focus:ring-2 focus:ring-orange-400`} aria-label="Stop multiple of entry credit" />
          </div>
          <p className={`text-[9px] ${th.textFaint} mt-2`}>Stop-limit buy to close: triggers at ${stopTrigger.toFixed(2)} debit ({stopCreditPct}% of credit / {stopPnlPct}% P/L), then permits a limit up to ${stopLimit.toFixed(2)} debit.</p>
        </div>

        {qualification && phase !== 'done' && (
          <OrderOverrideAcknowledgment derivation={qualification.derivation} checks={qualification.checks} acknowledged={qualAcknowledged} onChange={setQualAcknowledged} />
        )}

        {/* Dry run result */}
        {dryRunResult && (
          <div className="p-3 bg-emerald-500/10 border border-emerald-600 rounded-lg mb-4 space-y-1">
            <p className="text-[10px] text-emerald-400 font-bold tracking-wider">DRY RUN PASSED</p>
            {bpChange && <p className="text-xs text-emerald-300">Buying power: {bpEffect2 === 'Debit' ? '−' : '+'}${parseFloat(bpChange).toFixed(2)}</p>}
            {marginReq && <p className="text-xs text-emerald-300">Margin required: ${parseFloat(marginReq).toFixed(2)}</p>}
          </div>
        )}

        {phase === 'done' && (
          <div className="p-3 bg-emerald-500/10 border border-emerald-600 rounded-lg mb-4 space-y-1">
            <p className="text-xs text-emerald-400 font-bold">✓ OTOCO order submitted — ID {orderId}</p>
            <p className="text-[10px] text-emerald-400/70">Entry + {gtcPct}% profit target + {stopMultiple.toFixed(1)}×-credit stop ({stopPnlPct}% P/L) submitted as one OCO bracket.</p>
            {entryContextWarning && <p className="text-[10px] text-amber-300 pt-1">{entryContextWarning}</p>}
          </div>
        )}

        <WalkProgress log={walk.log} running={walk.running} outcome={walk.outcome} onCancel={walk.cancel} />

        {phase === 'error' && error && (
          <div className="p-3 bg-red-500/10 border border-red-600 rounded-lg mb-4">
            <p className="text-xs text-red-400">{error}</p>
          </div>
        )}

        {phase !== 'done' && (
          <div className="flex gap-2">
            {!dryRunResult ? (
              <button onClick={runDryRun} disabled={!hasOccSymbols || phase === 'dryrun' || otmGateBlocking || qualGateBlocking}
                className="flex-1 py-2.5 border ac-btn rounded-xl text-xs font-bold tracking-widest hover:ac-bg-10 transition-colors disabled:opacity-40">
                {phase === 'dryrun' ? 'REFRESHING & VALIDATING...' : otmGateBlocking ? 'ACKNOWLEDGE OTM WARNING TO CONTINUE' : qualGateBlocking ? 'ACKNOWLEDGE TO CONTINUE' : 'REFRESH & VALIDATE'}
              </button>
            ) : (
              <>
                <button onClick={runDryRun} disabled={phase === 'dryrun' || otmGateBlocking || qualGateBlocking}
                  className={`py-2.5 px-3 border ${th.border} ${th.textFaint} rounded-xl text-xs ac-hover-border transition-colors disabled:opacity-40`}>
                  ↺
                </button>
                <button onClick={placeOrder} disabled={phase === 'placing' || otmGateBlocking || qualGateBlocking}
                  className="flex-1 py-2.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl text-xs font-bold tracking-widest transition-colors disabled:opacity-40">
                  {phase === 'placing' ? 'PLACING...' : otmGateBlocking ? 'ACKNOWLEDGE OTM WARNING TO CONTINUE' : qualGateBlocking ? 'ACKNOWLEDGE TO CONTINUE' : `PLACE + GTC`}
                </button>
              </>
            )}
          </div>
        )}

        {phase === 'done' && (
          <button onClick={onClose} disabled={walk.running} className={`w-full py-2.5 border ${th.border} ${th.textMuted} rounded-xl text-xs font-bold tracking-widest disabled:opacity-40`}>
            CLOSE
          </button>
        )}
      </div>
    </div>
  );
}

function buildPmccOrderLegs(pair: PmccPairResult): any[] {
  return buildNewPmccEntryOrderLegs(pair);
}

// PMCC-COMPARE-HELD-0001 — held-LEAPS sell-to-open order review. Entry-
// only per Ian/Paul: no OTOCO wrapper, no profit-target attached here --
// the short call is managed afterward like any other covered call, via
// its own separate GTC ticket, same v1 principle PmccTradeModal below
// already documents. A real fork, not a branch inside PmccTradeModal --
// same reasoning as why PmccTradeModal was kept separate from
// TradeModal: a single-leg Credit order and a two-leg Debit order are
// different enough risk profiles that guarding one component against
// firing the wrong pricing model is more dangerous than two small,
// independently-correct components.
function HeldPmccOrderModal({ result, th, onClose, shortDeltaMin, shortDeltaMax, shortDteMin, shortDteMax }: {
  result: ScreenResult; th: typeof THEMES[Theme]; onClose: () => void;
  // SCAN-ALIGN-0001F: the scan's short-delta window, so the order-time re-check applies the same hard filter the scan did.
  shortDeltaMin: number; shortDeltaMax: number;
  // 0001B: the scan's short DTE window, so the order-time re-check matches the scan (held default 7-10).
  shortDteMin: number; shortDteMax: number;
}) {
  const pair = result.pmccPair!;
  const [quantity, setQuantity] = useState(1);
  const [phase, setPhase] = useState<'loading' | 'confirm' | 'dryrun' | 'placing' | 'done' | 'error'>('loading');
  const [positionSnapshot, setPositionSnapshot] = useState<{ matched: boolean; quantity: number; avgOpenPrice: number | null; currentPrice: number | null; dte: number | null } | null>(null);
  const [accountNumber, setAccountNumber] = useState<string | null>(null);
  const [dryRunPassed, setDryRunPassed] = useState(false);
  const [error, setError] = useState('');
  const [orderId, setOrderId] = useState('');
  const [entryLimit, setEntryLimit] = useState(parseFloat(pair.shortLeg.executablePrice.toFixed(2)));
  const [occAcknowledgedAt, setOccAcknowledgedAt] = useState<string | null>(null);
  // PRETRADE-CHECKS-0001: live quote, halt status and event dates, read when the dialog opens, on Retry, and again right before a dry run or submit.
  // The scan's own quote age is never graded here: it is always older than the limit by the time a trader clicks.
  const [check, setCheck] = useState<PreTradeCheckResult | null>(null);
  const [checking, setChecking] = useState(true);
  const mountedRef = useRef(true);
  useEffect(() => () => { mountedRef.current = false; }, []);
  const shortOcc = pair.shortLeg.occSymbol ?? '';
  const requiredOcc = [shortOcc];
  const evaluateChecks = (c: PreTradeCheckResult | null, acknowledgedAt: string | null) => evaluatePreTrade({
    check: c, shortOcc, requiredOcc, shortExpiration: pair.shortLeg.expiration, longExpiration: pair.longLeg.expiration,
    shortIsItmOrNearItm: result.price != null && result.price >= pair.shortLeg.strike * 0.99, occAcknowledgedAt: acknowledgedAt, now: new Date(),
  });
  const refreshChecks = async () => {
    setChecking(true);
    const fresh = await runPreTradeChecks({ symbol: result.symbol, occSymbols: requiredOcc, shortExpiration: pair.shortLeg.expiration, deps: browserPreTradeDeps });
    if (mountedRef.current) { setCheck(fresh); setChecking(false); }
    return fresh;
  };
  useEffect(() => { void refreshChecks(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, []);
  const evaluation = evaluateChecks(check, occAcknowledgedAt);
  /** Re-reads everything and returns the reasons it still cannot go, or null when it can. */
  const recheckBlockers = async (): Promise<string | null> => {
    const fresh = await refreshChecks();
    const verdict = evaluateChecks(fresh, occAcknowledgedAt);
    return verdict.clear ? null : verdict.rows.filter(r => !r.ok).map(r => r.text).join(' ');
  };

  const loadSnapshot = async () => {
    setPhase('loading'); setError('');
    try {
      const resolvedAccountNumber = await getAccountNumber();
      setAccountNumber(resolvedAccountNumber);
      const res = await fetch(`/api/pmcc-held-trade-review?underlyingSymbol=${encodeURIComponent(result.symbol)}&longOccSymbol=${encodeURIComponent(pair.longLeg.occSymbol)}&accountLocator=${encodeURIComponent(resolvedAccountNumber)}`);
      const data = await res.json();
      if (!res.ok) throw new Error(typeof data?.error === 'string' ? data.error : 'Unable to verify the held position');
      setPositionSnapshot(data.snapshot);
      setQuantity(previous => Math.max(1, Math.min(previous, data.snapshot?.quantity ?? 1)));
      setPhase('confirm');
    } catch (e: any) {
      setError(e.message); setPhase('error');
    }
  };

  useEffect(() => { loadSnapshot(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, []);


  const money = (value: number | null | undefined) => value == null ? '—' : `$${value.toFixed(2)}`;
  const plDollar = positionSnapshot?.avgOpenPrice != null && positionSnapshot?.currentPrice != null
    ? (positionSnapshot.currentPrice - positionSnapshot.avgOpenPrice) * 100 * Math.max(1, positionSnapshot.quantity)
    : null;
  const plPct = positionSnapshot?.avgOpenPrice && positionSnapshot?.currentPrice != null
    ? ((positionSnapshot.currentPrice - positionSnapshot.avgOpenPrice) / positionSnapshot.avgOpenPrice) * 100
    : null;

  // Deliberately does NOT include phase === 'confirm' here -- folding a
  // phase comparison into this boolean is what triggered TS's aliased-
  // condition narrowing against the later phase === 'dryrun' /
  // phase === 'placing' checks below (types '"confirm"' and '"dryrun"'
  // have no overlap). Same shape as PmccTradeModal's own canValidate
  // above, which never mixes phase into its readiness boolean either --
  // phase is checked separately, in each disabled={...} expression.
  const canSubmit = positionSnapshot?.matched === true
    && quantity >= 1 && quantity <= (positionSnapshot?.quantity ?? 0)
    && evaluation.clear && !checking;

  const submitRequestBody = (mode: 'dry-run' | 'submit') => {
    // buildHeldLeapsShortCallOrderLegs both validates the pair/quantity
    // shape client-side and produces the exact leg the server rebuilds
    // and re-validates independently -- kept for parity with the
    // two-leg ticket's buildPmccOrderLegs, even though the server never
    // trusts this payload for the actual held-quantity ceiling.
    buildHeldLeapsShortCallOrderLegs(pair, quantity);
    return JSON.stringify({
      mode, accountLocator: accountNumber, underlyingSymbol: result.symbol,
      longOccSymbol: pair.longLeg.occSymbol, shortOccSymbol: pair.shortLeg.occSymbol,
      quantity, limitPrice: entryLimit, shortDeltaMin, shortDeltaMax, shortDteMin, shortDteMax,
    });
  };

  const runDryRun = async () => {
    setPhase('dryrun'); setError(''); setDryRunPassed(false);
    try {
      const blocked = await recheckBlockers();
      if (blocked) { setError(`Not sent: ${blocked}`); setPhase('confirm'); return; }
      const res = await fetch('/api/pmcc-held-trade-review', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: submitRequestBody('dry-run') });
      const data = await res.json();
      if (!res.ok) throw new Error(typeof data?.error === 'string' ? data.error : data?.error?.message ?? `Dry run failed (${res.status})`);
      if (!data?.order) throw new Error('Structure is no longer eligible for review; refresh and check its current gate results.');
      setDryRunPassed(true);
      setPhase('confirm');
    } catch (e: any) {
      setError(e.message); setPhase('error');
    }
  };

  const placeOrder = async () => {
    setPhase('placing'); setError('');
    try {
      const blocked = await recheckBlockers();
      if (blocked) { setError(`Not sent: ${blocked}`); setPhase('confirm'); return; }
      const res = await fetch('/api/pmcc-held-trade-review', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: submitRequestBody('submit') });
      const data = await res.json();
      if (!res.ok) throw new Error(typeof data?.error === 'string' ? data.error : data?.error?.message ?? `Order failed (${res.status})`);
      const submittedOrderId = data?.order?.order?.id ?? data?.order?.id ?? 'submitted';
      setOrderId(String(submittedOrderId));
      setPhase('done');
    } catch (e: any) {
      setError(e.message); setPhase('error');
    }
  };

  return (
    <div className="fixed inset-0 bg-black/80 flex items-center justify-center z-[70] p-4">
      <div className={`${th.sidebar} border ${th.border} rounded-2xl p-6 w-full max-w-xl max-h-[92vh] overflow-y-auto`} onClick={e => e.stopPropagation()}>
        <div className="flex justify-between items-center mb-4">
          <h2 className={`text-sm font-bold ${th.text} tracking-widest`}>SELL SHORT CALL — {result.symbol}</h2>
          <button onClick={onClose} className="text-slate-400 hover:text-white text-xl">✕</button>
        </div>

        <div className="p-3 bg-cyan-500/10 border border-cyan-600 rounded-lg mb-4">
          <p className="text-[10px] text-cyan-300">Entry only. This sells a call against the long LEAPS you already hold -- it does not touch that position. No profit-target or stop-loss is submitted with this order; manage the short call separately, like any other covered call.</p>
        </div>

        {phase === 'loading' && <p className={`text-xs ${th.textMuted}`}>Verifying the held position…</p>}

        {positionSnapshot && (
          <div className={`rounded-lg border p-3 mb-3 ${positionSnapshot.matched ? 'border-emerald-700 bg-emerald-500/5' : 'border-red-700 bg-red-500/5'}`}>
            <p className={`text-[10px] font-bold ${positionSnapshot.matched ? 'text-emerald-400' : 'text-red-400'}`}>
              {positionSnapshot.matched ? 'Position verified — held long still matches this pair' : 'Held long call could not be verified in this account'}
            </p>
            {positionSnapshot.matched && (
              <>
                <p className={`text-xs mt-1 ${th.text}`}>{pair.longLeg.strike}C · {pair.longLeg.expiration} · {positionSnapshot.dte ?? pair.longLeg.dte} DTE</p>
                <p className={`text-xs ${th.textMuted}`}>Qty held: {positionSnapshot.quantity} · Avg open {money(positionSnapshot.avgOpenPrice)}</p>
                <p className="text-xs">
                  <span className={th.textMuted}>Current {money(positionSnapshot.currentPrice)}</span>
                  {plDollar != null && (
                    <span className={`ml-2 font-semibold ${plDollar >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>
                      {plDollar >= 0 ? '+' : ''}{money(plDollar)} ({plPct != null ? `${plPct >= 0 ? '+' : ''}${plPct.toFixed(1)}%` : '—'})
                    </span>
                  )}
                </p>
              </>
            )}
          </div>
        )}

        <div className="rounded-lg bg-amber-500/5 p-3 mb-3">
          <p className={`text-xs ${th.text}`}><b className="text-amber-400">SELL</b> {pair.shortLeg.strike}C · {pair.shortLeg.expiration} · {pair.shortLeg.dte} DTE · Δ{pair.shortLeg.delta.toFixed(2)}</p>
          <p className={`text-xs ${th.textMuted}`}>Executable credit (bid) <span className="font-semibold text-emerald-400">{money(pair.shortLeg.executablePrice)}</span> · OI {pair.shortLeg.openInterest}</p>
        </div>

        <div className="flex items-center justify-between mb-3">
          <label className={`text-xs ${th.textMuted}`}>Quantity</label>
          <div className="flex items-center gap-2">
            <input
              type="range" min={1} max={Math.max(1, positionSnapshot?.quantity ?? 1)} value={quantity}
              onChange={e => setQuantity(Number(e.target.value))}
              disabled={!positionSnapshot?.matched}
            />
            <span className={`text-xs font-bold ${th.text}`}>{quantity} of {positionSnapshot?.quantity ?? '—'} held</span>
          </div>
        </div>

        <div className="mb-3">
          <label className={`text-xs ${th.textMuted}`}>Limit price (credit)</label>
          <input
            type="number" step="0.01" value={entryLimit}
            onChange={e => setEntryLimit(parseFloat(e.target.value) || 0)}
            className={`w-full mt-1 rounded border ${th.border} bg-transparent px-2 py-1.5 text-sm ${th.text}`}
          />
        </div>

        <div className={`rounded-lg border ${th.border} p-3 mb-3`} data-testid="pretrade-checks">
          <div className="mb-1 flex items-center justify-between gap-2">
            <p className="text-xs font-bold tracking-widest text-cyan-300">PRE-TRADE CHECKS</p>
            <button type="button" onClick={() => { void refreshChecks(); }} disabled={checking}
              className="rounded border border-cyan-700 px-2 py-0.5 text-[11px] font-bold text-cyan-300 hover:bg-cyan-500/10 disabled:opacity-40">
              {checking ? 'CHECKING…' : 'RETRY CHECKS'}
            </button>
          </div>
          {evaluation.rows.map(row => (
            <p key={row.id} className={`text-xs ${checking && !check ? th.textMuted : row.ok ? 'text-emerald-400' : 'text-red-300'}`}>
              {checking && !check ? '…' : row.ok ? '✓' : '✗'} {row.text}
            </p>
          ))}
          {evaluation.cautions.map(note => <p key={note} className="text-[11px] text-amber-300">{note}</p>)}
        </div>

        <div className="rounded-lg border border-amber-700 bg-amber-500/5 p-3 mb-3">
          <p className="text-xs font-bold text-amber-300">OCC CONTRACT REVIEW</p>
          <p className={`mt-1 text-[10px] ${th.textMuted}`}>This provider path does not yet return a definitive standard-contract flag. Review OCC information memos before acknowledging this contract review.</p>
          <a className="mt-1 inline-block text-[10px] text-cyan-300 underline" href="https://www.theocc.com/market-data/market-data-reports/infomemos" target="_blank" rel="noreferrer">Open OCC Information Memos</a>
          <label className="mt-2 flex items-start gap-2 text-[10px]">
            <input type="checkbox" checked={Boolean(occAcknowledgedAt)} onChange={event => setOccAcknowledgedAt(event.target.checked ? new Date().toISOString() : null)} />
            <span className={th.textMuted}>I reviewed the OCC contract information for {result.symbol}; no unhandled adjustment applies to this contract.</span>
          </label>
        </div>

        {error && <p className="text-xs text-red-400 mb-3">{error}</p>}
        {phase === 'error' && (
          <button type="button" data-testid="held-recover"
            onClick={() => { setError(''); void refreshChecks(); if (positionSnapshot) setPhase('confirm'); else void loadSnapshot(); }}
            className={`mb-3 w-full rounded-lg border ${th.border} py-2 text-xs font-bold tracking-widest text-cyan-300 hover:bg-cyan-500/10`}>
            TRY AGAIN
          </button>
        )}

        {dryRunPassed && phase === 'confirm' && (
          <p className="text-[10px] text-emerald-400 mb-3">Dry run passed — buying power effect reviewed by the broker.</p>
        )}

        {phase !== 'done' ? (
          <div className="space-y-2">
            <button
              onClick={runDryRun} disabled={!canSubmit || phase !== 'confirm'}
              className={`w-full py-2 rounded-lg border ${th.border} ${th.textMuted} text-xs font-bold tracking-widest disabled:opacity-40`}
            >
              {phase === 'dryrun' ? 'CHECKING…' : 'DRY RUN'}
            </button>
            <button
              onClick={placeOrder} disabled={!canSubmit || phase !== 'confirm'}
              className="w-full py-2.5 rounded-xl border border-amber-500 text-amber-300 text-xs font-bold tracking-widest disabled:opacity-40"
            >
              {phase === 'placing' ? 'SUBMITTING…' : `SELL TO OPEN — ${quantity} FOR ${money(entryLimit)} CREDIT`}
            </button>
          </div>
        ) : (
          <div className="rounded-lg border border-emerald-700 bg-emerald-500/5 p-3">
            <p className="text-xs text-emerald-400 font-bold">Order submitted</p>
            <p className="text-[10px] text-emerald-300 mt-1">Broker order id: {orderId}</p>
          </div>
        )}

        {phase === 'done' && (
          <button onClick={onClose} className={`mt-3 w-full py-2.5 border ${th.border} ${th.textMuted} rounded-xl text-xs font-bold tracking-widest`}>CLOSE</button>
        )}
      </div>
    </div>
  );
}

// PmccTradeModal — a real fork of TradeModal, not a shared component with
// PMCC-branch conditionals threaded through it. TradeModal's `c =
// result.bestCandidate!` assumption, its OTM gate (built for a short
// spread's strike relative to price -- doesn't apply to a diagonal's two
// strikes), and its 'price-effect': 'Credit' default are all wrong for a
// PMCC entry and would need to be disabled/bypassed at every point rather
// than reused. Two independently-correct components are safer than one
// component with logic guarding against the wrong pricing model firing on
// the wrong strategy -- exactly the kind of mistake that's cheap to
// prevent here and expensive to discover after a live order goes out
// wrong (per Paul's requirement on this ticket).
//
// v1 is deliberately entry-only, no OTOCO wrapper, no profit-target, no
// stop-loss -- per Ian's guidance: the short call gets managed like any
// covered call (its own GTC profit-target, a fast-follow ticket), the long
// LEAPS is thesis-driven and never gets a mechanical stop, and there is no
// single "close the whole diagonal" automation since that's a manual,
// two-leg decision when the trader decides it's time.
function PmccTradeModal({ result, th, onClose, shortDeltaMin, shortDeltaMax, shortDteMin, shortDteMax, shortOiMin, maxSpreadPct, shortWidthCeiling }: {
  result: ScreenResult; th: typeof THEMES[Theme]; onClose: () => void;
  // PMCC-ORDER-GATE-LIVE-FILTERS-0001: the live short-call filters from
  // the PMCC scan modal, sent with the order review so the gate that
  // can block an order matches what's actually shown on screen.
  shortDeltaMin: number; shortDeltaMax: number; shortDteMin: number; shortDteMax: number; shortOiMin: number; maxSpreadPct: number;
  // SCAN-ALIGN-0001C2: short-leg width ceiling from the PMCC scan modal, so the order gate matches the scan.
  shortWidthCeiling: number;
}) {
  const pair = result.pmccPair!;
  if (pair.entryMode === 'covered-short-call-against-held-leaps') {
    return <HeldPmccOrderModal result={result} th={th} onClose={onClose} shortDeltaMin={shortDeltaMin} shortDeltaMax={shortDeltaMax} shortDteMin={shortDteMin} shortDteMax={shortDteMax} />;
  }
  const [quantity, setQuantity] = useState(1);
  const [phase, setPhase] = useState<'confirm' | 'dryrun' | 'placing' | 'done' | 'error'>('confirm');
  const [dryRunResult, setDryRunResult] = useState<any>(null);
  const [error, setError] = useState('');
  const [orderId, setOrderId] = useState<string>('');
  const [auditStatus, setAuditStatus] = useState<'idle' | 'saved' | 'failed'>('idle');
  const [executionCheck, setExecutionCheck] = useState<string>('Not yet rechecked for submission');
  const [occAcknowledgedAt, setOccAcknowledgedAt] = useState<string | null>(null);
  // PRETRADE-CHECKS-0001: same live checks as the held-LEAP dialog (both legs must have a fresh two-sided quote).
  const [check, setCheck] = useState<PreTradeCheckResult | null>(null);
  const [checking, setChecking] = useState(true);
  const mountedRef = useRef(true);
  useEffect(() => () => { mountedRef.current = false; }, []);
  const shortOcc = pair.shortLeg.occSymbol ?? '';
  const requiredOcc = [pair.longLeg.occSymbol, pair.shortLeg.occSymbol].filter((sym): sym is string => Boolean(sym));
  const evaluateChecks = (c: PreTradeCheckResult | null, acknowledgedAt: string | null) => evaluatePreTrade({
    check: c, shortOcc, requiredOcc, shortExpiration: pair.shortLeg.expiration, longExpiration: pair.longLeg.expiration,
    shortIsItmOrNearItm: result.price != null && result.price >= pair.shortLeg.strike * 0.99, occAcknowledgedAt: acknowledgedAt, now: new Date(),
  });
  const refreshChecks = async () => {
    setChecking(true);
    const fresh = await runPreTradeChecks({ symbol: result.symbol, occSymbols: requiredOcc, shortExpiration: pair.shortLeg.expiration, deps: browserPreTradeDeps });
    if (mountedRef.current) { setCheck(fresh); setChecking(false); }
    return fresh;
  };
  useEffect(() => { void refreshChecks(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, []);
  const evaluation = evaluateChecks(check, occAcknowledgedAt);
  const recheckBlockers = async (): Promise<string | null> => {
    const fresh = await refreshChecks();
    const verdict = evaluateChecks(fresh, occAcknowledgedAt);
    return verdict.clear ? null : verdict.rows.filter(r => !r.ok).map(r => r.text).join(' ');
  };
  const [reviewSnapshot] = useState(() => ({
    createdAt: new Date().toISOString(), policyVersion: PMCC_DECISION_POLICY_VERSION,
    longAsk: pair.longLeg.quote.ask, shortBid: pair.shortLeg.quote.bid,
    longQuoteAt: pair.longLeg.quote.quoteTimestamp, shortQuoteAt: pair.shortLeg.quote.quoteTimestamp,
  }));

  const netDebit = pair.metrics?.netDebitPerShare ?? 0;
  const [entryLimit, setEntryLimit] = useState(parseFloat(netDebit.toFixed(2)));


  const hasOccSymbols = Boolean(pair.longLeg.occSymbol && pair.shortLeg.occSymbol);
  const canValidate = hasOccSymbols
    && result.pmccDecision?.action === 'NEW_PMCC_REVIEW_ALLOWED'
    && evaluation.clear && !checking;
  const debit = entryLimit * quantity;

  const buildPayload = (qty: number) => {
    const legs = buildPmccOrderLegs(pair);
    return {
      'time-in-force': 'GTC',
      'order-type': 'Limit',
      price: entryLimit.toFixed(2),
      'price-effect': 'Debit',
      legs: legs.map(l => ({ ...l, quantity: qty })),
    };
  };

  const persistReviewSnapshot = async (brokerOrderId: string) => {
    const response = await fetch('/api/pmcc-review-snapshots', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        symbol: result.symbol, submittedAt: new Date().toISOString(), brokerOrderId,
        policyVersion: reviewSnapshot.policyVersion,
        long: { occSymbol: pair.longLeg.occSymbol ?? null, ask: pair.longLeg.quote.ask, quoteAt: pair.longLeg.quote.quoteTimestamp ?? null },
        short: { occSymbol: pair.shortLeg.occSymbol ?? null, bid: pair.shortLeg.quote.bid, quoteAt: pair.shortLeg.quote.quoteTimestamp ?? null },
        eventRisk: evaluation.eventRisk, occAcknowledgedAt,
      }),
    });
    if (!response.ok) throw new Error('Order submitted, but its review snapshot could not be saved.');
  };

  const verifyExecutionQuotes = async () => {
    if (!pair.longLeg.occSymbol || !pair.shortLeg.occSymbol) throw new Error('Exact option symbols are required for final quote verification.');
    const token = await getAccessToken();
    const [longQuote, shortQuote] = await getExecutableOptionQuotes([pair.longLeg.occSymbol, pair.shortLeg.occSymbol], token);
    const invalid = [longQuote, shortQuote].some(quote => quote.bid == null || quote.ask == null || quote.bid <= 0 || quote.ask < quote.bid || quote.ageSeconds == null || quote.ageSeconds > 15);
    if (invalid) {
      setExecutionCheck('Blocked: a final Tastytrade quote is missing, crossed, or older than 15 seconds.');
      throw new Error('Final executable quote check failed. Refresh the PMCC review.');
    }
    const changed = longQuote.ask !== reviewSnapshot.longAsk || shortQuote.bid !== reviewSnapshot.shortBid;
    if (changed) {
      setExecutionCheck(`Blocked: prices changed (long ask $${longQuote.ask!.toFixed(2)}, short bid $${shortQuote.bid!.toFixed(2)}). Reopen the review to capture a new snapshot.`);
      throw new Error('Quotes changed since this review snapshot; reopen the PMCC review before continuing.');
    }
    setExecutionCheck(`Verified: both Tastytrade quotes are current (${Math.round(longQuote.ageSeconds!)}s / ${Math.round(shortQuote.ageSeconds!)}s old) and match this snapshot.`);
  };

  const runDryRun = async () => {
    setPhase('dryrun'); setError('');
    try {
      const blocked = await recheckBlockers();
      if (blocked) { setError(`Not sent: ${blocked}`); setPhase('error'); return; }
      if (result.pmccDecision?.action !== 'NEW_PMCC_REVIEW_ALLOWED') throw new Error('PMCC structure is no longer eligible for review; refresh and review its current gate results.');
      await verifyExecutionQuotes();
      const accountNumber = await getAccountNumber();
      const res = await fetch('/api/pmcc-trade-review', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'dry-run', accountLocator: accountNumber, underlyingSymbol: result.symbol, longOccSymbol: pair.longLeg.occSymbol, shortOccSymbol: pair.shortLeg.occSymbol, quantity, limitPrice: entryLimit, shortDeltaMin, shortDeltaMax, shortOiMin, maxSpreadPct, shortWidthCeiling }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(typeof data?.error === 'string' ? data.error : data?.error?.message ?? `Dry run failed (${res.status})`);
      setDryRunResult(data?.order);
      setPhase('confirm');
    } catch (e: any) {
      setError(e.message); setPhase('error');
    }
  };

  const placeOrder = async () => {
    setPhase('placing'); setError('');
    try {
      const blocked = await recheckBlockers();
      if (blocked) { setError(`Not sent: ${blocked}`); setPhase('error'); return; }
      if (result.pmccDecision?.action !== 'NEW_PMCC_REVIEW_ALLOWED') throw new Error('PMCC structure is no longer eligible for review; order submission is blocked pending review.');
      await verifyExecutionQuotes();
      const accountNumber = await getAccountNumber();
      const res = await fetch('/api/pmcc-trade-review', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'submit', accountLocator: accountNumber, underlyingSymbol: result.symbol, longOccSymbol: pair.longLeg.occSymbol, shortOccSymbol: pair.shortLeg.occSymbol, quantity, limitPrice: entryLimit, shortDeltaMin, shortDeltaMax, shortOiMin, maxSpreadPct, shortWidthCeiling }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(typeof data?.error === 'string' ? data.error : data?.error?.message ?? `Order failed (${res.status})`);
      const submittedOrderId = data?.order?.order?.id ?? data?.order?.id ?? 'submitted';
      setOrderId(submittedOrderId);
      try { await persistReviewSnapshot(String(submittedOrderId)); setAuditStatus('saved'); }
      catch { setAuditStatus('failed'); }
      setPhase('done');
    } catch (e: any) {
      setError(e.message); setPhase('error');
    }
  };

  const bpEffect = dryRunResult?.['buying-power-effect'];
  const bpChange = bpEffect?.['change-in-buying-power'];
  const bpEffect2 = bpEffect?.['change-in-buying-power-effect'];
  const marginReq = bpEffect?.['change-in-margin-requirement'];

  return (
    <div className="fixed inset-0 bg-black/80 flex items-center justify-center z-[70] p-4">
      <div className={`${th.sidebar} border ${th.border} rounded-2xl p-6 w-full max-w-xl max-h-[92vh] overflow-y-auto`} onClick={e => e.stopPropagation()}>
        <div className="flex justify-between items-center mb-4">
          <h2 className={`text-sm font-bold ${th.text} tracking-widest`}>PLACE PMCC ENTRY — {result.symbol}</h2>
          <button onClick={onClose} className="text-slate-400 hover:text-white text-xl">✕</button>
        </div>

        {!hasOccSymbols && (
          <div className="p-3 bg-yellow-500/10 border border-yellow-600 rounded-lg mb-4">
            <p className="text-xs text-yellow-400">OCC symbols not available for this pair — rescan to populate them.</p>
          </div>
        )}

        <div className="p-3 bg-cyan-500/10 border border-cyan-600 rounded-lg mb-4">
          <p className="text-[10px] text-cyan-300">Entry only. No profit-target or stop-loss is submitted with this order -- the short call is managed separately (its own GTC target), and the long LEAPS leg has no mechanical exit.</p>
        </div>

        <div className={`mb-4 rounded-lg border ${th.border} p-3 text-[10px] ${th.textMuted}`}>
          <p className="font-bold text-cyan-300">REVIEW SNAPSHOT · {reviewSnapshot.policyVersion}</p>
          <p className="mt-1">Captured {reviewSnapshot.createdAt} · Long ask ${reviewSnapshot.longAsk?.toFixed(2) ?? '—'} · Short bid ${reviewSnapshot.shortBid?.toFixed(2) ?? '—'}</p>
          <p>Long quote {reviewSnapshot.longQuoteAt ?? 'timestamp unavailable'} · Short quote {reviewSnapshot.shortQuoteAt ?? 'timestamp unavailable'}</p>
          <p>OCC review {occAcknowledgedAt ? `acknowledged ${occAcknowledgedAt}` : 'not acknowledged'}</p>
          <p>Execution check: {executionCheck}</p>
          {auditStatus === 'saved' && <p className="text-emerald-300">Submitted review snapshot saved for 18 months.</p>}
          {auditStatus === 'failed' && <p className="text-amber-300">Order submitted, but the review snapshot was not saved. Contact support before relying on this audit record.</p>}
          {result.pmccDecision?.gates.some(gate => gate.status !== 'pass') && <p className="mt-1 text-amber-300">{result.pmccDecision.gates.filter(gate => gate.status !== 'pass').map(gate => gate.explanation).join(' · ')}</p>}
        </div>

        <div className={`mb-4 rounded-lg border ${th.border} p-3`} data-testid="pretrade-checks">
          <div className="mb-1 flex items-center justify-between gap-2">
            <p className="text-xs font-bold tracking-widest text-cyan-300">PRE-TRADE CHECKS</p>
            <button type="button" onClick={() => { void refreshChecks(); }} disabled={checking}
              className="rounded border border-cyan-700 px-2 py-0.5 text-[11px] font-bold text-cyan-300 hover:bg-cyan-500/10 disabled:opacity-40">
              {checking ? 'CHECKING…' : 'RETRY CHECKS'}
            </button>
          </div>
          {evaluation.rows.map(row => (
            <p key={row.id} className={`text-xs ${checking && !check ? th.textMuted : row.ok ? 'text-emerald-400' : 'text-red-300'}`}>
              {checking && !check ? '…' : row.ok ? '✓' : '✗'} {row.text}
            </p>
          ))}
          {evaluation.cautions.map(note => <p key={note} className="text-[11px] text-amber-300">{note}</p>)}
        </div>

        <div className="mb-4 rounded-lg border border-amber-700/70 bg-amber-950/20 p-3 text-[10px] text-amber-100">
          <p className="font-bold text-amber-300">OCC CONTRACT REVIEW</p>
          <p className="mt-1">This provider path does not yet return a definitive standard-contract flag. Review OCC information memos before acknowledging this contract review.</p>
          <a className="mt-1 inline-block text-cyan-300 underline" href="https://www.theocc.com/market-data/market-data-reports/infomemos" target="_blank" rel="noreferrer">Open OCC Information Memos</a>
          <label className="mt-2 flex cursor-pointer items-start gap-2">
            <input type="checkbox" checked={Boolean(occAcknowledgedAt)} onChange={event => setOccAcknowledgedAt(event.target.checked ? new Date().toISOString() : null)} />
            <span>I reviewed the OCC contract information for {result.symbol}; no unhandled adjustment applies to these legs.</span>
          </label>
        </div>

        <div className={`${th.card} border ${th.border} rounded-xl p-4 mb-4 space-y-2`}>
          <div className="flex justify-between text-xs">
            <span className={th.textFaint}>Strategy</span>
            <span className="font-bold text-cyan-400">PMCC</span>
          </div>
          <div className="flex justify-between text-xs">
            <span className={th.textFaint}>Buy (long)</span>
            <span className={th.text}>{pair.longLeg.strike}C · {pair.longLeg.expiration} ({pair.longLeg.dte}d) · Δ{pair.longLeg.delta.toFixed(2)}</span>
          </div>
          <div className="flex justify-between text-xs">
            <span className={th.textFaint}>Sell (short)</span>
            <span className={th.text}>{pair.shortLeg.strike}C · {pair.shortLeg.expiration} ({pair.shortLeg.dte}d) · Δ{pair.shortLeg.delta.toFixed(2)}</span>
          </div>
          <div className="flex justify-between text-xs items-center">
            <span className={th.textFaint}>Entry limit / contract (net debit)</span>
            <div className="flex items-center gap-1">
              <button onClick={() => setEntryLimit(v => parseFloat(Math.max(0.01, v - 0.05).toFixed(2)))} className={`w-5 h-5 rounded border ${th.border} ${th.textMuted} text-xs ac-hover-border`}>−</button>
              <span className="text-cyan-400 font-bold text-xs w-12 text-center">${entryLimit.toFixed(2)}</span>
              <button onClick={() => setEntryLimit(v => parseFloat((v + 0.05).toFixed(2)))} className={`w-5 h-5 rounded border ${th.border} ${th.textMuted} text-xs ac-hover-border`}>+</button>
            </div>
          </div>
          <div className="flex justify-between text-xs">
            <span className={th.textFaint}>Order type</span>
            <span className={th.text}>Limit · GTC · Debit</span>
          </div>
        </div>

        <div className="flex items-center gap-3 mb-4">
          <span className={`text-xs ${th.textFaint}`}>Contracts</span>
          <div className="flex items-center gap-2">
            <button onClick={() => setQuantity(q => Math.max(1, q - 1))} className={`w-7 h-7 rounded border ${th.border} ${th.textMuted} ac-hover-border text-sm`}>−</button>
            <span className={`text-sm font-bold ${th.text} w-6 text-center`}>{quantity}</span>
            <button onClick={() => setQuantity(q => Math.min(20, q + 1))} className={`w-7 h-7 rounded border ${th.border} ${th.textMuted} ac-hover-border text-sm`}>+</button>
          </div>
          <div className="ml-auto text-right">
            <p className="text-cyan-400 font-bold text-sm">${debit.toFixed(2)} debit</p>
          </div>
        </div>

        {dryRunResult && (
          <div className="p-3 bg-emerald-500/10 border border-emerald-600 rounded-lg mb-4 space-y-1">
            <p className="text-[10px] text-emerald-400 font-bold tracking-wider">DRY RUN PASSED</p>
            {bpChange && <p className="text-xs text-emerald-300">Buying power: {bpEffect2 === 'Debit' ? '−' : '+'}${parseFloat(bpChange).toFixed(2)}</p>}
            {marginReq && <p className="text-xs text-emerald-300">Margin required: ${parseFloat(marginReq).toFixed(2)}</p>}
          </div>
        )}

        {phase === 'done' && (
          <div className="p-3 bg-emerald-500/10 border border-emerald-600 rounded-lg mb-4 space-y-1">
            <p className="text-xs text-emerald-400 font-bold">✓ PMCC entry submitted — ID {orderId}</p>
            <p className="text-[10px] text-emerald-400/70">No profit-target or stop-loss was attached. Manage the short call and long LEAPS separately.</p>
            <p className="text-[10px] text-emerald-400/70">Verify the order in TastyTrade.</p>
          </div>
        )}

        {phase === 'error' && error && (
          <div className="p-3 bg-red-500/10 border border-red-600 rounded-lg mb-4">
            <p className="text-xs text-red-400">{error}</p>
          </div>
        )}

        {phase !== 'done' && (
          <div className="flex gap-2">
            {!dryRunResult ? (
              <button onClick={runDryRun} disabled={!canValidate || phase === 'dryrun'}
                className="flex-1 py-2.5 border ac-btn rounded-xl text-xs font-bold tracking-widest hover:ac-bg-10 transition-colors disabled:opacity-40">
                {phase === 'dryrun' ? 'VALIDATING...' : 'VALIDATE ORDER'}
              </button>
            ) : (
              <>
                <button onClick={runDryRun} disabled={phase === 'dryrun'}
                  className={`py-2.5 px-3 border ${th.border} ${th.textFaint} rounded-xl text-xs ac-hover-border transition-colors disabled:opacity-40`}>
                  ↺
                </button>
                <button onClick={placeOrder} disabled={phase === 'placing'}
                  className="flex-1 py-2.5 bg-cyan-600 hover:bg-cyan-500 text-white rounded-xl text-xs font-bold tracking-widest transition-colors disabled:opacity-40">
                  {phase === 'placing' ? 'PLACING...' : 'PLACE PMCC ENTRY'}
                </button>
              </>
            )}
          </div>
        )}

        {phase === 'done' && (
          <button onClick={onClose} className={`w-full py-2.5 border ${th.border} ${th.textMuted} rounded-xl text-xs font-bold tracking-widest`}>
            CLOSE
          </button>
        )}
      </div>
    </div>
  );
}


// ── Stock Research Component ──────────────────────────────────────────────
interface ChatContentPart {
  type: 'text' | 'image';
  text?: string;
  source?: { type: 'base64'; media_type: string; data: string };
}
interface ChatMessage { role: 'user' | 'assistant'; content: string | ChatContentPart[]; }
interface AttachedImage { dataUrl: string; mediaType: string; data: string; name: string }

function readImageFileAsBase64(file: File): Promise<{ mediaType: string; data: string }> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = reader.result as string;
      const commaIdx = result.indexOf(',');
      const data = result.slice(commaIdx + 1);
      const mediaType = result.slice(5, result.indexOf(';')) || file.type || 'image/png';
      resolve({ mediaType, data });
    };
    reader.onerror = () => reject(new Error('Failed to read image'));
    reader.readAsDataURL(file);
  });
}

async function fetchStockResearch(symbol: string, tradeContext: string, riskContext?: string): Promise<string> {
  let headlines = '';
  try {
    const newsRes = await fetch(
      `https://query1.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(symbol)}&newsCount=8&quotesCount=0`,
      { cache: 'no-store' }
    );
    const newsData = await newsRes.json();
    headlines = (newsData?.news ?? []).slice(0, 6).map((a: any) => `- ${a.title}`).join('\n');
  } catch { headlines = 'News unavailable'; }

  const prompt = `You are a professional options trader analyzing ${symbol}.

Trade setup: ${tradeContext}
Recent news:
${headlines}
${riskContext ? `\nPortfolio risk context: ${riskContext}` : ''}

Give a specific 4-sentence analysis:
1. What is driving price action right now
2. Near-term risks (earnings, macro, sector headwinds) that affect THIS specific trade setup
3. Whether the technical setup (strikes, DTE, strategy) makes sense given current conditions
4. Your overall assessment: take the trade, wait, or avoid — and why

Be direct. Reference the specific strikes and strategy. No disclaimers.`;

  const res = await fetch('/api/analyze', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      profile: 'analysis', // AI-POLICY D3: model chosen by profile (gpt-5.6-terra)
      max_tokens: 500,
      system: 'You are a concise, direct options trading analyst. Reference specific trade details. No hedging. No disclaimers.',
      messages: [{ role: 'user', content: prompt }],
    }),
  });
  if (!res.ok) throw new Error(`Research failed (${res.status})`);
  const data = await res.json();
  return data?.content?.find((b: any) => b.type === 'text')?.text ?? '';
}

async function sendChatMessage(messages: ChatMessage[], symbol: string, tradeContext: string): Promise<string> {
  const res = await fetch('/api/analyze', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      profile: 'analysis', // AI-POLICY D3: model chosen by profile (gpt-5.6-terra)
      max_tokens: 500,
      system: `You are a professional options trading analyst. The trader is analyzing ${symbol}. Trade context: ${tradeContext}. Be direct, specific, and reference the actual trade setup in your answers.`,
      messages: messages.map(m => ({ role: m.role, content: m.content })),
    }),
  });
  if (!res.ok) throw new Error(`Chat failed (${res.status})`);
  const data = await res.json();
  return data?.content?.find((b: any) => b.type === 'text')?.text ?? '';
}

// Shared state for the AI Research feature. ResultCard owns one of these per
// card so the inline button (Col 1, header row) and the full-width panel
// (bottom of card, below the Open Position banner) can stay in sync without
// the panel needing to live next to the button in the layout.
function useStockResearch(symbol: string, tradeContext: string | undefined, riskContext: string | undefined) {
  const [open, setOpen]           = useState(false);
  const [loading, setLoading]     = useState(false);
  const [initialResult, setInitialResult] = useState<string | null>(null);
  const [messages, setMessages]   = useState<ChatMessage[]>([]);
  const [input, setInput]         = useState('');
  const [chatLoading, setChatLoading] = useState(false);
  const [error, setError]         = useState('');
  const [attachedImage, setAttachedImage] = useState<AttachedImage | null>(null);
  const [imageError, setImageError] = useState('');
  const chatBottomRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const context = tradeContext ?? `${symbol} options analysis`;

  const handleImageFile = async (file: File) => {
    setImageError('');
    if (isPdfFile(file)) {
      // PDF-ATTACH-0001: one image slot, so a PDF contributes its first page.
      try {
        const { pages, plan } = await renderPdfPages(file, 1);
        if (pages.length === 0) { setImageError(`${file.name} has no pages to read.`); return; }
        setAttachedImage({ dataUrl: pages[0].preview, mediaType: pages[0].mediaType, data: pages[0].base64, name: pages[0].name });
        const total = plan.render + plan.skipped;
        if (total > 1) setImageError(`${file.name}: using page 1 of ${total}. Attach other pages as separate files.`);
      } catch (cause) {
        setImageError(cause instanceof Error ? cause.message : `${file.name} could not be read.`);
      }
      return;
    }
    if (!file.type.startsWith('image/')) { setImageError('Only images and PDFs are supported'); return; }
    if (file.size > 8 * 1024 * 1024) { setImageError('Image must be under 8MB'); return; }
    try {
      const { mediaType, data } = await readImageFileAsBase64(file);
      setAttachedImage({ dataUrl: `data:${mediaType};base64,${data}`, mediaType, data, name: file.name });
    } catch {
      setImageError('Failed to read image');
    }
  };

  const handlePaste = (e: React.ClipboardEvent) => {
    const item = Array.from(e.clipboardData?.items ?? []).find(i => i.type.startsWith('image/'));
    if (item) {
      const file = item.getAsFile();
      if (file) { e.preventDefault(); handleImageFile(file); }
    }
  };

  const clearImage = () => { setAttachedImage(null); setImageError(''); };

  const handleToggle = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (open) { setOpen(false); return; }
    setOpen(true);
    if (initialResult) return;
    setLoading(true); setError('');
    try {
      const text = await fetchStockResearch(symbol, context, riskContext);
      setInitialResult(text);
      setMessages([{ role: 'assistant', content: text }]);
    } catch (err: any) {
      setError(err.message ?? 'Research failed');
    } finally {
      setLoading(false);
    }
  };

  const handleSend = async () => {
    const q = input.trim();
    if ((!q && !attachedImage) || chatLoading) return;
    const content: ChatMessage['content'] = attachedImage
      ? [
          ...(q ? [{ type: 'text' as const, text: q }] : []),
          { type: 'image' as const, source: { type: 'base64' as const, media_type: attachedImage.mediaType, data: attachedImage.data } },
        ]
      : q;
    const newMessages: ChatMessage[] = [...messages, { role: 'user', content }];
    setMessages(newMessages);
    setInput('');
    clearImage();
    setChatLoading(true);
    try {
      const reply = await sendChatMessage(newMessages, symbol, context);
      setMessages(prev => [...prev, { role: 'assistant', content: reply }]);
    } catch (err: any) {
      setMessages(prev => [...prev, { role: 'assistant', content: `Error: ${err.message}` }]);
    } finally {
      setChatLoading(false);
      setTimeout(() => chatBottomRef.current?.scrollIntoView({ behavior: 'smooth' }), 100);
    }
  };

  return {
    open, loading, error, messages, input, setInput, chatLoading,
    chatBottomRef, inputRef, handleToggle, handleSend,
    attachedImage, imageError, handleImageFile, handlePaste, clearImage,
  };
}

// Small inline trigger — lives in Col 1 of the ResultCard header row.
function StockResearchButton({ research, th }: {
  research: ReturnType<typeof useStockResearch>; th: typeof THEMES[Theme];
}) {
  return (
    <button onClick={research.handleToggle}
      className={`inline-flex items-center gap-1 text-[9px] px-2 py-0.5 border rounded transition-colors ${
        research.open ? 'border-indigo-500 text-indigo-400 bg-indigo-500/10'
             : `${th.border} ${th.textFaint} hover:border-indigo-500 hover:text-indigo-400`
      }`}>
      <span className="text-[8px]">◎</span> Research
    </button>
  );
}

// Full-width chat panel — rendered at the very bottom of the card, below the
// Open Position banner, so it never overlaps the strikes/credit/POP columns
// in the header row above it.
function StockResearchPanel({ symbol, th, research }: {
  symbol: string; th: typeof THEMES[Theme]; research: ReturnType<typeof useStockResearch>;
}) {
  const imageInputRef = useRef<HTMLInputElement>(null);
  if (!research.open) return null;
  return (
    <div onClick={e => e.stopPropagation()}
         className={`w-full border-t border-indigo-500/30 bg-indigo-500/5 overflow-hidden`}>
      {/* Header */}
      <div className="flex items-center justify-between px-4 py-2 border-b border-indigo-500/20">
        <p className="text-[9px] text-indigo-400 font-bold uppercase tracking-widest">◎ {symbol} — AI Research</p>
        <button onClick={(e) => { e.stopPropagation(); research.handleToggle(e); }} className={`text-[10px] ${th.textFaint} hover:text-red-400`}>✕</button>
      </div>
      {/* Chat area */}
      <div className="px-4 py-2 space-y-3 max-h-64 overflow-y-auto">
        {research.loading && (
          <div className="flex items-center gap-2 py-2">
            <div className="w-3 h-3 border-2 border-indigo-500 border-t-transparent rounded-full animate-spin shrink-0" />
            <span className={`text-[10px] ${th.textFaint}`}>Analyzing {symbol} trade setup...</span>
          </div>
        )}
        {research.error && <p className="text-red-400 text-[10px]">{research.error}</p>}
        {research.messages.map((m, i) => {
          const parts: ChatContentPart[] = Array.isArray(m.content)
            ? m.content
            : [{ type: 'text', text: m.content }];
          return (
            <div key={i} className={`flex gap-2 ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}>
              {m.role === 'assistant' && (
                <span className="text-[8px] text-indigo-400 mt-1 shrink-0">◎</span>
              )}
              <div className={`text-[11px] leading-relaxed rounded-lg px-2.5 py-1.5 max-w-[80%] ${
                m.role === 'user'
                  ? 'bg-indigo-500/15 text-indigo-200 border border-indigo-500/30'
                  : `${th.card} ${th.textMuted} border ${th.borderLight}`
              }`}>
                {parts.map((p, pi) => p.type === 'image' && p.source ? (
                  <img key={pi} src={`data:${p.source.media_type};base64,${p.source.data}`}
                       alt="attached chart" className="max-w-[180px] max-h-[180px] rounded-md border border-indigo-500/30 mb-1" />
                ) : (
                  <span key={pi} className="whitespace-pre-wrap">{p.text}</span>
                ))}
              </div>
            </div>
          );
        })}
        {research.chatLoading && (
          <div className="flex gap-2">
            <span className="text-[8px] text-indigo-400 mt-1">◎</span>
            <div className={`text-[11px] ${th.card} border ${th.borderLight} rounded-lg px-2.5 py-1.5`}>
              <div className="flex gap-1">
                <span className="w-1 h-1 bg-indigo-400 rounded-full animate-bounce" style={{ animationDelay: '0ms' }} />
                <span className="w-1 h-1 bg-indigo-400 rounded-full animate-bounce" style={{ animationDelay: '150ms' }} />
                <span className="w-1 h-1 bg-indigo-400 rounded-full animate-bounce" style={{ animationDelay: '300ms' }} />
              </div>
            </div>
          </div>
        )}
        <div ref={research.chatBottomRef} />
      </div>
      {/* Input */}
      <div className={`px-4 py-2 border-t border-indigo-500/20`}>
        {research.attachedImage && (
          <div className="flex items-center gap-2 mb-2">
            <img src={research.attachedImage.dataUrl} alt="attachment preview"
                 className="w-10 h-10 object-cover rounded border border-indigo-500/40" />
            <span className={`text-[9px] ${th.textFaint} truncate max-w-[140px]`}>{research.attachedImage.name}</span>
            <button onClick={research.clearImage} className="text-[10px] text-red-400 hover:text-red-300">Remove</button>
          </div>
        )}
        {research.imageError && <p className="text-red-400 text-[9px] mb-1">{research.imageError}</p>}
        <div className="flex gap-2">
          <input
            type="file"
            accept="image/*,application/pdf,.pdf"
            ref={imageInputRef}
            className="hidden"
            onChange={e => {
              const file = e.target.files?.[0];
              if (file) research.handleImageFile(file);
              e.target.value = '';
            }}
          />
          <button
            onClick={() => imageInputRef.current?.click()}
            title="Attach a chart image or a PDF"
            className={`text-[12px] px-2 py-1.5 border ${th.border} ${th.textFaint} rounded-lg hover:border-indigo-500 hover:text-indigo-400 transition-colors shrink-0`}>
            📎
          </button>
          <input
            ref={research.inputRef}
            value={research.input}
            onChange={e => research.setInput(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); research.handleSend(); } }}
            onPaste={research.handlePaste}
            placeholder="Ask about this trade... (attach or paste a chart)"
            className={`flex-1 text-[11px] ${th.input} border ${th.inputBorder} rounded-lg px-2.5 py-1.5 ${th.text} focus:outline-none focus:border-indigo-500 placeholder-slate-500`}
          />
          <button onClick={research.handleSend}
            disabled={(!research.input.trim() && !research.attachedImage) || research.chatLoading || research.loading}
            className="text-[10px] px-3 py-1.5 bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg font-medium transition-colors disabled:opacity-40 shrink-0">
            Send
          </button>
        </div>
      </div>
    </div>
  );
}

type ResultCardProps = {
  result: ScreenResult;
  th: typeof THEMES[Theme];
  rules: RulesType;
  // LEAPS-0003: widened to include 'leaps' -- this component only ever
  // checks screenMode against specific values via === (e.g. isRankMode =
  // screenMode === 'rank'), never assumes the union is exhaustive, so
  // 'leaps' passing through inertly is safe. In practice ResultCard is
  // never actually rendered while screenMode is 'leaps' (LEAPS has its own
  // dedicated LeapsResultRow, not this component) -- the call sites that
  // hit this type error are inside branches gated by
  // `screenMode === 'filter' || activeSession?.requestedStrategy === 'csp'`
  // style conditions, which TypeScript can't narrow screenMode by (the
  // OR is on a different variable), even though 'leaps' can't actually
  // reach them at runtime.
  screenMode?: 'filter' | 'rank' | 'targeted' | 'leaps';
  rankConfig?: RankConfig;
  onTrade?: (result: ScreenResult) => void;
  // CSP-ORDERS-0001 -- deliberately separate from onTrade: a CSP opens
  // CspTradeModal (single-leg), never the multi-leg TradeModal.
  onTradeCsp?: (result: ScreenResult) => void;
  // CC-ORDERS-0001E: a covered call opens CcTradeModal, which proves share/LEAP coverage from the broker itself.
  onTradeCc?: (result: ScreenResult, order?: CcOrderInput) => void;
  // PMCC-HELD-BREAKEVEN-0001B-1: held-LEAP outcome card. False/undefined = this pair's LEAP has no short
  // that cleared the floor. Refresh action reuses the page's existing refreshPortfolioRef path.
  heldLeapHasResults?: boolean;
  /** PMCC-HELD-UNDERWATER-0001B8: a repeat card for the same held LEAP drops the LEAP-level notes. */
  hideLeapNotes?: boolean;
  onRefreshPortfolio?: () => Promise<unknown>;
  cachedEntry?: RawScanEntry;
  existingPositions?: ExistingPosition[];
  /** CLEAN-CARD-0001: account value and what is already committed per symbol, for the ALLOC field. Null = unavailable. */
  allocBook?: AllocBook | null;
  pmccBestFit?: {
    profile: PmccBestFitProfile;
    score: number;
    runnerUp: ScreenResult | null;
    earningsBlocksRecommendation: boolean;
  };
};

// PMCC-CARD-0001 item 4 / RSI-SPARK-PARITY: every screener chart link uses the
// shared components/ChartLinkButton (price sparkline + RSI strip + chart button),
// the same popup the Positions workspace uses.
function ScreenerChartLink({ symbol, th, showChart, setShowChart, sparkData, setSparkData, sparkLoading, setSparkLoading }: {
  symbol: string;
  th: typeof THEMES[Theme];
  showChart: boolean;
  setShowChart: (value: boolean) => void;
  sparkData: number[] | null;
  setSparkData: (value: number[] | null) => void;
  sparkLoading: boolean;
  setSparkLoading: (value: boolean) => void;
}) {
  // The popup is portaled, but React still bubbles its clicks to the card;
  // stop them here so clicking inside the chart doesn't expand/collapse the card.
  return (
    <span onClick={e => e.stopPropagation()}>
      <ChartLinkButton symbol={symbol} chartSymbol={YAHOO_INDEX_CHART_MAP[symbol.toUpperCase()] ?? symbol} instanceKey={`screener-${symbol}`}
        th={th} showChart={showChart} setShowChart={setShowChart} sparkData={sparkData} setSparkData={setSparkData}
        sparkLoading={sparkLoading} setSparkLoading={setSparkLoading} />
    </span>
  );
}

// CC-CHART-LINK-0001: the same chart link for a row that has no chart state of its own.
function CcRowChartLink({ symbol, th }: { symbol: string; th: typeof THEMES[Theme] }) {
  const [showChart, setShowChart] = useState(false);
  const [sparkData, setSparkData] = useState<number[] | null>(null);
  const [sparkLoading, setSparkLoading] = useState(false);
  return <ScreenerChartLink symbol={symbol} th={th} showChart={showChart} setShowChart={setShowChart}
    sparkData={sparkData} setSparkData={setSparkData} sparkLoading={sparkLoading} setSparkLoading={setSparkLoading} />;
}

function PmccLegRejectionAudit({ rejections, summary }: {
  rejections: readonly PmccLegRejection[];
  summary: ReturnType<typeof summarizePmccLegRejections>;
}) {
  return <section className="mt-2 rounded border border-neutral-800 bg-neutral-900/40 p-3 text-xs" aria-label="Option-chain exclusions">
    <p className="font-semibold">Option-chain exclusions ({rejections.length} excluded contract{rejections.length === 1 ? '' : 's'})</p>
    <p className="mt-1 text-[10px] text-neutral-400">These individual contracts were removed before PMCC pairing; they do not equal rejected PMCC structures. A contract can appear in more than one reason below.</p>
    <ul className="mt-2 space-y-1 text-[11px]">
      {summary.map(item => <li key={item.code}><span className="font-semibold">{item.affectedLegs}</span> contract{item.affectedLegs === 1 ? '' : 's'} · {item.message}</li>)}
    </ul>
    <details className="mt-3">
      <summary>View individual excluded contracts ({rejections.length})</summary>
      <ul className="mt-2 list-disc space-y-1 pl-5 text-[11px]">
        {rejections.flatMap((leg, index) => leg.reasons.map((reason, reasonIndex) => <li key={`${index}-${reasonIndex}`}>{leg.role} {leg.expiration} {leg.strike}: {reason.message}{excludedContractPremiumText(leg)}</li>))}
      </ul>
    </details>
  </section>;
}

// PMCC-COMPARE-HELD-0001 — compact rank row for the flat PMCC ranked
// list (Ian/Alan/Diane-approved mock). Reads pmccResultScore,
// pmccAnnualizedRoi, pmccBreakeven, and pmccBreakevenAboveShortStrike --
// the same shared helpers PmccResultCard itself now uses -- so the row
// and the full card underneath it can never disagree. Wraps (does not
// replace) the existing full PmccResultCard passed in as children;
// tapping the row toggles whether that card is shown. No new data
// sourcing -- every field here was already computed and available on
// ScreenResult/pmccPair before this ticket.
function PmccComparisonRow({ rank, result, th, isBest, children }: {
  rank: number; result: ScreenResult; th: typeof THEMES[Theme]; isBest: boolean; children: JSX.Element;
}) {
  const [expanded, setExpanded] = useState(false);
  const pair = result.pmccPair;
  if (!pair) return children;
  const score = pmccResultScore(result);
  const roi = pmccAnnualizedRoi(result);
  const breakeven = pmccBreakeven(result);
  const breakevenAboveShortStrike = pmccBreakevenAboveShortStrike(result);
  const creditPct = pair.metrics?.shortCreditToNetDebitPct ?? null;
  return (
    <div className={`rounded-xl border ${isBest ? 'border-emerald-700 bg-emerald-500/5' : th.border}`}>
      <button
        onClick={() => setExpanded(value => !value)}
        className="w-full grid grid-cols-[24px_40px_1fr_56px_56px_56px_76px_20px] gap-2 items-center px-3 py-2.5 text-left"
      >
        <span className="text-xs font-bold">{rank}</span>
        <span className={`text-xs font-bold ${isBest ? 'text-emerald-400' : th.text}`}>{score ?? '—'}</span>
        <span className="text-xs">
          {pair.shortLeg.strike}C · {pair.shortLeg.dte}d
          <br /><span className={`text-[10px] ${th.textMuted}`}>Δ{pair.shortLeg.delta.toFixed(2)}</span>
        </span>
        <span className="text-xs">${pair.shortLeg.executablePrice.toFixed(2)}</span>
        <span className="text-xs">{creditPct != null ? `${creditPct.toFixed(1)}%` : '—'}</span>
        <span className="text-xs">{roi != null ? `${roi.toFixed(1)}%` : '—'}</span>
        <span className={`text-xs ${breakevenAboveShortStrike ? 'text-amber-400' : th.text}`}>
          {breakeven != null ? `$${breakeven.toFixed(2)}` : '—'}{breakevenAboveShortStrike ? ' ⚠' : ''}
        </span>
        <span className={`text-xs ${th.textMuted}`}>{expanded ? '▴' : '▾'}</span>
      </button>
      {expanded && <div className="px-3 pb-3">{children}</div>}
    </div>
  );
}

function PmccResultCard({ result, th, onTrade, pmccBestFit, heldLeapHasResults, hideLeapNotes, onRefreshPortfolio }: ResultCardProps) {
  const [pmccRsiCutoff] = useCcRsiCutoff();
  const rsiGuard = useRsiGuard({ symbol: result.symbol, rsi: trendRsiForDisplay(result.trendResult?.metrics), cutoff: pmccRsiCutoff });
  const [expanded, setExpanded] = useState(false);
  const [heldRefreshState, setHeldRefreshState] = useState<'idle' | 'busy' | 'done' | 'error'>('idle');
  const [showPairLookup, setShowPairLookup] = useState(false);
  const [showQuoteDetail, setShowQuoteDetail] = useState(false);
  const [showAuditDetail, setShowAuditDetail] = useState(false);
  const [showScoreBreakdown, setShowScoreBreakdown] = useState(false);
  const [showBestFitInfo, setShowBestFitInfo] = useState(false);
  // PMCC-RANK-0001 — opt-in-disableable earnings deduction, per Ian's
  // explicit requirement that it never be a silent penalty. Defaults on
  // (the deduction reflects a real risk), operator can turn it off
  // per-card if they've already accounted for it another way.
  const [earningsDeductionEnabled, setEarningsDeductionEnabled] = useState(true);
  const [showChart, setShowChart] = useState(false);
  const [sparkData, setSparkData] = useState<number[] | null>(null);
  const [sparkLoading, setSparkLoading] = useState(false);
  const pair = result.pmccPair;
  const heldLong = pair?.entryMode === 'covered-short-call-against-held-leaps';
  // PMCC-HELD-BREAKEVEN-0001B-1 (Mock 3c): caption, banner, reason and detail for the held-LEAP floor outcomes.
  const heldOutcome = heldLong ? heldOutcomeForPair(pair, result.symbol, heldLeapHasResults !== true) : null;
  const heldRejected = heldOutcome?.rejected === true;
  const metrics = pair?.metrics;
  const pmccDecision = result.pmccDecision ?? unavailablePmccDecision('PMCC decision is unavailable — rescan required.');
  const disqualified = pmccDecision.qualification === 'DISQUALIFIED';
  const marketClosedOnly = pmccDecision.readiness === 'MARKET_CLOSED';
  const readinessState: 'ready' | 'market_closed' | 'not_ready' | 'disqualified' = disqualified
    ? 'disqualified'
    : pmccDecision.readiness === 'READY'
      ? 'ready'
      : pmccDecision.readiness === 'MARKET_CLOSED' ? 'market_closed' : 'not_ready';
  const tradeAllowed = pmccDecision.action === 'NEW_PMCC_REVIEW_ALLOWED';
  // PMCC-COMPARE-HELD-0001 — held mode's own "ready to act" action is
  // HELD_PMCC_REVIEW_ONLY, never NEW_PMCC_REVIEW_ALLOWED (see
  // evaluatePmccDecision) -- tradeAllowed intentionally stays false for
  // held pairs; this is the separate gate for the sell-to-open button.
  const heldTradeAllowed = pmccDecision.action === 'HELD_PMCC_REVIEW_ONLY';
  const READINESS_META: Record<typeof readinessState, { label: string; dot: string; text: string; border: string; bg: string }> = {
    ready:        { label: 'PMCC Structure Qualified', dot: 'bg-emerald-400', text: 'text-emerald-400', border: 'border-emerald-700/70', bg: 'bg-emerald-500/5' },
    market_closed:{ label: 'Qualified — market closed', dot: 'bg-amber-400', text: 'text-amber-400', border: 'border-amber-700/70', bg: 'bg-amber-500/5' },
    not_ready:    { label: 'Wait / Monitor', dot: 'bg-amber-400', text: 'text-amber-400', border: 'border-amber-700/70', bg: 'bg-amber-500/5' },
    disqualified: { label: 'Disqualified', dot: 'bg-red-500',     text: 'text-red-400',     border: 'border-red-700/70',     bg: 'bg-red-500/5' },
  };
  const readiness = READINESS_META[readinessState];
  const money = (value: number | null | undefined) => value == null ? '—' : `$${value.toFixed(2)}`;
  const quoteLine = (leg: NonNullable<typeof pair>['longLeg']) =>
    `Bid ${money(leg.quote.bid)} · Ask ${money(leg.quote.ask)} · Mid ${money(leg.quote.midpoint)} · Width ${money(leg.quote.width)} (${leg.quote.spreadPct?.toFixed(1) ?? '—'}%)`;
  const age = (leg: NonNullable<typeof pair>['longLeg']) => leg.quote.ageSeconds == null ? 'unknown age' : `${Math.round(leg.quote.ageSeconds)}s old`;
  const counts = result.pmccPairingCounts;
  const runnerUpPair = pmccBestFit?.runnerUp?.pmccPair;
  const bestFitInputs = (candidate: ScreenResult) => candidate.pmccPair && candidate.price != null ? ({ shortDelta: candidate.pmccPair.shortLeg.delta, shortDte: candidate.pmccPair.shortLeg.dte, shortStrike: candidate.pmccPair.shortLeg.strike, underlyingPrice: candidate.price, shortCredit: candidate.pmccPair.shortLeg.executablePrice, shortSpreadPct: candidate.pmccPair.shortLeg.quote.spreadPct, shortOpenInterest: candidate.pmccPair.shortLeg.openInterest }) : null;
  const runnerUpComparison = pmccBestFit?.runnerUp ? (() => { const winner = bestFitInputs(result); const runner = bestFitInputs(pmccBestFit.runnerUp!); return winner && runner ? describePmccBestFitComparison(pmccBestFit.profile, winner, runner) : null; })() : null;
  const rejectionSummary = summarizePmccLegRejections(result.pmccLegRejections);
  const rejectedLegCount = result.pmccLegRejections?.length ?? 0;
  // TE-0007E — Diane/Ian/Paul/Alan-reviewed PMCC card fields (breakeven,
  // promoted extrinsic, roll runway, annualized ROI). All four derive
  // from real, already-computed PmccPairMetrics/PmccEligibleLeg fields --
  // no new data sourcing. Roll runway and the ROI annualization both use
  // THIS pair's own shortLeg.dte as the cycle length (confirmed with the
  // team: self-consistent with what's already shown on the card, not a
  // separate assumed constant like the criteria's 21-45 DTE target
  // range, which would quietly diverge from the number on screen).
  // PMCC-COMPARE-HELD-0001 — now the shared pmccBreakeven/
  // pmccBreakevenAboveShortStrike helpers (defined below, alongside
  // pmccAnnualizedRoi/pmccResultScore) so the comparison row and this
  // card can never quietly disagree on either value.
  const breakeven = pmccBreakeven(result);
  const breakevenAboveShortStrike = pmccBreakevenAboveShortStrike(result);
  const rollRunway = pair && pair.shortLeg.dte > 0
    ? Math.floor((pair.longLeg.dte - pair.shortLeg.dte) / pair.shortLeg.dte)
    : null;
  const annualizedRoi = pmccAnnualizedRoi(result);
  // TE-0007G — Ian/Paul-reviewed. Real, traced math, not invented:
  // rollRunway (above) counts ADDITIONAL rolls after the current one,
  // so total times a credit gets collected is rollRunway + 1.
  // "Total premium if every roll matches today's credit" carries the
  // exact same "assumes level rolls" honesty requirement already
  // applied to annualizedRoi -- premium generally shrinks as DTE/IV
  // change, this is an explicit, stated assumption, never a promise.
  const totalPremium = pair && rollRunway != null
    ? pair.shortLeg.executablePrice * (rollRunway + 1)
    : null;
  // "Profit if closed today at current price" -- deliberately NOT
  // "profit at breakeven": traced the math first and found that
  // reduces to exactly totalPremium by construction (breakeven is
  // defined as the price where the long call's intrinsic value
  // exactly equals what was paid for it, so the long leg always washes
  // out at that specific price, regardless of rolls) -- shipping both
  // would show two labels for one number. Current price is real,
  // live, genuinely different data, not a structural constant.
  // Intrinsic value only (ignores any remaining extrinsic value on
  // the long leg at close) -- a real, stated simplification, not a
  // promise about the actual closing price.
  const longIntrinsicAtCurrentPrice = pair && result.price != null
    ? Math.max(result.price - pair.longLeg.strike, 0)
    : null;
  const profitAtCurrentPrice = totalPremium != null && longIntrinsicAtCurrentPrice != null && pair
    ? totalPremium + longIntrinsicAtCurrentPrice - (pair.metrics?.costBasisPerShare ?? pair.longLeg.executablePrice)
    : null;
  if (!pair) {
    // SCAN-ALIGN-0001D: held symbol whose shorts were all removed by earnings. The banner replaces the generic audit reasons; no action button.
    const earningsRemovedNotice = selectEarningsRemovedBanner(result.pmccEarningsRemoval);
    // SCAN-ALIGN-0001F: held symbol whose shorts were all removed by the delta window (earnings wins). One line plus a real reason; no action button.
    const deltaRemovedNotice = selectDeltaRemovedNotice(result.pmccDeltaRemoval, false, earningsRemovedNotice != null);
    // PMCC-HELD-UNDERWATER-0001A: a long-leg blocker gets its own line, so an earnings or delta banner never hides it.
    const longLegBlockerLine = earningsRemovedNotice || deltaRemovedNotice ? selectLongLegBlockerLine(result.pmccLegRejections, result.pmccPairingCounts) : null;
    return <article className={`rounded-xl border ${th.border} p-4`} data-testid="pmcc-audit-card">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-bold">{result.symbol}</span>
        <span className={th.textMuted}>{money(result.price)}</span>
        <ScreenerChartLink symbol={result.symbol} th={th} showChart={showChart} setShowChart={setShowChart} sparkData={sparkData} setSparkData={setSparkData} sparkLoading={sparkLoading} setSparkLoading={setSparkLoading} />
        <span className="rounded border border-cyan-500 px-2 py-0.5 text-[9px] text-cyan-300">PMCC</span>
        {earningsRemovedNotice || deltaRemovedNotice
          ? <span className="rounded border border-neutral-700 px-2 py-0.5 text-[9px] font-bold text-neutral-400">Held LEAP · no short call offered</span>
          : <span className="text-red-400 text-xs">Audit result · Disqualified</span>}
      </div>
      {earningsRemovedNotice
        ? <div className="mt-2 rounded bg-amber-500/5 px-3 py-2 text-[11px] text-amber-200" data-testid="held-earnings-removed-banner">{earningsRemovedNotice}</div>
        : deltaRemovedNotice
          ? <>
              <div className="mt-2 rounded bg-amber-500/5 px-3 py-2 text-[11px] text-amber-200" data-testid="held-delta-removed-banner">{deltaRemovedNotice.banner}</div>
              <p className={`mt-2 text-xs ${th.textMuted}`} data-testid="held-delta-removed-reason">{deltaRemovedNotice.reasonLine}</p>
            </>
          : <p className={`mt-2 text-xs ${th.textMuted}`}>{result.failReasons.join(' · ')}</p>}
      {longLegBlockerLine && <p className={`mt-2 text-xs ${th.textMuted}`} data-testid="pmcc-long-leg-blocker">{longLegBlockerLine}</p>}
      <p className={`mt-2 text-[10px] ${th.textFaint}`}>Scan timestamp: {result.pmccAsOf ?? '—'} · Earnings: {result.earningsDate ?? 'not available'} · Readiness: no executable pair</p>
      {counts && <p className={`mt-2 text-[10px] ${th.textFaint}`}>Eligible long/short: {counts.eligibleLongLegs}/{counts.eligibleShortLegs} · evaluated {counts.combinationsEvaluated}/{counts.potentialCombinations} combinations · safety omitted {counts.combinationsOmittedBySafetyLimit} · retention omitted {counts.qualifiedPairsOmittedByRetention + counts.nearMissPairsOmittedByRetention}</p>}
      {result.pmccIncompleteAnalysis && <p className="mt-2 text-xs font-bold text-amber-400">Incomplete analysis: some combinations were not evaluated.</p>}
      {rejectedLegCount > 0 && <PmccLegRejectionAudit rejections={result.pmccLegRejections!} summary={rejectionSummary} />}
      <p className="mt-2 rounded border border-red-700 px-3 py-2 text-xs text-red-300">Not Qualified — structure review is blocked. No executable pair met criteria.</p>
    </article>;
  }
  // PMCC-CARD-0001 — decision-tier fields Ian/Paul signed off on: width
  // minus debit, annualized ROI, breakeven, roll runway, net delta. All
  // five already existed as computed values above; this is a JSX
  // reorganization only, no new calculations. Net debit, strike width,
  // total premium, and profit-at-current-price move into the "quote and
  // pricing detail" disclosure below -- they're supporting math, not
  // primary decision inputs.
  // PMCC-RANK-0001 — composite score computed from data already on this
  // pair/result, no new fetches. Trend is intentionally excluded (stays
  // a gate/warning elsewhere, never a score input).
  const score = pair && metrics ? computePmccScore({
    annualizedRoiPct: annualizedRoi,
    longLegSpreadPct: pair.longLeg.quote.spreadPct,
    longLegOpenInterest: pair.longLeg.openInterest,
    shortLegSpreadPct: pair.shortLeg.quote.spreadPct,
    shortLegOpenInterest: pair.shortLeg.openInterest,
    earningsDate: result.earningsDate ?? null,
    shortLegExpiration: pair.shortLeg.expiration,
    earningsDeductionEnabled,
  }) : null;

  const decisionStrip = metrics ? [
    { label: 'Width minus debit', value: `${money(metrics.widthMinusDebitPerShare)} · ${metrics.widthMinusDebitPctOfDebit.toFixed(1)}%` },
    { label: 'Annualized ROI', value: annualizedRoi == null ? '—' : `${annualizedRoi.toFixed(1)}%` },
    { label: 'Breakeven', value: `${money(breakeven)}${breakevenAboveShortStrike ? ' ⚠' : ''}`, warn: breakevenAboveShortStrike },
    { label: 'Roll runway', value: rollRunway == null ? '—' : `~${rollRunway} roll${rollRunway === 1 ? '' : 's'} (at this cycle's DTE)` },
    { label: 'Net delta', value: metrics.netDelta.toFixed(2), warn: disqualified },
  ] : [];
  return <article className={`rounded-xl border ${heldRejected ? 'border-neutral-700' : readiness.border} overflow-hidden`} data-testid="pmcc-result-card" data-held-outcome={heldOutcome?.kind} data-held-rejected={heldRejected ? 'true' : undefined}>
    <button className="w-full p-4 text-left" onClick={() => setExpanded(value => !value)} aria-label={`${expanded ? 'Collapse' : 'Expand'} ${result.symbol} PMCC details`}>
      <div className="flex flex-wrap items-center gap-2">
        {score && !heldRejected && <span className="rounded bg-cyan-500/10 px-2.5 py-0.5 text-[11px] font-bold text-cyan-300">PMCC Structure Quality {score.total}</span>}
        <span className="text-lg font-bold">{result.symbol}</span><span className={th.textMuted}>{money(result.price)}</span>
        <ScreenerChartLink symbol={result.symbol} th={th} showChart={showChart} setShowChart={setShowChart} sparkData={sparkData} setSparkData={setSparkData} sparkLoading={sparkLoading} setSparkLoading={setSparkLoading} />
        <span className="rounded border border-cyan-500 px-2 py-0.5 text-[9px] font-bold text-cyan-300">{heldLong ? 'HELD LEAP · SHORT-CALL CANDIDATE' : 'PMCC'}</span>
        <LiveRsiCallsChips symbol={result.symbol} />
        {heldLong && pair && heldLeapOtmTag(pair.longLeg.strike, result.price, pair.longLeg.delta) && (
          <span className="rounded border border-amber-700 px-2 py-0.5 text-[9px] font-bold text-amber-300" data-testid="held-otm-leap-tag">{heldLeapOtmTag(pair.longLeg.strike, result.price, pair.longLeg.delta)}</span>
        )}
        {heldLong && pair.qualified && (result.publishedOrder ?? 1) === 1 && (
          <span className="rounded border border-emerald-600 bg-emerald-500/10 px-2 py-0.5 text-[9px] font-bold text-emerald-300" data-testid="held-best-income-tag">BEST INCOME</span>
        )}
        <span className={`text-[10px] ${th.textFaint}`}>Contract order {result.publishedOrder ?? 1}</span>
        {heldOutcome && <span className="rounded border border-amber-700 px-2 py-0.5 text-[9px] font-bold text-amber-300" data-testid="held-outcome-caption">{heldOutcome.caption}</span>}
        {heldRejected && <span className="rounded border border-neutral-700 px-2 py-0.5 text-[9px] font-bold text-neutral-400" data-testid="held-rejected-tag">Short call not eligible · {heldOutcome!.code}</span>}
        <span className={`ml-auto flex items-center gap-1.5 text-[10px] font-bold ${heldRejected ? 'text-neutral-400' : readiness.text}`}>
          <span className={`inline-block w-2 h-2 rounded-full ${heldRejected ? 'bg-neutral-500' : readiness.dot}`} />
          {readiness.label} {expanded ? '▴' : '▾'}
        </span>
      </div>
      {heldOutcome && (heldOutcome.banner != null || heldOutcome.action) && (
        <div className="mt-2 flex flex-wrap items-center gap-2 rounded bg-amber-500/5 px-3 py-2 text-[11px] text-amber-200" data-testid="held-outcome-banner">
          {heldOutcome.banner != null && <span>{heldOutcome.banner}</span>}
          {/* span role=button, not <button>: this banner sits inside the card's expand <button>, and a nested button is invalid HTML. */}
          {heldOutcome.action === 'refresh-portfolio' && onRefreshPortfolio && (
            <span
              role="button" tabIndex={0} aria-disabled={heldRefreshState === 'busy'}
              className="ml-auto cursor-pointer rounded border border-amber-600 px-2 py-0.5 text-[10px] font-bold text-amber-300 hover:bg-amber-500/10"
              onClick={(e) => { e.stopPropagation(); if (heldRefreshState === 'busy') return; setHeldRefreshState('busy'); void onRefreshPortfolio().then(() => setHeldRefreshState('done'), () => setHeldRefreshState('error')); }}
              onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); (e.currentTarget as HTMLElement).click(); } }}
            >
              {heldRefreshState === 'busy' ? 'Refreshing…' : 'Refresh Portfolio'}
            </span>
          )}
          {heldRefreshState === 'done' && <span className="basis-full text-[10px] text-amber-300">Portfolio refreshed. Run FIND PMCCs again to re-check.</span>}
          {heldRefreshState === 'error' && <span className="basis-full text-[10px] text-red-300">Portfolio refresh failed. Try again.</span>}
        </div>
      )}
      {heldOutcome && <p className={`mt-1 text-[10px] ${th.textFaint}`} data-testid="held-outcome-reason">{heldOutcome.reasonLine}</p>}
      <div className="mt-3 grid gap-3 md:grid-cols-2">
        <div className="rounded-lg bg-emerald-500/5 p-3"><b className="text-emerald-400">{heldLong ? 'HELD' : 'BUY'}</b> {pair.longLeg.strike}C · {pair.longLeg.expiration} · {pair.longLeg.dte} DTE · Δ{pair.longLeg.delta.toFixed(2)}<br/><span className="text-xs">{heldLong ? `Held contract · ${pair.heldLongLeg?.quantity ?? 0} contract(s)` : `Executable cost (ask) ${money(pair.longLeg.executablePrice)}`} · OI {pair.longLeg.openInterest ?? '—'}</span>{metrics && <><br/><span className="text-xs text-neutral-400">Extrinsic {money(metrics.longExtrinsicPerShare)}{pair.longLeg.executablePrice > 0 && metrics.longExtrinsicPerShare != null && (
  <span> ({((metrics.longExtrinsicPerShare / pair.longLeg.executablePrice) * 100).toFixed(1)}% of cost)</span>
)}</span></>}</div>
        {!heldOutcome?.notChecked && <div className="rounded-lg bg-amber-500/5 p-3"><b className="text-amber-400">SELL</b> {pair.shortLeg.strike}C · {pair.shortLeg.expiration} · {pair.shortLeg.dte} DTE · Δ{pair.shortLeg.delta.toFixed(2)}<br/><span className="text-xs">Executable credit (bid) <span className="font-semibold text-emerald-400">{money(pair.shortLeg.executablePrice)}</span> · OI {pair.shortLeg.openInterest}{(result.ivr != null || result.ivx != null) && (
  <span className="text-neutral-400">
    {' '}· IVR {result.ivr != null ? `${result.ivr.toFixed(0)}%` : '—'} · IVx {result.ivx != null ? `${result.ivx.toFixed(1)}%` : '—'}
  </span>
)}</span></div>}
      </div>
      {heldLong && pair.qualified && !heldRejected && !heldOutcome?.notChecked && (() => {
        // PMCC-HELD-UNDERWATER-0001B (Ian): the plain-English income line. What you collect comes first; the
        // assigned outcome is information only (it never gates or reorders anything).
        const income = heldIncomeSummary({
          shortBid: pair.shortLeg.executablePrice, shortStrike: pair.shortLeg.strike, shortDelta: pair.shortLeg.delta, spot: result.price,
          widthMinusCostPerShare: metrics?.costBasisPerShare != null ? metrics.widthMinusDebitPerShare : null,
        });
        return (
          <div className="mt-2 rounded border border-emerald-900/60 bg-emerald-500/5 px-3 py-2 text-[11px]" data-testid="held-income-line">
            <span className="font-bold text-emerald-300">You collect {income.collect}</span>
            <span className={th.textMuted}>{[income.abovePrice, income.chanceAssigned].filter(Boolean).map(part => ` · ${part}`).join('')}</span>
            {income.assignedOutcome && <p className={`mt-0.5 text-[10px] ${th.textFaint}`} data-testid="held-assigned-outcome">{income.assignedOutcome}</p>}
          </div>
        );
      })()}
      {heldLong && pair.failureReasons.some(item => item.code === 'LONG_STRIKE_NOT_BELOW_SHORT') && (
        <p className="mt-2 text-[10px] text-amber-200" data-testid="held-strike-below-leap">{heldStrikeBelowLeapLine(pair.longLeg.strike, pair.shortLeg.strike)}</p>
      )}
      {pmccDecision.gates.some(gate => gate.status === 'fail' || gate.status === 'unavailable') && (
        <p className="mt-2 text-[10px] text-red-300">
          Blocked because: {pmccDecision.gates.filter(gate => gate.status === 'fail' || gate.status === 'unavailable').map(gate => gate.explanation).join(' · ')}
        </p>
      )}
      {preferenceNoteGates(pmccDecision.gates, heldLong && hideLeapNotes === true).length > 0 && (
        <p className="mt-2 text-[10px] text-amber-300">
          Preference notes (does not block): {preferenceNoteGates(pmccDecision.gates, heldLong && hideLeapNotes === true).map(gate => gate.explanation).join(' · ')}
        </p>
      )}
      {/* SCAN-ALIGN-0001D: ambient-tier tag only (no modal, no banner); never affects qualification or ranking. */}
      {pmccDecision.gates.filter(gate => gate.code === 'EARNINGS_AFTER_SHORT_EXPIRY').map(gate => (
        <span key={gate.code} className={`mt-2 inline-block rounded border border-neutral-700 px-2 py-0.5 text-[9px] ${th.textFaint}`} data-testid="earnings-after-expiry-tag">
          {earningsAfterExpiryTag(typeof gate.observedValue === 'number' ? gate.observedValue : null)}
        </span>
      ))}
      {decisionStrip.length > 0 && <div className="mt-3 grid grid-cols-2 gap-2 text-xs md:grid-cols-5">
        {decisionStrip.map(field => (
          <span key={field.label} className={field.warn ? 'text-amber-400' : ''}>
            <span className={th.textFaint}>{field.label}</span><br/>{field.value}
          </span>
        ))}
      </div>}
      {result.earningsDate && <p className="mt-2 text-[10px] text-amber-300">Earnings: {result.earningsDate}</p>}
      {/* PMCC-HELD-UNDERWATER-0001B7: Best Balanced ranks new entries toward delta .30; a held-LEAP call is ranked by income, so the panel would contradict the card. */}
      {pmccBestFit && !heldLong && (pmccBestFit.earningsBlocksRecommendation ? (
        <p className="mt-2 rounded border border-amber-700 bg-amber-950/30 px-2 py-1.5 text-[10px] font-semibold text-amber-200">Earnings before short expiry — Best Fit is informational, not a recommendation.</p>
      ) : (
        <div className="mt-2 rounded border border-cyan-800 bg-cyan-950/20 px-2 py-1.5 text-[10px] text-cyan-100" aria-label={`Why this is Best ${pmccBestFit.profile[0].toUpperCase() + pmccBestFit.profile.slice(1)}`}>
          <b>Why this is Best {pmccBestFit.profile[0].toUpperCase() + pmccBestFit.profile.slice(1)} ({pmccBestFit.score})</b>
          {/* PMCC-CARD-CLARITY-0001: tappable, not hover-only (Ian's mobile
              requirement) -- this and PMCC Structure Quality above are two
              genuinely different scores, and nothing on screen said so
              until now. */}
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); setShowBestFitInfo(v => !v); }}
            aria-label="What is Best Fit?"
            aria-expanded={showBestFitInfo}
            className="ml-1 inline-flex h-4 w-4 items-center justify-center rounded-full border border-cyan-600 text-cyan-300 text-[9px] font-bold align-middle"
          >
            ?
          </button>
          : {pmccBestFitReason(pmccBestFit.profile)}
          {showBestFitInfo && (
            <p className="mt-1 text-cyan-300">Ranks short-call candidates against each other for this held long leg — a different measure than Structure Quality above.</p>
          )}
          {runnerUpPair && <span className="block mt-1 text-cyan-200">Versus runner-up {pmccBestFit.runnerUp!.symbol} {runnerUpPair.shortLeg.strike}C{runnerUpComparison ? `: ${runnerUpComparison}` : '.'}</span>}
        </div>
      ))}
      {heldLong && <p className="mt-2 text-[10px] text-cyan-300">Held LEAP · proposed short call only — not an existing PMCC. No order ticket is available.</p>}
    </button>
    {/* PMCC-TRADE-VISIBLE-0001: trade actions live outside the expandable detail so every recommended card shows them collapsed. */}
    <div className="space-y-2 px-4 pb-4 text-xs">
        {tradeAllowed && !heldLong && (
          <button
            onClick={(e) => { e.stopPropagation(); onTrade?.(result); }}
            className={`w-full py-2 rounded-lg border text-xs font-bold tracking-widest transition-colors ${
              marketClosedOnly
                ? 'border-amber-500 text-amber-300 hover:bg-amber-500/10'
                : 'border-cyan-500 text-cyan-300 hover:bg-cyan-500/10'
            }`}
          >
            {marketClosedOnly ? 'REVIEW PMCC — MARKET CLOSED' : 'REVIEW PMCC'}
          </button>
        )}
        {heldLong && heldTradeAllowed && (
          <button
            onClick={(e) => { e.stopPropagation(); rsiGuard.request(() => onTrade?.(result)); }}
            className="w-full py-2 rounded-lg border border-amber-500 text-amber-300 text-xs font-bold tracking-widest hover:bg-amber-500/10 transition-colors"
          >
            SELL SHORT CALL
          </button>
        )}
        {rsiGuard.dialog}
        {heldLong && !heldTradeAllowed && !heldOutcome && <p className="rounded border border-cyan-800 bg-cyan-950/20 px-3 py-2 text-[11px] text-cyan-200">Wait / Monitor — this structure isn't ready to act on; see qualification detail above. Selling the short call is blocked until it qualifies.</p>}
    </div>
    {expanded && <div className={`border-t ${th.border} p-4 text-xs space-y-3`}>
      <p className={`rounded border ${readiness.border} ${readiness.text} px-3 py-2`}>
        {readinessState === 'ready'
          ? 'Analysis ready.'
          : readinessState === 'disqualified'
            ? 'Not Qualified — structure review is blocked.'
            : marketClosedOnly
              ? 'Market closed — quotes are from the prior session. Recheck pricing after the market opens.'
              : 'Wait / Monitor — structure review is blocked.'}
      </p>

      <button
        onClick={(e) => { e.stopPropagation(); setShowQuoteDetail(value => !value); }}
        className="w-full flex items-center justify-between py-1.5 text-left"
      >
        <span>Show quote and pricing detail</span><span>{showQuoteDetail ? '▴' : '▾'}</span>
      </button>
      {showQuoteDetail && <div className={`border-t ${th.border} pt-3 space-y-3`}>
        <div className="grid gap-3 md:grid-cols-2">
          <div className={`rounded-lg border ${th.border} p-3`}>
            <p className="text-xs font-bold mb-1">{heldLong ? 'Held long' : 'Long'} · {pair.longLeg.occSymbol}</p>
            {heldLong && <p className={`text-[10px] ${th.textMuted} mb-2`}>Account {pair.heldLongLeg?.accountNumber ?? '—'} · Position {pair.heldLongLeg?.positionKey ?? '—'} · Qty {pair.heldLongLeg?.quantity ?? '—'}</p>}
            <div className="space-y-1 text-xs">
              <div className="flex justify-between"><span className={th.textFaint}>Bid / Ask</span><span>{money(pair.longLeg.quote.bid)} / {money(pair.longLeg.quote.ask)}</span></div>
              <div className="flex justify-between"><span className={th.textFaint}>Mid / Width</span><span>{money(pair.longLeg.quote.midpoint)} / {money(pair.longLeg.quote.width)}</span></div>
              <div className="flex justify-between"><span className={th.textFaint}>Spread</span><span>{pair.longLeg.quote.spreadPct?.toFixed(1) ?? '—'}%</span></div>
              <div className="flex justify-between"><span className={th.textFaint}>Quote age</span><span>{age(pair.longLeg)}</span></div>
            </div>
            <p className={`text-[9px] ${th.textFaint} mt-2`}>{pair.longLeg.quote.quoteTimestamp ?? 'timestamp missing'} · delayed {String(pair.longLeg.quote.delayed)} · readiness input {String(pair.longLeg.quote.readyInput)}</p>
          </div>
          <div className={`rounded-lg border ${th.border} p-3`}>
            <p className="text-xs font-bold mb-1">Short · {pair.shortLeg.occSymbol}</p>
            <div className="space-y-1 text-xs">
              <div className="flex justify-between"><span className={th.textFaint}>Bid / Ask</span><span>{money(pair.shortLeg.quote.bid)} / {money(pair.shortLeg.quote.ask)}</span></div>
              <div className="flex justify-between"><span className={th.textFaint}>Mid / Width</span><span>{money(pair.shortLeg.quote.midpoint)} / {money(pair.shortLeg.quote.width)}</span></div>
              <div className="flex justify-between"><span className={th.textFaint}>Spread</span><span>{pair.shortLeg.quote.spreadPct?.toFixed(1) ?? '—'}%</span></div>
              <div className="flex justify-between"><span className={th.textFaint}>Quote age</span><span>{age(pair.shortLeg)}</span></div>
            </div>
            <p className={`text-[9px] ${th.textFaint} mt-2`}>{pair.shortLeg.quote.quoteTimestamp ?? 'timestamp missing'} · delayed {String(pair.shortLeg.quote.delayed)} · readiness input {String(pair.shortLeg.quote.readyInput)}</p>
          </div>
        </div>
        {metrics && (
          <div className={`rounded-lg border ${th.border} p-3`}>
            <p className="text-xs font-bold mb-2">Structure economics</p>
            <div className="grid gap-x-4 gap-y-1 text-xs sm:grid-cols-2">
              <div className="flex justify-between"><span className={th.textFaint}>{metrics.costBasisPerShare != null ? 'Net cost (your cost − short bid)' : 'Net debit'}</span><span>{money(metrics.netDebitPerShare)}/share · {money(metrics.netDebitPerShare * 100)}/contract</span></div>
              <div className="flex justify-between"><span className={th.textFaint}>Strike width</span><span>{money(metrics.strikeWidth)}</span></div>
              <div className="flex justify-between"><span className={th.textFaint}>Long intrinsic / extrinsic</span><span>{money(metrics.longIntrinsicPerShare)} / {money(metrics.longExtrinsicPerShare)}</span></div>
              <div className="flex justify-between"><span className={th.textFaint}>{metrics.costBasisPerShare != null ? 'Width − cost' : 'Width − debit'}</span><span>{money(metrics.widthMinusDebitPerShare)}</span></div>
              <div className="flex justify-between"><span className={th.textFaint}>{metrics.costBasisPerShare != null ? 'Credit / net cost' : 'Credit / net debit'}</span><span>{metrics.shortCreditToNetDebitPct.toFixed(1)}%</span></div>
              <div className="flex justify-between"><span className={th.textFaint}>Credit / long extrinsic</span><span>{metrics.shortCreditToLongExtrinsicPct?.toFixed(1) ?? '—'}%</span></div>
              <div className="flex justify-between"><span className={th.textFaint}>Net delta ideal range</span><span>{(DEFAULT_PMCC_LONG_DELTA_RANGE.min - DEFAULT_PMCC_SHORT_DELTA_RANGE.max).toFixed(2)}–{(DEFAULT_PMCC_LONG_DELTA_RANGE.max - DEFAULT_PMCC_SHORT_DELTA_RANGE.min).toFixed(2)}</span></div>
              <div className="flex justify-between"><span className={th.textFaint}>Total premium (level rolls)</span><span>{totalPremium == null ? '—' : money(totalPremium)}</span></div>
              <div className="flex justify-between"><span className={th.textFaint}>Profit if closed today</span><span>{profitAtCurrentPrice == null ? '—' : money(profitAtCurrentPrice)}</span></div>
            </div>
            <p className={`text-[9px] ${th.textFaint} mt-2`}>{metrics.costBasisPerShare != null
              ? <>Held cost basis: your cost {money(metrics.costBasisPerShare)} − short bid {money(pair.shortLeg.quote.bid)} = {money(metrics.netDebitPerShare)}. Breakeven = LEAP strike + net cost. Width − cost is the result per share if the short is assigned and the LEAP exercised (before fees, ignores the LEAP&apos;s remaining time value). </>
              : <>Natural price: long ask {money(pair.longLeg.quote.ask)} − short bid {money(pair.shortLeg.quote.bid)} = {money(metrics.netDebitPerShare)}. Width−debit is structure economics, not maximum profit.</>} Total premium/profit assume level rolls; delta range reflects default scan criteria.</p>
          </div>
        )}
      </div>}

      {score && (
        <>
          <button
            onClick={(e) => { e.stopPropagation(); setShowScoreBreakdown(value => !value); }}
            className="w-full flex items-center justify-between py-1.5 text-left"
          >
            <span>Show score breakdown</span><span>{showScoreBreakdown ? '▴' : '▾'}</span>
          </button>
          {showScoreBreakdown && <div className={`border-t ${th.border} pt-3 space-y-2.5`}>
            <div className="flex items-center gap-2">
              <span className={`${th.textFaint} w-24 shrink-0`}>ROI</span>
              <div className="flex-1 h-1.5 rounded bg-neutral-800 overflow-hidden"><div className="h-full bg-cyan-500" style={{ width: `${(score.roiScore / 60) * 100}%` }} /></div>
              <span className="w-16 shrink-0 text-right font-bold">{score.roiScore} / 60</span>
            </div>
            <div className="flex items-center gap-2">
              <span className={`${th.textFaint} w-24 shrink-0`}>Liquidity</span>
              <div className="flex-1 h-1.5 rounded bg-neutral-800 overflow-hidden"><div className="h-full bg-cyan-500" style={{ width: `${(score.liquidityScore / 30) * 100}%` }} /></div>
              <span className="w-16 shrink-0 text-right font-bold">{score.liquidityScore} / 30</span>
            </div>
            <div className="flex items-center gap-2">
              <span className={`w-24 shrink-0 ${score.earningsDeduction < 0 ? 'text-red-400' : th.textFaint}`}>Earnings</span>
              <div className="flex-1 h-1.5 rounded bg-neutral-800 overflow-hidden"><div className={`h-full ${score.earningsDeduction < 0 ? 'bg-red-500' : 'bg-emerald-500'}`} style={{ width: '100%' }} /></div>
              <span className={`w-16 shrink-0 text-right font-bold ${score.earningsDeduction < 0 ? 'text-red-400' : ''}`}>{score.earningsDeduction}</span>
            </div>
            {score.earningsFlagged && (
              <label className="flex items-center gap-2 text-[10px] pt-1">
                <input type="checkbox" checked={earningsDeductionEnabled} onChange={(e) => { e.stopPropagation(); setEarningsDeductionEnabled(v => !v); }} onClick={(e) => e.stopPropagation()} />
                Apply earnings deduction
              </label>
            )}
            <p className={`text-[10px] ${th.textFaint} pt-1`}>ROI benchmark: 60% annualized = full marks. Liquidity: worse of the two legs. Earnings: deduction applies when an earnings date falls before the short leg's expiration.</p>
          </div>}
        </>
      )}

      <button
        onClick={(e) => { e.stopPropagation(); setShowAuditDetail(value => !value); }}
        className="w-full flex items-center justify-between py-1.5 text-left"
      >
        <span>Show qualification and audit detail</span><span>{showAuditDetail ? '▴' : '▾'}</span>
      </button>
      {showAuditDetail && <div className={`border-t ${th.border} pt-3 space-y-3`}>
        {heldOutcome && <div data-testid="held-outcome-detail">{heldOutcome.detailLine}</div>}
        {(pair.failureReasons.length > 0 || result.failReasons.length > 0) && <div><b>{heldRejected ? 'Rejection reasons:' : 'Qualification and near-miss reasons:'}</b> {Array.from(new Set([...pair.failureReasons.map(reason => reason.message), ...result.failReasons])).join(' · ')}</div>}
        {counts && <div><b>Pairing/accounting:</b> {counts.eligibleLongLegs} eligible long · {counts.eligibleShortLegs} eligible short · {counts.combinationsEvaluated}/{counts.potentialCombinations} combinations evaluated · {counts.qualifiedPairsRetained} qualified retained · {counts.nearMissPairsRetained} near-miss retained · {counts.combinationsOmittedBySafetyLimit + counts.qualifiedPairsOmittedByRetention + counts.nearMissPairsOmittedByRetention} omitted</div>}
        {result.pmccIncompleteAnalysis && <p className="font-bold text-amber-400">Incomplete analysis: the safety limit prevented some combinations from being evaluated.</p>}
        {rejectedLegCount > 0 && <PmccLegRejectionAudit rejections={result.pmccLegRejections!} summary={rejectionSummary} />}
        <p>Scan timestamp: {result.pmccAsOf ?? '—'} · Earnings: {result.earningsDate ?? 'not available'} · Trend/readiness: {result.trendResult?.trend ?? 'not available'}</p>
      </div>}

      <button
        onClick={(e) => { e.stopPropagation(); setShowPairLookup(true); }}
        className="w-full py-1.5 rounded-lg border border-neutral-700 text-neutral-400 text-[10px] font-bold tracking-wider hover:border-neutral-500 transition-colors"
      >
        CHECK A SPECIFIC PAIR
      </button>
      {showPairLookup && (
        <PmccPairLookupModal
          th={th}
          symbol={result.symbol}
          onClose={() => setShowPairLookup(false)}
          onCheck={async ({ longStrike, longExpiration, shortStrike, shortExpiration }) => {
            const token = await getAccessToken();
            const longDte = daysUntil(longExpiration);
            const shortDte = daysUntil(shortExpiration);
            const rawChain = await getPmccChain(result.symbol, token, {
              shortMin: 0, shortMax: shortDte + 5,
              longMin: 0, longMax: longDte + 5,
            });
            const adapted = adaptPmccChain(result.symbol, rawChain);
            const longChainLeg = adapted.longLegs.find(l => l.expiration === longExpiration && l.strike === longStrike) ?? null;
            const shortChainLeg = adapted.shortLegs.find(l => l.expiration === shortExpiration && l.strike === shortStrike) ?? null;
            const price = await getQuote(result.symbol, token);
            // Held-long lookup: when the requested long IS this card's held contract, apply the held
            // breakeven floor exactly as the production scan does (held basis + quantity; fail closed when
            // missing) and skip the new-entry long-OI floor. Any other long is a new-entry check, unchanged.
            const heldOcc = heldLong ? pair?.heldLongLeg?.occSymbol : undefined;
            const heldKey = heldOcc && longChainLeg?.occSymbol && pmccHeldLongKey(longChainLeg.occSymbol) === pmccHeldLongKey(heldOcc)
              ? pmccHeldLongKey(heldOcc) : null;
            return evaluatePmccPairOnDemand({
              symbol: result.symbol,
              underlyingPrice: price ?? 0,
              longChainLeg, shortChainLeg,
              ...(heldKey ? {
                heldLongOccSymbols: new Set([heldKey]),
                heldLongBasis: new Map([[heldKey, { avgOpen: readPmccHeldBasis(pair?.heldLongLeg?.avgOpenPrice), quantity: pair?.heldLongLeg?.quantity }]]),
              } : {}),
              criteria: {
                dte: { shortMin: 0, shortMax: shortDte + 5, longMin: 0, longMax: longDte + 5 },
                longDelta: DEFAULT_PMCC_LONG_DELTA_RANGE,
                shortDelta: DEFAULT_PMCC_SHORT_DELTA_RANGE,
                longOiMin: heldKey ? 0 : DEFAULT_PMCC_LONG_OI_MIN,
                shortOiMin: DEFAULT_PMCC_SHORT_OI_MIN,
                quotePolicy: DEFAULT_PMCC_QUOTE_POLICY,
                limits: DEFAULT_PMCC_PAIRING_LIMITS,
              },
              asOf: new Date(),
              marketSession: derivePmccMarketSession(new Date()),
            });
          }}
        />
      )}
    </div>}
  </article>;
}

// CC-WHEEL-0001: the gold "Best opportunity" tab on a covered call needs the Ready timing chip. A stock below the RSI cutoff,
// or priced under the cost basis, can still be listed; it just does not earn the crown.
function ccCrownEligible(result: ScreenResult | undefined): boolean {
  if (!result || result.strategy !== 'CC') return true;
  const c = result.bestCandidate;
  return ccRsiChip({ rsi: trendRsiForDisplay(result.trendResult?.metrics), price: result.price, costBasis: c?.ccCostBasis ?? null, cutoff: readCcRsiCutoff() }).state === 'ready';
}

function ResultCard(props: ResultCardProps) {
  return props.result.strategy === 'PMCC' ? <PmccResultCard {...props} /> : <GenericResultCard {...props} />;
}

function CspReturnThisCycleRow({ candidate }: { candidate: SpreadCandidate }) {
  const metric = calculateCspReturnThisCycle(candidate);
  if (!metric.available) return <div className="w-52 shrink-0 text-[10px] leading-tight text-slate-400" aria-label="Return by expiration is unavailable: a valid bid, strike, whole-number DTE, and contract multiplier are required">
    <div><span className="text-slate-500">Return by expiration </span>—</div>
    <div><span className="text-slate-500">30-day comparison </span>Unavailable</div>
  </div>;
  const meta = CSP_RETURN_STATUS_META[metric.status!];
  return <div className="w-52 shrink-0 text-[10px] leading-tight text-slate-300" title="Return by expiration uses the executable bid divided by cash required at the strike.">
    <div aria-label="Return by expiration: executable bid premium divided by cash required at the strike"><span className="text-slate-500">Return by expiration </span>{metric.cycleReturnPct!.toFixed(2)}%</div>
    <div title="Adjusts the return to a 30-day period so options with different expiration dates can be compared. It is not a prediction." aria-label={`30-day comparison: ${metric.thirtyDayEquivalentPct!.toFixed(2)} percent. ${meta.label}. Not a prediction.`}><span className="text-slate-500">30-day comparison </span><span className={`${meta.className} font-semibold`}>{metric.thirtyDayEquivalentPct!.toFixed(2)}% — {meta.label}</span></div>
  </div>;
}

function GenericResultCard({ result, th, rules, screenMode, rankConfig, onTrade, onTradeCsp, onTradeCc, cachedEntry, existingPositions, allocBook }: ResultCardProps) {
  const cardView = useCardView();
  const [pickedCcCell, setPickedCcCell] = useState<CcGridCell | null>(null);
  const [ccMinPay] = useCcMinPay();
  const [expanded, setExpanded] = useState(false);
  const [showBestFinder, setShowBestFinder] = useState(false);
  const [showCspScore, setShowCspScore] = useState(false);
  const [showChart, setShowChart] = useState(false);
  const [sparkData, setSparkData] = useState<number[] | null>(null);
  const [sparkLoading, setSparkLoading] = useState(false);
  const [portfolioRisk, setPortfolioRisk] = useState<PortfolioRisk | null>(null);

  const c = result.bestCandidate;
  const t = result.trendResult;
  const oiStrategy = toOiStrategy(result.strategy);
  const relevantLegOI = c && oiStrategy
    ? computeRelevantLegOI(extractOiLegsFromSpreadCandidate(oiStrategy, c))
    : null;
  const oiLiquidityLabel = relevantLegOI == null ? null : getOiLiquidityLabel(relevantLegOI);
  const matchingPositions = (existingPositions ?? []).filter(p => p.symbol === result.symbol);

  // Plain factual sector note — only shown when there's something the "Open
  // Position" banner doesn't already cover (that banner handles same-symbol
  // detail; this covers broader same-sector exposure across other tickers).
  const SECTOR_LIMIT = 3;
  const showSectorNote = Boolean(
    portfolioRisk &&
    portfolioRisk.sectorName !== 'Index' &&
    portfolioRisk.sectorName !== 'Unknown' &&
    portfolioRisk.sectorCount >= SECTOR_LIMIT
  );

  // AI Research: state lives here so the Col-1 button and the full-width
  // panel at the bottom of the card can share it. See useStockResearch.
  const researchRiskContext = portfolioRisk && (portfolioRisk.sameSymbolCount > 0 || portfolioRisk.sectorCount >= SECTOR_LIMIT)
    ? [
        portfolioRisk.sameSymbolCount > 0 ? `Already holds ${portfolioRisk.sameSymbolCount} position(s) on this symbol.` : null,
        portfolioRisk.sectorCount >= SECTOR_LIMIT ? `${portfolioRisk.sectorCount} open positions in ${portfolioRisk.sectorName} sector.` : null,
      ].filter(Boolean).join(' ')
    : undefined;
  // CSP-ASK-AI-0001: a CSP is a single short put with no long leg, so the
  // spread-shaped context below ("shortStrike/longStrike", credit/ROC/POP)
  // would misdescribe it. Give the AI the full CSP candidate: strike, DTE,
  // delta, premium, cash required, breakeven, yields, CSP score, IVR/IVX,
  // trend, per-check results, and portfolio risk (risk goes in separately).
  const cspAiContext = (c && c.strategy === 'CSP')
    ? [
        `CSP (cash-secured put) on ${result.symbol}${result.price ? ` at $${result.price.toFixed(2)}` : ''}: sell ${c.shortStrike}P exp ${c.expiration} (${c.dte}d), delta ${c.shortDelta?.toFixed(2) ?? 'n/a'}, premium $${c.credit.toFixed(2)}/contract`,
        `cash required ${c.requiredCash != null ? `$${c.requiredCash.toLocaleString()}` : 'n/a'}${c.capitalBlocked ? ` (BLOCKED: ${c.capitalWarning ?? 'insufficient capital'})` : ''}, breakeven ${c.breakeven != null ? `$${c.breakeven.toFixed(2)}` : 'n/a'}, assignment price ${c.assignmentPrice != null ? `$${c.assignmentPrice.toFixed(2)}` : 'n/a'}`,
        `return this cycle ${c.roc.toFixed(1)}%, annualized ${c.annualizedRoc != null ? `${c.annualizedRoc.toFixed(0)}%` : 'n/a'}${c.cspScore?.scoreStatus === 'AVAILABLE' ? `, CSP score ${Math.round(c.cspScore.total as number)}` : ''}`,
        `IVR ${result.ivr != null ? `${result.ivr.toFixed(0)}%` : 'unavailable'}, expiration IVX ${result.ivx != null ? `${result.ivx.toFixed(1)}%` : 'unavailable'}`,
        t ? `Trend: ${t.trend} (${t.reason})` : null,
        `Scan checks: ${Object.entries(result.checks).map(([k, ck]) => `${k} ${ck.status} (${ck.value}${ck.reason ? `; ${ck.reason}` : ''})`).join('; ')}`,
        'Assignment is an acceptable outcome (wheel entry); the 21-DTE management rule does not apply to CSPs.',
      ].filter(Boolean).join('. ')
    : null;
  const researchTradeContext = cspAiContext ?? (result.bestCandidate
    ? `${result.strategy} ${result.bestCandidate.shortStrike}/${result.bestCandidate.longStrike}${result.strategy === 'IC' ? ` · ${result.bestCandidate.shortCallStrike}/${result.bestCandidate.longCallStrike}` : ''} exp ${result.bestCandidate.expiration} (${result.bestCandidate.dte}d) · credit $${(result.bestCandidate.totalCredit ?? result.bestCandidate.credit).toFixed(2)} · ROC ${result.bestCandidate.roc.toFixed(0)}% · POP ${result.bestCandidate.pop?.toFixed(0)}% · IVR ${result.ivr?.toFixed(1)}%`
    : `${result.strategy} on ${result.symbol}`);
  const research = useStockResearch(result.symbol, researchTradeContext, researchRiskContext);
  // Opening Research expands the card so the full-width panel at the bottom
  // is immediately visible; closing Research does not force a collapse.
  useEffect(() => {
    if (research.open) setExpanded(true);
  }, [research.open]);

  const otmPct = (() => {
    if (!c || result.price == null || result.price <= 0) return null;
    if (c.strategy === 'BPS' || c.strategy === 'CSP') return ((result.price - c.shortStrike) / result.price) * 100;
    if (c.strategy === 'CC') return ((c.shortStrike - result.price) / result.price) * 100;
    if (c.strategy === 'BCS') return ((c.shortStrike - result.price) / result.price) * 100;
    if (c.strategy === 'IC' && c.shortCallStrike != null) {
      const putOtm = ((result.price - c.shortStrike) / result.price) * 100;
      const callOtm = ((c.shortCallStrike - result.price) / result.price) * 100;
      return Math.min(putOtm, callOtm);
    }
    return null;
  })();
  const deltaExposure = c
  ? Math.round(Math.abs(c.shortDelta) * 100)
  : null;

  useEffect(() => {
    if (!existingPositions || existingPositions.length === 0) return;
    // Build sector counts across all positions
    const sectorCounts: Record<string, number> = {};
    Promise.all(existingPositions.map(p => getSector(p.symbol))).then(sectors => {
      sectors.forEach(s => { if (s !== 'Index' && s !== 'Unknown') sectorCounts[s] = (sectorCounts[s] ?? 0) + 1; });
      getSector(result.symbol).then(sector => {
        // Don't count the current symbol's existing positions in the concentration check
        const adjCounts = { ...sectorCounts };
        const symSector = sector;
        existingPositions.filter(p => p.symbol === result.symbol).forEach(() => {
          if (adjCounts[symSector] > 0) adjCounts[symSector]--;
        });
        const risk = checkPortfolioRisk(result.symbol, result.bestCandidate, existingPositions, sector, adjCounts);
        setPortfolioRisk(risk);
      });
    });
  }, [existingPositions, result.symbol, result.bestCandidate]);

  // Ranking
  const scored = rankConfig ? scoreCandidate(result, rankConfig) : null;
  const light = scored ? trafficLight(scored.score, rankConfig!) : null;
  // QUAL-STATES-0001: spread cards in Ranked and Targeted lead with Qualified / Caution / Disqualified.
  // A disqualified row keeps its score as supporting detail but never wears a tier word like "Strong".
  const cspQualification = c?.strategy === 'CSP' ? deriveCspQualification(result) : null;
  const qualDerivation = ((screenMode === 'rank' || screenMode === 'targeted') ? deriveSpreadQualification(result) : null) ?? cspQualification?.derivation ?? null;
  const qualChecks = cspQualification?.checks ?? result.checks;
  const disqualifiedHere = qualDerivation?.state === 'disqualified';
  const tierLight = light && disqualifiedHere
    ? { ...light, emoji: '⚪', label: 'not eligible', color: 'text-slate-400', border: 'border-slate-600', bg: 'bg-slate-500/5' }
    : light;
  // CSP has its own strategy-specific scoring model. The generic rank score
  // remains useful to other strategies, but must never be presented as the
  // CSP score alongside the authoritative value.
  const cspScore = c?.strategy === 'CSP' && c.cspScore?.scoreStatus === 'AVAILABLE'
    ? Math.round(c.cspScore.total as number)
    : null;
  // CSP-SCORE-REVIEW-0001: the CSP badge is colored by score band (floors from
  // the live Rank config, default 75/55/35), never by strategy, and opens the
  // component breakdown. One score per CSP card: the legacy Rank badge is not
  // rendered for CSP.
  const cspBandFloors: ScoreBandFloors | undefined = rankConfig
    ? { green: rankConfig.thresholdGreen, yellow: rankConfig.thresholdYellow, orange: rankConfig.thresholdOrange }
    : undefined;
  const cspScoreResult = c?.strategy === 'CSP' && cspScore != null && c.cspScore?.scoreStatus === 'AVAILABLE' ? c.cspScore : null;
  // CSP-SCORE-REVIEW-0001B2: green also needs a real annualized return (the number the card shows).
  const cspBandCapped = cspScoreResult && cspScore != null
    ? capScoreBandByReturn(scoreBand(cspScore, cspBandFloors), c?.annualizedRoc)
    : null;
  const cspBand = cspBandCapped?.band ?? null;
  const cspCapNote = cspBandCapped?.capped ? returnCapNote() : null;
  // CLEAN-CARD-0001: Clean is the default; Full is today's card. Only the CSP card has a Clean layout so far.
  const cleanCsp = cardView === 'clean' && c?.strategy === 'CSP';
  const cleanAlloc = c?.strategy === 'CSP' ? allocationFor(allocBook, result.symbol, c.requiredCash) : null;
  const cspScoreBadge = cspScoreResult && cspScore != null && cspBand
    ? <CspScoreBadge score={cspScore} band={cspBand} open={showCspScore} onToggle={() => setShowCspScore(v => !v)} capNote={cspCapNote} />
    : null;
  // Compute alternate strategy score for the + IC / + BPS badge
  // Compute visible strategy scores for this same symbol/expiration.
// This is diagnostic first: it lets us see whether BPS, BCS, and IC are being
// scored, rejected, or simply ranked lower.
const strategyScores = useMemo(() => {
  if (!rankConfig || !cachedEntry) return [];

  const strategies: ('BPS' | 'BCS' | 'IC')[] = ['BPS', 'BCS', 'IC'];
  const currentExp = result.bestCandidate?.expiration;

  return strategies.map(strategy => {
    try {
      const chainDataForExp = currentExp
        ? {
            ...cachedEntry.chainData,
            expirations: [currentExp],
            chains: {
              [currentExp]: cachedEntry.chainData.chains[currentExp] ?? [],
            },
          }
        : cachedEntry.chainData;

      // ALT-SCORE-FIX-0001 -- uses cachedEntry.rules/etfRules (the actual
      // scan-time snapshot), not the live `rules` variable, which can
      // drift from what the scan itself used. Primary strategy reuses
      // the already-computed `result` rather than calling runChecklist
      // again -- no need to redo work the scan itself already did.
      const strategyResult =
        strategy === result.strategy
          ? result
          : runChecklist(
              cachedEntry.symbol,
              strategy,
              cachedEntry.metrics,
              chainDataForExp,
              cachedEntry.price,
              cachedEntry.rules,
              cachedEntry.trendResult,
              undefined,
              cachedEntry.etfRules
            );

      const scoredStrategy = scoreCandidate(strategyResult, rankConfig);

      if (!scoredStrategy || !strategyResult.bestCandidate) {
        return {
          strategy,
          score: null as number | null,
          qualified: false,
          reason: 'No candidate',
          current: strategy === result.strategy,
        };
      }

      return {
        strategy,
        score: scoredStrategy.score,
        qualified: strategyResult.qualified,
        reason: strategyResult.failReasons?.[0] ?? '',
        current: strategy === result.strategy,
      };
    } catch {
      return {
        strategy,
        score: null as number | null,
        qualified: false,
        reason: 'Error',
        current: strategy === result.strategy,
      };
    }
  });
}, [cachedEntry, rankConfig, rules, result, result.strategy, result.bestCandidate?.expiration]);
  const isRankMode = screenMode === 'rank';
  const stratBadge = result.strategy === 'BPS'
    ? 'bg-emerald-500/15 border-emerald-500 text-emerald-500'
    : result.strategy === 'BCS'
    ? 'bg-red-500/15 border-red-500 text-red-500'
    : result.strategy === 'PMCC'
    ? 'bg-purple-500/15 border-purple-500 text-purple-400'
    : result.strategy === 'CSP'
    ? 'bg-amber-500/15 border-amber-500 text-amber-400'
    : result.strategy === 'CC'
    ? 'bg-cyan-500/15 border-cyan-500 text-cyan-400'
    : 'bg-blue-500/15 border-blue-500 text-blue-500';

  const isShortTerm = rules.DTE_MAX <= 29;
  const dteAlertThreshold = isShortTerm ? rules.DTE_MIN - 1 : DTE_ALERT_THRESHOLD;
  const dteCloseTarget = isShortTerm ? Math.floor(rules.DTE_MIN / 2) : 21;
  const isApproaching = c && c.dte <= dteAlertThreshold;
  const hasEarningsBlock = result.failReasons.some(f => f.includes('Earnings'))
      && result.earningsDate
      && earningsIsUpcomingNy(result.earningsDate);
  const hasPastEarnings = result.earningsDate && earningsIsPastNy(result.earningsDate);
  const [ccRsiCutoff] = useCcRsiCutoff();
  const rsi14 =
    trendRsiForDisplay(result.trendResult?.metrics) ??
    trendRsiForDisplay(cachedEntry?.trendResult?.metrics) ??
    trendRsiForDisplay((cachedEntry as any)?.metrics) ??
    null;
  const ccRsiGuard = useRsiGuard({ symbol: result.symbol, rsi: rsi14, cutoff: ccRsiCutoff });

  // TRADE-VISIBLE-0001: every strategy shows its trade action in one row under the card header, collapsed.
  // Gating is unchanged. A disqualified row keeps its "Trade anyway (override)" button inside the detail section only.
  const tradeAction = (placement: 'row' | 'detail') => {
    if (!c || c.strategy === 'CC') return null;
    const disqualifiedState = qualDerivation?.state === 'disqualified';
    if (placement === 'row' ? disqualifiedState : !disqualifiedState) return null;
    const handler = c.strategy === 'CSP' ? onTradeCsp : onTrade;
    const label = disqualifiedState ? 'Trade anyway (override)'
      : qualDerivation?.state === 'caution' ? `TRADE ${c.strategy} · CAUTION`
      : `TRADE ${c.strategy}`;
    return (
      <button
        type="button"
        data-testid={placement === 'row' ? 'trade-action' : 'trade-override'}
        onClick={(e) => {
          e.stopPropagation();
          // OI-LIQUIDITY-CHOICE-0001: an OI warn is disclosed and acknowledged with the real numbers. QUAL-STATES-0001: rows with a three-state verdict acknowledge inside the order window instead.
          if (!qualDerivation && result.checks.oi.status === 'warn') {
            const proceed = window.confirm(`${result.checks.oi.reason}. Trade anyway?`);
            if (!proceed) return;
          }
          handler?.(result);
        }}
        className={`${placement === 'row' ? 'w-full' : 'flex-1'} min-h-[44px] rounded-xl text-xs tracking-widest transition-colors ${
          disqualifiedState ? 'border border-slate-600 text-slate-400 hover:bg-slate-500/10 font-medium'
          : qualDerivation?.state === 'caution' ? 'border border-amber-500 text-amber-400 hover:bg-amber-500/10 font-bold'
          : 'border border-cyan-500 text-cyan-300 hover:bg-cyan-500/10 font-bold'}`}
      >
        {label}
      </button>
    );
  };
  // CC: the same row shows the call the grid summary describes (SELL-CC-0001), or the one-line reason there is no button.
  // CC-ORDERS-0001E: CcTradeModal re-proves coverage from a fresh broker read; ccRsiGuard still wraps the click.
  const ccTradeRow = (() => {
    if (!c || c.strategy !== 'CC' || !onTradeCc) return null;
    const base = ccOrderInputFromScanResult(result);
    if (base === null) return null;
    // CC-VISIBILITY-0001 1b: a collapsed card has no grid mounted, so fall back to the scan's own call instead of saying nothing fits.
    const cell = pickedCcCell ?? (result.ccGrid ? result.ccGrid.cells.find(x => x.expiration === base.expiration && x.strike === base.strike) ?? null : null);
    const isScanPick = !cell || (cell.expiration === base.expiration && cell.strike === base.strike);
    const verdict = cell && result.ccGrid ? ccCellVerdict(result.ccGrid, cell, ccMinPay) : null;
    if (!cell || (verdict !== 'pick' && verdict !== 'small_safe' && verdict !== 'wide')) {
      return (
        <p data-testid="cc-trade-blocked" className="flex min-h-[44px] items-center rounded-xl border border-dashed border-slate-600 px-3.5 text-[13px] font-medium text-amber-300">
          {!cell ? 'No call fits your minimum. Lower it or pick another call.' : verdict === 'wide' ? 'Price gap too big. Pick a green-outline call.' : 'Pays under your minimum. Lower it to review this call.'}
        </p>
      );
    }
    const order: CcOrderInput | undefined = isScanPick ? undefined : {
      symbol: result.symbol, occSymbol: cell.occSymbol, strike: cell.strike, expiration: cell.expiration, dte: cell.dte,
      delta: cell.delta, midPerShare: parseFloat(cell.premiumPerShare.toFixed(2)), isIndex: result.underlyingType === 'index',
      initialQuantity: base.initialQuantity, stockPrice: base.stockPrice, typedBasis: base.typedBasis, basisSource: base.basisSource,
      bidPerShare: cell.bid, askPerShare: cell.ask, wide: cell.wide,
    };
    return (
      <button
        type="button"
        data-testid="trade-action"
        onClick={(e) => { e.stopPropagation(); ccRsiGuard.request(() => onTradeCc(result, order)); }}
        className="w-full min-h-[44px] rounded-xl border border-cyan-500 text-xs font-bold tracking-widest text-cyan-300 transition-colors hover:bg-cyan-500/10"
      >
        TRADE CC · {ccStrikeLabel(cell.strike)} · Exp {ccExpirationLabel(cell.expiration)}
      </button>
    );
  })();
  // CC-VISIBILITY-0001 card: Sell on any row opens the same order path for that call; RSI is advice only and never blocks.
  const ccSellFromCard = (cell: CcGridCell) => {
    if (!onTradeCc) return;
    const order = ccOrderInputFromCell(result, cell);
    if (order === null) return;
    ccRsiGuard.request(() => onTradeCc(result, order));
  };
  const ccRsiAdvice = (() => { const b = ccRsiBand({ rsi: rsi14, floor: ccRsiCutoff }); return b.label ? `Timing: ${b.label}${b.subLabel ? ` (${b.subLabel})` : ''}. ${b.reason}` : `Timing: ${b.reason}`; })();
  const ccCardTheme = th === THEMES.light ? 'light' : th === THEMES.medium ? 'medium' : 'dark';
  const rowAction = c?.strategy === 'CC' ? ccTradeRow : tradeAction('row');

  const scoreBorderL = qualDerivation?.state === 'disqualified' ? 'border-l-4 border-l-red-500'
    : qualDerivation?.state === 'caution' ? 'border-l-4 border-l-amber-500'
    : cspBand ? SCORE_BAND_BORDER_L[cspBand]
    : light
    ? light.emoji === '🟢' ? 'border-l-4 border-l-emerald-500'
    : light.emoji === '🟡' ? 'border-l-4 border-l-yellow-400'
    : light.emoji === '🟠' ? 'border-l-4 border-l-orange-400'
    : 'border-l-4 border-l-red-500'
    : strategyAccent(result.strategy);

  const cardBorder = isApproaching ? 'border-yellow-500/50' : !result.qualified ? 'border-orange-900/40' : th.border;
  const cardBg = result.qualified ? th.cardQualified : th.card;

  return (
    <div className={`border ${cardBorder} ${scoreBorderL} ${cardBg} rounded-lg cursor-pointer transition-all hover:shadow-md`}
         onClick={() => { setExpanded(!expanded); setShowChart(false); }}>

      {/* Header Row -- items-start (not items-center): Col 2's badges can
          wrap to a second line (alternative BPS/BCS/IC scores). With
          items-center, that extra height splits above AND below Col 2's
          content instead of growing the row, so the wrapped second line
          drifted down into Col 1's Research button below it. items-start
          aligns every column to the row's top edge and lets the row grow
          to fit whichever column is tallest -- no drift into a neighbor's
          space. Single-line rows (the common case) look the same either
          way. */}
      {cleanCsp && c ? (
        <CleanCspLine result={result} c={c} th={th} rsi14={rsi14} oiBelowFloor={c.cspOiPassing === false} alloc={cleanAlloc}
          score={cspScore} band={cspBand} scoreOpen={showCspScore} onScore={() => setShowCspScore(v => !v)} expanded={expanded}
          chartLink={<><ScreenerChartLink symbol={result.symbol} th={th} showChart={showChart} setShowChart={setShowChart}
            sparkData={sparkData} setSparkData={setSparkData} sparkLoading={sparkLoading} setSparkLoading={setSparkLoading} /><TradeMapLink symbol={result.symbol} candidate={c} className="mt-0.5 block text-[10px] font-semibold tracking-wide text-[var(--accent,#3b82f6)] hover:underline" /></>}
          positionNote={matchingPositions.length > 0 ? (
            <span data-testid="clean-open-position" className="inline-flex flex-wrap items-center gap-x-2 rounded border border-amber-500/60 bg-amber-500/10 px-2 py-0.5 text-[10px]" onClick={e => e.stopPropagation()}>
              <span className="font-bold uppercase tracking-widest text-amber-400">▸ Open position</span>
              {matchingPositions.map((p, i) => (
                <span key={i} className="text-amber-300/90">{p.strategy} {p.strikes} <span className="text-amber-500/70">exp {p.expDate} ×{p.qty}</span></span>
              ))}
            </span>
          ) : null} />
      ) : (
      <div className="px-4 py-3 flex items-start gap-2">
        {/* Col 1: Symbol + price — fixed */}
        <div className="w-16 shrink-0">
          <p className={`font-bold ${th.text} text-sm`}>{result.symbol}</p>
          {result.price && <p className={`text-[10px] font-bold ${th.textMuted}`}>${result.price.toFixed(2)}</p>}
          {result.isEtf && (
            <p className="text-[8px] text-blue-400/70 tracking-wider leading-tight">
              {result.symbol === 'SPX' || result.symbol === 'XSP' || result.symbol === 'NDX' || result.symbol === 'RUT' ? 'index' : 'etf'}
            </p>
          )}
          <div className="mt-0.5">
            <ScreenerChartLink symbol={result.symbol} th={th} showChart={showChart} setShowChart={setShowChart}
              sparkData={sparkData} setSparkData={setSparkData} sparkLoading={sparkLoading} setSparkLoading={setSparkLoading} />
            <TradeMapLink symbol={result.symbol} candidate={c} className="mt-0.5 block text-[10px] font-semibold tracking-wide text-[var(--accent,#3b82f6)] hover:underline" />
          </div>
        </div>
        {/* Col 2: Badges — fixed width */}
        <div className="w-52 shrink-0 flex items-center gap-1 flex-wrap">
          {qualDerivation && <QualificationBadge derivation={qualDerivation} checks={qualChecks} />}
          {isRankMode && result.strategy !== 'CSP' && result.strategy !== 'CC' && scored && tierLight && (
            <span className={`text-[9px] px-2 py-0.5 border rounded shrink-0 font-bold ${tierLight.color} ${tierLight.border} ${tierLight.bg}`}>
              {disqualifiedHere ? `Score ${scored.score} · not eligible` : `${tierLight.emoji} ${scored.score} — ${tierLight.label}`}
            </span>
          )}
          {strategyScores.length > 0 ? (() => {
            // SCREENER-UX-0001 corrective pass: this candidate's actual
            // structure (result.strategy, "current: true" below) must
            // always read as its own single primary badge -- never
            // indistinguishable from the other two strategies' scores,
            // which are diagnostic-only comparisons over the same
            // symbol/expiration, not alternate structures for this same
            // candidate. No score/qualification calculation changed here,
            // only which badge group each entry renders in and its label.
            const primary = strategyScores.find(s => s.current);
            const alternates = strategyScores.filter(s => !s.current);
            const altBadgeClass = (strategy: string) =>
              strategy === 'BPS' ? 'bg-emerald-500/15 border-emerald-500 text-emerald-500'
                : strategy === 'BCS' ? 'bg-red-500/15 border-red-500 text-red-500'
                : 'bg-blue-500/15 border-blue-500 text-blue-500';
            return (
              <>
                {cspScoreBadge ?? <span
                  title={result.strategy === 'CSP'
                    ? (cspScore != null ? `CSP Score: ${cspScore}` : 'CSP Score unavailable')
                    : (primary && primary.score != null ? `Strategy score (this candidate): ${primary.score}` : (primary?.reason ?? undefined))}
                  className={`text-[10px] px-2 py-0.5 border rounded-md shrink-0 font-bold ${stratBadge} flex items-center gap-1`}
                >
                  {result.strategy}
                  {result.strategy === 'CSP'
                    ? <span className="font-bold text-[9px]">{cspScore ?? '—'}</span>
                    : result.strategy !== 'CC' && primary?.score != null && <span className="font-bold text-[9px]">{primary.score}</span>}
                </span>}
                {alternates.map(s => (
                  <span
                    key={s.strategy}
                    title={s.score == null ? s.reason : `${s.strategy} alternative score ${s.score} (not this candidate's structure)`}
                    className={`text-[10px] px-2 py-0.5 border rounded-md shrink-0 font-bold flex items-center gap-1 opacity-60 ${altBadgeClass(s.strategy)}`}
                  >
                    {s.strategy}
                    <span className="font-bold text-[9px]">{s.score == null ? '—' : s.score}</span>
                  </span>
                ))}
              </>
            );
          })() : (
  cspScoreBadge ?? <span className={`text-[10px] px-2 py-0.5 border rounded-md shrink-0 font-bold ${stratBadge} flex items-center gap-1`}>
    {result.strategy}{result.strategy === 'CSP'
      ? <span className="font-bold text-[9px]">{cspScore ?? '—'}</span>
      : result.strategy !== 'CC' && scored && <span className="font-bold text-[9px]">{scored.score}</span>}
  </span>
)}
        </div>
        {/* Col 3: Data fields — fixed widths */}
        <div className="flex items-center gap-3 flex-1 min-w-0">
          <div className={`text-xs ${th.label} w-20 shrink-0`}>IVR <span className={result.ivr != null && result.ivr >= 30 ? 'text-emerald-500 font-bold' : 'text-red-500 font-bold'}>{result.ivr != null ? `${result.ivr.toFixed(1)}%` : 'N/A'}</span></div>
          {c && <>
            {/* SCAN-TOP-0001 -- expiration, DTE and strike are the contract's identity and the hardest thing to
                find in a row of grey text. One bordered, bold box (every strategy shares this header). */}
            <div data-testid="contract-box" className={`flex items-center gap-3 shrink-0 rounded-md border border-slate-400/60 px-2.5 py-1 [&_.font-medium]:font-bold ${c.strategy === 'IC' ? 'w-[22.5rem]' : 'w-[18.5rem]'}`}>
              <div className="text-xs shrink-0 w-36"><span className={th.label}>Exp </span><span className={`${th.text} font-medium`}>{c.expiration}</span><span className={`ml-1 font-medium ${c.dte <= dteCloseTarget ? 'text-red-500' : c.dte <= dteAlertThreshold ? 'text-yellow-500' : th.text}`}>({c.dte}d)</span></div>
              <div className={`${c.strategy === 'IC' ? 'w-44' : 'w-28'} shrink-0`}><StrikesDisplay c={c} th={th} /></div>
            </div>
            {c.strategy === 'CSP' && <CspReturnThisCycleRow candidate={c} />}
            {c.strategy === 'PMCC' ? <>
              <div className="text-xs shrink-0 w-24"><span className={th.label}>Net Debit </span><span className="text-red-400 font-bold">${c.netDebit?.toFixed(2) ?? '—'}</span></div>
              <div className="text-xs shrink-0 w-24"><span className={th.label}>Short Credit </span><span className="text-emerald-500 font-bold">${c.credit.toFixed(2)}</span></div>
              <div className="text-xs shrink-0 w-20"><span className={th.label}>Extrin. </span><span className={`${th.text} font-medium`}>{c.extrinsicCapture?.toFixed(0) ?? '—'}%</span></div>
              <div className="text-xs shrink-0 w-20"><span className={th.label}>Max P </span><span className="text-emerald-400 font-bold">${c.maxProfit?.toFixed(2) ?? '—'}</span></div>
              <div className="text-xs shrink-0 w-20"><span className={th.label}>LEAPS </span><span className={`${th.text} font-medium`}>{c.longDte}d</span></div>
            </> : <>
              {/* CSP-CARD-PARITY-0001 — CSP previously short-circuited out of this
                  block into a trimmed IVX/EM-only box, skipping the POP/ROC/Delta/
                  OTM/OI stats every other strategy gets (this block was already
                  fully CSP-aware — see the (c.strategy === 'CSP' || ...) checks and
                  the dedicated single-leg CSP OI case below — it just was never
                  reached). Falling through here gives CSP the same labeled,
                  color-coded stat row as spreads/CC, plus the same IVX/EM box
                  (which already existed here too, with EM-clearance %). */}
              <div className="text-xs shrink-0 w-20">
                <div>
                  <span className={th.label}>{(c.strategy === 'CSP' || c.strategy === 'CC') ? 'Premium ' : 'Credit '}</span>
                  <span className={`${(c.strategy === 'CSP' || c.strategy === 'CC') ? 'text-emerald-400' : getCreditColor(c, result.isEtf ?? false)} font-bold`}>
                    ${(c.totalCredit ?? c.credit).toFixed(2)}
                  </span>
                </div>
                <div>
                  <span className={th.label}>{(c.strategy === 'CSP' || c.strategy === 'CC') ? 'Ann. Yield ' : c.strategy === 'PMCC' ? 'Cr/LEAP ' : 'Cr Ratio '}</span>
                  {(c.strategy === 'CSP' || c.strategy === 'CC') ? (
                    <span className={`${(c.annualizedRoc ?? 0) >= 20 ? 'text-emerald-400' : (c.annualizedRoc ?? 0) >= 10 ? 'text-yellow-400' : 'text-red-400'} font-medium`}>
                      {c.annualizedRoc != null ? `${c.annualizedRoc.toFixed(0)}%` : '—'}
                    </span>
                  ) : (
                    <span className={`${getCreditColor(c, result.isEtf ?? false)} font-medium`}>
                      {(c.creditRatio * 100).toFixed(0)}% 
                    </span>
                  )}
                </div>
              </div>
              <div className="text-xs shrink-0 w-16">
                <div><span className={th.label}>POP </span><span className={`${th.text} font-medium`}>{c.pop != null ? `${c.pop.toFixed(0)}%` : '—'}</span></div>
                  <div className="text-[10px]">
                    <span className={th.label}>ROC </span>
                    <span className={`${(c.strategy === 'CSP' || c.strategy === 'CC') ? th.text : getRocColor(c, result.isEtf ?? false)} font-medium`}>
                      {c.roc.toFixed((c.strategy === 'CSP' || c.strategy === 'CC') ? 1 : 0)}%
                    </span>
                  </div>
              </div>
              <div className="text-xs shrink-0 w-16">
                {c.strategy === 'CC' ? (
                  <div title="Estimated chance this call finishes in the money and your shares are called away. From the call's delta: an estimate, not a guarantee.">
                    <span className={th.label}>Called away </span>
                    <span className={`${th.text} font-medium`}>~{deltaExposure}%</span>
                  </div>
                ) : (
                <div>
                  <span className={th.label}>Delta </span>
                  <div>
                  <span className={th.label}>Exposure </span>
                  <span className={`${deltaExposure != null && deltaExposure <= 25 ? 'text-emerald-400' : deltaExposure != null && deltaExposure <= 35 ? 'text-yellow-400' : 'text-red-400'} font-medium`}>
                    {deltaExposure != null ? deltaExposure : '—'}
                  </span>
                </div>
                  <span className={`${th.text} font-medium`}>{c.shortDelta.toFixed(2)}</span>
                </div>
                )}
                <div>
                  <span className={th.label}>RSI </span>
                  <span className={`${getRsiColor(rsi14)} font-medium`}>
                    {rsi14 != null ? rsi14.toFixed(0) : '—'}
                  </span>
                  {c.strategy === 'CC' && !c.ccResearch && (() => {
                    const chip = ccRsiChip({ rsi: rsi14, price: result.price, costBasis: c.ccCostBasis, cutoff: ccRsiCutoff });
                    const tone = chip.state === 'ready' ? 'border-emerald-500/60 text-emerald-300' : chip.state === 'recovery' ? 'border-amber-500/60 text-amber-300' : 'border-neutral-500/60 text-neutral-300';
                    return <span data-testid="cc-rsi-chip" title={chip.reason} className={`ml-1 rounded border px-1 text-[9px] font-bold ${tone}`}>{chip.label}</span>;
                  })()}
                </div>
              </div>
              <div className="text-xs shrink-0 w-16">
                <div>
                  <span className={th.label}>OTM </span>
                  <span className={`font-bold ${otmPct != null ? getOtmColor(otmPct, result.ivr, result.isEtf ?? false) : th.textFaint}`}>
                    {otmPct != null ? `${otmPct.toFixed(1)}%` : '—'}
                  </span>
                </div>
              </div>
              <div className={`text-xs shrink-0 ${c.strategy === 'IC' ? 'w-28' : 'w-24'}`} title="Open interest. The lower required leg determines the liquidity label for multi-leg candidates.">
                {c.strategy === 'IC' ? (
                  <>
                    <div>
                      <span className={th.label}>OI P </span>
                      <span className={`font-bold ${getOiColor(c.shortOI, rules.OI_MIN)}`}>{c.shortOI ?? '—'}</span>
                      <span className={`font-bold ${th.textFaint}`}>/</span>
                      <span className={`font-bold ${getOiColor(c.longOI, rules.OI_MIN)}`}>{c.longOI ?? '—'}</span>
                    </div>
                    <div>
                      <span className={th.label}>OI C </span>
                      <span className={`font-bold ${getOiColor(c.shortCallOI, rules.OI_MIN)}`}>{c.shortCallOI ?? '—'}</span>
                      <span className={`font-bold ${th.textFaint}`}>/</span>
                      <span className={`font-bold ${getOiColor(c.longCallOI, rules.OI_MIN)}`}>{c.longCallOI ?? '—'}</span>
                    </div>
                  </>
                ) : c.strategy === 'CSP' ? (
                  // CSP-0002 — single-leg cash-secured put: only the short
                  // put's OI is meaningful (the "relevant leg"). No
                  // protective/long leg exists, so no second OI number
                  // belongs here — c.longOI is only ever a copy of shortOI
                  // for CSP (see csp-finder.ts), kept for shared-math safety,
                  // never for display.
                  <div>
                    <span className={th.label}>OI </span>
                    <span className={`font-bold ${getOiColor(c.shortOI, rules.OI_MIN)}`}>{c.shortOI ?? '—'}</span>
                  </div>
                ) : (
                  <div>
                    <span className={th.label}>OI </span>
                    <span className={`font-bold ${getOiColor(c.shortOI, rules.OI_MIN)}`}>{c.shortOI ?? '—'}</span>
                    <span className={`font-bold ${th.textFaint}`}>/</span>
                    <span className={`font-bold ${getOiColor(c.longOI, rules.OI_MIN)}`}>{c.longOI ?? '—'}</span>
                  </div>
                )}
                {oiLiquidityLabel && (
                  <div className={`text-[9px] font-medium ${oiLiquidityLabel === 'Below OI floor' ? 'text-red-400' : oiLiquidityLabel === 'Adequate liquidity' ? 'text-yellow-400' : oiLiquidityLabel === 'Good liquidity' ? 'text-emerald-300' : 'text-emerald-400'}`}>
                    {oiLiquidityLabel}
                  </div>
                )}
              </div>
              {result.ivx != null && (
                <div className="text-xs shrink-0 w-28">
                  <div>
                    <span className={th.label}>{c.strategy === 'CSP' ? 'Expiration IVX ' : 'IVx '}</span>
                    <span className={`${getIvxColor(result.ivx)} font-medium`}>{result.ivx.toFixed(1)}%</span>
                  </div>
                  <div>
                    <span className={th.label}>EM </span>
                    <span className={`${th.text} font-medium`}>
                      {c.expectedMove != null ? `±$${c.expectedMove.toFixed(2)}` : '—'}
                    </span>
                    {(() => {
                      // Neutral context: the expected move as a percent of price, to compare with the OTM% in this row.
                      if (c.expectedMove == null || result.price == null || result.price <= 0) return null;
                      const cp = calcEmClearancePct({ price: result.price, bestCandidate: c });
                      const title = cp == null ? undefined : `The short strike is ${Math.abs(cp).toFixed(1)}% of the stock price ${cp >= 0 ? 'outside' : 'inside'} the 1-SD expected move. Compare the move with the OTM% in this row.`;
                      return <span className={`ml-1 text-[10px] ${th.textMuted}`} title={title}>(±{(c.expectedMove / result.price * 100).toFixed(1)}%)</span>;
                    })()}
                  </div>
                </div>
              )}
            </>}
            <span className={`text-[9px] ${th.textFaint} border ${th.borderLight} rounded px-1 py-0.5 shrink-0`}>opt</span>
            {result.qualified && <span onClick={e => e.stopPropagation()} className="shrink-0"><EntryCalendarButton result={result} th={th} rules={rules} /></span>}
            {isApproaching && <span className="text-[9px] text-yellow-500 border border-yellow-600 rounded px-1 py-0.5 shrink-0 font-medium">⚠ DTE</span>}
          </>}
          {/* CSP-WORKFLOW-0001 core correction (BLOCKER-01) — a market-
              qualified CSP result (result.qualified === true) that is NOT
              account-eligible must still show a clear, visible account-
              status label on the collapsed row, not just inside the
              expanded section below. Without this branch a capital-
              insufficient/unverified/no-account-selected CSP candidate
              would render with no summary-row indication at all that it
              isn't actually tradeable in the selected account. */}
          {(!result.qualified || (result.bestCandidate?.cspAccountEligibility != null && result.bestCandidate.cspAccountEligibility !== 'ELIGIBLE')) && result.failReasons.length > 0 && (
            <div className="flex items-center gap-2 flex-wrap">
              <span title={summarizeFailReasons(result.failReasons).title} className={`text-[10px] ${result.qualified ? 'text-amber-500' : 'text-red-500'} font-medium`}>{summarizeFailReasons(result.failReasons).text}</span>
              {hasEarningsBlock && result.earningsDate && <span onClick={e => e.stopPropagation()}><CalendarButton symbol={result.symbol} strategy={result.strategy} earningsDate={result.earningsDate} ivr={result.ivr} th={th} /></span>}
            </div>
          )}
        </div>
        {/* Col 4: Expand + re-screen — right aligned */}
        <div className="flex items-center gap-2 ml-auto shrink-0">
          <StockResearchButton research={research} th={th} />
          <div className={`${th.textFaint} text-xs`}>{expanded ? '▲' : '▼'}</div>
        </div>
      </div>
      )}

      {showCspScore && cspScoreResult && cspBand && c && (
        <CspScoreBreakdownPanel
          score={cspScoreResult}
          band={cspBand}
          capNote={cspCapNote}
          display={{
            pop: c.pop,
            otmPct: result.price != null && result.price > 0 ? ((result.price - c.shortStrike) / result.price) * 100 : null,
            periodRocPct: c.cspExtrinsicRoc,
            annualizedRocPct: c.cspExtrinsicAnnualizedRoc,
            liquidityClass: c.cspLiquidityClass,
            openInterest: c.shortOI,
            ivr: result.ivr,
          }}
        />
      )}

      {/* CSP-0002 corrective pass — "Complete the CSP metric presentation":
          Bid/Ask/Mid/Cash required/Breakeven previously lived only inside
          the EXPANDED "CSP — Wheel Entry" section below, so a qualified CSP
          card's collapsed row didn't show them (unlike the disqualified
          audit card, which always has). Shown unconditionally here, mirroring
          DisqualifiedSection's CspFundamentalsRow, so qualified and
          disqualified CSP cards present identical fundamentals without
          requiring an expand click. */}
      {c && !cleanCsp && <CspFundamentalsRow candidate={c} price={result.price} textMutedClassName={th.textMuted} testId="csp-qualified-fundamentals" />}
      {c?.strategy === 'CSP' && !cleanCsp && result.ivr != null && result.ivr < DEFAULT_CSP_RULES.IVR_MIN && (
        <div className="border-t border-amber-700/30 bg-amber-500/5 px-4 py-1.5 text-[9px] text-amber-300" data-testid="csp-low-ivr-warning">
          Quality warning — IVR {result.ivr.toFixed(1)}% is below the preferred {DEFAULT_CSP_RULES.IVR_MIN}% premium environment. This contract remains eligible but is ranked lower.
        </div>
      )}

      {rowAction && (
        <div className={`border-t ${th.border} px-4 py-3`} onClick={e => e.stopPropagation()}>
          {rowAction}
        </div>
      )}

      {/* CLEAN-CARD-0001: Clean expanded grid (each fact once). Full keeps the section below unchanged. */}
      {expanded && cleanCsp && c && (
        <CleanCspDetails result={result} c={c} th={th} bidAskMax={rules.BID_ASK_MAX} ivrMin={rules.IVR_MIN} alloc={cleanAlloc}
          actions={<>
            <StockResearchButton research={research} th={th} />
            {tradeAction('detail')}
          </>} />
      )}

      {/* Expanded Content */}
      {expanded && !cleanCsp && (
        <div className={`border-t ${th.border} px-4 py-3 space-y-3`}>
          {t && <div className={`text-[10px] ${th.textMuted} pb-2 border-b ${th.border}`}><span className={`${result.strategy === 'CC' ? 'opacity-70' : ''} ${trendColor(t.trend)} mr-2 font-medium`}>{trendIcon(t.trend)} {t.trend.toUpperCase()}</span>{result.strategy === 'CC' || result.strategy === 'CSP' ? t.reason.replace(/^(BCS|BPS)( \([^)]*\))? ?(REVERSAL|CONTINUATION|RECOVERY)?:?\s*/, '') : t.reason}</div>}

{/* Score breakdown in rank mode */}
          {isRankMode && c?.strategy !== 'CSP' && scored && tierLight && (
            <div className={`border ${tierLight.border} ${tierLight.bg} rounded-lg p-3`}>
              <div className="flex items-center justify-between mb-2">
                <p className={`text-[10px] font-bold ${tierLight.color}`}>{tierLight.emoji} Score {scored.score}/100 — {tierLight.label}</p>
              </div>
              <div className={`grid ${c?.strategy === 'PMCC' ? 'grid-cols-4' : 'grid-cols-7'} gap-2`}>
                {(c?.strategy === 'PMCC' ? [
                  { label: 'WMD Cushion', val: scored.dims.buffer, max: 35 },
                  { label: 'Long Δ', val: scored.dims.range, max: 25 },
                  { label: 'Ann. Yield', val: scored.dims.liquidity, max: 25 },
                  { label: 'Short Δ', val: scored.dims.technical, max: 15 },
                ] : [
                  { label: 'Momentum', val: scored.dims.momentum, max: rankConfig!.weightMomentum },
                  { label: 'IVR', val: scored.dims.ivr, max: rankConfig!.weightIvr ?? 15 },
                  { label: 'EM Clear', val: scored.dims.emClearance, max: rankConfig!.weightEmClearance ?? 15 },
                  { label: 'Range', val: scored.dims.range, max: rankConfig!.weightRange },
                  { label: 'Technical', val: scored.dims.technical, max: rankConfig!.weightTechnical },
                  { label: 'Liquidity', val: scored.dims.liquidity, max: rankConfig!.weightLiquidity ?? 10 },
                  { label: 'Buffer', val: scored.dims.buffer, max: rankConfig!.weightBuffer ?? 10 },
                ]).map(d => (
                  <div key={d.label} className="text-center">
                    <p className={`text-[8px] ${th.textFaint} mb-1`}>{d.label}</p>
                    <div className={`h-1 rounded-full bg-slate-700 mb-1`}>
                      <div className={`h-full rounded-full ${tierLight!.color.replace('text-', 'bg-')}`}
                        style={{ width: `${d.max > 0 ? (d.val / d.max) * 100 : 0}%` }} />
                    </div>
                    <p className={`text-[9px] font-bold ${th.text}`}>{d.val}<span className={`${th.textFaint} font-normal`}>/{d.max}</span></p>
                  </div>
                ))}
              </div>
            </div>
          )}
                    {result.strategy === 'CC' && (() => {
                      const names: Record<string, string> = { ivr: 'coverage', earnings: 'earnings', oi: 'open interest', delta: 'delta', credit: 'credit', roc: 'ROC', pop: 'POP' };
                      const passed = Object.entries(result.checks).filter(([, ck]) => ck.status === 'pass').map(([k]) => names[k] ?? k);
                      return passed.length > 0 ? <p data-testid="cc-checks-passed" className={`text-[10px] ${th.textFaint}`}><span className="text-emerald-500">✓</span> Passed: {passed.join(', ')}</p> : null;
                    })()}
                    <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
            {Object.entries(result.checks).filter(([, ck]) => !(result.strategy === 'CC' && (ck.reason === 'N/A for CC' || ck.status === 'pass'))).map(([key, check]) => {
      if (key === 'iv') {
        console.log('IV_RENDER_DEBUG', {
          symbol: result.symbol,
          strategy: result.strategy,
          valueRendered: check.value,
          reasonRendered: check.reason,
          fullIvCheck: check,
          resultChecksIv: result.checks.iv,
          shortIv: result.bestCandidate?.shortIv,
          hv30FromResult: (result as any)?.hv30,
        });
      }
    const isEarnings = key === 'earnings';
    const keyLabel: Record<string, string> = {
      iv: 'Strike Volatility',
      emClearance: 'EM Clearance',
      ivr: result.strategy === 'CC' ? 'Coverage' : 'IVR',
      oi: 'OI',
      delta: 'Delta',
      credit: 'Credit',
      roc: 'ROC',
      pop: 'POP',
      earnings: 'Earnings',
    };
    const postDate = isEarnings && result.earningsDate && earningsIsPastNy(result.earningsDate)
      ? getPostEarningsRescreenDate(result.earningsDate)
      : null;
    const nextEst = isEarnings && result.earningsDate && earningsIsPastNy(result.earningsDate)
      ? estimateNextEarningsDate(result.earningsDate)
      : null;

    return (
      <div key={key} className={`flex items-start gap-2 ${isEarnings ? 'col-span-2 md:col-span-1' : ''}`}>
        <span className={`text-xs mt-0.5 font-bold ${statusColor(check.status)}`}>{statusIcon(check.status)}</span>
        <div>
          {(() => {
            const keyLabel: Record<string, string> = {
              iv: 'Strike Volatility',
              emClearance: 'EM Clearance',
              ivr: result.strategy === 'CC' ? 'Coverage' : 'IVR', oi: 'OI', delta: 'Delta',
              credit: 'Credit', roc: 'ROC', pop: 'POP', earnings: 'Earnings',
            };
            return (
              <div className="flex items-center gap-0.5">
                <p className={`text-[10px] ${th.textFaint} uppercase tracking-wider`}>{keyLabel[key] ?? key}</p>
                {key === 'iv' && (
                  <InfoTooltip th={th} text="Compares Implied Volatility (what the market prices in) vs Historical Volatility (what the stock actually moved). When IV > HV you have statistical edge — you are being paid more than the stock historically moves. The bigger the gap, the stronger the sell edge." />
                )}
                {key === 'emClearance' && (
                  <InfoTooltip th={th} text="The market's expected move (one standard deviation): Price × IVx × √(DTE/365). A short strike inside it is normal at 0.15–0.25 delta; a short put exactly at the boundary has about 85% probability of expiring worthless. Information only: it never affects qualification." />
                )}
              </div>
            );
          })()}

          {isEarnings && result.earningsDate && earningsIsPastNy(result.earningsDate) ? (
            <>
              <p className={`text-xs ${th.text} font-medium`}>Reported: {formatDisplayDate(result.earningsDate)}</p>
              <p className={`text-[10px] ${th.textMuted}`}>Next Est: {nextEst ? formatDisplayDate(nextEst) : '—'}</p>
              <p className={`text-[10px] text-emerald-500/80`}>
                Eligible Re-screen: {postDate ? formatDisplayDate(postDate) : '—'}
              </p>
            </>
          ) : (
            <>
              <p className={`text-xs ${th.text} font-medium`}>{check.value}</p>
              <p className={`text-[10px] ${th.textMuted}`}>{check.reason}</p>
            </>
          )}
        </div>
      </div>
    );
  })}
</div>

          {c && c.strategy === 'IC' && c.callWidth != null && c.callWidth !== c.spreadWidth && (
            <div className={`pt-2 border-t ${th.border}`}>
              <p className={`text-[10px] ${th.textMuted}`}>Asymmetric widths — Put: ${c.spreadWidth} · Call: ${c.callWidth}</p>
            </div>
          )}

          {c && c.strategy === 'PMCC' && (
            <div className={`pt-2 border-t ${th.border} space-y-1.5`}>
              <p className={`text-[9px] ${th.textFaint} uppercase tracking-widest font-medium`}>PMCC Structure</p>
              <div className="grid grid-cols-2 gap-3 text-xs">
                <div><span className={th.label}>LEAPS long call: </span><span className={th.text}>{c.longStrike}C exp {c.longExpiration} ({c.longDte}d) · cost ${c.longCost?.toFixed(2)} · Δ{c.longDelta?.toFixed(2)}</span></div>
                <div><span className={th.label}>Short call: </span><span className={th.text}>{c.shortStrike}C exp {c.expiration} ({c.dte}d) · credit ${c.credit.toFixed(2)} · Δ{c.shortDelta.toFixed(2)}</span></div>
                <div><span className={th.label}>Net debit: </span><span className="text-red-400 font-bold">${c.netDebit?.toFixed(2)}</span><span className={`${th.textFaint} ml-1 text-[10px]`}>(capital at risk)</span></div>
                <div><span className={th.label}>Max profit: </span><span className="text-emerald-400 font-bold">${c.maxProfit?.toFixed(2)}</span><span className={`${th.textFaint} ml-1 text-[10px]`}>(if stock reaches short strike)</span></div>
                <div><span className={th.label}>Extrinsic capture: </span><span className={th.text}>{c.extrinsicCapture?.toFixed(0)}%</span><span className={`${th.textFaint} ml-1 text-[10px]`}>(short credit / LEAPS extrinsic)</span></div>
                <div><span className={th.label}>ROC: </span><span className={th.text}>{c.roc.toFixed(1)}%</span><span className={`${th.textFaint} ml-1 text-[10px]`}>(short credit / net debit)</span></div>
              </div>
              <p className={`text-[9px] text-purple-400/80 pt-1`}>Roll the short call at 21 DTE or 50% profit. Never let the short call go deep ITM. Exit the LEAPS when the thesis changes.</p>
            </div>
          )}

          {c && c.strategy === 'CSP' && (
            <div className={`pt-2 border-t ${th.border} space-y-1.5`}>
              <div className="flex items-center justify-between gap-2">
                <p className={`text-[9px] ${th.textFaint} uppercase tracking-widest font-medium`}>CSP — Wheel Entry</p>
                {/* CSP-ASK-AI-0001: same Research chat as the header button, seeded with the full CSP context. */}
                <button type="button" onClick={research.handleToggle} data-testid="csp-ask-ai"
                  className={`rounded-lg border px-3 py-1 text-[10px] font-bold transition-colors ${research.open ? 'border-violet-400 bg-violet-500/20 text-violet-200' : 'border-violet-500 bg-violet-500/10 text-violet-300 hover:bg-violet-500/20'}`}>
                  {research.open ? 'Hide AI' : 'Ask AI'}
                </button>
              </div>
              <div className="grid grid-cols-2 gap-3 text-xs">
                <div><span className={th.label}>Put: </span><span className={th.text}>{c.shortStrike}P exp {c.expiration} ({c.dte}d) · Δ{c.shortDelta.toFixed(2)}</span></div>
                <div><span className={th.label}>Credit: </span><span className="text-emerald-400 font-bold">${c.credit.toFixed(2)}</span><span className={`${th.textFaint} ml-1 text-[10px]`}>(1 contract)</span></div>
                <div>
                  <span className={th.label}>Cash Required: </span>
                  <span className={`font-bold ${c.capitalBlocked ? 'text-red-400' : th.text}`}>${c.requiredCash?.toLocaleString() ?? '—'}</span>
                  <span className={`${th.textFaint} ml-1 text-[10px]`}>(strike × 100 — no margin)</span>
                </div>
                <div><span className={th.label}>Breakeven Price: </span><span className={th.text}>${c.breakeven?.toFixed(2) ?? '—'}</span><span className={`${th.textFaint} ml-1 text-[10px]`}>(assignment price ${c.assignmentPrice?.toFixed(2) ?? '—'})</span></div>
                <div><span className={th.label}>Annualized Return: </span><span className={th.text}>{c.annualizedRoc?.toFixed(0) ?? '—'}%</span></div>
                <div><span className={th.label}>IVR / Expiration IVX: </span><span className={th.text}>{result.ivr != null ? `${result.ivr.toFixed(0)}%` : 'Unavailable'} / {result.ivx != null ? `${result.ivx.toFixed(1)}%` : 'Unavailable'}</span></div>
              </div>
              {c.cspFunding ? (
                <CspFundingLine funding={c.cspFunding} />
              ) : c.capitalBlocked ? (
                <p className={`text-[9px] text-red-400 font-medium pt-1`}>⚠ {c.capitalWarning}</p>
              ) : null}
              {!c.capitalBlocked && (
                <p className={`text-[9px] text-amber-400/80 pt-1`}>Cash-secured — assignment would mean buying 100 shares/contract at ${c.shortStrike}. Only enter if owning the stock at this price is acceptable.</p>
              )}
            </div>
          )}

          {!c && result.strategy === 'CC' && result.ccGrid && <CcCallsCard grid={result.ccGrid} blocked={result.ccBlocked ?? null} symbol={result.symbol} shares={result.ccGrid.contracts * 100} th={th} themeName={ccCardTheme} rsiLine={ccRsiAdvice} onSell={onTradeCc ? ccSellFromCard : undefined} />}
          {!c && result.strategy === 'CC' && result.ccGrid && <div className="px-3 pb-2"><CcAllCallsButton result={result} th={th} /></div>}

          {c && c.strategy === 'CC' && (
            <div className={`pt-2 border-t ${th.border} space-y-1.5`}>
              <div className="grid grid-cols-2 gap-3 text-xs">
                <div><span className={th.label}>Premium: </span><span className="text-emerald-400 font-bold">${c.ccPremiumPerContract?.toFixed(2) ?? '—'}</span><span className={`${th.textFaint} ml-1 text-[10px]`}>(per contract)</span></div>
                <div><span className={th.label}>Available contracts: </span><span className="font-bold text-emerald-400">{c.ccAvailableCoveredContracts ?? '—'}</span><span className={`${th.textFaint} ml-1 text-[10px]`}>(quantity used for this candidate)</span></div>
                <CcBasisLine basis={result.ccBasis ?? { basis: c.ccCostBasis ?? null, source: c.ccBasisSource ?? null }} />
              </div>
              <details data-testid="cc-details" className="text-xs" onClick={(e) => e.stopPropagation()}>
                <summary className={`cursor-pointer text-[10px] ${th.textFaint}`}>Details (owned shares, existing calls, assignment proceeds, IV, yield)</summary>
                <div className="mt-1.5 grid grid-cols-2 gap-3">
                <div><span className={th.label}>Call: </span><span className={th.text}>{c.shortStrike}C exp {c.expiration} ({c.dte}d) · Δ{c.shortDelta.toFixed(2)}</span></div>
                <div><span className={th.label}>Owned shares: </span><span className={th.text}>{c.ccSharesOwned ?? '—'}</span><span className={`${th.textFaint} ml-1 text-[10px]`}>(gross {c.ccGrossCoveredContracts ?? '—'} contracts)</span></div>
                <div><span className={th.label}>Existing / working short calls: </span><span className={th.text}>{c.ccExistingShortCallContracts ?? 0} / {c.ccWorkingShortCallContracts ?? 0}</span></div>
                <div><span className={th.label}>Strike vs cost basis: </span><span className={th.text}>{c.ccStrikeVsCostBasisPct != null ? `${c.ccStrikeVsCostBasisPct >= 0 ? '+' : ''}${c.ccStrikeVsCostBasisPct.toFixed(1)}%` : 'Unavailable'}</span></div>
                <div><span className={th.label}>Assignment proceeds: </span><span className={th.text}>${c.ccAssignmentProceeds?.toLocaleString() ?? '—'}</span><span className={`${th.textFaint} ml-1 text-[10px]`}>(per contract, strike × 100)</span></div>
                <div><span className={th.label}>Max upside if called away: </span><span className={th.text}>{c.ccMaxUpsideIfCalledAway != null ? `$${c.ccMaxUpsideIfCalledAway.toFixed(2)}/share` : 'Unavailable'}</span></div>
                <div><span className={th.label}>Period / annualized yield: </span><span className={th.text}>{c.ccPeriodYieldOnShares?.toFixed(2) ?? '—'}% / {c.ccAnnualizedYieldOnShares?.toFixed(0) ?? '—'}%</span></div>
                <div><span className={th.label}>IVR / IVx: </span><span className={th.text}>{result.ivr != null ? `${result.ivr.toFixed(0)}%` : '—'} / {result.ivx != null ? `${result.ivx.toFixed(1)}%` : '—'}</span></div>
                </div>
              </details>
              {c.ccAssignmentWarning && <p className={`text-[9px] text-yellow-400 font-medium pt-1`}>⚠ {c.ccAssignmentWarning}</p>}
              {result.ccGrid && <CcCallsCard grid={result.ccGrid} blocked={result.ccBlocked ?? null} symbol={result.symbol} shares={result.ccGrid.contracts * 100} th={th} themeName={ccCardTheme} pick={c.expiration ? { expiration: c.expiration, strike: c.shortStrike } : null} rsiLine={ccRsiAdvice} onSell={onTradeCc ? ccSellFromCard : undefined} />}
              {result.strategy === 'CC' && result.ccGrid && <div className="pt-1"><CcAllCallsButton result={result} th={th} /></div>}
              {result.strategy === 'CC' && result.ccCommitted && <CommittedCallsLine symbol={result.symbol} {...result.ccCommitted} className={`pt-1 ${th.textFaint}`} />}
              {result.ccExclusionNote && <p data-testid="cc-exclusion-note" className={`text-[10px] pt-1 ${th.textFaint}`}>{result.ccExclusionNote}</p>}
              {c.ccResearch && <p className="text-[9px] text-cyan-300 font-bold pt-1">RESEARCH — not an order, and not counted in Best Opportunities. Entry price: {researchEntryLabel(c.ccEntrySource ?? null)}.</p>}
              {c.ccLiquidityWarning && <p className={`text-[9px] text-yellow-400 font-medium pt-1`}>⚠ {c.ccLiquidityWarning}</p>}
              {c.ccHasUnclassifiedExposure && (
                // TE-0007C final corrective pass: same disclosure as the
                // eligible-holdings card, repeated here since a candidate
                // card may be viewed/shared independently of that card.
                <p className={`text-[9px] text-amber-400 font-medium pt-1`}>⚠ Some option exposure could not be classified. Available covered-call capacity was reduced conservatively.</p>
              )}
            </div>
          )}

          {/* CSP-CAP-DUP-0001: the capital reason is already shown next to Cash Required (c.capitalWarning), so it is not repeated here. */}
          {result.failReasons.filter((r) => !r.startsWith('Insufficient CSP capacity')).length > 0 && (
            <div className={`pt-2 border-t ${th.border}`}>
              <p className="text-[10px] text-red-500 font-medium">{result.failReasons.filter((r) => !r.startsWith('Insufficient CSP capacity')).join(' · ')}</p>
            </div>
          )}

          {/* Action Buttons */}
          <div className="flex gap-2 mt-2">
            {/* TRADE-VISIBLE-0001: the trade button moved to the row under the header; only the disqualified override stays here. */}
            {tradeAction('detail')}
            {c && c.strategy !== 'CSP' && c.strategy !== 'CC' && (
              <button
                onClick={(e) => { e.stopPropagation(); setShowBestFinder(true); }}
                className="flex-1 py-2.5 border border-emerald-600 hover:bg-emerald-500/10 text-emerald-400 rounded-xl text-xs font-medium tracking-wider transition-colors"
              >
                🔍 FIND BETTER (Similar DTE)
              </button>
            )}
            {/* CSP-ORDERS-0001 shipped Trade placement (above); "Find Better" for
                CSP is separate, still-unbuilt scope from the same ticket --
                BestOpportunityFinder's logic is spread-specific (runs
                BPS/BCS/IC checklists at different risk presets) and must not
                be reused as-is for a single-leg CSP. */}
            {c && c.strategy === 'CSP' && (
              <p className={`flex-1 text-[9px] ${th.textFaint} italic py-2.5 text-center`}>
                "Find Better" for CSP is not yet wired up
              </p>
            )}
            {c && c.strategy === 'CC' && !(onTradeCc && ccOrderInputFromScanResult(result) !== null) && (
              <p className={`flex-1 text-[9px] ${th.textFaint} italic py-2.5 text-center`}>
                Analysis only — this call cannot be ordered from here
              </p>
            )}
          </div>
        </div>
      )}

      {ccRsiGuard.dialog}

      {/* Sector concentration note — plain fact, no severity/dismiss. Same-symbol
          detail is already covered by the always-visible "Open Position" banner
          below, so this only fires for broader same-sector exposure. */}
      {showSectorNote && portfolioRisk && (
        <div className="border-t border-white/10 bg-white/[0.02] px-4 py-2 rounded-b-lg" onClick={e => e.stopPropagation()}>
          <p className={`text-[10px] ${th.textFaint}`}>
            ▸ {portfolioRisk.sectorCount} open position{portfolioRisk.sectorCount !== 1 ? 's' : ''} in {portfolioRisk.sectorName}
          </p>
        </div>
      )}

      {/* Existing position banner */}
      {matchingPositions.length > 0 && !(cleanCsp && c) && (
        <div 
          className="border-t border-l-2 border-amber-500 bg-amber-500/10 px-4 py-2 flex items-center gap-3 flex-wrap rounded-b-lg"
          onClick={e => e.stopPropagation()}
        >
          <span className="text-[9px] font-bold text-amber-400 tracking-widest shrink-0 uppercase flex items-center gap-1">
            ▸ Open Position
          </span>
          {matchingPositions.map((p, i) => (
            <div key={i} className="flex items-center gap-2 text-[10px]" style={{ fontFamily: "var(--font-inter), system-ui, sans-serif" }}>
              <span className={`px-1.5 py-0.5 border rounded text-[9px] font-bold ${
                p.strategy === 'BPS' ? 'border-emerald-600 text-emerald-400 bg-emerald-500/10'
                : p.strategy === 'BCS' ? 'border-red-600 text-red-400 bg-red-500/10'
                : p.strategy === 'IC' ? 'ac-btn ac-bg-10'
                : 'border-amber-600 text-amber-400 bg-amber-500/10'
              }`}>{p.strategy}</span>
              <span className="text-amber-300/90 font-medium">{p.strikes}</span>
              <span className="text-amber-500/70">exp {p.expDate}</span>
              <span className="text-amber-500/70">×{p.qty}</span>
              {i < matchingPositions.length - 1 && <span className="text-amber-700 mx-1">·</span>}
            </div>
          ))}
        </div>
      )}

      {/* AI Research panel — full width, always last, so it never overlaps
          the header row's strikes/credit/POP columns above it. */}
      <StockResearchPanel symbol={result.symbol} th={th} research={research} />

      {/* Best Opportunity Modal — rendered via portal to escape card click handler */}
      {showBestFinder && createPortal(
       <BestOpportunityFinder
          symbol={result.symbol}
          onClose={() => setShowBestFinder(false)}
          th={th}
          rules={rules}
          preferredStrategy={result.strategy as 'BPS' | 'BCS' | 'IC'}
          cachedEntry={cachedEntry}
          onTrade={onTrade}
          originalDte={result.bestCandidate?.dte}
        />,
        document.body
      )}
    </div>
  );
}

// ── Range Indicator ────────────────────────────────────────────────────────
function RangeIndicator({ value, strict, course, relaxed, lowvol, fmt }: {
  value: number; strict?: number; course?: number; relaxed?: number; lowvol?: number;
  fmt?: (v: number) => string;
}) {
  const f = fmt ?? ((v: number) => String(v));
  const points = [
    strict  != null ? { v: strict,  label: 'Strict',  color: 'bg-red-500' }    : null,
    course  != null ? { v: course,  label: 'Course',  color: 'bg-blue-500' }   : null,
    relaxed != null ? { v: relaxed, label: 'Relaxed', color: 'bg-emerald-500' }: null,
    lowvol  != null ? { v: lowvol,  label: 'Low Vol', color: 'bg-yellow-500' } : null,
  ].filter(Boolean) as { v: number; label: string; color: string }[];
  if (!points.length) return null;
  const allVals = points.map(p => p.v);
  const min = Math.min(...allVals, value) * 0.9;
  const max = Math.max(...allVals, value) * 1.1;
  const pct = (v: number) => Math.round(((v - min) / (max - min)) * 100);
  return (
    <div className="mt-1 relative h-3">
      <div className="absolute inset-x-0 top-1.5 h-px bg-slate-700 rounded" />
      {points.map(p => (
        <div key={p.label} className={`absolute w-1.5 h-1.5 rounded-full ${p.color} top-1 -translate-x-1/2`}
          style={{ left: `${pct(p.v)}%` }} title={`${p.label}: ${f(p.v)}`} />
      ))}
      <div className="absolute w-2 h-2 rounded-full bg-white border-2 border-slate-900 top-0.5 -translate-x-1/2 z-10"
        style={{ left: `${pct(value)}%` }} title={`Current: ${f(value)}`} />
    </div>
  );
}

// ── Slider ─────────────────────────────────────────────────────────────────
function Slider({ label, hint, value, min, max, step = 1, fmt, onChange, th }: {
  label: string; hint?: string; value: number; min: number; max: number; step?: number;
  fmt?: (v: number) => string; onChange: (v: number) => void; th: typeof THEMES[Theme];
}) {
  const f = fmt ?? ((v: number) => String(v));
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center justify-between">
        <p className={`text-[9px] ${th.textFaint} tracking-wider uppercase font-medium leading-tight`}>{label}</p>
        <span className={`text-[10px] font-bold ${th.text}`}>{f(value)}</span>
      </div>
      {hint && <p className={`text-[8px] ${th.textFaint} opacity-60`}>{hint}</p>}
      <input
        type="range" min={min} max={max} step={step} value={value}
        onChange={e => onChange(parseFloat(e.target.value))}
        className="w-full h-1.5 rounded-full appearance-none cursor-pointer accent-blue-500"
        style={{ background: `linear-gradient(to right, #3b82f6 ${((value - min) / (max - min)) * 100}%, #374151 0%)` }}
      />
      <div className="flex justify-between">
        <span className={`text-[8px] ${th.textFaint}`}>{f(min)}</span>
        <span className={`text-[8px] ${th.textFaint}`}>{f(max)}</span>
      </div>
    </div>
  );
}

// ── Rules Modal Subcomponents ──────────────────────────────────────────────
function RuleInput({ ruleKey, rawValues, editedRules, onRawChange, onBlur, th, label, hint }: {
  ruleKey: keyof RulesType;
  rawValues: Record<string, string>;
  editedRules: RulesType;
  onRawChange: (key: string, raw: string) => void;
  onBlur: (key: keyof RulesType, raw: string) => void;
  th: typeof THEMES[Theme];
  label?: string;
  hint?: string;
}) {
  return (
    <div className="flex flex-col">
      <p className={`text-[9px] ${th.textFaint} tracking-wider uppercase font-medium leading-tight`}>
        {label ?? RULE_LABELS[ruleKey]}
      </p>
      <p className={`text-[8px] ${th.textFaint} opacity-60 mb-1 leading-tight min-h-[12px]`}>
        {hint ?? ''}
      </p>
      <input
        type="text"
        inputMode="decimal"
        value={rawValues[ruleKey] ?? String(editedRules[ruleKey])}
        onChange={e => onRawChange(ruleKey, e.target.value)}
        onBlur={e => onBlur(ruleKey, e.target.value)}
        onFocus={e => e.target.select()}
        className={`w-full ${th.input} border ${th.inputBorder} rounded-lg px-3 py-1.5 text-xs ${th.text} focus:outline-none ac-focus font-medium`}
      />
    </div>
  );
}

function SectionHeader({ label, th }: { label: string; th: typeof THEMES[Theme] }) {
  return (
    <div className={`col-span-full pt-3 pb-1 border-b ${th.border}`}>
      <p className={`text-[9px] ${th.textFaint} tracking-widest uppercase font-bold`}>{label}</p>
    </div>
  );
}

// ── Rules Modal ────────────────────────────────────────────────────────────
// ── Run Mode Modal ─────────────────────────────────────────────────────────
const FILTER_PRESETS = [
  { key: 'strict',    label: 'Strict',      color: 'border-red-500 text-red-400',         desc: 'Tightest rules — high conviction only' },
  { key: 'course',   label: 'Course',      color: 'ac-btn',        desc: 'Baseline rules — balanced approach' },
  { key: 'relaxed',  label: 'Relaxed',     color: 'border-emerald-500 text-emerald-400',  desc: 'Looser rules — more opportunities' },
  { key: 'lowvol',   label: 'Low Vol',     color: 'border-yellow-500 text-yellow-400',    desc: 'Adapted for low IVR environments' },
  { key: 'shortterm',   label: 'Short Term',   color: 'border-orange-500 text-orange-400',  desc: '7–14 DTE — very active daily management' },
  { key: 'intermediate',label: 'Intermediate', color: 'border-amber-500 text-amber-400',    desc: '15–29 DTE — active management' },
];

function RunModeModal({ th, lastMode, lastPreset, activeRankRules, lastTargetedDteMin, lastTargetedDteMax, lastTargetedPopMin, lastTargetedOtmMin, lastTargetedIvrMin, lastTargetedCreditRatioMin, lastTargetedCreditRatioOverride, lastTargetedPreset, lastScanWidth, onRun, onClose }: {
  th: typeof THEMES[Theme];
  lastMode: 'filter' | 'rank' | 'targeted';
  lastPreset: string;
  activeRankRules: RulesType;
  lastTargetedDteMin: number;
  lastTargetedDteMax: number;
  lastTargetedPopMin: number;
  lastTargetedOtmMin: number;
  lastTargetedIvrMin: number;
  lastTargetedCreditRatioMin: number;
  lastTargetedCreditRatioOverride: boolean;
  lastTargetedPreset: string;
  lastScanWidth: SpreadWidthRange;
  onRun: (mode: 'filter' | 'rank' | 'targeted', preset?: string, targetedOpts?: { dteMin: number; dteMax: number; popMin: number; otmMin: number; ivrMin: number; creditRatioMin: number; creditRatioOverride: boolean; preset: string }, scanWidth?: SpreadWidthRange) => void;
  onClose: () => void;
}) {
  const [mode, setMode] = useState<'filter' | 'rank' | 'targeted'>(lastMode === 'filter' ? 'rank' : lastMode);
  const [preset, setPreset] = useState(lastPreset || 'course');
  const [tDteMin, setTDteMin] = useState(lastTargetedDteMin);
  const [tDteMax, setTDteMax] = useState(lastTargetedDteMax);
  const [tPopMin, setTPopMin] = useState(lastTargetedPopMin);
  const [tOtmMin, setTOtmMin] = useState(lastTargetedOtmMin);
  const [tIvrMin, setTIvrMin] = useState(lastTargetedIvrMin);
  const [tCreditRatioMin, setTCreditRatioMin] = useState(lastTargetedCreditRatioMin);
  const [tCreditRatioOverride, setTCreditRatioOverride] = useState(lastTargetedCreditRatioOverride);
  const [tPreset, setTPreset] = useState(lastTargetedPreset || 'course');
  const [scanWidth, setScanWidth] = useState<SpreadWidthRange>(lastScanWidth);

  // SCAN-MODAL-UX-0002B: the layout lives in SpreadsScanModal. State, preset logic, clamps and the run
  // request stay here, unchanged.
  const applyTargetedPreset = (key: string) => {
    setTPreset(key);
    const r = RULE_PRESETS.find(rp => rp.key === key)?.rules as Record<string, number | undefined> | undefined;
    if (r?.IVR_MIN != null) setTIvrMin(r.IVR_MIN);
    if (r?.DTE_MIN != null) setTDteMin(r.DTE_MIN);
    if (r?.DTE_MAX != null) setTDteMax(r.DTE_MAX);
    if (r?.CREDIT_RATIO_MIN != null) { setTCreditRatioMin(Math.round(r.CREDIT_RATIO_MIN * 100)); setTCreditRatioOverride(false); }
    // Dean: POP min always 70, OTM min always 6% -- fixed
    // universal defaults, since no preset defines either
    // and every preset should apply the same baseline here.
    setTPopMin(70);
    setTOtmMin(6);
  };
  // Filter mode is not offered in the mode selector (FILTER-MODE-REMOVAL-0002); its preset list is kept here.
  const filterBlock = (

          <div className="flex flex-col gap-2">
            <p className={`text-[9px] tracking-widest font-medium ${th.textFaint}`}>SELECT PRESET</p>
            {FILTER_PRESETS.map(p => (
              <button key={p.key} onClick={() => setPreset(p.key)}
                className={`flex items-center gap-3 px-3 py-2.5 rounded-lg border text-left transition-all ${
                  preset === p.key ? `${p.color} bg-white/5` : `${th.border} ${th.textFaint} hover:${th.textMuted}`
                }`}>
                <span className={`text-[10px] font-bold w-20 shrink-0 ${preset === p.key ? p.color.split(' ')[1] : ''}`}>{p.label}</span>
                <span className="text-[9px] opacity-70">{p.desc}</span>
              </button>
            ))}
            {/* TE-0007D corrective — Filter mode previously showed only the
                preset name/description, never the numbers it was about to
                apply. RulesModal remains the place to edit values; this is
                read-only visibility so a trader isn't running a scan blind
                to what it actually gates on. */}
            {(() => {
              const selected = RULE_PRESETS.find(rp => rp.key === preset);
              if (!selected) return null;
              const r = selected.rules as Record<string, number | undefined>;
              return (
                <div className={`rounded-lg border ${th.border} bg-black/20 p-2.5 text-[9px] ${th.textFaint} leading-relaxed`} data-testid="filter-preset-preview">
                  IVR ≥ {r.IVR_MIN}% · OI ≥ {r.OI_MIN} · bid/ask ≤ ${r.BID_ASK_MAX?.toFixed(2)} · credit ≥ {((r.CREDIT_RATIO_MIN ?? 0) * 100).toFixed(0)}% of width
                  {r.DTE_MIN != null && r.DTE_MAX != null ? ` · DTE ${r.DTE_MIN}–${r.DTE_MAX}` : ''}
                  {' '}· ROC ≥ {r.ROC_MIN_SPREAD}% (spread) / {r.ROC_MIN_IC}% (IC)
                </div>
              );
            })()}
          </div>
  );

  return (
    <SpreadsScanModal
      th={th}
      mode={mode}
      onMode={setMode}
      scanWidth={scanWidth}
      widthChoices={SPREAD_WIDTH_CHOICES}
      scannedWidths={scanWidths(scanWidth)}
      onMinWidth={value => setScanWidth(current => ({ min: value, max: Math.max(current.max, value) }))}
      onMaxWidth={value => setScanWidth(current => ({ min: Math.min(current.min, value), max: value }))}
      presets={FILTER_PRESETS}
      preset={tPreset}
      onPreset={applyTargetedPreset}
      dteMin={tDteMin}
      dteMax={tDteMax}
      onDteMin={value => setTDteMin(Math.max(0, Math.trunc(value)))}
      onDteMax={value => setTDteMax(Math.max(tDteMin + 1, Math.trunc(value)))}
      onDtePick={(min, max) => { setTDteMin(min); setTDteMax(max); }}
      creditRatioMin={tCreditRatioMin}
      onCreditPick={v => { setTCreditRatioMin(v); setTCreditRatioOverride(true); }}
      onCreditInput={value => { setTCreditRatioMin(Math.min(100, Math.max(0, value))); setTCreditRatioOverride(true); }}
      popMin={tPopMin}
      onPopMin={value => setTPopMin(Math.min(95, Math.max(50, Math.trunc(value))))}
      otmMin={tOtmMin}
      onOtmMin={value => setTOtmMin(Math.min(30, Math.max(0, value)))}
      ivrMin={tIvrMin}
      onIvrMin={value => setTIvrMin(Math.min(100, Math.max(0, value)))}
      activeRankRules={activeRankRules}
      filterBlock={filterBlock}
      onClose={onClose}
      onRun={() => {
        if (mode === 'targeted') {
          onRun(mode, undefined, { dteMin: tDteMin, dteMax: tDteMax, popMin: tPopMin, otmMin: tOtmMin, ivrMin: tIvrMin, creditRatioMin: tCreditRatioMin, creditRatioOverride: tCreditRatioOverride, preset: tPreset }, scanWidth);
        } else {
          onRun(mode, mode === 'filter' ? preset : undefined, undefined, scanWidth);
        }
      }}
    />
  );
}

function RulesModal({ stockRules, etfRules, rankConfig, onClose, onRun, th }: {
  stockRules: RulesType;
  etfRules: RulesType;
  rankConfig: RankConfig;
  onClose: () => void;
  onRun: (stockRules: RulesType, etfRules: RulesType, stockLabel: string, etfLabel: string, rankConfig: RankConfig) => void;
  th: typeof THEMES[Theme];
}) {
  const [stockEdited, setStockEdited] = useState<RulesType>({ ...stockRules });
  const [stockRaw, setStockRaw] = useState<Record<string, string>>(() => Object.fromEntries(Object.entries(stockRules).map(([k, v]) => [k, String(v)])));
  const [stockPreset, setStockPreset] = useState<string | null>(() => { try { return localStorage.getItem(LS_ACTIVE_PRESET); } catch { return null; } });
  const [etfEdited, setEtfEdited] = useState<RulesType>({ ...etfRules });
  const [etfRaw, setEtfRaw] = useState<Record<string, string>>(() => Object.fromEntries(Object.entries(etfRules).map(([k, v]) => [k, String(v)])));
  const [etfPreset, setEtfPreset] = useState<string | null>(() => { try { return localStorage.getItem(LS_ACTIVE_PRESET_ETF); } catch { return null; } });
  const [rankEdited, setRankEdited] = useState<RankConfig>({ ...rankConfig });

  const makeHandlers = (
    edited: RulesType,
    setEdited: React.Dispatch<React.SetStateAction<RulesType>>,
    setRaw: React.Dispatch<React.SetStateAction<Record<string, string>>>
  ) => ({
    onChange: (key: string, raw: string) => setRaw(prev => ({ ...prev, [key]: raw })),
    onBlur: (key: keyof RulesType, raw: string) => {
      const val = parseFloat(raw);
      if (!isNaN(val)) { setEdited(prev => ({ ...prev, [key]: val })); setRaw(prev => ({ ...prev, [key]: String(val) })); }
      else setRaw(prev => ({ ...prev, [key]: String(edited[key]) }));
    },
  });

  const stockHandlers = makeHandlers(stockEdited, setStockEdited, setStockRaw);
  const etfHandlers = makeHandlers(etfEdited, setEtfEdited, setEtfRaw);

  const applyPresetToStock = (p: typeof RULE_PRESETS[number]) => {
    const merged = { ...DEFAULT_RULES, ...p.rules };
    setStockEdited(merged); setStockRaw(Object.fromEntries(Object.entries(merged).map(([k, v]) => [k, String(v)])));
    setStockPreset(p.key); try { localStorage.setItem(LS_ACTIVE_PRESET, p.key); } catch {}
  };
  const applyPresetToEtf = (p: typeof RULE_PRESETS[number]) => {
    const merged = { ...DEFAULT_ETF_RULES, ...p.rules };
    setEtfEdited(merged); setEtfRaw(Object.fromEntries(Object.entries(merged).map(([k, v]) => [k, String(v)])));
    setEtfPreset(p.key); try { localStorage.setItem(LS_ACTIVE_PRESET_ETF, p.key); } catch {}
  };
  const handleResetStock = () => {
    setStockEdited({ ...DEFAULT_RULES }); setStockRaw(Object.fromEntries(Object.entries(DEFAULT_RULES).map(([k, v]) => [k, String(v)])));
    setStockPreset(null); try { localStorage.removeItem(LS_RULES); localStorage.removeItem(LS_ACTIVE_PRESET); } catch {}
  };
  const handleResetEtf = () => {
    setEtfEdited({ ...DEFAULT_ETF_RULES }); setEtfRaw(Object.fromEntries(Object.entries(DEFAULT_ETF_RULES).map(([k, v]) => [k, String(v)])));
    setEtfPreset(null); try { localStorage.removeItem(LS_RULES_ETF); localStorage.removeItem(LS_ACTIVE_PRESET_ETF); } catch {}
  };
  const handleResetRank = () => setRankEdited({ ...DEFAULT_RANK_CONFIG });

  const handleRun = () => {
    saveRulesToStorage(stockEdited); saveEtfRulesToStorage(etfEdited);
    try { localStorage.setItem(LS_RANK_CONFIG, JSON.stringify(rankEdited)); } catch {}
    const sLabel = stockPreset ? (RULE_PRESETS.find(p => p.key === stockPreset)?.label ?? 'Custom') : 'Custom';
    const eLabel = etfPreset ? (RULE_PRESETS.find(p => p.key === etfPreset)?.label ?? 'ETF Custom') : 'ETF Custom';
    onRun(stockEdited, etfEdited, sLabel, eLabel, rankEdited);
  };

  const RuleCol = ({ edited, raw, handlers, presetKey, onApplyPreset, onReset, isEtf }: {
    edited: RulesType; raw: Record<string, string>;
    handlers: { onChange: (k: string, v: string) => void; onBlur: (k: keyof RulesType, v: string) => void };
    presetKey: string | null; onApplyPreset: (p: typeof RULE_PRESETS[number]) => void; onReset: () => void; isEtf: boolean;
  }) => {
    const ri = (key: keyof RulesType, lbl?: string, hint?: string) => (
      <div>
        <RuleInput ruleKey={key} rawValues={raw} editedRules={edited} onRawChange={handlers.onChange} onBlur={handlers.onBlur} th={th} label={lbl} hint={hint} />
        <RangeIndicator
          value={edited[key] as number}
          strict={(RULE_PRESETS.find(p => p.key === 'strict')?.rules as any)?.[key]}
          course={(RULE_PRESETS.find(p => p.key === 'course')?.rules as any)?.[key]}
          relaxed={(RULE_PRESETS.find(p => p.key === 'relaxed')?.rules as any)?.[key]}
          lowvol={(RULE_PRESETS.find(p => p.key === 'lowvol')?.rules as any)?.[key]}
          fmt={(v) => String(v)}
        />
      </div>
    );
    return (
      <div className="flex-1 min-w-0">
        <div className={`px-4 py-2.5 border-b ${th.border} flex items-center justify-between ${isEtf ? 'bg-blue-500/5' : ''}`}>
          <div>
            <p className={`text-[10px] font-bold tracking-widest ${isEtf ? 'text-blue-400' : th.text}`}>{isEtf ? '🏦 ETF / INDEX' : '📈 STOCK'}</p>
            <p className={`text-[8px] ${th.textFaint} mt-0.5`}>{isEtf ? 'Auto-applied to ETFs & Indexes' : 'Auto-applied to individual stocks'}</p>
          </div>
          <button onClick={onReset} className="text-[8px] border border-yellow-700 text-yellow-600 px-2 py-0.5 rounded hover:bg-yellow-500/10 transition-colors">RESET</button>
        </div>
        <div className="px-4 py-2 border-b border-dashed border-slate-800">
          <p className="text-[8px] tracking-widest uppercase mb-1.5 opacity-40">Quick presets:</p>
          <div className="flex gap-1 flex-wrap">
            {RULE_PRESETS.map(p => (
              <button key={p.key} onClick={() => onApplyPreset(p)} title={p.desc}
                className={'px-2 py-1 rounded text-[8px] font-bold border transition-colors ' + (presetKey === p.key ? p.color : 'border-slate-700 text-slate-500 hover:border-slate-500')}>
                {p.label}
              </button>
            ))}
          </div>
        </div>
        <div className="px-4 py-3 space-y-3">
          <div>
            <p className={`text-[8px] ${th.textFaint} tracking-widest uppercase font-bold mb-2`}>① Volatility & Timing</p>
            <div className="grid grid-cols-2 gap-3">
              {ri('IVR_MIN','IVR Min %','Floor')}
              {ri('IVR_IC_MAX','IVR Max % (IC)','IC only')}
              {ri('DTE_MIN','DTE Min')}
              {ri('DTE_MAX','DTE Max')}
            </div>
          </div>
          <div>
            <p className={`text-[8px] ${th.textFaint} tracking-widest uppercase font-bold mb-2`}>② Delta</p>
            <div className="grid grid-cols-2 gap-3">
              {ri('SPREAD_DELTA_MIN','Spread δ Min')}
              {ri('SPREAD_DELTA_MAX','Spread δ Max')}
              {ri('IC_DELTA_MIN','IC δ Min')}
              {ri('IC_DELTA_MAX','IC δ Max')}
            </div>
          </div>
          <div>
            <p className={`text-[8px] ${th.textFaint} tracking-widest uppercase font-bold mb-2`}>③ Liquidity · Credit · Return</p>
            <div className="grid grid-cols-2 gap-3">
              {ri('OI_MIN','Min OI','Per leg')}
              {ri('BID_ASK_MAX','Max Bid-Ask','Per leg')}
              {ri('MAX_SPREAD_WIDTH','Max Width $','Optimizer cap')}
              {ri('CREDIT_RATIO_MIN','Min Credit Ratio','0.33=course')}
              {ri('ROC_MIN_SPREAD','Min ROC Spread')}
              {ri('ROC_MIN_IC','Min ROC IC')}
              {ri('POP_MIN','Min POP %')}
            </div>
          </div>
        </div>
      </div>
    );
  };

  const sl = (key: keyof RankConfig, label: string, hint: string, min: number, max: number, step = 1, fmt?: (v: number) => string) => (
    <Slider label={label} hint={hint} value={rankEdited[key] as number} min={min} max={max} step={step}
      fmt={fmt} onChange={v => setRankEdited(prev => ({ ...prev, [key]: v }))} th={th} />
  );

  const totalWeight = rankEdited.weightMomentum + rankEdited.weightIvr + rankEdited.weightRange + rankEdited.weightTechnical + rankEdited.weightLiquidity;


  return (
    <div className="fixed inset-0 bg-black/70 flex items-center justify-center z-50 p-4">
      <div className={`${th.sidebar} border ${th.border} rounded-xl shadow-2xl w-full max-w-6xl max-h-[92vh] overflow-auto`}>
        <div className={`flex items-center justify-between px-6 py-4 border-b ${th.border}`}>
          <div>
            <h2 className="text-sm font-bold tracking-widest text-red-500">SCREENING RULES</h2>
            <p className={`text-[9px] ${th.textFaint} mt-0.5`}>Stock and ETF/Index rules apply automatically per ticker. Ranking config drives the score in Rank mode. Dots on inputs show preset positions.</p>
          </div>
          <button onClick={onClose} className={`${th.textFaint} hover:${th.text} text-lg`}>✕</button>
        </div>
        <div className="flex divide-x divide-slate-800">
          <RuleCol edited={stockEdited} raw={stockRaw} handlers={stockHandlers} presetKey={stockPreset} onApplyPreset={applyPresetToStock} onReset={handleResetStock} isEtf={false} />
          <RuleCol edited={etfEdited} raw={etfRaw} handlers={etfHandlers} presetKey={etfPreset} onApplyPreset={applyPresetToEtf} onReset={handleResetEtf} isEtf={true} />

          {/* Ranking config column */}
          <div className="w-72 shrink-0">
            <div className={`px-4 py-2.5 border-b ${th.border} flex items-center justify-between bg-purple-500/5`}>
              <div>
                <p className="text-[10px] font-bold tracking-widest text-purple-400">⬡ RANKING</p>
                <p className={`text-[8px] ${th.textFaint} mt-0.5`}>Scoring weights and thresholds</p>
              </div>
              <button onClick={handleResetRank} className="text-[8px] border border-yellow-700 text-yellow-600 px-2 py-0.5 rounded hover:bg-yellow-500/10 transition-colors">RESET</button>
            </div>
            <div className="px-4 py-3 space-y-4">
              <div>
                <div className="flex items-center justify-between mb-2">
                  <p className={`text-[8px] ${th.textFaint} tracking-widest uppercase font-bold`}>Scoring Weights</p>
                  <span className={`text-[8px] font-bold ${totalWeight === 100 ? 'text-emerald-400' : 'text-yellow-400'}`}>{totalWeight}/100 pts</span>
                </div>
                <div className="space-y-3">
                  {sl('weightMomentum',  'Momentum',   '14d trend strength + direction', 0, 40)}
                  {sl('weightIvr',       'IV Quality', 'IVR, peaks ~65, penalty >80',    0, 35)}
                  {sl('weightRange',     '52W Range',  'Price position vs strategy',     0, 30)}
                  {sl('weightTechnical', 'Technical',  'MA alignment + slope',           0, 25)}
                  {sl('weightLiquidity', 'Liquidity',  'OI + credit ratio quality',      0, 20)}
                </div>
              </div>
              <div>
                <p className={`text-[8px] ${th.textFaint} tracking-widest uppercase font-bold mb-3`}>DTE Sweet Spot</p>
                <div className="space-y-3">
                  {sl('dteSweetSpot', 'Center DTE',  'Full score at this DTE',         14, 45)}
                  {sl('dteRange',     '± Range',     'Days either side for full score', 1, 14)}
                </div>
              </div>
              <div>
                <p className={`text-[8px] ${th.textFaint} tracking-widest uppercase font-bold mb-3`}>Traffic Light Thresholds</p>
                <div className="space-y-3">
                  {sl('thresholdGreen',  '🟢 Green floor',  'Strong — take the trade',       40, 100)}
                  {sl('thresholdYellow', '🟡 Yellow floor', 'Acceptable — proceed with care', 20, 80)}
                  {sl('thresholdOrange', '🟠 Orange floor', 'Marginal — paper trade only',    10, 60)}
                </div>
                <p className={`text-[8px] ${th.textFaint} mt-2 leading-relaxed`}>🔴 Red = below orange floor. Earnings always blocks regardless of score.</p>
              </div>
            </div>
          </div>
        </div>
        <div className={`flex gap-3 px-6 py-4 border-t ${th.border}`}>
          <p className={`text-[9px] ${th.textFaint} flex-1 self-center`}>Stocks and ETFs/Indexes auto-apply their own rules. Ranking scores apply in Rank mode only. Dots on inputs show where each preset sits.</p>
          <button onClick={onClose} className={`border ${th.border} ${th.textMuted} py-2 px-4 rounded-lg text-xs tracking-widest ac-hover-border`}>CANCEL</button>
          <button onClick={handleRun} className="ac-btn-solid text-white py-2 px-6 rounded-lg text-xs font-bold tracking-widest transition-colors">RUN</button>
        </div>
      </div>
    </div>
  );
}

// ── Yahoo Finance getTrend vNext ────────────────────────────────────────────
// Yahoo Finance doesn't recognize cash-settled index tickers in their raw
// TastyTrade form — SPX/SPXW need ^GSPC, NDX needs ^NDX, etc. Without this
// translation, /api/chart returns ~0 closes for these symbols, getTrend
// throws "no bars", and the caller's catch-and-skip logic silently drops
// the index from results entirely — same map app/engine/page.tsx already
// uses for its own SPX/NDX/RUT/VIX chart lookups, kept in sync here.


// ── Best Opportunity Finder ────────────────────────────────────────────────
interface BestSetup {
  strategy: string;
  grade: 'A+' | 'A' | 'B' | 'C';
  setup: SpreadCandidate;
  score: number;
  notes: string[];
  result: ScreenResult;
}

interface LevelResult {
  presetKey: string;
  presetLabel: string;
  presetColor: string;
  rulesUsed: RulesType;
  ruleDiffs: string[];
  ranked: BestSetup[];
  failures: { strategy: string; reasons: string[] }[];
}

function getRuleDiffs(base: RulesType, relaxed: Partial<RulesType>): string[] {
  const labels: Record<string, string> = {
    IVR_MIN: 'IVR floor', OI_MIN: 'Min OI', BID_ASK_MAX: 'Max bid-ask',
    CREDIT_RATIO_MIN: 'Credit ratio', ROC_MIN_SPREAD: 'ROC spread', ROC_MIN_IC: 'ROC IC',
  };
  return Object.entries(relaxed)
    .filter(([k, v]) => base[k as keyof RulesType] !== v)
    .map(([k, v]) => {
      const label = labels[k] || k;
      const from = base[k as keyof RulesType];
      return `${label}: ${from} → ${v}`;
    });
}

function BestOpportunityFinder({
  symbol, onClose, th, rules, preferredStrategy, cachedEntry, onTrade, originalDte,
}: {
  symbol: string; onClose: () => void; th: typeof THEMES[Theme];
  rules: RulesType; preferredStrategy?: 'BPS' | 'BCS' | 'IC';
  cachedEntry?: RawScanEntry;
  onTrade?: (result: ScreenResult) => void;
  originalDte?: number;
}) {
  const [loading, setLoading] = useState(false);
  const [levelResults, setLevelResults] = useState<LevelResult[]>([]);
  const [error, setError] = useState('');

  // TE-0007D corrective — this used to be a second, hand-maintained preset
  // array (presetKey/presetLabel/presetColor/rules) with values duplicated
  // from the canonical RULE_PRESETS above by hand. Confirmed via the
  // fetch/scan/view filter audit: both arrays held identical numeric rule
  // values today, but nothing enforced that -- editing RULE_PRESETS wouldn't
  // have touched this copy. Rule values are now derived from RULE_PRESETS,
  // so there is exactly one source of truth for the numbers. Color classes
  // are intentionally kept local and NOT consolidated: RULE_PRESETS uses
  // -600 shades with background fills (for its own settings-modal usage),
  // while this component's buttons have always used lighter -500 borders
  // with no background. Silently adopting RULE_PRESETS' colors here would
  // be an undiscussed visual change outside this cleanup's scope.
  const PRESET_COLORS_LOCAL: Record<string, string> = {
    strict: 'border-red-500 text-red-400',
    course: 'ac-btn',
    relaxed: 'border-emerald-500 text-emerald-400',
    lowvol: 'border-yellow-500 text-yellow-400',
    shortterm: 'border-orange-500 text-orange-400',
    intermediate: 'border-amber-500 text-amber-400',
  };
  const COURSE_RULES = RULE_PRESETS.find(p => p.key === 'course')!.rules;
  const levels = RULE_PRESETS.map(p => ({
    presetKey: p.key,
    presetLabel: p.label,
    presetColor: PRESET_COLORS_LOCAL[p.key] ?? p.color,
    rules: p.rules,
  }));

  const scoreCandidateLocal = (result: ScreenResult, strat: string): BestSetup | null => {
    if (!result.qualified || !result.bestCandidate) return null;
    const c = result.bestCandidate;
    const cfg = getSavedRankConfig();
    const scored = scoreCandidate(result, cfg);
    const score = scored?.score ?? 0;
    let grade: BestSetup['grade'] = 'C';
    if (score >= 70) grade = 'A+'; else if (score >= 55) grade = 'A'; else if (score >= 40) grade = 'B';
    const notes: string[] = [];
    if (c.dte < 35) notes.push(`DTE is ${c.dte} — shorter side, watch 21 DTE closely`);
    if (c.dte < 29) notes.push(`⚠ Short term setup — active daily management required, gamma risk elevated`);
    if (result.ivr && result.ivr > 60) notes.push(`IVR ${result.ivr.toFixed(0)}% elevated — verify no binary event`);
    if (result.ivr && result.ivr < 35) notes.push(`IVR ${result.ivr.toFixed(0)}% — low volatility environment, premium is thin, size down or wait`);
    else if (result.ivr && result.ivr < 50) notes.push(`IVR ${result.ivr.toFixed(0)}% — moderate volatility, grade reflects reduced premium opportunity`);
    if (c.creditRatio > 0.45) notes.push(`Excellent credit ratio at ${(c.creditRatio * 100).toFixed(0)}% of width`);
    if (notes.length === 0) notes.push('Clean setup — all rules pass');
    return { strategy: strat, grade, setup: c, score, notes, result };
  };

  const strategiesToRun: ('BPS' | 'BCS' | 'IC')[] = preferredStrategy
    ? [preferredStrategy]
    : ['BPS', 'BCS', 'IC'];

  const findBest = async () => {
    setLoading(true); setError(''); setLevelResults([]);
    try {
      const token = await getAccessToken();
      const [metricsArray, fetchedPrice] = await Promise.all([getMarketMetrics([symbol], token), getQuote(symbol, token)]);
      const metrics = metricsArray[0] || { symbol, ivRank: null, earningsExpectedDate: null };
      const price = fetchedPrice;
      const baseChainData = await getChain(symbol, token, {
        ...rules,
        DTE_MIN: RANK_SCAN_DTE_MIN,
        DTE_MAX: RANK_SCAN_DTE_MAX,
      });
      const results: LevelResult[] = [];
      for (const level of levels) {
        const mergedRules = { ...rules, ...level.rules };
        const ruleDiffs = getRuleDiffs({ ...DEFAULT_RULES, ...COURSE_RULES }, level.rules);
        const candidates: BestSetup[] = [];
        const failures: { strategy: string; reasons: string[] }[] = [];
        for (const strat of strategiesToRun) {
          const checklistResults = runChecklistAllExpirations(
            symbol,
            strat,
            metrics,
            baseChainData,
            price,
            mergedRules,
            undefined,
            level.presetLabel,
            getSavedEtfRules(),
            level.presetLabel,
            level.presetKey === 'strict'
          );

          const rankedResults = checklistResults
            .filter(r => r.bestCandidate)
            .map(r => ({
              result: r,
              scored: scoreCandidate(r, getSavedRankConfig())
            }))
            .sort((a, b) => (b.scored?.score ?? 0) - (a.scored?.score ?? 0));

          if (rankedResults.length > 0) {
            const bestResult = rankedResults[0].result;
            const setup = scoreCandidateLocal(bestResult, strat);
            if (setup) {
              candidates.push(setup);
              continue;
            }
          }

          const diagnostic = runChecklist(symbol, strat, metrics, baseChainData, price, mergedRules);
          failures.push({
            strategy: strat,
            reasons: diagnostic.failReasons.length > 0 ? diagnostic.failReasons : ['No qualifying strikes found']
          });
        }
        results.push({ presetKey: level.presetKey, presetLabel: level.presetLabel, presetColor: level.presetColor, rulesUsed: mergedRules, ruleDiffs, ranked: candidates.sort((a, b) => b.score - a.score), failures });
      }

      // Prefer similar expirations to the original card (±8 DTE)
      let finalResults = results;
      if (originalDte != null) {
        finalResults = results
          .map(level => {
            const similar = level.ranked.filter(setup => Math.abs(setup.setup.dte - originalDte) <= 8);
            return {
              ...level,
              ranked: similar.length > 0 ? similar : level.ranked.slice(0, 1),
            };
          })
          .filter(level => level.ranked.length > 0);
      }

      setLevelResults(finalResults);
    } catch (e: any) {
      setError(e.message || 'Failed to analyze chain');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    findBest();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const gradeColor = (g: string) => g === 'A+' ? 'text-emerald-400' : g === 'A' ? 'text-emerald-500' : g === 'B' ? 'text-yellow-400' : 'text-orange-400';

  return (
    <div className="fixed inset-0 bg-black flex items-center justify-center z-[60] p-4">
      <div className={`${th.sidebar} border ${th.border} rounded-2xl w-full max-w-2xl max-h-[92vh] flex flex-col overflow-hidden`}>
        <div className="px-6 pt-6 pb-4 shrink-0">
          <div className="flex justify-between items-start mb-4">
            <div>
              <h2 className={`text-lg font-bold ${th.text}`}>Find Better — {symbol}</h2>
              <p className={`text-[9px] ${th.textFaint} mt-0.5`}>
                Similar DTE to original card. Tests rule levels with live data.
              </p>
            </div>
            <button onClick={onClose} className="text-2xl text-slate-400 hover:text-white ml-4">✕</button>
          </div>

          <button onClick={findBest} disabled={loading}
            className="w-full py-3.5 bg-emerald-600 hover:bg-emerald-500 disabled:bg-slate-700 rounded-xl font-bold text-sm tracking-widest transition-colors">
            {loading ? 'ANALYZING LIVE DATA...' : '↺ RE-ANALYZE (LIVE)'}
          </button>

          {error && <div className="p-4 bg-red-500/10 border border-red-500 rounded-xl text-red-400 text-sm mt-3">{error}</div>}
        </div>

        <div className="overflow-y-auto flex-1 px-6 pb-6">
          <div className="space-y-4">
            {levelResults.map(level => (
              <div key={level.presetKey} className={`border ${th.border} rounded-xl overflow-hidden`}>
                <div className={`flex items-center justify-between px-4 py-2.5 border-b ${th.border} ${th.card}`}>
                  <div className="flex items-center gap-2">
                    <span className={`text-[10px] font-bold tracking-widest px-2 py-0.5 border rounded ${level.presetColor}`}>{level.presetLabel.toUpperCase()}</span>
                    {level.ruleDiffs.length === 0 ? (
                      <span className={`text-[9px] ${th.textFaint}`}>Course baseline — no changes</span>
                    ) : level.presetKey === 'strict' ? (
                      <span className="text-[9px] text-red-400">Tighter: {level.ruleDiffs.join(' · ')}</span>
                    ) : level.presetKey === 'shortterm' ? (
                      <span className="text-[9px] text-orange-400">7–14 DTE · very active daily management</span>
                    ) : level.presetKey === 'intermediate' ? (
                      <span className="text-[9px] text-amber-400">15–29 DTE · active management</span>
                    ) : (
                      <span className="text-[9px] text-yellow-400">Relaxed vs Course: {level.ruleDiffs.join(' · ')}</span>
                    )}
                  </div>
                  {level.ranked.length > 0
                    ? <span className={`text-[10px] ${th.textFaint}`}>{level.ranked.length} setup{level.ranked.length !== 1 ? 's' : ''} found</span>
                    : <span className="text-[10px] text-slate-500">No setup found</span>}
                </div>

                {level.ranked.length > 0 ? (
                  <div className="divide-y divide-[inherit]" style={{ borderColor: 'inherit' }}>
                    {level.ranked.map((setup, idx) => (
                      <div key={setup.strategy} className={`p-4 ${idx === 0 ? '' : 'opacity-80'}`}>
                        <div className="flex items-center justify-between mb-3">
                          <div className="flex items-center gap-2">
                            <span className={`text-[10px] font-bold w-5 h-5 rounded-full flex items-center justify-center border ${idx === 0 ? 'border-emerald-500 text-emerald-400' : idx === 1 ? 'border-slate-500 text-slate-400' : 'border-slate-700 text-slate-500'}`}>{idx + 1}</span>
                            <span className={`text-xs font-bold px-2 py-0.5 border rounded ${setup.strategy === 'BPS' ? 'text-emerald-400 border-emerald-700' : setup.strategy === 'BCS' ? 'text-red-400 border-red-700' : 'text-blue-400 ac-border-faint'}`}>{setup.strategy}</span>
                            {preferredStrategy && setup.strategy !== preferredStrategy && (
                              <span className="text-[9px] px-2 py-0.5 rounded border border-yellow-600/60 bg-yellow-500/10 text-yellow-400 font-bold">⚠ contradicts {preferredStrategy} box</span>
                            )}
                            <span className={`text-xs font-bold ${gradeColor(setup.grade)}`}>Grade {setup.grade}</span>
                            <span className={`text-[9px] ${th.textFaint}`}>score {Math.round(setup.score)}/100</span>
                          </div>
                         <button
                            onClick={() => {
                              // Try the real handler first
                              if (typeof onTrade === 'function' && setup.result) {
                                onTrade(setup.result);
                                onClose();
                                return;
                              }
                          
                              // Fallback: manually trigger the global trade flow if possible
                              // This helps when onTrade wasn't passed properly from Targeted mode
                              if (setup.result && setup.result.bestCandidate) {
                                // Try to find the global setTradeResult if it exists on window (dev helper)
                                const globalSetTrade = (window as any).__setTradeResult;
                                if (typeof globalSetTrade === 'function') {
                                  globalSetTrade(setup.result);
                                  onClose();
                                  return;
                                }
                              }
                          
                              // Last resort: show details
                              const strikesStr = setup.strategy === 'IC' && setup.setup.shortCallStrike != null
                                ? `Puts: ${setup.setup.shortStrike}/${setup.setup.longStrike} · Calls: ${setup.setup.shortCallStrike}/${setup.setup.longCallStrike}`
                                : `${setup.setup.shortStrike}/${setup.setup.longStrike}`;
                              
                              alert(`${setup.strategy} ${symbol} [${level.presetLabel} rules]\nExp: ${setup.setup.expiration} (${setup.setup.dte}d)\nStrikes: ${strikesStr}\nCredit: $${(setup.setup.totalCredit ?? setup.setup.credit).toFixed(2)}`);
                            }}
                            className="text-[9px] px-2 py-1 border border-emerald-600 text-emerald-400 rounded hover:bg-emerald-600/10 transition-colors font-medium tracking-wider"
                          >
                            TRADE →
                          </button>
                        </div>
                        <div className="grid grid-cols-4 gap-3 mb-2">
                          <div><p className={`text-[9px] ${th.textFaint} uppercase tracking-wider`}>Expiry</p><p className={`text-xs font-bold ${th.text}`}>{setup.setup.expiration} <span className="text-slate-500">({setup.setup.dte}d)</span></p></div>
                          <div>
                            <p className={`text-[9px] ${th.textFaint} uppercase tracking-wider`}>Strikes</p>
                            {setup.strategy === 'IC' && setup.setup.shortCallStrike != null ? (
                              <p className={`text-xs font-bold ${th.text}`}>{setup.setup.shortStrike}/{setup.setup.longStrike} · {setup.setup.shortCallStrike}/{setup.setup.longCallStrike}</p>
                            ) : (
                              <p className={`text-xs font-bold ${th.text}`}>{setup.setup.shortStrike}/{setup.setup.longStrike}</p>
                            )}
                          </div>
                          <div><p className={`text-[9px] ${th.textFaint} uppercase tracking-wider`}>Credit</p><p className="text-xs font-bold text-emerald-400">${(setup.setup.totalCredit ?? setup.setup.credit).toFixed(2)}</p></div>
                          <div><p className={`text-[9px] ${th.textFaint} uppercase tracking-wider`}>ROC / POP</p><p className={`text-xs font-bold ${th.text}`}>{setup.setup.roc.toFixed(0)}% / {setup.setup.pop?.toFixed(0) ?? '—'}%</p></div>
                        </div>
                        <div className="grid grid-cols-3 gap-3 mb-2">
                          <div><p className={`text-[9px] ${th.textFaint} uppercase tracking-wider`}>50% Target</p><p className="text-xs font-bold text-emerald-400">${((setup.setup.totalCredit ?? setup.setup.credit) * 0.5).toFixed(2)}</p></div>
                          <div><p className={`text-[9px] ${th.textFaint} uppercase tracking-wider`}>Credit Ratio</p><p className={`text-xs font-bold ${th.text}`}>{(setup.setup.creditRatio * 100).toFixed(0)}% of width</p></div>
                          <div><p className={`text-[9px] ${th.textFaint} uppercase tracking-wider`}>OI Short/Long</p>
                            {setup.strategy === 'IC' && setup.setup.shortCallStrike != null ? (
                              <p className={`text-xs font-bold ${th.text}`}>Put: {setup.setup.shortOI}/{setup.setup.longOI} · Call: {setup.setup.shortOI}/{setup.setup.longOI}</p>
                            ) : (
                              <p className={`text-xs font-bold ${th.text}`}>{setup.setup.shortOI} / {setup.setup.longOI}</p>
                            )}
                          </div>
                        </div>
                        <p className={`text-[9px] ${th.textFaint}`}>{setup.notes[0]}</p>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="px-4 py-3 space-y-1.5">
                    {level.failures.map(f => (
                      <div key={f.strategy} className="flex items-start gap-2">
                        <span className={`text-[9px] px-1.5 py-0.5 border rounded font-bold shrink-0 ${f.strategy === 'BPS' ? 'text-emerald-400 border-emerald-800' : f.strategy === 'BCS' ? 'text-red-400 border-red-800' : 'text-blue-400 border-blue-800'}`}>{f.strategy}</span>
                        <p className={`text-[9px] ${th.textFaint}`}>{f.reasons.join(' · ')}</p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

// ── Raw Scan Cache ─────────────────────────────────────────────────────────

// ── Targeted Scan Runner ──────────────────────────────────────────────────
function getTargetedSymbolConcurrency(): number {
  const configured = Number(process.env.NEXT_PUBLIC_TARGETED_SYMBOL_CONCURRENCY);
  if (!Number.isFinite(configured)) return 2;
  return Math.max(1, Math.min(3, Math.floor(configured)));
}

async function runTargetedScan(
  symbols: string[],
  dteMin: number, dteMax: number, popMin: number, otmMin: number, ivrMin: number, minimumCreditRatio: number,
  scanPreset: string, creditRatioOverride: boolean, scanWidth: SpreadWidthRange,
  rules: RulesType, etfRules: RulesType, rankConfig: RankConfig,
  setLoading: (v: boolean) => void, setStatus: (v: string) => void, setError: (v: string) => void,
  setTargetedResults: (v: TargetedScanEntry[]) => void,
  setTargetedResultsCachedAt: (v: number | null) => void,
  cancelRef: React.MutableRefObject<boolean>,
  // SCREENER-RESULTS-0001 — this function lives outside the Home() component
  // and so cannot close over its `activeSession` state/ref directly; the
  // two session-lifecycle entry points it needs are passed in instead. The
  // pure transition functions themselves (recordSymbolEvaluated, etc.) are
  // plain module-level imports and are called directly below, same as any
  // other caller in this file.
  beginSession: (scope: ScreenerScanScope, scopeExclusionReasonCode?: (symbol: string) => ScreenerReasonCode, targetedSnapshot?: TargetedScanLaunchSnapshot) => ScreenerScanSession,
  commitSession: (session: ScreenerScanSession, onCommit?: () => void) => boolean,
  // SCREENER-RESULTS-0001 corrective — same staleness guard used by every
  // in-component scan function (isScanCurrent): a superseded Targeted scan's
  // catch/finally must not clobber a newer scan's shared loading/status/
  // error UI. Passed in for the same closure reason as beginSession/
  // commitSession above.
  isCurrent: (session: ScreenerScanSession | null) => boolean,
  // EXCLUDE-HELD-0001 -- same closure reason as beginSession/commitSession
  // above: this function cannot read component state directly.
  excludeHeldPositions?: boolean,
): Promise<void> {
  // PMCC excluded — different philosophy, not a spread strategy.
  // `primary` is a fallback label only — actual strategy exploration below
  // tries BPS/BCS/IC per ticker regardless, and live trend (fetched per
  // symbol) takes precedence over this label wherever it's available.
  const strategyMap: { symbol: string; primary: 'BPS' | 'BCS' | 'IC' }[] =
    Array.from(new Set(symbols)).map(symbol => ({ symbol, primary: 'IC' as const }));
  const allSymbols = Array.from(new Set(strategyMap.map(e => e.symbol)));

  console.log('[TARGETED-DEBUG] runTargetedScan invoked', { at: Date.now(), symbolCount: allSymbols.length });
  if (allSymbols.length === 0) { setError('No active tickers in watchlist.'); return; }
  setError(''); setLoading(true); setTargetedResults([]); setTargetedResultsCachedAt(null);
  idbDel(IDB_TARGETED_RESULTS_KEY);
  try { localStorage.removeItem(LS_TARGETED_RESULTS_CACHE_AT); } catch {}
  cancelRef.current = false;

  startScreenerJob({
    kind: 'targeted', label: 'Targeted screener scan', total: strategyMap.length,
    status: 'Starting targeted scan...', resultsHref: '/screener?mode=targeted',
  });
  // Bridges progress into the app-level job store (survives navigating off
  // this page — see RankedScanTaskMirror for the same pattern on Rank mode)
  // in addition to the local status text this page already renders.
  const pushStatus = (label: string) => { setStatus(label); updateScreenerJob({ status: label, phase: 'running' }); };

  // SCREENER-RESULTS-0001 — 'spreads' session, targeted mode. No capacity-
  // style eligibility gate, so eligibleSymbols === the universe. Targeted's
  // OWN existing rendering (`entries`/`setTargetedResults`, unchanged below)
  // remains the source of the rich per-candidate cards this mode has always
  // shown; the session is a PARALLEL authoritative accounting record — see
  // the ticket's explicit instruction that Targeted keeps its established
  // filters/ordering unchanged.
  // EXCLUDE-HELD-0001 -- same pre-fetch exclusion as runScreen/runCspScan.
  const heldSymbolsForTargeted = excludeHeldPositions
    ? new Set((await loadPortfolioTickers()).current)
    : null;
  const eligibleForTargeted = heldSymbolsForTargeted
    ? symbols.filter(s => !heldSymbolsForTargeted!.has(s))
    : symbols;
  let session = beginSession(
    { universeSymbols: symbols, eligibleSymbols: eligibleForTargeted },
    heldSymbolsForTargeted
      ? (symbol: string) => (heldSymbolsForTargeted!.has(symbol) ? 'EXCLUDED_HELD_POSITION' : 'EXCLUDED_BY_SCAN_SCOPE')
      : undefined,
    { minimumCreditRatio, preset: scanPreset, creditRatioOverride },
  );
  const loopSymbols = session.plannedScanSymbols;
  let wasCancelled = false;
  const scanStartedAt = Date.now();
  console.info('[scan-timing] targeted-scan-start', JSON.stringify({
    sessionId: session.sessionId,
    symbolCount: loopSymbols.length,
    minimumCreditRatio, scanPreset, creditRatioOverride,
    startedAt: new Date(scanStartedAt).toISOString(),
  }));

  try {
    const token = await getAccessToken();
    pushStatus('Fetching market metrics...');
    const metricsStartedAt = Date.now();
    const metricsArray = await getMarketMetrics(loopSymbols, token);
    const metricsMs = Date.now() - metricsStartedAt;
    const metricsMap = Object.fromEntries(metricsArray.map((m: any) => [m.symbol, m]));

    const entries: TargetedScanEntry[] = [];
    const candidateKeys = new Set<string>();
    const addEntry = (entry: TargetedScanEntry) => {
      const c = entry.candidate;
      const key = `${entry.symbol}:${entry.strategy}:${entry.expiration}:${c.shortStrike}:${c.longStrike}:${c.shortCallStrike ?? ''}:${c.longCallStrike ?? ''}`;
      if (!candidateKeys.has(key)) { candidateKeys.add(key); entries.push(entry); }
    };
    type TargetedFetch = {
      isEtf: boolean; appliedRules: RulesType; price: number | null;
      chainData: Awaited<ReturnType<typeof getChain>>; trendResult?: TrendResult;
      classifyMs: number; quoteMs: number; chainMs: number; trendMs: number;
    };
    const fetchedBySymbol = new Map<string, TargetedFetch>();
    const fetchSymbols = loopSymbols.filter(symbol => ivrMin <= 0 || (metricsMap[symbol]?.ivRank ?? -1) >= ivrMin);
    const targetedSymbolConcurrency = getTargetedSymbolConcurrency();
    let nextFetchIndex = 0;
    let completedFetches = 0;
    const fetchWorker = async () => {
      while (!cancelRef.current) {
        const fetchIndex = nextFetchIndex++;
        if (fetchIndex >= fetchSymbols.length) return;
        const symbol = fetchSymbols[fetchIndex];
        const classifyStartedAt = Date.now();
        try {
          const classification = await classifyUnderlying(symbol, token);
          const classifyMs = Date.now() - classifyStartedAt;
          const isEtf = classification === 'index' || classification === 'etf';
          const appliedRules: RulesType = { ...(isEtf ? etfRules : rules), DTE_MIN: dteMin, DTE_MAX: dteMax };
          const quoteStartedAt = Date.now();
          const price = await getQuote(symbol, token);
          const quoteMs = Date.now() - quoteStartedAt;
          const chainStartedAt = Date.now();
          const chainData = await getChain(symbol, token, appliedRules, { min: dteMin, max: dteMax }, { underlyingPrice: price, otmMinPct: otmMin });
          const chainMs = Date.now() - chainStartedAt;
          const trendStartedAt = Date.now();
          let trendResult: TrendResult | undefined;
          try { trendResult = await getTrend(symbol, isEtf); } catch {}
          const trendMs = Date.now() - trendStartedAt;
          fetchedBySymbol.set(symbol, { isEtf, appliedRules, price, chainData, trendResult, classifyMs, quoteMs, chainMs, trendMs });
        } catch (error) {
          console.warn(`Targeted scan error for ${symbol}: ${error instanceof Error ? error.message : String(error)}`);
        } finally {
          completedFetches += 1;
          pushStatus(`Fetching ${symbol} (${completedFetches}/${fetchSymbols.length})...`);
          updateScreenerJob({ progressCurrent: completedFetches });
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(targetedSymbolConcurrency, fetchSymbols.length) }, fetchWorker));

    for (let i = 0; i < loopSymbols.length; i++) {
      if (cancelRef.current) {
        console.log('[TARGETED-DEBUG] cancellation detected', { at: Date.now(), symbolIndex: i, totalSymbols: loopSymbols.length, entriesSoFar: entries.length });
        pushStatus(`Stopped — ${entries.length} results loaded`);
        wasCancelled = true;
        break;
      }
      const symbol = loopSymbols[i];
      const symbolStartedAt = Date.now();
      const primary: 'BPS' | 'BCS' | 'IC' = 'IC';
      updateScreenerJob({ progressCurrent: i + 1 });
      // IVR-0001: metricsMap is already fully fetched for every symbol
      // before this loop starts (getMarketMetrics above) -- checked here,
      // before classifyUnderlying/getChain/getQuote/getTrend all run for
      // this symbol, so a symbol that fails the floor costs nothing beyond
      // the metrics fetch already paid for every symbol regardless.
      // Progress still advances (above) so the bar doesn't stall on
      // filtered-out symbols.
      if (ivrMin > 0 && (metricsMap[symbol]?.ivRank ?? -1) < ivrMin) {
        // An IVR-floor skip is still a completed evaluation outcome. Without
        // recording it, completeSession correctly rejects the run because a
        // selected symbol would have no canonical outcome at all.
        session = recordSymbolEvaluated(session, symbol, [], { reasonCode: 'NO_QUALIFYING_CANDIDATE' });
        console.info('[scan-timing] targeted-symbol', JSON.stringify({
          sessionId: session.sessionId, symbol, index: i + 1, total: loopSymbols.length,
          totalMs: Date.now() - symbolStartedAt, skipped: 'ivr-floor', ivr: metricsMap[symbol]?.ivRank ?? null,
        }));
        continue;
      }
      pushStatus(`Scanning ${symbol} (${i + 1}/${loopSymbols.length})...`);
      updateScreenerJob({ progressCurrent: i + 1 });
      const entriesBeforeThisSymbol = entries.length;
      let symbolThrew = false;
      let classifyMs: number | null = null;
      let chainMs: number | null = null;
      let quoteMs: number | null = null;
      let trendMs: number | null = null;
      let evaluationMs: number | null = null;
      let validExpirationCount = 0;
      try {
        const fetched = fetchedBySymbol.get(symbol);
        if (!fetched) throw new Error('Market data was not fetched before this scan was cancelled or failed.');
        const { isEtf, appliedRules, price, chainData, trendResult } = fetched;
        ({ classifyMs, quoteMs, chainMs, trendMs } = fetched);
        const metrics = metricsMap[symbol] || { symbol, ivRank: null, earningsExpectedDate: null };

        const evaluationStartedAt = Date.now();
        const validExps = chainData.expirations.filter(exp => {
          const dte = daysUntil(exp);
          return dte >= dteMin && dte <= dteMax;
        });
        validExpirationCount = validExps.length;

        for (const exp of validExps) {
          const dte = daysUntil(exp);
          const singleExpChain = { ...chainData, expirations: [exp] };
          const chainItems = chainData.chains[exp] ?? [];
          // Use trend to determine recommended strategy — not the ticker box
          // Fall back to box strategy if trend is NO_TRADE or unavailable
          const trendStrategy: 'BPS' | 'BCS' | 'IC' =
            trendResult?.strategy === 'BPS' || trendResult?.strategy === 'BCS' || trendResult?.strategy === 'IC'
              ? trendResult.strategy : primary;

          const strategies: ('BPS' | 'BCS' | 'IC')[] = ['BPS', 'BCS', 'IC'];

          for (const strat of strategies) {
            try {
              const optType = strat === 'BPS' ? 'P' : 'C';
              const legs = chainItems.filter((o: any) =>
                o.expirationDate === exp && o.optionType === (strat === 'IC' ? undefined : optType)
              );

              // For IC use the single unfiltered best — ICs are composite
              if (strat === 'IC') {
                for (const requestedWidth of scanWidths(scanWidth)) {
                const candidate = minimumCreditRatio > 0
                  ? findBestTargetedICWithCreditRatioFloor(chainItems, exp, price, minimumCreditRatio, requestedWidth)
                  : findBestICUnfiltered(chainItems, exp, price, requestedWidth);
                if (!candidate || (candidate.pop ?? 0) < popMin) continue;
                if (candidate.dte < dteMin || candidate.dte > dteMax) continue;
                // OTM floor — IC gates on the tighter (worse) side of put/call,
                // matching calcTargetedEntryOtmPct's display formula.
                if (price != null && price > 0 && candidate.shortCallStrike != null) {
                  const putOtmPct = ((price - candidate.shortStrike) / price) * 100;
                  const callOtmPct = ((candidate.shortCallStrike - price) / price) * 100;
                  if (Math.min(putOtmPct, callOtmPct) < otmMin) continue;
                }
                const result = runChecklist(symbol, strat, metrics, singleExpChain, price, appliedRules, trendResult, undefined, isEtf ? etfRules : undefined, undefined, true);
                const displayResult: ScreenResult = {
                  ...result,
                  bestCandidate: candidate,  // TARGETED-IC-OTM-FILTER-0001: always our specific strike, never runChecklist's pick -- same fix the BPS/BCS site below already has (see its comment). This was the one remaining occurrence: IC's fallback to result.bestCandidate could silently substitute a DIFFERENT strike than the one already checked against the OTM filter above, so the card could display one candidate's OTM% while the filter (calcTargetedEntryOtmPct, reading entry.candidate) checked a different one -- exactly Dean's reported symptom (a 22.1%-OTM card disappearing at a >=4% filter).
                  qualified: result.checks.roc.status === 'pass' && result.checks.oi.status !== 'fail',
                  failReasons: result.failReasons.filter(r => !r.includes('qualifying strikes') && !r.includes('No 30-45 DTE')),
                };
                const scored = scoreCandidate(displayResult, rankConfig);
                const cachedEntry: RawScanEntry = { symbol, strategy: strat, metrics, chainData, price, trendResult, rules: appliedRules, etfRules };
                addEntry({
                  symbol, primaryStrategy: trendStrategy, expiration: exp, dte, strategy: strat,
                  candidate, screenResult: displayResult, pop: candidate.pop ?? 0,
                  score: scored?.score ?? 0, ivr: metrics.ivRank ?? null, price, isEtf, trendResult, cachedEntry,
                  allStrategies: [], scanMinimumCreditRatio: minimumCreditRatio, scanPreset, creditRatioOverride,
                });
                }
                continue;
              }

              // For BPS/BCS: one entry per unique short strike that meets POP floor
              const putCallLegs = chainItems.filter((o: any) => o.expirationDate === exp && o.optionType === optType);

              // Collect all unique qualifying short strikes
              const seenStrikes = new Set<number>();

              for (const shortLeg of putCallLegs) {
                const delta = shortLeg.delta; if (delta == null) continue;
                const absDelta = Math.abs(delta);
                if (absDelta < 0.05 || absDelta > 0.60) continue;
                // POP is calculated after credit/width are known.
                if (seenStrikes.has(shortLeg.strikePrice)) continue;
                seenStrikes.add(shortLeg.strikePrice);

                // OTM floor — depends only on short strike + spot, not spread width,
                // so gate here once per short strike rather than per-width below.
                if (price != null && price > 0) {
                  const otmPct = strat === 'BPS'
                    ? ((price - shortLeg.strikePrice) / price) * 100
                    : ((shortLeg.strikePrice - price) / price) * 100;
                  if (otmPct < otmMin) continue;
                }

                // Evaluate each requested width for this short strike.
                for (const requestedWidth of scanWidths(scanWidth)) {
                let bestCandidate: SpreadCandidate | null = null;
                let bestCreditRatio = -1;
                for (const width of [requestedWidth]) {
                  const longStrike = strat === 'BPS' ? shortLeg.strikePrice - width : shortLeg.strikePrice + width;
                  const longLeg = putCallLegs.find((o: any) => Math.abs(o.strikePrice - longStrike) < 0.01);
                  if (!longLeg) continue;
                  // TARGETED-CREDIT-FIX-0001: this inline block duplicates
                  // exploreAllCandidatesForRank (lib/scans/rank-scoring.ts) and
                  // trySpreadAtWidth (lib/scans/spread-finder.ts), both already
                  // fixed to blend toward the conservative natural-side credit
                  // instead of pure mid-price math -- this copy was missed. Same
                  // fix applied here: mid-only credit was systematically
                  // overstating what the market would actually pay, producing
                  // suggested entry prices well above the real natural-side
                  // reference and orders that don't fill.
                  // A positive scan floor requires real, two-sided quotes;
                  // without it, retain Targeted's established behavior.
                  const creditQuote = calculateTargetedConservativeCredit(shortLeg, longLeg, width, minimumCreditRatio > 0);
                  if (!creditQuote) continue;
                  const { midCredit, naturalCredit, credit, creditRatio } = creditQuote;
                  // This belongs before POP and before best-candidate choice:
                  // a rejected width must not prevent another width passing.
                  if (minimumCreditRatio > 0 && (!Number.isFinite(creditRatio) || creditRatio < minimumCreditRatio)) continue;
                  const maxLoss = width - credit;
                  const roc = maxLoss > 0 ? (credit / maxLoss) * 100 : 0;
                  
                  const ivForPop =
                    normalizeIv(metrics.expirationIvxMap?.[exp]) ??
                    normalizeIv(metrics.ivx) ??
                    normalizeIv(metrics.ivx30) ??
                    normalizeIv(shortLeg.iv);
                  
                  const modelPop = calcSpreadPop(
                    strat,
                    price,
                    shortLeg.strikePrice,
                    credit,
                    daysUntil(exp),
                    ivForPop
                  );
                  
                  if (modelPop == null) continue;
                  
                  const pop = modelPop;
                  if (pop < popMin) continue;
                  
                  if (creditRatio > bestCreditRatio) {
                    bestCreditRatio = creditRatio;
                    bestCandidate = {
                    strategy: strat,
                    expiration: exp,
                    dte: daysUntil(exp),
                    shortStrike: shortLeg.strikePrice,
                    longStrike,
                    shortDelta: absDelta,
                    shortOI: shortLeg.openInterest ?? 0,
                    longOI: longLeg.openInterest ?? 0,
                    credit,
                    midCredit: Number(midCredit.toFixed(2)),
                    naturalCredit: Number(naturalCredit.toFixed(2)),
                    spreadFriction: Number((midCredit - naturalCredit).toFixed(2)),
                    spreadWidth: width,
                    creditRatio,
                    roc,
                    pop,
                    optimized: false,
                    shortOccSymbol: shortLeg.occSymbol,
                    longOccSymbol: longLeg.occSymbol,
                    shortIv: normalizeIv(shortLeg.iv),
                    expirationIvx: normalizeIv(metrics.expirationIvxMap?.[exp]) ?? null,
                    expectedMove: computeExpectedMove(price, normalizeIv(metrics.expirationIvxMap?.[exp]) ?? null, dte),
                    // ADVISORY-QUOTE-EVIDENCE-0001: bid/ask already computed
                    // above for the credit blend (naturalCredit) -- carried
                    // through here too so the order modal's "Quote evidence"
                    // field can actually show it instead of always reading
                    // Unavailable for every BPS/BCS trade.
                    shortBid: shortLeg.bid, shortAsk: shortLeg.ask,
                    longBid: longLeg.bid, longAsk: longLeg.ask,
                  };
                  }
                }
                if (!bestCandidate) continue;
                // Hard guard — never push entries outside user's DTE range
                if (bestCandidate.dte < dteMin || bestCandidate.dte > dteMax) continue;

                // Build display result with this specific candidate
                const syntheticChain = {
                  ...chainData,
                  expirations: [exp],
                  chains: { [exp]: chainItems },
                };
                const result = runChecklist(symbol, strat, metrics, syntheticChain, price, appliedRules, trendResult, undefined, isEtf ? etfRules : undefined, undefined, true);
                const displayResult: ScreenResult = {
                  ...result,
                  bestCandidate: bestCandidate,  // always our specific strike, never runChecklist's pick
                  qualified: result.checks.roc.status === 'pass' && result.checks.oi.status !== 'fail',
                  failReasons: result.failReasons.filter(r => !r.includes('qualifying strikes') && !r.includes('No 30-45 DTE')),
                  checks: {
                    ...result.checks,
                    credit: { status: 'pass', value: `$${bestCandidate.credit.toFixed(2)}`, reason: `${(bestCandidate.creditRatio * 100).toFixed(0)}% of width` },
                    delta: { status: 'pass', value: bestCandidate.shortDelta.toFixed(2), reason: 'Short leg delta' },
                    pop: { status: 'pass', value: `${(bestCandidate.pop ?? 0).toFixed(0)}%`, reason: `≥ ${popMin}% gate` },
                    roc: {
                      status: bestCandidate.roc >= appliedRules.ROC_MIN_SPREAD ? 'pass' : 'fail',
                      value: `${bestCandidate.roc.toFixed(0)}%`,
                      reason: `Min ${appliedRules.ROC_MIN_SPREAD}%`,
                    },                    
                    oi: assessOiLiquidity({ shortOI: bestCandidate.shortOI, longOI: bestCandidate.longOI, oiMin: appliedRules.OI_MIN }),
                  },
                };
                const scored = scoreCandidate(displayResult, rankConfig);
                const cachedEntry: RawScanEntry = { symbol, strategy: strat, metrics, chainData, price, trendResult, rules: appliedRules, etfRules };

                addEntry({
                  symbol, primaryStrategy: trendStrategy, expiration: exp, dte, strategy: strat,
                  candidate: bestCandidate, screenResult: displayResult,
                  pop: bestCandidate.pop ?? 0, score: scored?.score ?? 0,
                  ivr: metrics.ivRank ?? null, price, isEtf, trendResult, cachedEntry,
                  allStrategies: [], scanMinimumCreditRatio: minimumCreditRatio, scanPreset, creditRatioOverride,
                });
                }
              }
            } catch {}
          }
        }
        evaluationMs = Date.now() - evaluationStartedAt;
      } catch (e: any) {
        console.warn(`Targeted scan error for ${symbol}: ${e.message}`);
        symbolThrew = true;
      }

      // SCREENER-RESULTS-0001 — exactly one canonical outcome per symbol,
      // aggregating however many (expiration × strategy) entries this
      // symbol's nested loop produced. A throw partway through does NOT
      // discard candidates already found for this symbol — real, valid
      // candidates are recorded as a real evaluation, never mislabeled as a
      // failure just because a LATER expiration/strategy combination for
      // the same symbol errored.
      const symbolEntries = entries.slice(entriesBeforeThisSymbol);
      if (symbolEntries.length > 0) {
        session = recordSymbolEvaluated(session, symbol, symbolEntries.map(en => en.screenResult));
      } else if (symbolThrew) {
        session = recordSymbolFailed(session, symbol, 'MARKET_DATA_REQUEST_FAILED');
      } else {
        session = recordSymbolEvaluated(session, symbol, [], { reasonCode: 'NO_QUALIFYING_CANDIDATE' });
      }
      console.info('[scan-timing] targeted-symbol', JSON.stringify({
        sessionId: session.sessionId, symbol, index: i + 1, total: loopSymbols.length,
        totalMs: Date.now() - symbolStartedAt, classifyMs, chainMs, quoteMs, trendMs, evaluationMs,
        validExpirationCount, candidateCount: symbolEntries.length,
        outcome: symbolThrew ? 'failed' : symbolEntries.length > 0 ? 'candidates' : 'no-candidate',
      }));
    }

    entries.sort((a, b) => b.score - a.score);
    session = wasCancelled ? stopSession(session, 'CANCELLED') : completeSession(session);
    const finalSession = session;
    console.info('[scan-timing] targeted-scan-complete', JSON.stringify({
      sessionId: finalSession.sessionId, totalMs: Date.now() - scanStartedAt,
      marketMetricsMs: metricsMs, plannedSymbols: loopSymbols.length, resultCount: entries.length, wasCancelled,
      minimumCreditRatio, scanPreset, creditRatioOverride,
    }));
    console.log('[TARGETED-DEBUG] about to commit', { at: Date.now(), wasCancelled, finalEntryCount: entries.length, sessionId: finalSession.sessionId, sessionStatus: finalSession.status });
    const committed = commitSession(finalSession, () => {
      console.log('[TARGETED-DEBUG] commit callback fired -- setTargetedResults is running now', { at: Date.now(), entryCount: entries.length });
      setTargetedResults(entries);
      const cacheTs = Date.now();
      setTargetedResultsCachedAt(cacheTs);
      console.log('[TARGETED-DEBUG] setTargetedResults + cache write done', { at: Date.now() });
      // SCREENER-RESULTS-0001 final corrective — tagged with the owning
      // session's sessionId, same rationale as rawScanCache above: on
      // restore, a valid canonical Targeted session must not be paired with
      // a DIFFERENT Targeted run's rich TargetedScanEntry[] cards just
      // because both happen to be sitting in IndexedDB.
      idbSet(IDB_TARGETED_RESULTS_KEY, { sessionId: finalSession.sessionId, entries });
      try { localStorage.setItem(LS_TARGETED_RESULTS_CACHE_AT, String(cacheTs)); } catch {}
      persistScanSession(finalSession);
      completeScreenerJob({
        resultCount: entries.length,
        status: `${entries.length} targeted result${entries.length === 1 ? '' : 's'} ready`,
        resultsHref: '/screener?mode=targeted',
      });
    });
    void committed;
  } catch (e: any) {
    console.info('[scan-timing] targeted-scan-failed', JSON.stringify({
      sessionId: session.sessionId, totalMs: Date.now() - scanStartedAt, message: e?.message ?? String(e),
    }));
    // SCREENER-RESULTS-0001 corrective — same staleness guard as the other
    // scan functions: a superseded Targeted scan's catch must not clobber
    // a newer scan's loading/status/error/job state.
    if (isCurrent(session)) {
      setError(e.message);
      failScreenerJob(e.message);
    }
    if (session.status === 'running') {
      try {
        const reasonCode: ScreenerReasonCode = /token/i.test(e?.message ?? '') ? 'ACCESS_TOKEN_UNAVAILABLE' : 'MARKET_DATA_REQUEST_FAILED';
        commitSession(errorSession(session, reasonCode));
      } catch { /* session already terminal */ }
    }
  } finally {
    if (isCurrent(session)) {
      setStatus(''); setLoading(false);
    }
  }
}

function calcTargetedEntryOtmPct(entry: TargetedScanEntry): number | null {
  const c = entry.candidate;
  const price = entry.price;

  if (!c || price == null || price <= 0) return null;

  if (c.strategy === 'BPS') {
    return ((price - c.shortStrike) / price) * 100;
  }

  if (c.strategy === 'BCS') {
    return ((c.shortStrike - price) / price) * 100;
  }

  if (c.strategy === 'IC') {
    const putOtm = ((price - c.shortStrike) / price) * 100;
    const callStrike = c.shortCallStrike ?? null;

    if (callStrike == null) return putOtm;

    const callOtm = ((callStrike - price) / price) * 100;
    return Math.min(putOtm, callOtm);
  }

  return null;
}

// TE-0007H — extracted from PmccResultCard's own inline computation so
// the per-ticker summary group (below) and each individual card are
// mathematically guaranteed to agree, never a separately-maintained
// copy that could quietly drift. Same real reasoning as when this
// formula was first built: uses THIS pair's own shortLeg.dte as the
// cycle length (self-consistent with what's shown on the card), never
// a separate assumed constant.
function pmccAnnualizedRoi(result: ScreenResult): number | null {
  const pair = result.pmccPair;
  const metrics = pair?.metrics;
  return metrics && pair && pair.shortLeg.dte > 0
    ? metrics.shortCreditToNetDebitPct * (365 / pair.shortLeg.dte)
    : null;
}

// PMCC-COMPARE-HELD-0001 — extracted from PmccResultCard's own inline
// computation, same reasoning as pmccAnnualizedRoi above: the comparison
// row and the full card must never disagree on breakeven or on whether
// it sits above the short strike.
function pmccBreakeven(result: ScreenResult): number | null {
  const pair = result.pmccPair;
  const metrics = pair?.metrics;
  return pair && metrics ? pair.longLeg.strike + metrics.netDebitPerShare : null;
}

// Ian's sanity check: a qualified pair should never have its breakeven
// above the short strike -- that would mean max profit is already
// structurally unreachable. Real validation, not just a display value.
function pmccBreakevenAboveShortStrike(result: ScreenResult): boolean {
  const pair = result.pmccPair;
  const breakeven = pmccBreakeven(result);
  return breakeven != null && pair != null && breakeven > pair.shortLeg.strike;
}

// PMCC-CARD-SCORE-HEADER-0001 -- same extraction reasoning as
// pmccAnnualizedRoi above: the sort metric, every group header's score
// badge, and the best-in-scan callout must all read the exact same
// number, never three separately-maintained computations that could
// quietly drift. earningsDeductionEnabled defaults true, matching
// PmccResultCard's own default before any per-card manual override.
function pmccResultScore(result: ScreenResult): number | null {
  const pair = result.pmccPair;
  const metrics = pair?.metrics;
  if (!pair || !metrics) return null;
  return computePmccScore({
    annualizedRoiPct: pmccAnnualizedRoi(result),
    longLegSpreadPct: pair.longLeg.quote.spreadPct,
    longLegOpenInterest: pair.longLeg.openInterest,
    shortLegSpreadPct: pair.shortLeg.quote.spreadPct,
    shortLegOpenInterest: pair.shortLeg.openInterest,
    earningsDate: result.earningsDate ?? null,
    shortLegExpiration: pair.shortLeg.expiration,
    earningsDeductionEnabled: true,
  }).total;
}

function pmccBestFitScore(result: ScreenResult, profile: PmccBestFitProfile): number | null {
  const pair = result.pmccPair;
  if (!pair || result.price == null) return null;
  return computePmccBestFit(profile, {
    shortDelta: pair.shortLeg.delta, shortDte: pair.shortLeg.dte,
    shortStrike: pair.shortLeg.strike, underlyingPrice: result.price,
    shortCredit: pair.shortLeg.executablePrice,
    shortSpreadPct: pair.shortLeg.quote.spreadPct, shortOpenInterest: pair.shortLeg.openInterest,
  });
}

// EARNINGS-DATEBASIS-0001: earnings-sign helpers on the New York calendar basis.
// An unparseable date is neither past nor upcoming (same as the old NaN comparisons).
function earningsIsPastNy(earningsDate: string): boolean { return (daysUntilNy(earningsDate) ?? 0) < 0; }
function earningsIsUpcomingNy(earningsDate: string): boolean { return (daysUntilNy(earningsDate) ?? -1) >= 0; }

function pmccEarningsBlocksBestFit(result: ScreenResult): boolean {
  const expiration = result.pmccPair?.shortLeg.expiration;
  if (!result.earningsDate || !expiration) return false;
  return earningsOnOrBeforeExpiration(result.earningsDate, expiration) === true;
}

function pmccBestFitReason(profile: PmccBestFitProfile): string {
  if (profile === 'income') return 'Execution quality (spread and open interest) leads credit per day.';
  if (profile === 'upside') return 'Lower short delta and more out-of-the-money cushion lead the fit.';
  return 'Short delta near 0.30, out-of-the-money cushion, DTE, credit, and execution are balanced.';
}

// SCREENER-OI-0001 — maps a real SpreadCandidate/ScreenResult strategy
// string onto the canonical OiStrategy union. Every strategy the Screener
// actually produces candidates for today (CSP/CC/BPS/BCS/IC/PMCC) maps
// 1:1 by identical string value. Returns null for anything else (defensive
// -- e.g. a future/unknown strategy string) rather than guessing.
function toOiStrategy(strategy: string): 'CSP' | 'CC' | 'BPS' | 'BCS' | 'IC' | 'PMCC' | null {
  if (strategy === 'CSP' || strategy === 'CC' || strategy === 'BPS' || strategy === 'BCS' || strategy === 'IC' || strategy === 'PMCC') {
    return strategy;
  }
  return null;
}

// SCREENER-SORT-0001 -- the two-level sort row ("Sort <primary buttons> then
// <secondary select>"), extracted unchanged from OiAndSortControls so Targeted
// can render the same sort without the minimum-OI floor. OiAndSortControls
// renders this component, so Ranked, Filtered, CC, PMCC, and CSP are unchanged.
function SortRow({
  th, sort, setSort, accent, sortFields = SORT_FIELDS, sortLabels,
}: {
  th: typeof THEMES[Theme];
  sort: SortSpec;
  setSort: (s: SortSpec) => void;
  accent: 'purple' | 'teal' | 'amber';
  sortFields?: readonly SortField[];
  sortLabels?: Partial<Record<SortField, string>>;
}) {
  const activeCls = accent === 'purple' ? 'border-purple-500 text-purple-300 bg-purple-500/15'
    : accent === 'teal' ? 'border-teal-500 text-teal-300 bg-teal-500/15'
    : 'border-amber-500 text-amber-300 bg-amber-500/15';
  const hoverCls = accent === 'purple' ? 'hover:border-purple-500/50'
    : accent === 'teal' ? 'hover:border-teal-500/50'
    : 'hover:border-amber-500/50';
  return (
    <div className="flex items-center gap-1.5 flex-wrap">
      <span className={`text-[9px] ${th.textFaint} shrink-0`}>Sort</span>
      {sortFields.map(f => (
        <button key={f} onClick={() => setSort(setPrimarySortField(sort, f))}
          className={`text-[9px] px-2 py-0.5 rounded border transition-colors font-bold ${
            sort.primary === f ? activeCls : `${th.border} ${th.textFaint} ${hoverCls}`
          }`}>
            {sortLabels?.[f] ?? SORT_FIELD_LABELS[f]}
        </button>
      ))}
      <span className={`text-[9px] ${th.textFaint} shrink-0 ml-1`}>then</span>
      <select
        aria-label="Secondary sort field"
        value={sort.secondary}
        onChange={e => setSort(setSecondarySortField(sort, e.target.value as SecondarySortField))}
        className={`text-[9px] ${th.input} border ${th.inputBorder} rounded px-1.5 py-0.5 ${th.text} focus:outline-none`}
      >
        <option value="none">None</option>
        {sortFields.filter(f => f !== sort.primary).map(f => (
          <option key={f} value={f}>{sortLabels?.[f] ?? SORT_FIELD_LABELS[f]}</option>
        ))}
      </select>
    </div>
  );
}

// SCREENER-OI-0001 — one shared, reusable "Minimum relevant-leg OI" +
// two-level sort control block, used identically by Filtered, Ranked, and
// Targeted results panels so the OI/sort UI (and its dedup rule) lives in
// exactly one place, per the ticket's "do not duplicate OI interpretation or
// comparator logic inside React components" requirement. Accent color is the
// only thing that varies per mode, matching each panel's existing palette
// (purple=Ranked, teal=Targeted, amber=Filtered).
function OiAndSortControls({
  th, minOi, setMinOi, sort, setSort, accent, sortFields = SORT_FIELDS, oiLabel = MIN_OI_LABEL, oiHelper, sortLabels,
  minCreditRatio, setMinCreditRatio, creditRatioLabel = MIN_CREDIT_RATIO_LABEL, creditRatioHelper, part = 'all',
}: {
  th: typeof THEMES[Theme];
  minOi: number;
  setMinOi: (n: number) => void;
  sort: SortSpec;
  setSort: (s: SortSpec) => void;
  accent: 'purple' | 'teal' | 'amber';
  sortFields?: readonly SortField[];
  oiLabel?: string;
  oiHelper?: string;
  sortLabels?: Partial<Record<SortField, string>>;
  // PMCC-CREDIT-FILTER-0001 -- optional: only call sites that pass both
  // minCreditRatio and setMinCreditRatio render the credit-floor row.
  minCreditRatio?: number;
  setMinCreditRatio?: (n: number) => void;
  creditRatioLabel?: string;
  creditRatioHelper?: string;
  // CSP-FILTER-LAYOUT-0001 -- 'oi' / 'sort' render only that half with no
  // wrapper box, so a compact parent can place each on its own filter line.
  part?: 'all' | 'oi' | 'sort';
}) {
  const [customOi, setCustomOi] = useState<string>('');
  const [customCreditRatio, setCustomCreditRatio] = useState<string>('');
  const isPreset = OI_PRESETS.some(p => p.value === minOi);
  const isCreditRatioPreset = minCreditRatio != null && CREDIT_RATIO_PRESETS.some(p => p.value === minCreditRatio);
  const activeCls = accent === 'purple' ? 'border-purple-500 text-purple-300 bg-purple-500/15'
    : accent === 'teal' ? 'border-teal-500 text-teal-300 bg-teal-500/15'
    : 'border-amber-500 text-amber-300 bg-amber-500/15';
  const hoverCls = accent === 'purple' ? 'hover:border-purple-500/50'
    : accent === 'teal' ? 'hover:border-teal-500/50'
    : 'hover:border-amber-500/50';

  const sortRow = <SortRow th={th} sort={sort} setSort={setSort} accent={accent} sortFields={sortFields} sortLabels={sortLabels} />;
  if (part === 'sort') return sortRow;

  return (
    <div className={part === 'oi' ? 'contents' : 'flex flex-col gap-1.5'}>
      <div className="flex items-center gap-1.5 flex-wrap">
        <span title={oiHelper ?? MIN_OI_HELPER_TEXT} className={`text-[9px] ${th.textFaint} shrink-0`}>{oiLabel}</span>
        {OI_PRESETS.map(p => (
          <button key={p.label} onClick={() => { setMinOi(p.value); setCustomOi(''); }}
            className={`text-[9px] px-2 py-0.5 rounded border transition-colors font-bold ${
              isPreset && minOi === p.value ? activeCls : `${th.border} ${th.textFaint} ${hoverCls}`
            }`}>
            {p.label}
          </button>
        ))}
        <input
          type="number"
          min={0}
          placeholder="Custom"
          value={customOi}
          onChange={e => {
            setCustomOi(e.target.value);
            const n = parseInt(e.target.value, 10);
            if (Number.isFinite(n) && n >= 0) setMinOi(n);
          }}
          aria-label="Custom minimum relevant-leg OI"
          className={`w-16 ${th.input} border ${!isPreset ? activeCls.split(' ')[0] : th.inputBorder} rounded px-1.5 py-0.5 text-[9px] ${th.text} text-center focus:outline-none`}
        />
      </div>
      {minCreditRatio != null && setMinCreditRatio && (
        <div className="flex items-center gap-1.5 flex-wrap">
          <span title={creditRatioHelper ?? MIN_CREDIT_RATIO_HELPER_TEXT} className={`text-[9px] ${th.textFaint} shrink-0`}>{creditRatioLabel}</span>
          {CREDIT_RATIO_PRESETS.map(p => (
            <button key={p.label} onClick={() => { setMinCreditRatio(p.value); setCustomCreditRatio(''); }}
              className={`text-[9px] px-2 py-0.5 rounded border transition-colors font-bold ${
                isCreditRatioPreset && minCreditRatio === p.value ? activeCls : `${th.border} ${th.textFaint} ${hoverCls}`
              }`}>
              {p.label}
            </button>
          ))}
          <input
            type="number"
            min={0}
            max={100}
            placeholder="Custom %"
            value={customCreditRatio}
            onChange={e => {
              setCustomCreditRatio(e.target.value);
              const n = parseFloat(e.target.value);
              if (Number.isFinite(n) && n >= 0) setMinCreditRatio(n / 100);
            }}
            aria-label="Custom minimum credit ratio percent"
            className={`w-16 ${th.input} border ${!isCreditRatioPreset ? activeCls.split(' ')[0] : th.inputBorder} rounded px-1.5 py-0.5 text-[9px] ${th.text} text-center focus:outline-none`}
          />
        </div>
      )}
      {part !== 'oi' && sortRow}
    </div>
  );
}

// ── Targeted Scan Results Panel ────────────────────────────────────────────
// SCREENER-OI-0001 corrective pass: Targeted mode does NOT get the canonical
// minimum-OI floor -- it keeps its own established, strategy-specific
// eligibility and Leg OI control. SCREENER-SORT-0001 (2026-09-23) gives it the
// canonical two-level sort (SortRow + sortItems), because Filter mode, where the
// two-level sort was reachable for Spreads, was removed. Nothing in this panel
// references the Ranked/Filtered OI floor state.
// SCREENER-SORT-0001 -- sortable metrics for a Targeted entry, built through the
// same shared builder Ranked uses. Score and POP are the entry-level values the
// previous single-field sort used; OTM % is the entry's own calculation.
function getTargetedSortMetrics(e: TargetedScanEntry): SortableMetrics {
  return buildSpreadSortMetrics({
    score: e.score,
    pop: e.pop,
    otmPct: calcTargetedEntryOtmPct(e),
    strategy: toOiStrategy(e.strategy),
    candidate: e.candidate,
  });
}

function TargetedScanResultsPanel({
  entries, sort, setSort, popMin, scanMinimumCreditRatio, th, rankConfig, rules, etfRules, existingPositions, onTrade,
}: {
  entries: TargetedScanEntry[];
  sort: SortSpec;
  setSort: (s: SortSpec) => void;
  popMin: number;
  scanMinimumCreditRatio: number;
  th: typeof THEMES[Theme];
  rankConfig: RankConfig;
  rules: RulesType;
  etfRules: RulesType;
  existingPositions: ExistingPosition[];
  onTrade?: (result: ScreenResult) => void;
}) {
  // ── State — all arrays, no Sets, no useMemo ─────────────────────────────
  const [hiddenSymbols, setHiddenSymbols]       = useState<string[]>([]);
  const [showTopN, setShowTopN]                 = useState<number>(50);
  const [activePopMin, setActivePopMin]         = useState<number>(popMin);
  // SCORE-FILTER-0001 -- Dean's request while troubleshooting the strategy-
  // filter/badge-instability issue: Any/70/80/90, same post-scan pattern
  // as every other floor in this panel. Filters on e.score, already
  // present on every TargetedScanEntry.
  const [activeScoreMin, setActiveScoreMin]     = useState<number>(0);
  const [activeOtmMin, setActiveOtmMin]         = useState<number>(0);
  const scanCreditRatioFloorPct = Math.max(0, scanMinimumCreditRatio * 100);
  const [activeCreditRatioMin, setActiveCreditRatioMin] = useState<number>(scanCreditRatioFloorPct);
  // TARGETED-DTE-FILTER-0001 -- same post-scan narrowing pattern as
  // POP/OTM/Credit Ratio/IVR above. Any/21/30/45, matching Dean's
  // request and the existing DTE bucket boundaries already used to
  // group results below (Closing Zone / Short Entry / Target Zone).
  const [activeDteMin, setActiveDteMin]         = useState<number>(0);
  // IVR-0001: same post-scan narrowing pattern as POP/OTM/Credit Ratio
  // above -- TargetedScanEntry already carries `ivr` (unlike the other
  // three, this floor was missing entirely, not just under-exposed).
  const [activeIvrMin, setActiveIvrMin]         = useState<number>(0);
  // TARGETED-OI-0001 -- Any/100/250/500, matching every other OI control
  // in this app (Put OI, Call OI, Leg OI). Post-filter: entries already
  // carry a real SpreadCandidate (e.candidate) with real leg OI once the
  // scan has run, same shape extractOiLegsFromSpreadCandidate already
  // reads for every other panel.
  const [activeOiMin, setActiveOiMin]           = useState<number>(0);
  const [activeWidth, setActiveWidth]           = useState<number | null>(null);
  const [activeStrategies, setActiveStrategies] = useState<string[]>(['BPS', 'BCS', 'IC']);
  const [activeTrendOnly, setActiveTrendOnly]   = useState<boolean>(false);
  const [activeSort, setActiveSort]             = useState<SortSpec>(sort);
  // Track scan identity so we reset filters only on genuinely new scan
  const scanIdRef = useRef(0);
  const lastLenRef = useRef(0);
  if (entries.length !== lastLenRef.current) {
    lastLenRef.current = entries.length;
    scanIdRef.current += 1;
  }
  const [resetKey, setResetKey] = useState(0);
  useEffect(() => {
    setActivePopMin(popMin);
    setActiveScoreMin(0);
    setActiveOtmMin(0);
    setActiveDteMin(0);
    setActiveCreditRatioMin(scanCreditRatioFloorPct);
    setActiveIvrMin(0);
    setActiveOiMin(0);
    setActiveWidth(null);
    setHiddenSymbols([]);
    setActiveStrategies(['BPS', 'BCS', 'IC']);
    setActiveTrendOnly(false);
    setActiveSort(sort);
    setResetKey(k => k + 1);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scanIdRef.current, scanCreditRatioFloorPct]);

  if (entries.length === 0) return null;

  // ── Handlers ────────────────────────────────────────────────────────────
  const toggleSymbol = (sym: string) =>
    setHiddenSymbols(prev => prev.includes(sym) ? prev.filter(s => s !== sym) : [...prev, sym]);
  const toggleStrategy = (s: string) =>
    setActiveStrategies(prev => prev.includes(s) ? (prev.length === 1 ? prev : prev.filter(x => x !== s)) : [...prev, s]);
  const changeSort = (next: SortSpec) => { setActiveSort(next); setSort(next); };

  // ── Inline filter + sort — runs every render, no caching ───────────────
  const allSymbols = Array.from(new Set(entries.map(e => e.symbol))).sort();

  let pool = entries.slice(); // shallow copy
  // 1. ticker filter
  if (hiddenSymbols.length > 0) pool = pool.filter(e => !hiddenSymbols.includes(e.symbol));
  // 2. POP floor
  pool = pool.filter(e => e.pop >= activePopMin);
  // 2a. Score floor
  if (activeScoreMin > 0) pool = pool.filter(e => e.score >= activeScoreMin);
  // 2b. OTM floor
  if (activeOtmMin > 0) pool = pool.filter(e => {
    const otm = calcTargetedEntryOtmPct(e);
    return otm != null && otm >= activeOtmMin;
  });
  // 2b2. DTE floor
  if (activeDteMin > 0) pool = pool.filter(e => e.dte >= activeDteMin);
  // 2c. credit ratio floor
  const effectiveCreditRatioMin = Math.max(scanCreditRatioFloorPct, activeCreditRatioMin);
  if (effectiveCreditRatioMin > 0) pool = pool.filter(e => {
    const putRatio = e.candidate.creditRatio;
    if (!Number.isFinite(putRatio) || Number(putRatio) * 100 < effectiveCreditRatioMin) return false;
    // IC's public creditRatio is historically put-side only. A tightened
    // post-scan floor must preserve the same both-wings contract as launch.
    if (e.strategy !== 'IC') return true;
    const callCredit = e.candidate.callCredit;
    const callWidth = e.candidate.callWidth;
    const callRatio = typeof callCredit === 'number' && typeof callWidth === 'number' && callWidth > 0
      ? callCredit / callWidth : NaN;
    return Number.isFinite(callRatio) && callRatio * 100 >= effectiveCreditRatioMin;
  });
  // 2d. IVR floor
  if (activeIvrMin > 0) pool = pool.filter(e => (e.ivr ?? -1) >= activeIvrMin);
  // 2e. OI floor
  if (activeOiMin > 0) pool = pool.filter(e =>
    evaluateOiEligibility(extractOiLegsFromSpreadCandidate(e.strategy, e.candidate), activeOiMin).eligible,
  );
  if (activeWidth != null) pool = pool.filter(e => matchesDisplayedWidth(e.candidate, activeWidth));
  // 3. strategy filter
  pool = pool.filter(e => activeStrategies.includes(e.strategy));
  // 4. trend only
  if (activeTrendOnly) pool = pool.filter(e => e.strategy === e.primaryStrategy);
  // 5. sort -- SCREENER-SORT-0001: the canonical two-level sort (primary, then
  // secondary), the same sortItems Ranked uses. Score-then-None reproduces the
  // previous single-field Score order exactly (descending, stable).
  pool = sortItems(pool, activeSort, getTargetedSortMetrics);

  const totalVisible  = pool.length;
  const display       = pool.slice(0, showTopN);
  const globalRankMap = new Map(display.map((e, i) => [`${e.symbol}-${e.strategy}-${e.expiration}-${e.candidate.shortStrike}-${e.candidate.longStrike}-${e.candidate.shortCallStrike ?? ''}-${e.candidate.longCallStrike ?? ''}`, i + 1]));

  const dteBuckets = [
    { label: '< 21 · Closing Zone', min: 0,  max: 20  },
    { label: '21–29 · Short Entry', min: 21, max: 29  },
    { label: '30–45 · Target Zone', min: 30, max: 45  },
    { label: '46–60 · Extended',    min: 46, max: 60  },
    { label: '> 60 · Far Out',      min: 61, max: 999 },
  ];

  return (
    <div className="flex flex-col" style={{ minHeight: 0 }}>

      {/* ── Sticky filter header ─────────────────────────────────────────── */}
      <div className={`sticky top-0 z-20 pb-3 pt-1 space-y-2 ${th.bg} border-b ${th.border}`}>

        {/* Scan title — deliberately larger/bolder than the controls below it, so the
            active scan mode is unmistakable even at a glance (small inline badges were
            too easy to miss — see the RANKED/TARGETED mixup this was built to fix). */}
        <div className="flex items-center gap-2 flex-wrap"><p className="text-sm font-bold tracking-wide text-teal-400">⊕ TARGETED SCAN</p>
          {scanCreditRatioFloorPct > 0 && <span className="text-[9px] px-2 py-0.5 rounded border border-teal-500/50 text-teal-300">Scan minimum credit/risk: {scanCreditRatioFloorPct}%</span>}
          <p className="text-[9px] text-teal-400 tracking-widest font-medium shrink-0">
            {display.length} of {totalVisible} SHOWN
          </p>
          <div className="flex items-center gap-1.5">
            <span className={`text-[9px] ${th.textFaint}`}>Show</span>
            {[25, 50, 100, 999].map(n => (
              <button key={n} onClick={() => setShowTopN(n)}
                className={`text-[9px] px-2 py-0.5 rounded border transition-colors font-bold ${
                  showTopN === n
                    ? 'border-teal-500 text-teal-300 bg-teal-500/15'
                    : `${th.border} ${th.textFaint} hover:border-teal-500/50`
                }`}>
                {n === 999 ? 'All' : n}
              </button>
            ))}
          </div>
          <label className={`text-[10px] ${th.textFaint}`}>Show width <select aria-label="Show Targeted spread width" value={activeWidth ?? 'all'} onChange={e => setActiveWidth(e.target.value === 'all' ? null : Number(e.target.value))} className={`ml-1 rounded border ${th.border} ${th.input} p-1`}><option value="all">All scanned</option>{SPREAD_WIDTH_CHOICES.map(width => <option key={width} value={width}>${width} only</option>)}</select></label>
        </div>

        {/* FILTER-LAYOUT-0001 (Ian): same shape on every result screen, three lines max.
            Line 1 = which contract and can I trade it (POP, Score, OTM, Cr Ratio, Leg OI);
            line 2 = tenor, volatility, structure, then ordering (DTE, IVR, Strategy, Trend, Sort);
            line 3 = Tickers. Count, Show N and Show width sit with the scan title. */}
        <div className="flex items-center gap-3 flex-wrap">
          <div className="flex items-center gap-1.5">
            <span className={`text-[9px] ${th.textFaint} shrink-0`}>POP ≥</span>
            {[65, 70, 75, 80, 85].map(v => (
              <button key={v} onClick={() => setActivePopMin(v)}
                className={`text-[9px] px-2 py-0.5 rounded border transition-colors font-bold ${
                  activePopMin === v
                    ? 'border-teal-500 text-teal-300 bg-teal-500/15'
                    : `${th.border} ${th.textFaint} hover:border-teal-500/50`
                }`}>
                {v}%
              </button>
            ))}
          </div>
          <div className={`w-px h-4 ${th.border} border-l`} />
          <div className="flex items-center gap-1.5">
            <span className={`text-[9px] ${th.textFaint} shrink-0`}>Score ≥</span>
            {[0, 70, 80, 90].map(v => (
              <button key={v} onClick={() => setActiveScoreMin(v)}
                className={`text-[9px] px-2 py-0.5 rounded border transition-colors font-bold ${
                  activeScoreMin === v
                    ? 'border-teal-500 text-teal-300 bg-teal-500/15'
                    : `${th.border} ${th.textFaint} hover:border-teal-500/50`
                }`}>
                {v === 0 ? 'Any' : v}
              </button>
            ))}
          </div>
          <div className={`w-px h-4 ${th.border} border-l`} />
          <div className="flex items-center gap-1.5">
            <span className={`text-[9px] ${th.textFaint} shrink-0`}>OTM ≥</span>
            {[0, 4, 8, 12, 16].map(v => (
              <button key={v} onClick={() => setActiveOtmMin(v)}
                className={`text-[9px] px-2 py-0.5 rounded border transition-colors font-bold ${
                  activeOtmMin === v
                    ? 'border-teal-500 text-teal-300 bg-teal-500/15'
                    : `${th.border} ${th.textFaint} hover:border-teal-500/50`
                }`}>
                {v === 0 ? 'Any' : `${v}%`}
              </button>
            ))}
          </div>
          <div className={`w-px h-4 ${th.border} border-l`} />
          <div className="flex items-center gap-1.5">
            <span className={`text-[9px] ${th.textFaint} shrink-0`}>Cr Ratio ≥</span>
            {scanCreditRatioFloorPct > 0 && <span className="text-[9px] px-2 py-0.5 rounded border border-teal-500/50 text-teal-300 font-bold">{scanCreditRatioFloorPct}% scan floor</span>}
            {[0, 15, 20, 25, 33, 35].filter(v => scanCreditRatioFloorPct > 0 ? v > scanCreditRatioFloorPct : true).map(v => (
              <button key={v} onClick={() => setActiveCreditRatioMin(Math.max(scanCreditRatioFloorPct, v))}
                className={`text-[9px] px-2 py-0.5 rounded border transition-colors font-bold ${
                  effectiveCreditRatioMin === Math.max(scanCreditRatioFloorPct, v)
                    ? 'border-teal-500 text-teal-300 bg-teal-500/15'
                    : `${th.border} ${th.textFaint} hover:border-teal-500/50`
                }`}>
                {v === 0 ? 'Any' : `${v}%`}
              </button>
            ))}
            {scanCreditRatioFloorPct > 0 && <span className={`text-[8px] ${th.textFaint}`}>Rescan required to include lower-credit candidates.</span>}
          </div>
          <div className={`w-px h-4 ${th.border} border-l`} />
          <div className="flex items-center gap-1.5">
            <span className={`text-[9px] ${th.textFaint} shrink-0`}>Leg OI ≥</span>
            {[0, 100, 250, 500].map(v => (
              <button key={v} onClick={() => setActiveOiMin(v)}
                className={`text-[9px] px-2 py-0.5 rounded border transition-colors font-bold ${
                  activeOiMin === v
                    ? 'border-teal-500 text-teal-300 bg-teal-500/15'
                    : `${th.border} ${th.textFaint} hover:border-teal-500/50`
                }`}>
                {v === 0 ? 'Any' : v}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-3 flex-wrap">
          <div className="flex items-center gap-1.5">
            <span className={`text-[9px] ${th.textFaint} shrink-0`}>DTE ≥</span>
            {[0, 21, 30, 45].map(v => (
              <button key={v} onClick={() => setActiveDteMin(v)}
                className={`text-[9px] px-2 py-0.5 rounded border transition-colors font-bold ${
                  activeDteMin === v
                    ? 'border-teal-500 text-teal-300 bg-teal-500/15'
                    : `${th.border} ${th.textFaint} hover:border-teal-500/50`
                }`}>
                {v === 0 ? 'Any' : v}
              </button>
            ))}
          </div>
          <div className={`w-px h-4 ${th.border} border-l`} />
          <div className="flex items-center gap-1.5">
            <span className={`text-[9px] ${th.textFaint} shrink-0`}>IVR ≥</span>
            {[0, 20, 30, 40, 50].map(v => (
              <button key={v} onClick={() => setActiveIvrMin(v)}
                className={`text-[9px] px-2 py-0.5 rounded border transition-colors font-bold ${
                  activeIvrMin === v
                    ? 'border-teal-500 text-teal-300 bg-teal-500/15'
                    : `${th.border} ${th.textFaint} hover:border-teal-500/50`
                }`}>
                {v === 0 ? 'Any' : `${v}%`}
              </button>
            ))}
          </div>
          <div className={`w-px h-4 ${th.border} border-l`} />
          <div className="flex items-center gap-1.5">
            <span className={`text-[9px] ${th.textFaint} shrink-0`}>Strategy</span>
            {(['BPS', 'BCS', 'IC'] as const).map(s => {
              const on = activeStrategies.includes(s);
              const c  = s === 'BPS' ? 'border-emerald-600 text-emerald-400 bg-emerald-500/10'
                       : s === 'BCS' ? 'border-red-600 text-red-400 bg-red-500/10'
                       :               'border-blue-600 text-blue-400 bg-blue-500/10';
              return (
                <button key={s} onClick={() => toggleStrategy(s)}
                  className={`text-[9px] px-2 py-0.5 rounded border transition-colors font-bold ${
                    on ? c : `${th.border} ${th.textFaint} opacity-40`
                  }`}>
                  {s}
                </button>
              );
            })}
          </div>
          <div className={`w-px h-4 ${th.border} border-l`} />
          <button onClick={() => setActiveTrendOnly(v => !v)}
            className={`text-[9px] px-2.5 py-0.5 rounded border transition-colors font-bold ${
              activeTrendOnly
                ? 'border-emerald-500 text-emerald-400 bg-emerald-500/10'
                : `${th.border} ${th.textFaint} hover:border-emerald-500/50`
            }`}>
            ↑✓ Trend aligned only
          </button>
          <div className={`w-px h-4 ${th.border} border-l`} />
          <SortRow th={th} sort={activeSort} setSort={changeSort} accent="teal" sortFields={SPREAD_SORT_FIELDS} sortLabels={{ pop: 'POP %' }} />
        </div>

        {/* Line 3: Ticker toggles */}
        {allSymbols.length > 1 && (
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className={`text-[9px] ${th.textFaint} shrink-0`}>Tickers</span>
            {allSymbols.map(sym => {
              const hidden = hiddenSymbols.includes(sym);
              return (
                <button key={sym} onClick={() => toggleSymbol(sym)}
                  className={`text-[9px] px-2 py-0.5 rounded border transition-colors font-bold ${
                    hidden
                      ? `${th.border} ${th.textFaint} line-through opacity-40`
                      : 'border-teal-600 text-teal-300 bg-teal-500/10'
                  }`}>
                  {sym} <span className="opacity-60">({entries.filter(e => e.symbol === sym).length})</span>
                </button>
              );
            })}
            <button onClick={() => setHiddenSymbols(allSymbols)}
                            className={`text-[9px] px-2 py-0.5 rounded border ${th.border} ${th.textFaint} hover:border-teal-500/50`}>
                            Hide all
                          </button>
            <button onClick={() => setHiddenSymbols([])}
                            className={`text-[9px] px-2 py-0.5 rounded border ${th.border} ${th.textFaint} hover:border-teal-500/50`}>
                            Reset ticker filter
                          </button>
          </div>
        )}
      </div>

      {/* ── Scrollable results ───────────────────────────────────────────── */}
      <div className="space-y-4 pt-3" key={`results-${resetKey}`}>
        {dteBuckets.map(bucket => {
          const bucketEntries = display.filter(e => e.dte >= bucket.min && e.dte <= bucket.max);
          if (bucketEntries.length === 0) return null;
          return (
            <div key={bucket.label}>
              <div className="flex items-center gap-2 mb-2">
                <span className={`text-[9px] px-2 py-0.5 rounded border font-bold ${dteBadgeColor(Math.round((bucket.min + Math.min(bucket.max, 60)) / 2))}`}>
                  {bucket.label}
                </span>
                <span className={`text-[9px] ${th.textFaint}`}>{bucketEntries.length} setups</span>
              </div>
              <div className="space-y-2">
                {bucketEntries.map(entry => {
                  const rk = globalRankMap.get(`${entry.symbol}-${entry.strategy}-${entry.expiration}-${entry.candidate.shortStrike}-${entry.candidate.longStrike}-${entry.candidate.shortCallStrike ?? ''}-${entry.candidate.longCallStrike ?? ''}`) ?? 0;
                  const ar = entry.isEtf ? etfRules : rules;
                  const aligned = entry.strategy === entry.primaryStrategy;
                  const against = entry.trendResult?.strategy !== 'NO_TRADE' && !aligned && entry.strategy !== 'IC';
                  return (
                    <div key={`${entry.symbol}-${entry.strategy}-${entry.expiration}-${entry.candidate.shortStrike}-${entry.candidate.longStrike}-${entry.candidate.shortCallStrike ?? ''}-${entry.candidate.longCallStrike ?? ''}`} className="flex items-start gap-2">
                      <div className="flex flex-col items-center gap-1 shrink-0 mt-3">
                        <span className={`text-[9px] ${th.textFaint} w-5 text-right`}>{rk}</span>
                        <span className={`text-[9px] px-1.5 py-0.5 border rounded font-bold ${dteBadgeColor(entry.dte)}`}>{entry.dte}d</span>
                        {aligned && <span className="text-[8px] text-emerald-400" title="Trend aligned">↑✓</span>}
                        {against && <span className="text-[8px] text-amber-400"   title="Against trend">⚠</span>}
                      </div>
                      <div className="flex-1">
                        <ResultCard
                          result={entry.screenResult}
                          th={th}
                          rules={ar}
                          screenMode="targeted"
                          rankConfig={rankConfig}
                          onTrade={onTrade}
                          cachedEntry={entry.cachedEntry}
                          existingPositions={existingPositions}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ── Main App ───────────────────────────────────────────────────────────────
export const dynamic = 'force-dynamic';

function CcCapacityShadowSnapshotBridge({ onPortfolioData }: { onPortfolioData: (snapshot: PortfolioSnapshot | null, positions: Position[], refresh: (() => Promise<unknown>) | null) => void }) {
  const portfolioData = useOptionalPortfolioData();
  useEffect(
    () => onPortfolioData(portfolioData?.snapshot ?? null, portfolioData?.positions ?? [], portfolioData?.refresh ?? null),
    [onPortfolioData, portfolioData?.positions, portfolioData?.refresh, portfolioData?.snapshot],
  );
  return null;
}

export default function Home() {
  const [theme, setTheme] = useState<Theme>(getSavedTheme);
  const [accent, setAccent] = useState<Accent>(getSavedAccent);
  const th = THEMES[theme];
  const ccCapacityShadowEnabled = isCcCapacityShadowEnabled();
  const ccCapacityShadowSnapshotRef = useRef<PortfolioSnapshot | null>(null);
  const refreshPortfolioRef = useRef<(() => Promise<unknown>) | null>(null);
  const [portfolioSnapshot, setPortfolioSnapshot] = useState<PortfolioSnapshot | null>(null);
  const pmccPortfolioPositionsRef = useRef<Position[]>([]);
  const [portfolioPositions, setPortfolioPositions] = useState<Position[]>([]);
  const ccCapacityShadowRequestRef = useRef(0);
  const captureCcCapacityShadowSnapshot = useCallback((snapshot: PortfolioSnapshot | null, positions: Position[], refresh: (() => Promise<unknown>) | null) => {
    ccCapacityShadowSnapshotRef.current = snapshot;
    pmccPortfolioPositionsRef.current = positions;
    refreshPortfolioRef.current = refresh;
    setPortfolioSnapshot(snapshot);
    setPortfolioPositions(positions);
  }, []);
  useEffect(() => { applyAccent(accent); }, [accent]);
  useEffect(() => { applyAccent(getSavedAccent()); }, []);

  // Guards any render-time Date.now() math (e.g. the "Xm ago" freshness
  // badge) from running during SSR or the first client paint, where the
  // server's clock/timezone can legitimately differ from the browser's and
  // produce a text-content hydration mismatch (React error #425/#418/#423).
  // Starts false on both server and client — only flips after hydration is
  // confirmed complete, so the live-clock text never has a chance to differ.
  const [mounted, setMounted] = useState(false);
  useEffect(() => { setMounted(true); }, []);

  // Ensure the shared accent stylesheet (lib/theme.ts) exists after hydration.
  useEffect(() => { injectAccentStyle(); }, []);

  const [tickers, setTickers] = useState<WatchlistTicker[]>([]);
  const [watchlistLoading, setWatchlistLoading] = useState(true);
  useEffect(() => {
    loadWatchlist().then(t => { setTickers(t); setWatchlistLoading(false); });
  }, []);
  const handleTickersChange = (next: WatchlistTicker[]) => {
    setTickers(next);
    clearResultsCache();
    persistWatchlist(next);
    // TE-0007: the primary ticker list IS the Opportunity Universe's
    // backing state (active tickers = "willing to evaluate"). Keep the
    // canonical mirror in sync on every change so it stays authoritative
    // and testable independent of the richer WatchlistTicker[] shape.
    saveOpportunityUniverse(next.filter(t => t.active).map(t => t.symbol));
  };
  // TE-0007: One canonical Opportunity Universe, derived from the same
  // `tickers` state the general/primary Screener list has always used.
  // "Active" here means the same thing it always has for spread scanning
  // ("include this ticker in the next run") -- it now also gates CSP/PMCC/
  // Covered-Call universe membership, giving every strategy button the
  // exact same normalized array. See lib/screener/opportunityUniverse.ts.
  const opportunityUniverse = useMemo(
    () => normalizeUniverse(tickers.filter(t => t.active).map(t => t.symbol)),
    [tickers]
  );
  // PMCC-SELECT-0001: real held-LEAPS symbols discovered for the current
  // scan attempt (from discoverHeldPmccCandidates, run when FIND PMCCs is
  // clicked), plus which of those the trader has deselected. Defaults to
  // all selected (hiddenSymbols starts empty).
  const [pmccHeldCandidates, setPmccHeldCandidates] = useState<Array<{ underlyingSymbol: string; dte: number }>>([]);
  const [pmccHiddenLeapsSymbols, setPmccHiddenLeapsSymbols] = useState<string[]>([]);
  const [pmccHandoffOccSymbol, setPmccHandoffOccSymbol] = useState<string | null>(null);
  // PMCC-DISCOVERY-ASYNC-0001: discoverHeldPmccCandidates does a full
  // broker portfolio refresh, which was previously awaited BEFORE the
  // modal opened at all -- a real 5-10 second stall with no feedback.
  // Same fix already applied to CC's own modal: open immediately, run
  // discovery in the background, show a loading state inside the modal
  // meanwhile.
  const [pmccDiscoveryLoading, setPmccDiscoveryLoading] = useState(false);
  // PMCC-HELD-BREAKEVEN-0001B-1: discovery-time cost-basis read failure (every selected held LEAP).
  // Rendered under the page error; cleared whenever a new discovery starts.
  const [pmccReadFailure, setPmccReadFailure] = useState<PreModalReadFailure | null>(null);
  // PMCC-EXCLUSIONS-0001: the real, per-position reason each held call
  // was excluded, surfaced so "0 eligible" is never a dead end when the
  // trader can see actual positions in Portfolio -- see Alan's near-miss
  // pattern used elsewhere in LEAPS/PMCC.
  const [pmccDiscoveryExclusions, setPmccDiscoveryExclusions] = useState<Array<{ symbol: string; reason: string }>>([]);
  const togglePmccLeapsSymbol = (symbol: string) => {
    setPmccHiddenLeapsSymbols(prev => prev.includes(symbol) ? prev.filter(s => s !== symbol) : [...prev, symbol]);
  };
  const [pmccShortDteMin, setPmccShortDteMin] = useState<number>(PMCC_HELD_SHORT_DTE_MIN);
  const [pmccShortDteMax, setPmccShortDteMax] = useState<number>(PMCC_HELD_SHORT_DTE_MAX);
  const [pmccShortDeltaMin, setPmccShortDeltaMin] = useState<number>(DEFAULT_HELD_PMCC_SHORT_DELTA.min);
  const [pmccShortDeltaMax, setPmccShortDeltaMax] = useState<number>(DEFAULT_HELD_PMCC_SHORT_DELTA.max);
  const [pmccShortOiMin, setPmccShortOiMin] = useState(DEFAULT_PMCC_SHORT_OI_MIN);
  const [pmccMinAbovePct, setPmccMinAbovePct] = useState<number>(DEFAULT_HELD_PMCC_MIN_ABOVE_PRICE_PCT);
  const [pmccMaxSpreadPct, setPmccMaxSpreadPct] = useState(DEFAULT_PMCC_QUOTE_POLICY.qualifyingSpreadPctMax);
  // SCAN-ALIGN-0001C2: short-leg absolute width ceiling ($ per share), persisted with the other PMCC modal settings.
  const [pmccWidthCeiling, setPmccWidthCeiling] = useState<number>(DEFAULT_PMCC_QUOTE_POLICY.shortWidthCeiling ?? 0.5);
  // PMCC discovery always starts with every eligible long call the account
  // already owns. Long-call DTE and delta are not finder inputs here: those
  // belong to the separate Find LEAPS workflow.
  useEffect(() => {
    try {
      const saved = localStorage.getItem(LS_PMCC_DTE);
      if (!saved) return;
      const parsed = JSON.parse(saved);
      // 0001B: a DTE range saved before the 7-10 default (no rangeV marker) is the old 30-45 default or an old edit; ignore it once.
      if (parsed.rangeV === 2 && Number.isFinite(parsed.shortMin)) setPmccShortDteMin(parsed.shortMin);
      if (parsed.rangeV === 2 && Number.isFinite(parsed.shortMax)) setPmccShortDteMax(parsed.shortMax);
      if (parsed.rangeV === 2 && Number.isFinite(parsed.shortDeltaMin)) setPmccShortDeltaMin(parsed.shortDeltaMin);
      if (parsed.rangeV === 2 && Number.isFinite(parsed.shortDeltaMax)) setPmccShortDeltaMax(parsed.shortDeltaMax);
      if (Number.isFinite(parsed.shortOiMin)) setPmccShortOiMin(parsed.shortOiMin);
      if (Number.isFinite(parsed.shortMinAbovePricePct) && parsed.shortMinAbovePricePct >= 0 && parsed.shortMinAbovePricePct <= 100) setPmccMinAbovePct(parsed.shortMinAbovePricePct);
      if (Number.isFinite(parsed.maxSpreadPct)) setPmccMaxSpreadPct(parsed.maxSpreadPct);
      if (Number.isFinite(parsed.widthCeiling) && parsed.widthCeiling >= 0.01) setPmccWidthCeiling(parsed.widthCeiling);
    } catch {}
  }, []);
  // TE-0007C — CC's scan universe comes from verified account holdings, not
  // a free-form ticker list (unlike CSP/PMCC), so its state shape differs:
  // no `ccTickers` string, just the holdings the API reports plus a
  // hide-only filter that can narrow (never add to) that verified set.
  const [ccEligibleHoldings, setCcEligibleHoldings] = useState<Array<{
    symbol: string; sharesOwned: number; costBasis: number | null;
    grossCoveredContracts: number; existingShortCallContracts: number;
    workingShortCallContracts: number; availableCoveredContracts: number; oversubscribed: boolean;
    hasUnclassifiedExposure: boolean;
  }>>([]);
  const [ccBlockedHoldings, setCcBlockedHoldings] = useState<string[]>([]);
  const [ccHiddenSymbols, setCcHiddenSymbols] = useState<string[]>([]);
  const [ccHoldingsLoading, setCcHoldingsLoading] = useState(false);
  // TE-0007C final corrective pass: account-level, data-integrity blocking
  // state -- distinct from "no eligible holdings" (an ordinary empty
  // result). Set only when buildCoveredCallCapacityReport() returns
  // status:'unavailable' because open option exposure could not be matched
  // to ANY underlying holding. Must never be presented as "no eligible
  // holdings" -- see the UI block below.
  const [ccUnavailableReason, setCcUnavailableReason] = useState<string | null>(null);
  // NOTE: results/rawScanCache/resultsCachedAt/screenMode used to read
  // localStorage directly inside these useState lazy initializers. That
  // runs synchronously on first render on BOTH server (no localStorage ->
  // empty/default) and client (localStorage present -> already-populated
  // cards). The resulting first-paint mismatch is what was causing React
  // hydration error #418/#423 — confirmed via Network tab: server HTML
  // contains zero result cards, but client's first paint already shows
  // cached ones. Fix: start at plain defaults here (matches server every
  // time); the real cached values are loaded in the
  // "load cached scan state" useEffect below, strictly post-mount.
  // SCAN-SIMPLIFY-0001 -- `scanResults` is the scan-time truth (session accounting reads it); `results`
  // (defined after activeSession) is the same list re-graded for the active CSP view.
  const [scanResults, setResults] = useState<ScreenResult[]>([]);
  const [rawScanCache, setRawScanCache] = useState<RawScanEntry[]>([]);
  const [resultsCachedAt, setResultsCachedAt] = useState<number | null>(null);
  const [pmccRestoreNotice, setPmccRestoreNotice] = useState<string | null>(null);
  const [targetedResultsCachedAt, setTargetedResultsCachedAt] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const [scanLiveMessage, setScanLiveMessage] = useState('');
  const [showRulesModal, setShowRulesModal] = useState(false);
  const [showRunModal, setShowRunModal] = useState(false);
  const [showCspRunModal, setShowCspRunModal] = useState(false);
  const [showPmccScanModal, setShowPmccScanModal] = useState(false);
  const [showCcScanModal, setShowCcScanModal] = useState(false);
  const [showLeapsScanModal, setShowLeapsScanModal] = useState(false);
  const [showLeapsAdvisorPanel, setShowLeapsAdvisorPanel] = useState(false);
  const [showPmccAdvisorPanel, setShowPmccAdvisorPanel] = useState(false);
  const [showCcAdvisorPanel, setShowCcAdvisorPanel] = useState(false);
  const [showPdfExportMenu, setShowPdfExportMenu] = useState(false);
  const [leapsPdfLayout, setLeapsPdfLayout] = useState<LeapsExportLayout>('summary');
  // BEST-OPP-JUMP-LINK-0001: ref registry (keyed by the same resultKey
  // already used to match a Qualified card to its Best Opportunities
  // row) so "Jump to full card" can scroll to the exact card, plus a
  // brief highlight so it's obvious which card the click landed on.
  const qualifiedCardRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const [highlightedResultKey, setHighlightedResultKey] = useState<string | null>(null);
  const jumpToQualifiedCard = (resultKey: string) => {
    qualifiedCardRefs.current[resultKey]?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    setHighlightedResultKey(resultKey);
    setTimeout(() => setHighlightedResultKey(prev => (prev === resultKey ? null : prev)), 1500);
  };
  // LEAPS-ADVISOR-VERIFY-LINK-0001: the occSymbol whose row should
  // auto-open its Analyze with AI panel, plus a ref registry so the
  // Advisor's "Verify before trading" button can scroll that row into
  // view before opening it -- same row, same existing panel, no new
  // analysis path.
  const [leapsVerifyTarget, setLeapsVerifyTarget] = useState<string | null>(null);
  const leapsRowRefs = useRef<Record<string, HTMLDivElement | null>>({});
  // LEAPS-SCAN-MODAL-0001: the DTE range actually used for the last scan's
  // broker fetch. Only DTE gates the fetch (Delta/OI/Extrinsic never have
  // -- see LeapsScanModal's header comment) -- so this is the one thing
  // that genuinely bounds "what's in the dataset", and it's what the DTE
  // chip rows below get clamped to. null before any scan has run, meaning
  // no dataset exists yet to constrain the chips against.
  const [leapsScanBounds, setLeapsScanBounds] = useState<{ dteMin: number; dteMax: number } | null>(null);
  // DEFAULT_CC_RULES until a modal run overrides it -- matches the "opening
  // the modal copies saved defaults into a draft, only a submitted run
  // changes what the scan actually uses" pattern from CspScanModal, minus
  // the persisted-defaults/preset layer CC intentionally doesn't have yet.
  const [ccRules, setCcRules] = useState<CcRulesType>(DEFAULT_CC_RULES);
  // SCREENER-CONFIG-0001B: the rules a covered-call scan ran with, tied to that scan's session. A CC session carries no rule
  // snapshot, so a session restored from cache has none and shows no rules receipt rather than a guess.
  const [ccReceipt, setCcReceipt] = useState<{ sessionId: string; rules: CcRulesType } | null>(null);
  const [ccBypassUniverse, setCcBypassUniverse] = useState(false);
  const [showPmccPairLookup, setShowPmccPairLookup] = useState(false);
  // TRADE-LOOKUP-0001D: paste a group post, see it on the live chain. The modal stays mounted (hidden) while the CSP
  // order dialog it opened is on top, so backing out of the order returns to the same chain.
  const [showTradeLookup, setShowTradeLookup] = useState(false);
  const [tradeLookupOrderOpen, setTradeLookupOrderOpen] = useState(false);
  const [ccLookupOrder, setCcLookupOrder] = useState<CcOrderInput | null>(null);
  // Set when an order opened from Trade Lookup is submitted; closing that order dialog then closes the lookup too.
  // Backing out of an order that was NOT placed still returns to the same chain.
  const lookupOrderPlacedRef = useRef(false);
  const finishLookupOrder = () => {
    if (!lookupOrderPlacedRef.current) return;
    lookupOrderPlacedRef.current = false;
    setShowTradeLookup(false); setTradeLookupOrderOpen(false); setCcLookupOrder(null);
  };
  const openCcFromScan = (r: ScreenResult, picked?: CcOrderInput) => { const order = picked ?? ccOrderInputFromScanResult(r); if (order) setCcLookupOrder(order); };
  const [leapsResults, setLeapsResults] = useState<Array<{
    symbol: string; expiration: string; dte: number; strike: number; delta: number | null;
    openInterest: number | null; bid: number | null; ask: number | null; occSymbol: string | null;
    underlyingPrice: number | null; spreadPct: number | null; extrinsicValue: number | null;
    // LEAPS-IVR-0001: entry-timing signals, not position-monitoring ones
    // (Ian: IVR/IVx matter at the moment you buy a LEAPS, not something
    // to track across a 500+ day hold). ivRank is the underlying's own
    // IV Rank; ivx is looked up for THIS candidate's specific expiration
    // via getMarketMetrics' expirationIvxMap, not a generic 30-day
    // number that wouldn't match a multi-year-out contract.
    ivRank: number | null; ivx: number | null;
    // LEAPS-0001: candidates missing delta/OI used to be silently dropped
    // by the scan's own filter. Alan: that's inconsistent with PMCC's own
    // near-miss/audit pattern -- a candidate that existed and got excluded
    // for a data reason should say so, not disappear. Reuses the same
    // 'insufficient' status pmccQuoteQuality.ts already defines for
    // exactly this situation, rather than inventing a new one.
    dataQuality: 'ok' | 'insufficient';
    // LEAPS-0004: composite score per Ian's spec (Cost Efficiency 60pts +
    // Liquidity 40pts). null when dataQuality is 'insufficient' -- a
    // score computed from missing inputs would be meaningless, not just
    // incomplete.
    score: number | null;
    scoreIncomplete: boolean;
  }>>([]);
  const [leapsScanCompletedAt, setLeapsScanCompletedAt] = useState<number | null>(null);
  const [leapsScanComplete, setLeapsScanComplete] = useState(false);
  // LEAPS-0001 -- result filters, same preset-chip pattern as
  // FilteredResultControls. Delta range default 0.70-0.85 per Ian's
  // reasoning (below 0.70 too much of the price is time value, not real
  // stock exposure; above 0.85 you're paying near-full price for little
  // leverage benefit over just buying shares) -- same numbers as
  // DEFAULT_PMCC_LONG_DELTA_RANGE, but for standalone-LEAPS reasoning, not
  // borrowed from PMCC's pairing purpose. All adjustable, not fixed --
  // someone deliberately hunting a cheaper, more speculative LEAPS is a
  // legitimate different search.
  const [leapsDeltaMin, setLeapsDeltaMin] = useState(DEFAULT_PMCC_LONG_DELTA_RANGE.min);
  const [leapsDeltaMax, setLeapsDeltaMax] = useState(DEFAULT_PMCC_LONG_DELTA_RANGE.max);
  const [leapsDteMin, setLeapsDteMin] = useState(PMCC_LONG_DTE_MIN);
  // Ian: min-only DTE let a 280-day and a 900+-day contract sit in the
  // same bucket despite very different theta/roll characteristics.
  // The defaults are the new-entry target window (LEAP_ENTRY_DTE_TARGET, 12 to 18 months). Contracts
  // outside it are hidden until the trader widens the DTE chips.
  const [leapsDteMax, setLeapsDteMax] = useState(PMCC_LONG_DTE_MAX);
  const [leapsOiMin, setLeapsOiMin] = useState(DEFAULT_PMCC_LONG_OI_MIN);
  // LEAPS-0003: extrinsic-as-%-of-cost ceiling. The 20% default is the
  // starting guardrail; 0 remains the explicit trader-selected "Any" value.
  const [leapsExtrinsicPctMax, setLeapsExtrinsicPctMax] = useState(20);
  const [leapsHiddenSymbols, setLeapsHiddenSymbols] = useState<string[]>([]);
  const [leapsSort, setLeapsSort] = useState<'score' | 'delta' | 'dte' | 'openInterest' | 'spreadPct' | 'extrinsicValue' | 'extrinsicPctOfCost'>('score');
  const [leapsSortDir, setLeapsSortDir] = useState<'asc' | 'desc'>('desc');
  const [leapsTradeCandidate, setLeapsTradeCandidate] = useState<typeof leapsResults[number] | null>(null);
  const defaultCspRequest = (mode: CspScanRequest['mode']): CspScanRequest => ({
    mode, preset: 'balanced', rules: { ...DEFAULT_CSP_RULES },
    popMin: null, otmMin: null, rocMin: null, rankSecondary: 'none', capitalLimit: null, affordableOnly: false,
  });
  // FILTER-MODE-REMOVAL-0002 left this defaulted to 'filter' when Spreads'
  // equivalent (RunModeModal's lastMode) was coerced away from it -- CSP's
  // own modal only offers Rank/Targeted via ScanModeRadioGroup today, so a
  // session that opens the CSP modal before ever running a scan was silently
  // opening in Filter with neither radio button showing as selected. Dean
  // confirmed 2026-09-21 he does not want Filter back anywhere; this makes
  // CSP consistent with Spreads' existing fix. Does not touch CC or the
  // held-candidates scan, which correctly and unconditionally use 'filter'
  // as their only mode -- they never offered Rank/Targeted in the first
  // place, so there is nothing to default away from.
  const [lastCspMode, setLastCspMode] = useState<CspScanRequest['mode']>('rank');
  const [cspRequestsByMode, setCspRequestsByMode] = useState<CspScanRequestsByMode>({
    filter: defaultCspRequest('filter'), rank: defaultCspRequest('rank'), targeted: defaultCspRequest('targeted'),
  });
  const [tradeResult, setTradeResult] = useState<ScreenResult | null>(null);
  const [cspTradeResult, setCspTradeResult] = useState<ScreenResult | null>(null); // CSP-ORDERS-0001
  const [loadPrompt, setLoadPrompt] = useState<LoadPromptState>({ show: false, name: '', type: 'strategy' });
  const [runtimeStockRules, setRuntimeStockRules] = useState<RulesType>(getSavedRules);
  const [runtimeEtfRules, setRuntimeEtfRules] = useState<RulesType>(getSavedEtfRules);
  const [rankConfig, setRankConfig] = useState<RankConfig>(getSavedRankConfig);
  // LEAPS-0003: 'leaps' added as a genuine local screenMode value -- NOT
  // added to lib/screener/scanSession.ts's ScreenerScanMode/
  // ScreenerRequestedStrategy types, which are wired into
  // createScanSession's STRATEGY_ALLOWED_MODES gate and the full
  // scope/exclusion-reason model the other four strategies depend on.
  // This value only routes which results section renders below --
  // completely inert to that shared session machinery, zero risk to it.
  const [screenMode, setScreenMode] = useState<'filter' | 'rank' | 'targeted' | 'leaps'>('filter');
  // SCREENER-OI-0001 -- Filtered mode's minimum relevant-leg OI floor and
  // two-level sort, applied to the qualified section after the existing
  // qualified/IVR eligibility split (see the Filtered-mode results render
  // below). Disqualified-section ordering is unaffected -- it's already an
  // audit trail of *why* something didn't qualify, not a ranked results list.
  const [filteredMinOi, setFilteredMinOi] = useState<number>(100);
  // CSP results default to Any: open interest is advisory for CSP (low OI is warned about, never a reason to hide a put by
  // default). Kept apart from filteredMinOi so CC, PMCC, and spreads keep their own default.
  const [cspMinOi, setCspMinOi] = useState<number>(0);
  // Covered calls follow the same rule: OI is advisory for CC (OI-LIQUIDITY-CHOICE-0001 removed it from the gate), so the
  // Call OI chip starts at Any.
  const [ccMinOi, setCcMinOi] = useState<number>(0);
  // PMCC-CREDIT-FILTER-0001 (Ian/Paul-approved) -- credit floor as a
  // percentage of strike width, same shape as filteredMinOi.
  const [filteredMinCreditRatio, setFilteredMinCreditRatio] = useState<number>(0);
  // EXCLUDE-HELD-0001 (Ian/Paul-approved) -- CSP and spreads (Filter/
  // Rank/Targeted) only. Deliberately NOT offered on CC or PMCC: both of
  // those scans exist BECAUSE you already hold a position (shares for
  // CC, the LEAPS for PMCC) -- applying this toggle there would exclude
  // every symbol those scans are built to show you.
  const [excludeHeldPositions, setExcludeHeldPositions] = useState(false);
  const [filteredSort, setFilteredSort] = useState<SortSpec>({ primary: 'score', secondary: 'none' });
  const [pmccBestFitProfile, setPmccBestFitProfile] = useState<PmccBestFitProfile>('balanced');
  // PMCC-VIEW-MODE-0001 -- Diane's original score mockup was a flat,
  // globally-ranked list (no ticker grouping); PmccTickerDisclosure was a
  // separate, later feature (Ian's per-ticker triage ask). The two got
  // conflated into "grouping is the only way to view results," which
  // meant a ticker's 10th-best structure could render above another
  // ticker's 2nd-best simply because grouping came first -- not a true
  // cross-ticker rank. Both views are real and wanted; this makes the
  // choice explicit instead of picking one at the expense of the other.
  // Defaults to 'flat' per Dean/Ian/Diane's explicit sign-off.
  const [pmccViewMode, setPmccViewMode] = useState<'flat' | 'grouped'>('flat');

  // ── SCREENER-RESULTS-0001 — canonical scan-session wiring ────────────────
  // `activeSession` is the single authoritative record for the currently
  // active or most-recently-completed scan (see lib/screener/scanSession.ts
  // module header). `activeSessionIdRef` mirrors `activeSession?.sessionId`
  // in a ref so a long-running async scan function can synchronously check,
  // at any await boundary, whether a NEWER session has since superseded it
  // — React state reads inside an in-flight closure can be stale, a ref
  // cannot. `results`/`targetedResults` remain the state the render tree
  // actually reads (unchanged downstream consumers), but they are now
  // populated FROM `session.results` at each transition rather than
  // accumulated independently — see beginScanSession()/commitScanSession()
  // below. This is also the strategy-isolation fix: because a new session
  // REPLACES (never merges into) the previous one, a CSP scan's results can
  // no longer end up displayed alongside a prior BPS/BCS/IC scan's results.
  const [activeSession, setActiveSession] = useState<ScreenerScanSession | null>(null);
  const activeSessionIdRef = useRef<string | null>(null);

  // SCAN-SIMPLIFY-0001 -- the CSP scan only fetches (tickers + DTE). Delta/IVR/OI/DTE window/return/
  // affordability are a view over the fetched contracts: changing them re-grades in place, never rescans.
  // The preset chosen last is the saved default; every new scan starts back on it.
  const [cspSavedPreset, setCspSavedPreset] = useState<CspViewPresetKey>(DEFAULT_CSP_VIEW_PRESET);
  useEffect(() => {
    try {
      const v = localStorage.getItem(LS_CSP_VIEW_PRESET);
      if (v === 'conservative' || v === 'balanced' || v === 'opportunity') setCspSavedPreset(v);
    } catch {}
  }, []);
  const [cspViewOverride, setCspViewOverride] = useState<CspView | null>(null);
  const [cspAffordableOnly, setCspAffordableOnly] = useState(false);
  // Sort chips order one flat list by default. Grouping by expiration fixes the cross-expiration order by date, so a
  // sort could only reorder inside each group and looked like it did nothing; grouping is now an explicit, remembered choice.
  const [cspGroupByExp, setCspGroupByExpRaw] = useState(false);
  useEffect(() => { try { setCspGroupByExpRaw(localStorage.getItem(LS_CSP_GROUP_EXP) === '1'); } catch {} }, []);
  const setCspGroupByExp = (v: boolean) => { setCspGroupByExpRaw(v); try { localStorage.setItem(LS_CSP_GROUP_EXP, v ? '1' : '0'); } catch {} };
  // CSP-INTENT-0001: Premium only vs Wheel; remembered per browser.
  const [cspIntent, setCspIntentRaw] = useState<CspIntent>(DEFAULT_CSP_INTENT);
  useEffect(() => { try { setCspIntentRaw(parseCspIntent(localStorage.getItem(CSP_INTENT_KEY))); } catch {} }, []);
  const setCspIntent = (v: CspIntent) => { setCspIntentRaw(v); try { localStorage.setItem(CSP_INTENT_KEY, v); } catch {} };
  const cspSnapshot = activeSession?.requestedStrategy === 'csp' ? activeSession.ruleSnapshot ?? null : null;
  // Only sessions scanned by the simplified flow (preset 'view') are re-graded; older saved sessions display as scanned.
  const cspViewActive = cspSnapshot?.preset === 'view';
  const cspView: CspView | null = useMemo(() => {
    if (!cspSnapshot || !cspViewActive) return null;
    return cspViewOverride ?? applyIntentToView(cspViewFromPreset(cspSavedPreset, cspSnapshot.dteMin, cspSnapshot.dteMax), cspIntent, false);
  }, [cspSnapshot, cspViewActive, cspViewOverride, cspSavedPreset, cspIntent]);
  // CC-SIMPLIFY-0001 Phase 2: the covered-call delta/width view. Re-picks each ticker's best call from the scan's pool.
  const [ccView, setCcView] = useState<CcView>(DEFAULT_CC_VIEW);
  const ccViewActive = activeSession?.requestedStrategy === 'cc' && scanResults.some(r => !!r.ccRegrade);
  const results = useMemo(
    () => (cspView ? regradeCspResults(scanResults, cspView)
      : ccViewActive ? scanResults.map(r => regradeCcResult(r, ccView))
      : scanResults),
    [scanResults, cspView, ccViewActive, ccView],
  );
  // Exports and the order/lookup context describe the VIEW the trader is looking at, not the wide scan rules.
  const viewSession = useMemo(
    () => (activeSession && cspView && activeSession.ruleSnapshot
      ? {
          ...activeSession,
          ruleSnapshot: {
            ...activeSession.ruleSnapshot,
            preset: cspView.preset,
            deltaMin: cspView.deltaMin, deltaMax: cspView.deltaMax,
            ivrMin: cspView.ivrMin, ivrMax: cspView.ivrMax,
            oiMin: cspView.oiMin, dteMin: cspView.dteMin, dteMax: cspView.dteMax,
          },
        }
      : activeSession),
    [activeSession, cspView],
  );

  // Starts a new session, immediately superseding whatever session was
  // still 'running' (if any) via the canonical stopSession('SUPERSEDED')
  // transition — never left dangling, never silently dropped. Sets the ref
  // synchronously (before any await in the caller) so isSessionStale() and
  // late-result checks are correct from the very first line of the caller.
  const beginScanSession = (args: {
    mode: ScreenerScanMode;
    requestedStrategy: ScreenerRequestedStrategy;
    scope: ScreenerScanScope;
    scopeExclusionReasonCode?: ScreenerReasonCode | ((symbol: string) => ScreenerReasonCode);
    // CSP-WORKFLOW-0001 core-correction (BLOCKER-06) — the immutable rule
    // snapshot for this session, forwarded unchanged to createScanSession().
    ruleSnapshot?: ReturnType<typeof buildCspRuleSnapshot>;
    pmccSnapshot?: PmccScanSnapshot;
    targetedSnapshot?: TargetedScanLaunchSnapshot;
    // SCAN-RESET-0001 -- only a re-grade of an already-scanned result set (the
    // Filter-mode applyRules path) opts out of the post-scan filter reset.
    keepResultFilters?: boolean;
  }): ScreenerScanSession => {
    setActiveSession(prev => {
      if (prev && prev.status === 'running') {
        // Best-effort supersession of a still-running prior session's React
        // state; the prior async function's own stale-check (via the ref,
        // updated below) is what actually prevents it from writing late
        // results, not this alone.
        try { stopSession(prev, 'SUPERSEDED'); } catch { /* already terminal */ }
      }
      return prev;
    });
    const { keepResultFilters, ...sessionArgs } = args;
    // SCAN-RESET-0001 -- post-scan result filters narrow what a scan returned;
    // they must never silently carry over into a NEW scan (a leftover "DTE >= 21d"
    // chip hid every 18-DTE contract from a 7-60 DTE scan). Every new scan starts
    // with all result filters open. The CSP delta chip returns to its default (the
    // scan's own preferred band, CSP-DEFAULT-DELTA-0001) by clearing "touched".
    if (!keepResultFilters) {
      setFilterPopMin(0);
      setFilterOtmMin(0);
      setFilterCreditRatioMin(0);
      setFilterIvrMin(0);
      setFilterIvxMin(0);
      setFilterDteMin(0);
      setFilterCspDeltaRangeRaw(null);
      setFilterCspDeltaTouched(false);
      setFilterStrategies(['BPS', 'BCS', 'IC', 'CSP', 'CC', 'PMCC']);
      setFilterHiddenSymbols([]);
      setCspMinOi(0);
      setCcMinOi(0);
      setCspViewOverride(null);
      setCspAffordableOnly(false);
    }
    const session = createScanSession(sessionArgs);
    activeSessionIdRef.current = session.sessionId;
    setActiveSession(session);
    return session;
  };

  // Applies a validated transition (completeSession/stopSession/errorSession
  // result) to React state IF this session is still the active one. A
  // stale/superseded session's late transition is discarded here — this is
  // the enforcement point for "ignore late results from an older session."
  // `displayResults` lets callers with a richer per-entry shape (Targeted's
  // TargetedScanEntry[]) update their own existing state in the same
  // stale-checked commit, without the session model needing to know about
  // that shape.
  const commitScanSession = (session: ScreenerScanSession, onCommit?: () => void): boolean => {
    if (isSessionStale(session.sessionId, activeSessionIdRef.current)) return false;
    setActiveSession(session);
    onCommit?.();
    // TE-0007D corrective — this capture originally ran BEFORE onCommit(),
    // but useRankedScan.ts's own commitSession callback calls
    // completeScreenerJob(...) -- the exact call that updates
    // lastResultsAffectingJobId to THIS session's own job -- from inside
    // that same callback. Capturing before onCommit() ran read the OLD,
    // pre-this-refresh value, one step behind the job that actually
    // produced the results just committed, causing a false "Superseded"
    // flash on every normal, self-initiated refresh (confirmed via a
    // genuine test regression, not assumed). Moved after onCommit() so
    // this always sees whatever the commit's own job-completion call
    // just set.
    setCommittedResultsJobId(getScreenerJobState().lastResultsAffectingJobId);
    return true;
  };

  // SCREENER-RESULTS-0001 corrective — commitScanSession() already gates the
  // SUCCESS path's results/cache writes against a stale/superseded session,
  // but every scan function's catch/finally block was still unconditionally
  // calling setLoading(false)/setStatus('')/setError()/job-status mutations
  // even when its own session had already been superseded — a slow scan's
  // late failure or cleanup could clobber a newer scan's loading/status/
  // error UI after the newer scan had already taken over. This is the same
  // identity check as commitScanSession(), reused for those shared-UI-state
  // writes. `session == null` (a real exception before this invocation ever
  // constructed a session, e.g. during Covered Call's pre-session capacity/
  // universe guards) is treated as "still current" — the page-level loading
  // gate only ever allows one scan-triggering button to be active at a time,
  // so an invocation that never got far enough to create a session was, by
  // construction, still the only one running.
  const isScanCurrent = (session: ScreenerScanSession | null): boolean =>
    session == null || !isSessionStale(session.sessionId, activeSessionIdRef.current);

  // ── OE-0002A: Best Opportunities state ────────────────────────────────────
  // Purely derived, in-memory state -- never persisted, never fabricated.
  // 'idle' before any real scan results exist; 'loading' while the existing
  // recommendation pipeline runs; 'loaded'/'error' after it returns.
  const [opportunityRecommendations, setOpportunityRecommendations] = useState<OpportunityRecommendation[]>([]);
  const [opportunityGeneratedAt, setOpportunityGeneratedAt] = useState<string | undefined>(undefined);
  const [opportunityState, setOpportunityState] = useState<'idle' | 'loading' | 'loaded' | 'error'>('idle');
  const [opportunityError, setOpportunityError] = useState('');
  // TE-0007D corrective — Finding 3 added `skipped` as a real, typed
  // pass-through field (opportunityRecommendationsFromApiResponse's
  // return value) but nothing ever read it at this call site; the
  // plumbing was complete, the disclosure UI was the missing step.
  const [opportunitySkipped, setOpportunitySkipped] = useState<RecommendationsApiResponseSkippedEntry[]>([]);
  // TE-0007D corrective — the real total submitted for evaluation
  // (qualifiedResults.length), captured because that variable is scoped
  // inside the recommendations effect and not reachable from the render
  // body; needed so the partial-evaluation disclosure's denominator is
  // the true total, not reconstructed from output counts (which would be
  // wrong if the adapter also silently drops a candidate for a reason
  // other than the server's own `skipped` list).
  const [opportunityEvaluatedCount, setOpportunityEvaluatedCount] = useState(0);
  // TE-0007D corrective — the job identity captured at commit time (see
  // commitScanSession), compared reactively below against the live store
  // to detect a newer, results-affecting scan (from another tab/session)
  // completing while this presentation is still showing.
  const [committedResultsJobId, setCommittedResultsJobId] = useState<string | null>(null);
  const liveJobState = useScreenerJobState();
  // TE-0007D corrective — the `!== null` guard on committedResultsJobId
  // was a real bug in this fix's own first pass: a cache-restored session
  // (page reload) legitimately captures null as its baseline (no job has
  // completed yet in this browser session). Requiring the baseline to be
  // non-null meant the FIRST job completing afterward could never be
  // detected as newer, since the guard stayed false forever. The correct
  // check is simply whether the live value differs from what was
  // captured -- true even when the baseline was null.
  const isPresentationStale = activeSession != null
    && liveJobState.lastResultsAffectingJobId !== committedResultsJobId;

  // ── RF-0001: Ranked Scan orchestration extracted to features/screener/
  // (see docs/reviews/RF-0001-Implementation-Report.md). Mechanical move —
  // same task-reconnect/mirror/start behavior TE-0005A added, now living in
  // useRankedScan(). Filter/Targeted are untouched: they still call
  // runScreen()/runTargetedScan() directly in this file, as before.
  const { startRankedScan } = useRankedScan({
    screenMode, tickers, rankConfig, hasPriorResults: results.length > 0,
    setResults, setRawScanCache, setResultsCachedAt,
    setLoading, setStatus, setError,
    beginSession: (scope) => beginScanSession({ mode: 'rank', requestedStrategy: 'spreads', scope }),
    commitSession: commitScanSession,
  });

  const [stockPresetLabel, setStockPresetLabel] = useState<string>(() => {
    try { const k = localStorage.getItem(LS_ACTIVE_PRESET); return RULE_PRESETS.find(p => p.key === k)?.label ?? 'Custom'; } catch { return 'Custom'; }
  });
  const [etfPresetLabel, setEtfPresetLabel] = useState<string>(() => {
    try { const k = localStorage.getItem(LS_ACTIVE_PRESET_ETF); return RULE_PRESETS.find(p => p.key === k)?.label ?? 'ETF Custom'; } catch { return 'ETF Custom'; }
  });
  const [rankTopN, setRankTopN] = useState<number>(20);
  const [scanWidth, setScanWidth] = useState<SpreadWidthRange>(DEFAULT_SPREAD_WIDTH_RANGE);
  const [rankDisplayWidth, setRankDisplayWidth] = useState<number | null>(null);
  const [rankDteMin, setRankDteMin] = useState<number>(0);
  const [rankDteMax, setRankDteMax] = useState<number>(999);
  // Post-scan, client-side filters — consistent with Targeted mode's POP/strategy
  // filters (same pattern, same default-off floors). Filtering happens entirely
  // over the already-fetched `results` array; no rescan needed to loosen these,
  // unlike the old hard floors that used to live inside the scan loop itself.
  const [rankPopMin, setRankPopMin] = useState<number>(0);
  const [rankOtmMin, setRankOtmMin] = useState<number>(0);
  const [rankCreditRatioMin, setRankCreditRatioMin] = useState<number>(0);
  const [rankStrategies, setRankStrategies] = useState<string[]>(['BPS', 'BCS', 'IC']);
  const toggleRankStrategy = (s: string) =>
    setRankStrategies(prev => prev.includes(s) ? (prev.length === 1 ? prev : prev.filter(x => x !== s)) : [...prev, s]);
  // Per-ticker breakdown/toggle -- same pattern as Targeted mode's ticker chips.
  const [rankHiddenSymbols, setRankHiddenSymbols] = useState<string[]>([]);
  const toggleRankSymbol = (sym: string) =>
    setRankHiddenSymbols(prev => prev.includes(sym) ? prev.filter(s => s !== sym) : [...prev, sym]);
  // SCREENER-OI-0001 -- minimum relevant-leg OI floor + two-level sort,
  // canonical across Ranked/Filtered/Targeted (see lib/screener/
  // screenerResultOrdering.ts). 0 == "Any" (no floor).
  const [rankMinOi, setRankMinOi] = useState<number>(0);
  const [rankSort, setRankSort] = useState<SortSpec>({ primary: 'score', secondary: 'none' });

  // ── Targeted Scan state ────────────────────────────────────────────────────
  const [targetedDteMin, setTargetedDteMin] = useState<number>(21);
  const [targetedDteMax, setTargetedDteMax] = useState<number>(45);
  const [targetedPopMin, setTargetedPopMin] = useState<number>(70);
  const [targetedOtmMin, setTargetedOtmMin] = useState<number>(6); // matches Income Engine OTM floor default
  // IVR-0001: previously absent entirely -- the floor was silently whatever
  // the (also-invisible) preset selection happened to carry in `rules`/
  // `etfRules`, though nothing in runTargetedScan actually enforced
  // rules.IVR_MIN as a hard reject; it was carried but unused. Defaults to
  // 0 ("Any"), matching every other filter's default in this same modal --
  // NOT the course preset's 30%, specifically so exposing this control
  // doesn't silently start rejecting symbols whose IVR is temporarily
  // unavailable (metricsMap[symbol]?.ivRank ?? -1) the moment a user (or an
  // existing scan) hits this code path without deliberately opting in.
  const [targetedIvrMin, setTargetedIvrMin] = useState<number>(0);
  const [targetedCreditRatioMin, setTargetedCreditRatioMin] = useState<number>(0);
  const [targetedCreditRatioOverride, setTargetedCreditRatioOverride] = useState<boolean>(false);
  // SCREENER-OI-0001 corrective pass: Targeted mode explicitly keeps its
  // pre-existing, established single-field sort and does NOT get the new
  // canonical minimum-OI floor or secondary sort -- see the note above
  // TargetedScanResultsPanel.
  const [targetedSort, setTargetedSort] = useState<SortSpec>({ primary: 'score', secondary: 'none' });
  // Targeted CSP-only display ordering. It is intentionally separate from
  // canonical score/ranking and never changes the scan request or filters.
  const [cspTargetedReturnSort, setCspTargetedReturnSort] = useState<'desc' | 'asc' | null>(null);
  const [targetedResults, setTargetedResults] = useState<TargetedScanEntry[]>([]);
  const [targetedPreset, setTargetedPreset] = useState<string>('course');
  const targetedCancelRef = useRef<boolean>(false);
  const [existingPositions, setExistingPositions] = useState<ExistingPosition[]>([]);
  const [allocBook, setAllocBook] = useState<AllocBook | null>(null);
  useEffect(() => { loadAllocBook().then(setAllocBook).catch(() => {}); }, []);
  useEffect(() => {
    loadExistingPositions().then(setExistingPositions).catch(() => {});
  }, []);
  useEffect(() => {
    // Retire the legacy saved dollar override. CSP collateral must come from
    // the freshly fetched broker balance of the active account (plus, at most,
    // an explicit per-scan cap chosen in the launch modal); a balance typed in
    // an earlier session can no longer replace it.
    try { localStorage.removeItem(LS_CSP_CASH); } catch {}
  }, []);

  // TE-0007 corrective pass (required correction 1): one-time Opportunity
  // Universe migration. Runs only after the primary ticker list has
  // finished loading (so `tickers` reflects the real loaded state, not a
  // possibly-stale localStorage snapshot) and only when the canonical key
  // doesn't exist yet (hasCanonicalUniverse()). The actual merge decision
  // -- which legacy symbols get added, which get reactivated -- is made by
  // migratePrimaryTickers(), the ONE canonical migration algorithm (see
  // lib/screener/opportunityUniverse.ts); this effect only supplies inputs
  // (tickers + the two legacy comma lists), resolves classification for
  // any newly-added symbols, and applies the result. Guarded by a ref so
  // it only ever runs once per mount.
  //
  // Fixes the exact defect from the corrective pass: a symbol already
  // present in the primary list but inactive (e.g. MU) is reactivated when
  // it's also found in a legacy CSP/PMCC list, instead of being silently
  // left out of the migrated universe just because "it already existed."
  const universeMigrationRanRef = useRef(false);
  useEffect(() => {
    if (watchlistLoading) return;
    if (universeMigrationRanRef.current) return;
    universeMigrationRanRef.current = true;
    (async () => {
      try {
        if (hasCanonicalUniverse()) return; // already migrated
        const legacyCsp = parseLegacyCommaList(localStorage.getItem(LS_CSP));
        const legacyPmcc = parseLegacyCommaList(localStorage.getItem(LS_PMCC));

        const migrated = migratePrimaryTickers<WatchlistTicker>(
          tickers,
          { csp: legacyCsp, pmcc: legacyPmcc },
          symbol => ({ symbol, classification: 'pending', active: true })
        );

        const changed = migrated.length !== tickers.length || migrated.some((t, i) => t !== tickers[i]);
        if (!changed) {
          // Nothing to fold in -- still persist the mirror so this
          // migration doesn't re-run on the next load.
          saveOpportunityUniverse(tickers.filter(t => t.active).map(t => t.symbol));
          return;
        }

        // Resolve real classification for newly-added ('pending') entries
        // only -- reactivated existing entries already have a real
        // classification and are left untouched.
        const token = await getAccessToken();
        const resolved = await Promise.all(
          migrated.map(async t =>
            t.classification === 'pending'
              ? { ...t, classification: await classifyUnderlying(t.symbol, token).catch(() => 'stock' as const) }
              : t
          )
        );
        handleTickersChange(resolved);
      } catch {
        // best-effort — worst case the canonical key stays unset and this
        // migration is retried on the next load.
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [watchlistLoading]);

  // load cached scan state — runs once, strictly after mount/hydration.
  // This is the post-hydration counterpart to the plain-default
  // useState calls above for results/rawScanCache/resultsCachedAt/
  // screenMode. Keeping the localStorage reads here (instead of inside
  // the initializers) guarantees the first client render always matches
  // the server's render, eliminating the #418/#423 hydration mismatch.
  useEffect(() => {
    try {
      const s = localStorage.getItem(LS_RESULTS_CACHE_AT);
      if (s) setResultsCachedAt(parseInt(s, 10));
    } catch {}
    try {
      const s = localStorage.getItem(LS_TARGETED_RESULTS_CACHE_AT);
      if (s) setTargetedResultsCachedAt(parseInt(s, 10));
    } catch {}
    try {
      const m = localStorage.getItem(LS_SCREEN_MODE);
      if (m === 'filter' || m === 'rank' || m === 'targeted' || m === 'leaps') setScreenMode(m);
    } catch {}
    try {
      const saved = Number(localStorage.getItem(LS_TARGETED_MIN_CREDIT_RATIO));
      if (Number.isFinite(saved) && saved >= 0 && saved <= 100) setTargetedCreditRatioMin(saved);
    } catch {}
  }, []);

  // TE-0005B: the global Task Status Bar's "Open Results" action links to
  // /screener?mode=<kind> so a completed scan's toast reliably lands the
  // person on the mode that actually holds its results, regardless of
  // whichever mode was last stored in localStorage above. Originally only
  // handled 'rank' (ranked-scan reconnect); broadened here to also handle
  // 'filter' and 'targeted', since CSP/PMCC/CC/BPS-BCS-IC filter-mode scans
  // all set resultsHref: '/screener?mode=filter' and were silently landing
  // on whatever mode was last active instead. Additive only — doesn't
  // change default behavior for anyone arriving without this param.
  useEffect(() => {
    try {
      if (typeof window === 'undefined') return;
      const modeParam = new URLSearchParams(window.location.search).get('mode');
      if (modeParam === 'filter' || modeParam === 'rank' || modeParam === 'targeted' || modeParam === 'leaps') {
        setScreenMode(modeParam);
      }
    } catch {}
  }, []);

  // rawScanCache + results + targetedResults restore — IndexedDB access is
  // async, unlike the synchronous localStorage reads above. rawScanCache
  // (the full per-symbol chain cache, used only for instant re-filtering,
  // never for accounting) and Targeted's own rich per-candidate
  // TargetedScanEntry[] cache are restored exactly as before. SCREENER-
  // RESULTS-0001: `results` (Filtered/Ranked/CSP/CC/PMCC) is now restored
  // via the canonical session cache instead of its own independent
  // IDB_RESULTS_KEY blob — restoreScanSession() runs validateSessionData()
  // internally, so a malformed, cross-strategy, or unknown-schema cached
  // session is rejected and cleared rather than silently trusted. A
  // restored session is marked with cacheProvenance 'idb-cache' by
  // persistScanSession() at write time, so the UI can honestly show it was
  // restored from cache rather than just produced live.
  useEffect(() => {
    // SCREENER-RESULTS-0001 final corrective — both auxiliary IndexedDB
    // caches (rawScanCache and Targeted's own TargetedScanEntry[] cache) used
    // to restore either independently of the canonical session (rawScanCache,
    // unconditionally, before this effect even knew whether a session would
    // validate) or gated only on session MODE (Targeted's cache — "some
    // valid targeted-mode session exists" is not the same guarantee as
    // "THIS specific completed scan's session exists"). Either gap lets a
    // valid, still-current session restore alongside a DIFFERENT run's
    // cached data. Both caches are now written as {sessionId, entries} and
    // restored only when the stored sessionId exactly matches the validated,
    // still-current session's own sessionId — nothing is restored
    // independently of, or merely "compatible with," the canonical session.
    restoreScanSession().then(session => {
      if (!session) {
        setPmccRestoreNotice(consumeScanSessionRestoreNotice());
        return;
      }
      // A scan may have already started (and begun superseding) before
      // this async restore resolves; never let a restored session clobber
      // an already-active one.
      if (activeSessionIdRef.current != null) return;
      activeSessionIdRef.current = session.sessionId;
      setActiveSession(session);
      // TE-0007D corrective — same capture as commitScanSession's own
      // fix; a cache-restored session (page reload, tab reopen) bypasses
      // commitScanSession entirely via this direct setActiveSession call,
      // so without this, a restored session's staleness could never be
      // detected at all -- committedResultsJobId would stay null forever.
      setCommittedResultsJobId(getScreenerJobState().lastResultsAffectingJobId);
      if (session.requestedStrategy === 'csp' && session.mode === 'rank' && session.ruleSnapshot) {
        setFilteredSort({ primary: 'score', secondary: session.ruleSnapshot.rankSecondary });
      }
      // rawScanCache feeds applyRules() directly — executable state, not
      // just display — so an exact sessionId match is required regardless
      // of mode. SCREENER-RESULTS-0001 final corrective (race) — these
      // idbGet() reads are async and can resolve well after this restore
      // effect returns. A new scan may start (and supersede `session`) in
      // that window; comparing only cached.sessionId === session.sessionId
      // is not enough, because `session` is a closed-over local — it never
      // changes even after activeSessionIdRef.current has moved on to a
      // newer scan. Each callback must also re-check
      // activeSessionIdRef.current === session.sessionId at resolution time,
      // the same live check commitScanSession/isScanCurrent use elsewhere,
      // so a since-superseded restore can never adopt its own stale cache.
      // Array.isArray(...entries) guards against a malformed/corrupted
      // IndexedDB record being trusted as real cache data.
      idbGet<{ sessionId: string; entries: RawScanEntry[] }>(IDB_RAW_SCAN_KEY).then(cached => {
        if (
          cached &&
          Array.isArray(cached.entries) &&
          cached.sessionId === session.sessionId &&
          activeSessionIdRef.current === session.sessionId
        ) {
          setRawScanCache(cached.entries);
        }
      });
      if (session.mode === 'targeted' && session.requestedStrategy === 'spreads') {
        idbGet<{ sessionId: string; entries: TargetedScanEntry[] }>(IDB_TARGETED_RESULTS_KEY).then(cachedTargeted => {
          if (
            cachedTargeted &&
            Array.isArray(cachedTargeted.entries) &&
            cachedTargeted.sessionId === session.sessionId &&
            activeSessionIdRef.current === session.sessionId
          ) {
            setTargetedResults(cachedTargeted.entries);
          }
        });
      } else {
        setResults(session.results);
        if (session.cachedAt != null) setResultsCachedAt(session.cachedAt);
      }
    });
  }, []);

  // LEAPS-0003: separate, simpler restoration -- see the doc comment on
  // persistLeapsSession/restoreLeapsSession for why this deliberately
  // isn't folded into the ScreenerScanSession restore above.
  useEffect(() => {
    restoreLeapsSession().then(session => {
      if (!session) return;
      setLeapsResults(session.results as typeof leapsResults);
      setLeapsScanComplete(true);
      setLeapsDeltaMin(session.filters.deltaMin);
      setLeapsDeltaMax(session.filters.deltaMax);
      setLeapsDteMin(session.filters.dteMin);
      if (session.filters.dteMax != null) setLeapsDteMax(session.filters.dteMax);
      setLeapsOiMin(session.filters.oiMin);
      setLeapsExtrinsicPctMax(session.filters.extrinsicPctMax);
      if (session.scanBounds) setLeapsScanBounds(session.scanBounds);
    });
  }, []);

  // ── OE-0002A/B: activate the existing Opportunity Engine foundation, and
  // publish to the Recommendation Service ──────────────────────────────────
  // Runs whenever `results` changes -- i.e. after runScreen/runPMCCScan/
  // runCspScan complete a real scan (or the cache-restore effect above loads
  // a previous real scan). Sends the real, current ScreenResult[] through
  // the existing, unmodified /api/autopilot/recommendations route to get a
  // real DecisionAnalysis[], then through the existing, unmodified
  // buildOpportunityRecommendations() (OE-0001's adapter + ranker,
  // untouched) for this page's own display. No mock/fixture data, no new
  // scoring -- this effect only orchestrates already-approved production
  // code.
  //
  // CES-0001 (OE-0002B): this page is a *producer* of recommendations, not
  // their owner (Architectural Principle 6) -- it announces the same real,
  // unranked DecisionAnalysis[] to lib/recommendations/RecommendationService
  // so any consumer (today, the Dashboard) can read the current set without
  // this page knowing that consumer exists. Publishing is a side effect of
  // this page's own existing pipeline, not a second computation of it.
  // SCREENER-RESULTS-0001 — Best Opportunities trust boundary. Two changes
  // from the prior version: (1) the trigger/gate is
  // shouldGenerateRecommendationsForSession(activeSession, activeSessionId)
  // — never for a running, stopped, errored, stale, empty, or restored-
  // invalid session, so a superseded or still-in-flight scan can never
  // populate this panel; (2) only QUALIFIED results from that same
  // completed session are sent, never the full qualified+disqualified
  // `results` array the previous version sent — a disqualified/rejected
  // candidate must never be able to surface here. The financial
  // scoring/ranking itself (the API route, buildOpportunityRecommendations)
  // is completely unmodified; only which results may reach it changed.
  useEffect(() => {
    let cancelled = false;
    const eligible = shouldGenerateRecommendationsForSession(activeSession, activeSessionIdRef.current);

    // TE-0007D corrective — this used to unconditionally clear
    // opportunityRecommendations the instant eligible became false for
    // ANY reason, including "activeSession.status === 'running'" (a
    // refresh of the same session in flight). That's the exact same
    // user-facing defect this file's own comments already document as
    // "now fixed" for an older version of this UI (stale/prior valid
    // results should stay visible during a refresh), reintroduced here.
    // This does NOT weaken the real safety rule
    // shouldGenerateRecommendationsForSession enforces (never GENERATE
    // new recommendations for a running session's own in-flight data) --
    // it only avoids WIPING already-valid prior recommendations while
    // that new session is still running. Explicitly excludes PMCC (which
    // shouldGenerateRecommendationsForSession always excludes regardless
    // of status) from the bypass -- switching directly into a PMCC scan
    // must still clear immediately, not leave stale non-PMCC
    // recommendations visible for the scan's duration.
    const isJustRefreshing = activeSession?.status === 'running' && activeSession.requestedStrategy !== 'pmcc';
    if (!eligible && !isJustRefreshing) {
      setOpportunityRecommendations([]);
      setOpportunityGeneratedAt(undefined);
      setOpportunitySkipped([]);
      setOpportunityState('idle');
      setOpportunityError('');
      clearRecommendations();
      return;
    }
    if (!eligible || !activeSession || activeSession.requestedStrategy === 'pmcc') {
      return;
    }

    // CSP-WORKFLOW-0001 core correction (BLOCKER-01) — Best Opportunities
    // requires BOTH strong market qualification (strict QUALIFIED, not the
    // QUALIFIED_WITH_LIQUIDITY_WARNING borderline-liquidity tier) AND
    // verified account eligibility (ELIGIBLE). A market-qualified-but-
    // unaffordable/unverified/no-account-selected CSP contract stays
    // `qualified: true` (visible in the ordinary Qualified list — see
    // runCspChecklist) but must not be sent into the recommendation
    // pipeline that feeds Best Opportunities. Other strategies are
    // unaffected: cspMarketQualification/cspAccountEligibility are
    // undefined for them, so this filter reduces to the prior
    // `r.qualified` behavior exactly.
    const qualifiedResults = activeSession.results.filter(r => {
      if (!r.qualified) return false;
      const c = r.bestCandidate;
      if (c?.ccResearch) return false; // CC-RESEARCH-0001: research results never feed Best Opportunities
      if (c?.cspMarketQualification === undefined) return true; // non-CSP strategy, unchanged
      return isBestOpportunitiesEligible(
        c.cspMarketQualification,
        c.cspAccountEligibility ?? 'CAPITAL_UNVERIFIED',
        c.cspModeQualification ?? 'NOT_APPLICABLE',
        c.cspDeltaTargetPassing ?? false,
        (c.shortOI ?? 0) > 0,
      );
    });
    if (qualifiedResults.length === 0) {
      setOpportunityRecommendations([]);
      setOpportunityGeneratedAt(undefined);
      setOpportunitySkipped([]);
      setOpportunityState('idle');
      setOpportunityError('');
      clearRecommendations();
      return;
    }

    setOpportunityState('loading');
    setOpportunityError('');
    const abortController = new AbortController();

    (async () => {
      try {
        // WA-0005: adapt once, then send compact byte-bounded batches so an
        // exhaustive scan cannot exceed the deployment request-body limit.
        // The modern scan-session gate above remains authoritative: only the
        // qualified/account-eligible results from this completed session are
        // submitted.
        const body = await evaluateScreenResultsInBatches(qualifiedResults, {
          signal: abortController.signal,
        });

        const { recommendations, generatedAt, skipped } = opportunityRecommendationsFromApiResponse(body);
        const rawAnalyses: DecisionAnalysis[] = body?.result?.recommendations ?? [];

        // The session may have been superseded while this request was in
        // flight — a stale response must never publish through to a newer
        // session's display.
        if (!cancelled && shouldGenerateRecommendationsForSession(activeSession, activeSessionIdRef.current)) {
          setOpportunityRecommendations(recommendations);
          setOpportunityGeneratedAt(generatedAt);
          setOpportunitySkipped(skipped);
          setOpportunityEvaluatedCount(qualifiedResults.length);
          setOpportunityState('loaded');
          publishRecommendations(rawAnalyses, generatedAt);
        }
      } catch (e: any) {
        if (!cancelled && e?.name !== 'AbortError') {
          // TE-0007D corrective — this used to unconditionally clear both
          // the local opportunityRecommendations state AND
          // RecommendationService's separate module-level state on ANY
          // fetch failure, including a refresh's recommendation fetch
          // failing while its own raw scan succeeded. That wiped prior
          // valid recommendations the real Ranked Scan orchestration test
          // explicitly requires stay visible alongside a genuine failure
          // notice. Local state: only clear when there's nothing valid to
          // preserve in the first place. RecommendationService: always
          // publish the real failure via failRecommendationsEvaluation
          // (not clearRecommendations, which resets to idle/no-error) --
          // that service is a separate consumer-facing signal (used
          // elsewhere in the app) and must always accurately reflect a
          // genuine failure, regardless of this component's own local
          // display/preservation logic.
          if (opportunityRecommendations.length === 0) {
            setOpportunityRecommendations([]);
            setOpportunityGeneratedAt(undefined);
            setOpportunitySkipped([]);
          }
          const message = e?.message ?? 'Unable to load ranked opportunities.';
          setOpportunityError(message);
          setOpportunityState('error');
          failRecommendationsEvaluation(message);
        }
      }
    })();

    return () => { cancelled = true; abortController.abort(); };
  }, [activeSession]);

  const clearResultsCache = () => {
    setResults([]); setRawScanCache([]); setResultsCachedAt(null); setTargetedResults([]); setTargetedResultsCachedAt(null); setLeapsResults([]); setLeapsScanCompletedAt(null); setLeapsScanComplete(false);
    // SCREENER-RESULTS-0001 corrective — this used to clear every OTHER
    // cache key (raw scan, legacy results, targeted results) but never the
    // canonical session cache itself, and never the in-memory
    // activeSession/activeSessionIdRef either. A "cleared" scan's session
    // could therefore still be sitting in IndexedDB and reappear — with its
    // now-stale accounting summary and launcher highlight still attached —
    // on the very next page load's restore effect, even though every other
    // trace of that scan had just been wiped.
    setActiveSession(null);
    activeSessionIdRef.current = null;
    clearScanSessionCache();
    clearLeapsSessionCache();
    try { localStorage.removeItem(LS_RESULTS_CACHE_AT); localStorage.removeItem(LS_TARGETED_RESULTS_CACHE_AT); } catch {}
    idbDel(IDB_RAW_SCAN_KEY);
    idbDel(IDB_RESULTS_KEY);
    idbDel(IDB_TARGETED_RESULTS_KEY);
  };
  // TE-0007: handlePmccChange/handleCspChange removed — there is no
  // separate PMCC/CSP ticker state left to change; both strategies read
  // `opportunityUniverse`, updated via handleTickersChange above.
  // Hide-only toggle: can only narrow ccEligibleHoldings (verified by the
  // API), never introduce a symbol that lacks verified coverage -- the
  // ticket's "manual symbol filter must never add an uncovered symbol."
  const toggleCcSymbol = (symbol: string) => {
    setCcHiddenSymbols(prev => prev.includes(symbol) ? prev.filter(s => s !== symbol) : [...prev, symbol]);
  };
  // TE-0007: whether the Opportunity Universe is currently narrowing the CC
  // scan below what's actually eligible -- drives the explicit "Scan all
  // eligible holdings" override control (never invented capacity, only
  // ever a wider view of the SAME verified `ccEligibleHoldings`).
  const ccAllScannableHoldings = useMemo(
    () => ccEligibleHoldings.filter(h => h.availableCoveredContracts > 0 && !ccHiddenSymbols.includes(h.symbol)),
    [ccEligibleHoldings, ccHiddenSymbols]
  );
  const ccUniverseNarrowsCc = useMemo(
    () => opportunityUniverse.length > 0 && ccAllScannableHoldings.some(h => !opportunityUniverse.includes(h.symbol)),
    [opportunityUniverse, ccAllScannableHoldings]
  );
  const showLoadPrompt = (state: Omit<LoadPromptState, 'show'>) => { setLoadPrompt({ show: true, ...state }); };

  const parseTickers = normalizeTickerInput;

  const downloadCSV = () => {
    const csv = (value: unknown) => `"${String(value ?? '').replace(/"/g, '""')}"`;
    if (activeSession?.mode === 'targeted' && activeSession.requestedStrategy === 'spreads') {
      const snapshot = activeSession.targetedSnapshot;
      const headers = ['Symbol','Strategy','Expiration','DTE','Short Put Strike','Long Put Strike','Short Call Strike','Long Call Strike','Credit','Call Credit','Credit Ratio %','Call Credit Ratio %','POP %','ROC %','Scan Minimum Credit/Risk %','Scan Preset','Credit/Risk Manually Overridden'];
      const rows = targetedResults.map(entry => {
        const c = entry.candidate;
        const callRatio = typeof c.callCredit === 'number' && typeof c.callWidth === 'number' && c.callWidth > 0 ? c.callCredit / c.callWidth : null;
        const launch = entry.scanMinimumCreditRatio ?? snapshot?.minimumCreditRatio ?? 0;
        return [entry.symbol, entry.strategy, entry.expiration, entry.dte, c.shortStrike, c.longStrike, c.shortCallStrike ?? '', c.longCallStrike ?? '', c.credit, c.callCredit ?? '', c.creditRatio * 100, callRatio == null ? '' : callRatio * 100, c.pop, c.roc, launch * 100, entry.scanPreset ?? snapshot?.preset ?? '', entry.creditRatioOverride ?? snapshot?.creditRatioOverride ?? false ? 'YES' : 'NO'].map(csv).join(',');
      });
      const blob = new Blob([[headers.join(','), ...rows].join('\n')], { type: 'text/csv' });
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `targeted-screen-${new Date().toISOString().split('T')[0]}.csv`; a.click();
      return;
    }
    if (activeSession?.requestedStrategy === 'csp') {
      const blob = new Blob([buildCspCsv(results, viewSession ?? activeSession)], { type: 'text/csv' });
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `csp-screen-${new Date().toISOString().split('T')[0]}.csv`; a.click();
      return;
    }
    // CSP-WORKFLOW-0001 core-correction (BLOCKER-04) — Candidate ID is the
    // canonical ScreenResult.candidateId, so a CSV row for one CSP contract
    // is unambiguously traceable back to it even when other columns alone
    // wouldn't disambiguate (e.g. two rows with the same strike text but
    // different expirations after manual sorting/filtering downstream).
    const headers = ['Candidate ID','Symbol','Strategy','Trend','Trend Subtype','Trend Confidence','Qualified','Price','IVR','Expiration','DTE','Short Put Strike','Long Put Strike','Put Width','Short Call Strike','Long Call Strike','Call Width','Short Delta','Credit','ROC%','POP%','Short OI','Long OI','Total Credit','Earnings Date','Fail Reasons','PMCC Qualification','PMCC Readiness','PMCC Action','PMCC Decision Version','PMCC Entry Mode','PMCC Failed Gates','PMCC Warning Gates','PMCC Long Quote Status','PMCC Long Quote At','PMCC Short Quote Status','PMCC Short Quote At'];
    const rows = results.map(r => {
      const c = r.bestCandidate;
      const d = r.pmccDecision;
      const pair = r.pmccPair;
      return [r.candidateId||'',r.symbol,r.strategy,r.trendResult?.trend||'',r.trendResult?.subtype||'',r.trendResult?.confidence!=null?r.trendResult.confidence.toFixed(0)+'%':'',r.qualified?'YES':'NO',r.price?.toFixed(2)||'',r.ivr?.toFixed(1)||'',c?.expiration||'',c?.dte||'',c?.shortStrike||'',c?.longStrike||'',c?.spreadWidth||'',c?.shortCallStrike||'',c?.longCallStrike||'',c?.callWidth||'',c?.shortDelta?.toFixed(2)||'',c?.credit?.toFixed(2)||'',c?.roc?.toFixed(0)||'',c?.pop?.toFixed(0)||'',c?.shortOI||'',c?.longOI||'',c?.totalCredit?.toFixed(2)||'',r.earningsDate||'',r.failReasons.join('; '),d?.qualification||'',d?.readiness||'',d?.action||'',d?.policyVersion||'',d?.entryMode||'',d?.gates.filter(g=>g.status==='fail').map(g=>g.code).join('; ')||'',d?.gates.filter(g=>g.status==='warning').map(g=>g.code).join('; ')||'',pair?.longLeg.quote.status||'',pair?.longLeg.quote.quoteTimestamp||'',pair?.shortLeg.quote.status||'',pair?.shortLeg.quote.quoteTimestamp||''].map(csv).join(',');
    });
    const blob = new Blob([[headers.join(','),...rows].join('\n')], { type: 'text/csv' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `hunter-screen-${new Date().toISOString().split('T')[0]}.csv`; a.click();
  };

    // ── Apply rules client-side against cached raw scan data ──────────────────
  // Called instead of runScreen when rules change but tickers haven't changed.
  // Zero API calls — instant re-filter.
    // ── Apply rules client-side against cached raw scan data ──────────────────
  // SCREENER-RESULTS-0001 — this was the clearest case of an "independent
  // page-level result collection that can disagree with the session": it
  // called setResults() directly from a recompute over rawScanCache,
  // entirely bypassing session accounting. It now derives a fresh session
  // from the SAME scope/plan as whatever session is currently active
  // (rules changed, not the universe), so the accounting bar stays correct
  // through a rules-only re-filter. A plannedScanSymbols member NOT present
  // in rawScanCache (it never successfully raw-scanned originally — either
  // a trend-gate zero-candidate evaluation or a real chain-fetch failure)
  // carries forward that SAME original outcome, since new rules cannot
  // retroactively change whether a chain fetch that already happened
  // succeeded.
  const applyRules = useCallback((sRules: RulesType, eRules: RulesType, sLabel?: string, eLabel?: string) => {
    if (rawScanCache.length === 0) return;
    const priorSession = activeSession;
    if (!priorSession || priorSession.mode !== 'filter' || priorSession.requestedStrategy !== 'spreads') return;

    let session = beginScanSession({ mode: 'filter', requestedStrategy: 'spreads', scope: priorSession.scope, keepResultFilters: true });
    const rawBySymbol = new Map(rawScanCache.map(entry => [entry.symbol, entry]));
    for (const symbol of session.plannedScanSymbols) {
      const entry = rawBySymbol.get(symbol);
      if (entry) {
        try {
          const result = runChecklist(entry.symbol, entry.strategy, entry.metrics, entry.chainData, entry.price, sRules, entry.trendResult, sLabel, eRules, eLabel);
          session = recordSymbolEvaluated(session, symbol, [result]);
        } catch (e: any) {
          session = recordSymbolFailed(session, symbol, 'MARKET_DATA_REQUEST_FAILED');
        }
      } else {
        const priorOutcome = priorSession.symbolOutcomes.find(o => o.symbol === symbol);
        if (priorOutcome?.status === 'failed') {
          session = recordSymbolFailed(session, symbol, priorOutcome.reasonCode ?? 'MARKET_DATA_REQUEST_FAILED');
        } else {
          session = recordSymbolEvaluated(session, symbol, [], { reasonCode: 'NO_QUALIFYING_CANDIDATE' });
        }
      }
    }

    session = completeSession(session);
    const finalSession = session;
    commitScanSession(finalSession, () => {
      const sortedResults = [...finalSession.results].sort((a, b) => {
        if (a.qualified && !b.qualified) return -1;
        if (!a.qualified && b.qualified) return 1;
        // CSP-WORKFLOW-0001 core-correction (BLOCKER-03) — for CSP results,
        // cspScore.total is the authoritative sort key, not ivr. A missing
        // (UNAVAILABLE) score sorts after any available score, never as if
        // it scored 0.
        const aCsp = a.bestCandidate?.strategy === 'CSP' ? a.bestCandidate.cspScore : undefined;
        const bCsp = b.bestCandidate?.strategy === 'CSP' ? b.bestCandidate.cspScore : undefined;
        if (aCsp || bCsp) {
          const aScore = aCsp?.scoreStatus === 'AVAILABLE' ? aCsp.total : null;
          const bScore = bCsp?.scoreStatus === 'AVAILABLE' ? bCsp.total : null;
          if (aScore == null && bScore == null) return (b.ivr ?? 0) - (a.ivr ?? 0);
          if (aScore == null) return 1;
          if (bScore == null) return -1;
          return bScore - aScore;
        }
        return (b.ivr ?? 0) - (a.ivr ?? 0);
      });
      setResults(sortedResults);
      const applyTs = Date.now();
      setResultsCachedAt(applyTs);
      persistScanSession(finalSession);
      try {
        localStorage.setItem(LS_RESULTS_CACHE_AT, String(applyTs));
      } catch {}
    });
  }, [rawScanCache, activeSession]);

  // Live update when rules change
  useEffect(() => {
    if (rawScanCache.length > 0 && screenMode === 'filter') {
      applyRules(runtimeStockRules, runtimeEtfRules, stockPresetLabel, etfPresetLabel);
    }
  }, [runtimeStockRules, runtimeEtfRules, rawScanCache, screenMode, stockPresetLabel, etfPresetLabel, applyRules]);
  const runScreen = async (sRules: RulesType, eRules: RulesType, sLabel?: string, eLabel?: string, modeOverride?: 'filter' | 'rank' | 'targeted') => {    setError('');
    clearResultsCache();

    const activeSymbols = tickers.filter(t => t.active).map(t => t.symbol);

    if (!activeSymbols.length) {
      setError('No active tickers in watchlist. Check the box next to a ticker to include it in the scan.');
      return;
    }

    setRuntimeStockRules(sRules);
    setRuntimeEtfRules(eRules);
    setLoading(true);

    // Rank mode now runs through startRankedScan (useRankedScan) with its own
    // task-manager-backed job tracking; this function's only live caller path
    // today is Filter mode, so the job is tagged 'filter' here.
    startScreenerJob({
      kind: 'filter', label: 'Screener scan', total: activeSymbols.length,
      status: 'Starting scan...', resultsHref: '/screener?mode=filter',
    });
    const pushStatus = (label: string) => { setStatus(label); updateScreenerJob({ status: label, phase: 'running' }); };

    // SCREENER-RESULTS-0001 — 'spreads' session; a whole-watchlist scan has
    // no capacity-style eligibility gate, so eligibleSymbols === the
    // universe itself (every selected symbol is planned). `session` is
    // threaded through the loop below as a local variable (never touched
    // directly by page.tsx — only via the validated transition functions)
    // and only committed to React state at completion/error, via
    // commitScanSession()'s stale check.
    const sessionMode: ScreenerScanMode = modeOverride === 'rank' ? 'rank' : 'filter';
    // EXCLUDE-HELD-0001 -- resolved BEFORE beginScanSession, so an
    // excluded symbol is never scanned at all (no wasted chain/quote/
    // trend reads), and shows up in the accounting as a genuine,
    // named scope exclusion rather than a silently-dropped result.
    const heldSymbolsForScreen = excludeHeldPositions
      ? new Set((await loadPortfolioTickers()).current)
      : null;
    const eligibleForScreen = heldSymbolsForScreen
      ? activeSymbols.filter(s => !heldSymbolsForScreen.has(s))
      : activeSymbols;
    let session = beginScanSession({
      mode: sessionMode,
      requestedStrategy: 'spreads',
      scope: { universeSymbols: activeSymbols, eligibleSymbols: eligibleForScreen },
      scopeExclusionReasonCode: heldSymbolsForScreen
        ? (symbol: string) => (heldSymbolsForScreen.has(symbol) ? 'EXCLUDED_HELD_POSITION' : 'EXCLUDED_BY_SCAN_SCOPE')
        : undefined,
    });
    const loopSymbols = session.plannedScanSymbols;

    try {
      pushStatus('Getting access token...');
      const token = await getAccessToken();

      pushStatus('Fetching market metrics...');
      const metricsArray = await getMarketMetrics(loopSymbols, token);

      const metricsMap = Object.fromEntries(metricsArray.map((m: any) => [m.symbol, m]));

      const scanCache: RawScanEntry[] = [];

      // getChain uses the appropriate rule set for DTE filtering — pass stock rules as base,
      // runChecklist will auto-select ETF rules internally per ticker
      const getChainRules = (isEtfTicker: boolean) => isEtfTicker ? eRules : sRules;

      // Scan active watchlist tickers — one loop, but Filter and Rank modes
      // diverge in shape: Filter still uses the trend-gated "smart skip" (one
      // recommended strategy per ticker, NO_TRADE skips it entirely). Rank
      // mode is exhaustive — every strategy, every qualifying strike, every
      // expiration, no trend gate — because "ranked" means score sorts the
      // full candidate set rather than a single curated pick per symbol.
      // Trend is still fetched for Rank mode (used for the trend-alignment
      // badge and momentum scoring) but never used to skip a ticker.
      const isRankMode = (modeOverride ?? screenMode) === 'rank';

      // SCAN-RATE-LIMIT-0001 -- fetch phase runs every symbol concurrently
      // (rate-limited per actual read call, not per symbol), then a plain
      // sequential fold phase applies session updates in original symbol
      // order below. Splitting it this way means session's own
      // read-current-value/reassign update pattern is never touched from
      // more than one place at a time -- concurrent workers only ever
      // return their outcome, they never mutate session directly.
      type SpreadsWorkerOutcome =
        | { kind: 'evaluated'; symbol: string; results: ScreenResult[]; reasonCode?: ScreenerReasonCode }
        | { kind: 'failed'; symbol: string; reasonCode: ScreenerReasonCode };
      const spreadsReadLimiter = createReadRateLimiter();
      let completedCount = 0;
      const runSpreadsSymbolWorker = async (symbol: string): Promise<SpreadsWorkerOutcome> => {
        const classification = await spreadsReadLimiter.schedule(() => withRetry(() => classifyUnderlying(symbol, token)));
        const isEtfTicker = classification === 'index' || classification === 'etf';
        let trendResult: TrendResult | undefined;
        try { trendResult = await spreadsReadLimiter.schedule(() => withRetry(() => getTrend(symbol, isEtfTicker))); } catch (e) { console.warn(e); }

        let outcome: SpreadsWorkerOutcome;
        if (!isRankMode && (!trendResult || trendResult.strategy === 'NO_TRADE')) {
          outcome = { kind: 'evaluated', symbol, results: [], reasonCode: 'NO_QUALIFYING_CANDIDATE' };
        } else {
          try {
            const metrics = metricsMap[symbol] || { symbol, ivRank: null, earningsExpectedDate: null };
            const rankDteWindow = isRankMode ? { min: RANK_SCAN_DTE_MIN, max: RANK_SCAN_DTE_MAX } : undefined;
            const [chainData, price] = await Promise.all([
              spreadsReadLimiter.schedule(() => withRetry(() => getChain(symbol, token, getChainRules(isEtfTicker), rankDteWindow))),
              spreadsReadLimiter.schedule(() => withRetry(() => getQuote(symbol, token))),
            ]);
            if (isRankMode) {
              scanCache.push({ symbol, strategy: trendResult?.strategy === 'NO_TRADE' ? 'BPS' : (trendResult?.strategy ?? 'BPS'), metrics, chainData, price, trendResult, rules: sRules, etfRules: eRules });
              const candidates = exploreAllCandidatesForRank(symbol, metrics, chainData, price, sRules, trendResult, isEtfTicker, eRules, sLabel, eLabel);
              outcome = candidates.length > 0
                ? { kind: 'evaluated', symbol, results: candidates }
                : { kind: 'evaluated', symbol, results: [], reasonCode: 'NO_QUALIFYING_CANDIDATE' };
            } else if (trendResult) {
              const s = trendResult.strategy as 'BPS' | 'BCS' | 'IC';
              scanCache.push({ symbol, strategy: s, metrics, chainData, price, trendResult, rules: sRules, etfRules: eRules });
              const result = runChecklist(symbol, s, metrics, chainData, price, sRules, trendResult, sLabel, eRules, eLabel);
              outcome = { kind: 'evaluated', symbol, results: [result] };
            } else {
              outcome = { kind: 'evaluated', symbol, results: [] };
            }
          } catch (e: any) {
            // Real acquisition failure — recorded as 'failed' with an explicit
            // reason, never fabricated into a synthetic ScreenResult that
            // would silently sit alongside genuine evaluations.
            outcome = { kind: 'failed', symbol, reasonCode: 'MARKET_DATA_REQUEST_FAILED' };
          }
        }
        // Progress reflects real completions, not dispatch order -- with
        // concurrent workers, dispatch happens in one synchronous burst,
        // so updating status/progress at dispatch time would make the bar
        // jump to 100% instantly while work is still actually in flight.
        completedCount += 1;
        pushStatus(`Scanning ${symbol} (${completedCount}/${loopSymbols.length})...`);
        updateScreenerJob({ progressCurrent: completedCount });
        return outcome;
      };
      const spreadsOutcomes = await Promise.all(loopSymbols.map(symbol => runSpreadsSymbolWorker(symbol)));
      for (const outcome of spreadsOutcomes) {
        session = outcome.kind === 'failed'
          ? recordSymbolFailed(session, outcome.symbol, outcome.reasonCode)
          : recordSymbolEvaluated(session, outcome.symbol, outcome.results, outcome.reasonCode ? { reasonCode: outcome.reasonCode } : undefined);
      }

      session = completeSession(session);
      const sortedResults = [...session.results];
      if (sessionMode === 'rank') {
        // Sort by score descending; no-candidate results go to the bottom
        sortedResults.sort((a, b) => {
          const sA = scoreCandidate(a, rankConfig)?.score ?? 0;
          const sB = scoreCandidate(b, rankConfig)?.score ?? 0;
          return sB - sA;
        });
      } else {
        sortedResults.sort((a, b) => {
          if (a.qualified && !b.qualified) return -1;
          if (!a.qualified && b.qualified) return 1;
          // CSP-WORKFLOW-0001 core-correction (BLOCKER-03) — cspScore.total
          // is the authoritative CSP sort key; a missing (UNAVAILABLE) score
          // sorts after any available score, never as if it scored 0.
          const aCsp = a.bestCandidate?.strategy === 'CSP' ? a.bestCandidate.cspScore : undefined;
          const bCsp = b.bestCandidate?.strategy === 'CSP' ? b.bestCandidate.cspScore : undefined;
          if (aCsp || bCsp) {
            const aScore = aCsp?.scoreStatus === 'AVAILABLE' ? aCsp.total : null;
            const bScore = bCsp?.scoreStatus === 'AVAILABLE' ? bCsp.total : null;
            if (aScore == null && bScore == null) return (b.ivr ?? 0) - (a.ivr ?? 0);
            if (aScore == null) return 1;
            if (bScore == null) return -1;
            return bScore - aScore;
          }
          return (b.ivr ?? 0) - (a.ivr ?? 0);
        });
      }

      // SCREENER-RESULTS-0001 corrective — rawScanCache and its IndexedDB
      // mirror used to be written here, BEFORE commitScanSession's stale
      // check, so a superseded scan's late scanCache could still land in
      // rawScanCache/IDB_RAW_SCAN_KEY and silently feed a later
      // applyRules() re-filter even though its session commit was rejected.
      // Moved inside the commit callback so a stale scan's cache write is
      // rejected by the exact same gate as everything else it produced.
      // SCREENER-RESULTS-0001 final corrective — the IndexedDB record is now
      // tagged with the owning session's sessionId. rawScanCache feeds
      // applyRules() directly (executable state, not just display), so on
      // restore it must be provably the SAME scan's data, not merely
      // "whatever the last write happened to be" — see the restore effect
      // below, which now requires an exact sessionId match.
      const committed = commitScanSession(session, () => {
        setRawScanCache(scanCache);
        idbSet(IDB_RAW_SCAN_KEY, { sessionId: session.sessionId, entries: scanCache }); // IndexedDB — full chain data can exceed localStorage's quota
        setResults(sortedResults);
        const cacheTs = Date.now();
        setResultsCachedAt(cacheTs);
        persistScanSession(session);
        try {
          localStorage.setItem(LS_RESULTS_CACHE_AT, String(cacheTs));
        } catch {}
        completeScreenerJob({
          resultCount: sortedResults.length,
          status: `${sortedResults.length} result${sortedResults.length === 1 ? '' : 's'} ready`,
          resultsHref: '/screener?mode=filter',
        });
      });
      if (!committed) {
        // Superseded by a newer scan while this one was in flight — its
        // results (and its rawScanCache) must never overwrite whatever the
        // newer session is showing. Nothing more to do; the newer scan owns
        // the UI now.
      }
    } catch (e: any) {
      // SCREENER-RESULTS-0001 corrective — a superseded scan's own catch
      // must not clobber the newer scan's loading/status/error/job state.
      if (isScanCurrent(session)) {
        setError(e.message);
        failScreenerJob(e.message);
      }
      const reasonCode: ScreenerReasonCode = /token/i.test(e?.message ?? '') ? 'ACCESS_TOKEN_UNAVAILABLE' : 'MARKET_DATA_REQUEST_FAILED';
      try {
        session = errorSession(session, reasonCode);
        commitScanSession(session);
      } catch { /* session already terminal (e.g. a supersession raced this catch) */ }
    } finally {
      // SCREENER-RESULTS-0001 corrective — same staleness guard: a
      // superseded scan's finally block must not reset loading/status back
      // to idle after a newer scan has already set them for itself.
      if (isScanCurrent(session)) {
        setStatus('');
        setLoading(false);
      }
    }
  };

  // Scan PMCC using the canonical Opportunity Universe — entirely separate
  // action from runScreen/Run Hunter. A PMCC scan replaces and isolates
  // prior strategy results. TE-0007: no longer reads a separate PMCC-only
  // ticker list; uses the same normalized array every other strategy
  // button reads.
  // TE-0007 fix: this discovery logic used to live only inside runPMCCScan,
  // meaning it only ran AFTER the user opened the short-leg config modal
  // and clicked "RUN PMCC SCAN ->" -- so a portfolio with zero eligible
  // held long calls still showed a full config modal with nothing
  // meaningful to configure, before finally reporting "no eligible calls".
  // Extracted so the FIND PMCCs button itself can check eligibility FIRST
  // and skip opening the modal entirely when there's nothing to scan --
  // confirmed via LauncherSelectedState.test.tsx and
  // UnifiedStrategyLauncher.test.tsx, both of which expect the "No eligible
  // held long calls..." message to appear directly, with no
  // "RUN PMCC SCAN ->" button ever rendered, when the portfolio has no
  // PMCC-eligible long calls.
  const discoverHeldPmccCandidates = async (shortDteMin: number, shortDteMax: number) => {
    const pmcc = opportunityUniverse;
    const dte = { shortMin: shortDteMin, shortMax: shortDteMax, longMin: 0, longMax: 10_000 };
    // PMCC-MODAL-ALWAYS-OPEN-0001 (Ian): 'zero eligible positions' and
    // 'we couldn't verify your account' are different KINDS of problem,
    // not different severities of the same one. A validation/technical
    // failure means the data itself is unverified -- that still blocks
    // the modal from opening at all, same as before. Only a genuine,
    // verified zero-eligible result gets the 'reason: empty' tag that
    // lets the modal open and show its own empty-state banner.
    if (!isValidPmccDteRanges(dte)) {
      return { ok: false as const, reason: 'technical' as const, error: 'PMCC DTE ranges are invalid. Each minimum must be zero or greater and no larger than its maximum.' };
    }
    try {
      await refreshPortfolioRef.current?.();
      await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
    } catch (refreshError: any) {
      return { ok: false as const, reason: 'technical' as const, error: refreshError?.message ?? 'Unable to refresh active portfolio holdings for PMCC discovery.' };
    }
    const heldSnapshot = ccCapacityShadowSnapshotRef.current;
    const discoveryRange = { shortMin: dte.shortMin, shortMax: dte.shortMax, longMin: 0, longMax: 10_000 };
    const discoveredSelection = heldSnapshot?.freshness === 'current' && heldSnapshot.dataQuality.status === 'ok'
      ? selectHeldPmccLongCandidates(heldSnapshot, discoveryRange)
      : selectHeldPmccLongCandidatesFromPositions(pmccPortfolioPositionsRef.current, discoveryRange);
    // PMCC-NO-UNIVERSE-0001 (Dean/Ian): PMCC scans what you already hold,
    // not a research candidate list -- the Opportunity Universe doesn't
    // apply here. Every eligible held long call is always shown; the
    // Opportunity Universe never narrows this.
    const heldCandidates = discoveredSelection.candidates;
    const heldSelection = { ...discoveredSelection, candidates: heldCandidates };
    const scanSymbols = Array.from(new Set(heldCandidates.map(candidate => candidate.underlyingSymbol)));
    if (!scanSymbols.length) {
      // Dedupe by symbol+reason -- a position-level exclusion list can
      // repeat the same reason across several positions of the same
      // symbol; the trader needs the distinct reasons, not every row.
      const distinctExclusions = Array.from(
        new Map(discoveredSelection.exclusions.map(e => [`${e.symbol}::${e.reason}`, e])).values(),
      );
      return {
        ok: false as const,
        reason: 'empty' as const,
        error: 'No eligible held long calls were found in the active portfolio.',
        exclusions: distinctExclusions,
      };
    }
    return { ok: true as const, dte, heldCandidates, heldSelection, scanSymbols };
  };

  // PMCC-HELD-BREAKEVEN-0001B-1: refresh path shared by the card's Refresh Portfolio action.
  const refreshHeldPortfolio = async () => {
    // No refresh function wired (provider absent): that is a failure, never a "refreshed" claim.
    if (!refreshPortfolioRef.current) throw new Error('Portfolio refresh is unavailable');
    await refreshPortfolioRef.current();
  };

  // FIND PMCCs entry point, extracted from the launcher's onClick so the pre-modal cost-basis error can
  // reopen it exactly once per click. discoverHeldPmccCandidates already refreshes the portfolio itself.
  const launchPmccDiscovery = () => {
    // PMCC-DISCOVERY-ASYNC-0001: open immediately, discover
    // in the background -- see the state comment above for
    // why this was previously a 5-10 second blocking wait.
    setError('');
    setPmccReadFailure(null);
    setPmccHandoffOccSymbol(null);
    setPmccHeldCandidates([]);
    setPmccDiscoveryLoading(true);
    setShowPmccScanModal(true);
    void (async () => {
      const discovery = await discoverHeldPmccCandidates(pmccShortDteMin, pmccShortDteMax);
      setPmccDiscoveryLoading(false);
      if (!discovery.ok) {
        if (discovery.reason === 'technical') {
          // A real technical failure (bad DTE input, broker
          // refresh error) still closes the modal and shows
          // the page-level error -- Ian: this isn't a scan
          // outcome, it's a reason not to trust the data at
          // all, so it shouldn't sit inside a modal that
          // implies a normal, verified result.
          setShowPmccScanModal(false);
          setError(discovery.error);
          return;
        }
        // reason === 'empty': genuinely verified zero-eligible
        // -- stays open, modal's own empty-state banner shows
        // the real per-position reasons.
        setPmccHeldCandidates([]);
        setPmccDiscoveryExclusions(discovery.exclusions ?? []);
        return;
      }
      // PMCC-HELD-BREAKEVEN-0001B-1 (Mock 3c): technical block, not a scan outcome. Only when EVERY selected held
      // LEAP has a fixable read failure (basis null/zero/unparseable, or held quantity invalid). Multi-lot,
      // unit-suspect (needs spot) and floor-not-met never block here; they render on the card.
      const selectedForBlock = discovery.heldCandidates.filter(c => !pmccHiddenLeapsSymbols.includes(c.underlyingSymbol));
      // PMCC-HELD-UNDERWATER-0001B: with the cost-basis floor retired, an unreadable cost basis no longer blocks the scan.
      const readFailure = HELD_COST_FLOOR_GATE ? buildPreModalReadFailure(selectedForBlock) : null;
      if (readFailure) {
        setShowPmccScanModal(false);
        setPmccReadFailure(readFailure);
        setError(readFailure.message);
        return;
      }
      setPmccDiscoveryExclusions([]);
      setPmccHeldCandidates(discovery.heldCandidates.map(c => ({ underlyingSymbol: c.underlyingSymbol, dte: c.dte })));
    })();
  };

  const runPMCCScan = async (request?: PmccScanRequest) => {
    clearResultsCache();
    // FIND PMCCs manages existing long calls. Selected tickers narrow the
    // broker-discovered holdings; they never create a new long-leg search.
    const shortDteMin = request?.shortDteMin ?? pmccShortDteMin;
    const shortDteMax = request?.shortDteMax ?? pmccShortDteMax;
    const discovery = await discoverHeldPmccCandidates(shortDteMin, shortDteMax);
    if (!discovery.ok) {
      setError(discovery.error);
      return;
    }
    // PMCC-SELECT-0001: narrow to only the symbols the trader left
    // selected in the modal -- defaults to all when nothing was
    // deselected, same convention as CC's ccHiddenSymbols.
    const selectedHeldCandidates = discovery.heldCandidates.filter(
      c => !pmccHiddenLeapsSymbols.includes(c.underlyingSymbol)
        && (pmccHandoffOccSymbol == null || c.occSymbol === pmccHandoffOccSymbol),
    );
    if (!selectedHeldCandidates.length) {
      setError(pmccHandoffOccSymbol ? 'The selected held LEAPS is no longer eligible. Refresh Portfolio and try again.' : 'Select at least one held LEAPS position before running the PMCC scan.');
      return;
    }
    const { dte } = discovery;
    const heldCandidates = selectedHeldCandidates;
    const heldSelection = { ...discovery.heldSelection, candidates: heldCandidates };
    const scanSymbols = Array.from(new Set(heldCandidates.map(c => c.underlyingSymbol)));
    const heldLongDtes = heldCandidates.map(candidate => candidate.dte);
    // PMCC-WINDOW-0001: the held-LEAPS window was exactly [min, max] of the held DTEs, but Portfolio counts calendar days
    // while the chain loader (daysUntil) rounds from the current time, so they differ by a day and the held contract's own
    // expiration fell outside the window ("expiration is not in the loaded long-call window"). The held match is by exact
    // contract symbol, so a small margin is safe.
    const effectiveDte = { ...dte, longMin: Math.max(0, Math.min(...heldLongDtes) - 3), longMax: Math.max(...heldLongDtes) + 3 };
    setError('');
    setScreenMode('filter');
    try { localStorage.setItem(LS_SCREEN_MODE, 'filter'); } catch {}
    setLoading(true);
    startScreenerJob({
      kind: 'pmcc', label: 'PMCC scan', total: scanSymbols.length,
      status: 'Starting PMCC scan...', resultsHref: '/screener?mode=filter',
    });
    const pushStatus = (label: string) => { setStatus(label); updateScreenerJob({ status: label, phase: 'running' }); };

    const pmccAsOf = new Date();
    const pmccMarketSession = derivePmccMarketSession(pmccAsOf);
    const pmccCriteria = {
      dte: effectiveDte,
      // The long leg is already owned. These criteria are retained only for
      // the pairing engine's audit record; they are not user filters for a
      // held position and cannot exclude a held LEAPS from discovery.
      longDelta: { ...DEFAULT_PMCC_LONG_DELTA_RANGE },
      shortDelta: { min: request?.shortDeltaMin ?? pmccShortDeltaMin, max: request?.shortDeltaMax ?? pmccShortDeltaMax },
      longOiMin: DEFAULT_PMCC_LONG_OI_MIN,
      shortOiMin: request?.shortOiMin ?? pmccShortOiMin,
      shortMinAbovePricePct: request?.shortMinAbovePricePct ?? pmccMinAbovePct,
      quotePolicy: { ...DEFAULT_PMCC_QUOTE_POLICY, qualifyingSpreadPctMax: request?.maxSpreadPct ?? pmccMaxSpreadPct, shortWidthCeiling: request?.widthCeiling ?? pmccWidthCeiling },
      limits: { ...DEFAULT_PMCC_PAIRING_LIMITS },
    };
    const pmccSnapshot: PmccScanSnapshot = {
      asOf: pmccAsOf.toISOString(), marketSession: pmccMarketSession, criteria: pmccCriteria,
      decisionPolicyVersion: PMCC_DECISION_POLICY_VERSION,
    };
    let session = beginScanSession({
      mode: 'filter',
      requestedStrategy: 'pmcc',
      scope: { universeSymbols: scanSymbols, eligibleSymbols: scanSymbols },
      pmccSnapshot,
    });
    if (filteredSort.primary === 'score' || filteredSort.primary === 'pop' || filteredSort.primary === 'creditPct') {
      // 0001B: held-LEAP scans sell calls for income, so the default order is the premium collected (Premium $).
      setFilteredSort({ primary: 'creditDollars', secondary: 'none' });
    }
    const loopSymbols = session.plannedScanSymbols;

    try {
      pushStatus('Getting access token...');
      const token = await getAccessToken();

      pushStatus('Fetching market metrics...');
      const metricsArray = await getMarketMetrics(loopSymbols, token);
      const metricsMap = Object.fromEntries(metricsArray.map((m: any) => [m.symbol, m]));

      for (let pmccLoopIdx = 0; pmccLoopIdx < loopSymbols.length; pmccLoopIdx++) {
        const symbol = loopSymbols[pmccLoopIdx];
        pushStatus(`Scanning PMCC ${symbol}...`);
        updateScreenerJob({ progressCurrent: pmccLoopIdx + 1 });
        const metrics = metricsMap[symbol] || { symbol, ivRank: null, earningsExpectedDate: null };
        const outcome = await runPmccSymbolProduction({
          snapshot: pmccSnapshot,
          fallbackContext: {
            symbol, price: null, ivr: metrics.ivRank ?? null,
            earningsDate: metrics.earningsExpectedDate ?? null, underlyingType: 'stock',
          },
          acquire: async () => {
            const [pmccChain, price] = await Promise.all([
              getPmccChain(symbol, token, {
                shortMin: effectiveDte.shortMin, shortMax: effectiveDte.shortMax,
                longMin: effectiveDte.longMin, longMax: effectiveDte.longMax,
              }),
              getQuote(symbol, token),
            ]);
            let trendResult: TrendResult | undefined;
            const isEtfOrIndex = pmccChain.classification === 'index' || pmccChain.classification === 'etf';
            try { trendResult = await getTrend(symbol, isEtfOrIndex); } catch {}
            return {
              chain: pmccChain,
              context: {
                symbol, price: price as number, ivr: metrics.ivRank ?? null,
                earningsDate: metrics.earningsExpectedDate ?? null,
                trendResult, underlyingType: pmccChain.classification,
                requireTrendAlignmentForPmcc: true,
              },
            };
          },
          heldLongCandidates: heldSelection.candidates.filter(candidate => candidate.underlyingSymbol === symbol),
        });
        // PMCC-CARD-CLARITY-0001: ivx looked up for the SPECIFIC short
        // leg's own expiration, not a generic 30-day figure -- same
        // reasoning as LEAPS' own expirationIvxMap use. Only possible
        // here, after pairing has actually chosen a short leg.
        session = outcome.status === 'evaluated'
          ? recordSymbolEvaluated(session, symbol, outcome.results.map(r => r.pmccPair
              ? { ...r, ivx: metrics.expirationIvxMap?.[r.pmccPair.shortLeg.expiration] ?? null }
              : r))
          : recordSymbolFailed(session, symbol, 'MARKET_DATA_REQUEST_FAILED', outcome.audit);
      }

      session = completeSession(session);
      session.results.sort((a, b) => {
        const scoreA = pmccResultScore(a) ?? -Infinity;
        const scoreB = pmccResultScore(b) ?? -Infinity;
        return scoreB - scoreA;
      });

      const committed = commitScanSession(session, () => {
        setResults(session.results);
        const cacheTs = Date.now();
        setResultsCachedAt(cacheTs);
        persistScanSession(session);
        try {
          localStorage.setItem(LS_RESULTS_CACHE_AT, String(cacheTs));
        } catch {}
        completeScreenerJob({
          resultCount: session.results.length,
          status: `${session.results.length} PMCC result${session.results.length === 1 ? '' : 's'} ready${earningsRemovalReceipt(session.results)}${pmccScanStatusSuffix(pmccSnapshot)}`,
          resultsHref: '/screener?mode=filter',
        });
      });
      void committed;
    } catch (e: any) {
      if (isScanCurrent(session)) {
        setError(e.message);
        failScreenerJob(e.message);
      }
      const reasonCode: ScreenerReasonCode = /token/i.test(e?.message ?? '') ? 'ACCESS_TOKEN_UNAVAILABLE' : 'MARKET_DATA_REQUEST_FAILED';
      try {
        const completedSymbols = new Set(session.symbolOutcomes.map(outcome => outcome.symbol));
        for (const symbol of session.plannedScanSymbols) {
          if (completedSymbols.has(symbol)) continue;
          const audit = buildPmccFailureAuditResult({
            symbol, price: null, ivr: null, earningsDate: null, underlyingType: 'stock',
          }, pmccSnapshot.asOf, 'MARKET_DATA_FAILURE', e?.message ?? 'PMCC scan-wide acquisition failed');
          session = recordSymbolFailed(session, symbol, reasonCode, audit);
        }
        session = completeSession(session);
        session.results.sort((a, b) => {
          const scoreA = pmccResultScore(a) ?? -Infinity;
          const scoreB = pmccResultScore(b) ?? -Infinity;
          return scoreB - scoreA;
        });

        commitScanSession(session, () => {
          setResults(session.results);
          const cacheTs = Date.now();
          setResultsCachedAt(cacheTs);
          persistScanSession(session);
        });
      } catch { /* session already terminal */ }
    } finally {
      if (isScanCurrent(session)) {
        setStatus('');
        setLoading(false);
      }
    }
  };

  // SELL-CC-0001 B: the stock row's "Sell covered call" link (/screener?strategy=covered-call&symbol=X) opens the CC scan
  // dialog with only that holding selected. Nothing is ordered here: the scan and the order dialog still prove coverage.
  const [ccLaunchSymbol, setCcLaunchSymbol] = useState<string | null>(null);
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const sym = (q.get('symbol') ?? '').toUpperCase().replace(/[^A-Z0-9.\-]/g, '');
    if (q.get('strategy') !== 'covered-call' || !sym) return;
    setCcLaunchSymbol(sym);
    setCcBypassUniverse(true);
    setShowCcScanModal(true);
    void loadCcCapacity();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (!ccLaunchSymbol || ccEligibleHoldings.length === 0) return;
    setCcHiddenSymbols(ccEligibleHoldings.filter(h => h.symbol !== ccLaunchSymbol).map(h => h.symbol));
    setCcLaunchSymbol(null);
  }, [ccLaunchSymbol, ccEligibleHoldings]);

  // Portfolio can launch this existing flow for one exact held LEAPS. The
  // handoff is intentionally one-time and is revalidated against a fresh
  // broker refresh before the modal can run.
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get('launch') !== 'pmcc-held') return;
    const raw = sessionStorage.getItem(PMCC_REVIEW_HANDOFF_STORAGE_KEY);
    sessionStorage.removeItem(PMCC_REVIEW_HANDOFF_STORAGE_KEY);
    if (!raw) return;
    let handoff: unknown;
    try { handoff = JSON.parse(raw); } catch { return; }
    if (!isPmccReviewHandoff(handoff)) return;
    setError('');
    setPmccHandoffOccSymbol(handoff.occSymbol);
    setPmccHiddenLeapsSymbols([]);
    setPmccHeldCandidates([]);
    setPmccDiscoveryExclusions([]);
    setPmccDiscoveryLoading(true);
    setShowPmccScanModal(true);
    void (async () => {
      const discovery = await discoverHeldPmccCandidates(pmccShortDteMin, pmccShortDteMax);
      setPmccDiscoveryLoading(false);
      if (!discovery.ok) {
        setPmccHeldCandidates([]);
        setPmccDiscoveryExclusions(discovery.reason === 'empty' ? discovery.exclusions ?? [] : [{ symbol: handoff.underlyingSymbol, reason: discovery.error }]);
        return;
      }
      const selected = discovery.heldCandidates.filter(candidate => candidate.accountNumber === handoff.accountNumber && candidate.positionKey === handoff.positionKey && candidate.occSymbol === handoff.occSymbol);
      if (!selected.length) {
        setPmccHeldCandidates([]);
        setPmccDiscoveryExclusions([{ symbol: handoff.underlyingSymbol, reason: 'The held LEAPS no longer matches current broker positions.' }]);
        return;
      }
      setPmccHeldCandidates(selected.map(candidate => ({ underlyingSymbol: candidate.underlyingSymbol, dte: candidate.dte })));
    })();
  // The handoff is consumed once on entry. Its own refresh is the authority.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Find LEAPS is deliberately independent from PMCC. It discovers possible
  // new long calls only for trader-supplied tickers; it never reads holdings
  // and never pairs a short call.
  const runLeapsScan = async (request: LeapsScanRequest) => {
    clearResultsCache();
    if (!opportunityUniverse.length) {
      setError('Add at least one ticker to the Opportunity Universe before finding new LEAPS candidates.');
      return;
    }
    setError('');
    setLoading(true);
    setStatus('Finding LEAPS candidates...');
    try {
      const token = await getAccessToken();
      const found = (await Promise.all(opportunityUniverse.map(async symbol => {
        // LEAPS-0001: quote fetched concurrently with the chain (Quinn:
        // confirmed this costs nothing extra in wall-clock time over the
        // chain-only fetch already happening -- same Promise.all pattern
        // the rank/targeted scans already use). Needed for spreadPct and
        // extrinsicValue, which require the underlying price.
        // LEAPS-IVR-0001: getMarketMetrics is the same function CSP/spread
        // scans already call -- no new data dependency. Fetched concurrently,
        // same reasoning as the existing quote fetch (Quinn: costs nothing
        // extra in wall-clock time). A metrics failure never blocks the scan;
        // candidates just show '--' for these two fields (Alan's honesty
        // pattern -- no fabricated IVR/IVx).
        // LEAPS-SCAN-MODAL-0001: the fetch window is now the modal's own
        // DTE range, not the fixed PMCC_LONG_DTE_MIN/MAX constants -- the
        // dataset genuinely only contains what was asked for.
        const [chain, quote, metricsArray] = await Promise.all([
          getPmccChain(symbol, token, { shortMin: 0, shortMax: 0, longMin: request.dteMin, longMax: request.dteMax }),
          getQuote(symbol, token).catch(() => null),
          getMarketMetrics([symbol], token).catch(() => []),
        ]);
        const underlyingPrice: number | null = quote;
        const metrics = metricsArray?.[0] ?? null;
        const ivRank: number | null = metrics?.ivRank ?? null;
        return adaptPmccChain(symbol, chain).longLegs
          .filter(leg => leg.optionType === 'C')
          .map(leg => {
            const mid = leg.bid != null && leg.ask != null ? (leg.bid + leg.ask) / 2 : null;
            const spreadPct = mid != null && mid > 0 && leg.bid != null && leg.ask != null
              ? ((leg.ask - leg.bid) / mid) * 100
              : null;
            const intrinsic = underlyingPrice != null ? Math.max(underlyingPrice - leg.strike, 0) : null;
            const extrinsicValue = mid != null && intrinsic != null ? mid - intrinsic : null;
            // LEAPS-0001 (Alan): missing delta/OI no longer silently drops
            // the candidate -- surfaced as 'insufficient' (same status
            // pmccQuoteQuality.ts already uses) so it shows as a near-miss/
            // audit entry instead of disappearing. Delta RANGE and OI
            // FLOOR are no longer scan-time hard filters either (Ian:
            // "adjustable, not fixed") -- narrowing now happens in the
            // results filter UI, on the full fetched set.
            const dataQuality: 'ok' | 'insufficient' = leg.delta != null && leg.openInterest != null ? 'ok' : 'insufficient';
            const totalCost = mid != null ? mid * 100 : null;
            const { total: score, incomplete: scoreIncomplete } = computeLeapsScore({
              extrinsicValue, totalCost, spreadPct, openInterest: leg.openInterest,
            });
            // LEAPS-IVR-0001: IVx looked up for THIS leg's own expiration --
            // a multi-year LEAPS' relevant IV isn't the same as a generic
            // 30-day figure, and expirationIvxMap already keys by exact date.
            const ivx: number | null = metrics?.expirationIvxMap?.[leg.expiration] ?? null;
            return {
              symbol, expiration: leg.expiration, dte: daysUntil(leg.expiration), strike: leg.strike,
              delta: leg.delta, openInterest: leg.openInterest, bid: leg.bid, ask: leg.ask, occSymbol: leg.occSymbol,
              underlyingPrice, spreadPct, extrinsicValue, dataQuality, ivRank, ivx,
              // LEAPS-0004: score is only meaningful for dataQuality 'ok'
              // candidates -- an 'insufficient' one is missing the exact
              // inputs the score needs, so it's forced to null here rather
              // than showing a partial/misleading number for a candidate
              // already flagged as data-incomplete elsewhere.
              score: dataQuality === 'ok' ? score : null,
              scoreIncomplete: dataQuality === 'ok' && scoreIncomplete,
            };
          });
      }))).flat().sort((a, b) => a.symbol.localeCompare(b.symbol) || a.dte - b.dte || a.strike - b.strike);
      setLeapsResults(found);
      setLeapsScanCompletedAt(Date.now());
      setLeapsScanComplete(true);
      setScreenMode('leaps');
      try { localStorage.setItem(LS_SCREEN_MODE, 'leaps'); } catch {}
      // LEAPS-SCAN-MODAL-0001: the modal's chosen values become the new
      // results-page chip starting point (continuity, not reset -- Ian),
      // and the DTE range specifically is recorded as this scan's real
      // fetch bounds so the DTE chips below can be clamped to it.
      setLeapsDeltaMin(request.deltaMin); setLeapsDeltaMax(request.deltaMax);
      setLeapsDteMin(request.dteMin); setLeapsDteMax(request.dteMax);
      setLeapsOiMin(request.oiMin); setLeapsExtrinsicPctMax(request.extrinsicPctMax);
      setLeapsScanBounds({ dteMin: request.dteMin, dteMax: request.dteMax });
      // LEAPS-0003: persists results + active filters so they survive a
      // refresh, matching the other three modes' behavior -- via LEAPS'
      // own separate cache key, not the shared ScreenerScanSession model
      // (see persistLeapsSession's doc comment for why).
      persistLeapsSession({
        results: found,
        filters: { deltaMin: request.deltaMin, deltaMax: request.deltaMax, dteMin: request.dteMin, dteMax: request.dteMax, oiMin: request.oiMin, extrinsicPctMax: request.extrinsicPctMax },
        scanBounds: { dteMin: request.dteMin, dteMax: request.dteMax },
      });
    } catch (scanError: any) {
      setError(scanError?.message ?? 'Unable to load LEAPS candidates from broker market data.');
    } finally {
      setStatus('');
      setLoading(false);
    }
  };
  
  // Scan CSP using the canonical Opportunity Universe — entirely separate
  // action from runScreen/Run Hunter, same pattern as runPMCCScan above.
  // CSP results are appended to the existing results list, so they render
  // through the exact same result-card UI as BPS/BCS/IC/PMCC (same look
  // and feel, per DR-0001 §10). TE-0007: no separate CSP-only ticker list.
  const runCspScan = async (incoming: CspScanRequest) => {
    // SCAN-SIMPLIFY-0001 -- the scan only fetches: tickers + DTE range. Grading rules are wide, there is no
    // Targeted mode, and affordability is a results-view control. Delta/IVR/OI/return become the view.
    const request: CspScanRequest = {
      ...incoming,
      mode: 'rank', preset: 'view',
      rules: cspScanRules(incoming.rules.DTE_MIN, incoming.rules.DTE_MAX),
      popMin: null, otmMin: null, rocMin: null, affordableOnly: false,
    };
    clearResultsCache();
    const csp = opportunityUniverse;
    if (!csp.length) {
      setError('No tickers in the Opportunity Universe to scan. Add a ticker above first.');
      return;
    }
    setError('');
    setLastCspMode(request.mode);
    setCspRequestsByMode(prev => ({ ...prev, [request.mode]: request }));
    setScanLiveMessage(`Cash-Secured Put ${request.mode} scan started for ${csp.length} selected tickers.`);
    setScreenMode(request.mode);
    if (request.mode === 'rank') setFilteredSort({ primary: 'score', secondary: request.rankSecondary });
    try { localStorage.setItem(LS_SCREEN_MODE, request.mode); } catch {}
    setLoading(true);
    startScreenerJob({
      kind: 'csp', label: 'CSP scan', total: csp.length,
      status: 'Starting CSP scan...', resultsHref: `/screener?mode=${request.mode}`,
    });
    const pushStatus = (label: string) => { setStatus(label); updateScreenerJob({ status: label, phase: 'running' }); };

    // SCREENER-RESULTS-0001 — 'csp' session, filter mode only. A CSP launch
    // REPLACES whatever session was previously active (never merges into
    // it) — this is the strategy-isolation fix: CSP results can no longer
    // end up displayed alongside a prior spread/CC/PMCC scan's results, and
    // the launcher highlight (derived from activeSession.requestedStrategy
    // below, in the render) can no longer silently drift back to
    // "FIND SPREADS" after a CSP scan completes.
    // EXCLUDE-HELD-0001 -- same pre-fetch exclusion as runScreen above.
    const heldSymbolsForCsp = excludeHeldPositions
      ? new Set((await loadPortfolioTickers()).current)
      : null;
    const eligibleForCsp = heldSymbolsForCsp
      ? csp.filter(s => !heldSymbolsForCsp.has(s))
      : csp;
    let session = beginScanSession({
      mode: request.mode,
      requestedStrategy: 'csp',
      scope: { universeSymbols: csp, eligibleSymbols: eligibleForCsp },
      scopeExclusionReasonCode: heldSymbolsForCsp
        ? (symbol: string) => (heldSymbolsForCsp.has(symbol) ? 'EXCLUDED_HELD_POSITION' : 'EXCLUDED_BY_SCAN_SCOPE')
        : undefined,
      // CSP-WORKFLOW-0001 core-correction (BLOCKER-06) — every CSP session
      // now carries the immutable snapshot of the rules that actually ran.
      // Every CSP scan today applies exactly DEFAULT_CSP_RULES (there is no
      // per-session override path yet), so a snapshot built from it here is
      // faithful to what findAllCsp() below is about to apply.
      ruleSnapshot: buildCspRuleSnapshot(request.rules, {
        source: 'user', mode: request.mode, preset: request.preset,
        popMin: request.popMin, otmMin: request.otmMin, rocMin: request.rocMin,
        rankSecondary: request.rankSecondary,
      }),
    });
    const loopSymbols = session.plannedScanSymbols;

    try {
      pushStatus('Getting access token...');
      const token = await getAccessToken();

      pushStatus('Checking available capital...');
      // Resolve the persistent app-level account first. The only manual figure
      // is the per-scan cap chosen in the launch modal (never saved between
      // scans). It may replace affordability figures, but can never create or
      // replace broker-account identity.
      const manualCash = request.capitalLimit ?? null;
      const brokerCapital = await getCspCapitalContext(token);
      // A manual cash figure changes affordability only. It never invents
      // broker-account identity: the shared active account must still resolve.
      const capital: CspCapitalContext = Number.isFinite(manualCash as number)
        ? {
            ...brokerCapital,
            optionBuyingPower: brokerCapital.accountSelected ? manualCash as number : null,
            cashBalance: brokerCapital.accountSelected ? manualCash as number : null,
          }
        : brokerCapital;

      // CSP-CAP-BASIS-0001A: the same cash, open short puts and working orders the order dialog checks, read once for the
      // whole scan. A source that fails to load comes back null and the cards say "Cannot verify funding".
      pushStatus('Checking cash and open short puts...');
      const fundingSnapshot = await loadAssignmentCashSnapshot();
      const fundingSettings = loadAssignmentCashSettings();
      const fundingAsOfMs = Date.now();

      pushStatus('Fetching market metrics...');
      const metricsArray = await getMarketMetrics(loopSymbols, token);
      const metricsMap = Object.fromEntries(metricsArray.map((m: any) => [m.symbol, m]));

      for (let cspLoopIdx = 0; cspLoopIdx < loopSymbols.length; cspLoopIdx++) {
        const symbol = loopSymbols[cspLoopIdx];
        pushStatus(`Scanning CSP ${symbol}...`);
        updateScreenerJob({ progressCurrent: cspLoopIdx + 1 });
        try {
          const classification = await classifyUnderlying(symbol, token);
          const isEtf = classification === 'index' || classification === 'etf';
          const metrics = metricsMap[symbol] || { symbol, ivRank: null, earningsExpectedDate: null };
          const [chainData, price] = await Promise.all([
            getChain(symbol, token, DEFAULT_RULES, { min: request.rules.DTE_MIN, max: request.rules.DTE_MAX }),
            getQuote(symbol, token),
          ]);
          let trendResult: TrendResult | undefined;
          try { trendResult = await getTrend(symbol, isEtf); } catch {}
          // CSP-WORKFLOW-0001 — one or more ScreenResults per symbol now
          // (one per discovered contract); recordSymbolEvaluated already
          // accepts an array and reconciles candidateCount against its
          // length — see lib/screener/scanSession.ts.
          const discovered = runCspChecklist(symbol, chainData, price, metrics, request.rules, capital, trendResult);
          const results = discovered.map(result => {
            const c = result.bestCandidate;
            if (!c) return result;
            const otm = price != null && price > 0 ? ((price - c.shortStrike) / price) * 100 : null;
            const targetedFailures = [
              request.popMin != null && (c.pop == null || c.pop < request.popMin) ? `POP ${c.pop?.toFixed(1) ?? 'unavailable'}% is below targeted minimum ${request.popMin}%` : null,
              request.otmMin != null && (otm == null || otm < request.otmMin) ? `OTM ${otm?.toFixed(1) ?? 'unavailable'}% is below targeted minimum ${request.otmMin}%` : null,
              request.rocMin != null && (c.roc == null || c.roc < request.rocMin) ? `Period ROC ${c.roc?.toFixed(1) ?? 'unavailable'}% is below targeted minimum ${request.rocMin}%` : null,
            ].filter((v): v is string => v != null);
            const modeQualification = request.mode !== 'targeted' ? 'NOT_APPLICABLE' as const
              : targetedFailures.length === 0 ? 'PASSED' as const : 'FAILED' as const;
            // CSP-CAP-BASIS-0001A: display only. Eligibility, score and ranking above are unchanged.
            const cspFunding = buildCspCardFunding({
              strike: c.shortStrike, contracts: 1,
              cashBalance: fundingSnapshot.cashBalance, reserve: fundingSettings.reserve,
              positions: fundingSnapshot.positions, pendingOrders: fundingSnapshot.pendingOrders,
              optionBuyingPower: brokerCapital.optionBuyingPower, manualLimit: manualCash, asOfMs: fundingAsOfMs,
            });
            const nextCandidate = { ...c, cspModeQualification: modeQualification, cspModeQualificationReasons: targetedFailures, cspFunding };
            return {
              ...result,
              bestCandidate: nextCandidate,
              qualified: c.cspMarketQualification != null
                ? isOverallCspQualified(c.cspMarketQualification, modeQualification)
                : false,
              failReasons: [...fundingFailReasons(result.failReasons, cspFunding), ...targetedFailures],
            };
          });
          // Preserve the complete evaluated chain by default. If the trader
          // explicitly requests the affordable-only view, apply that
          // deliberate filter here; otherwise account eligibility remains a
          // visible decision aid rather than a reason to hide a contract.
          const displayedResults = request.affordableOnly
            ? results.filter(result => result.bestCandidate?.cspAccountEligibility === 'ELIGIBLE')
            : results;
          session = recordSymbolEvaluated(session, symbol, displayedResults);
        } catch (e: any) {
          session = recordSymbolFailed(session, symbol, 'MARKET_DATA_REQUEST_FAILED');
        }
      }

      session = completeSession(session);
      const committed = commitScanSession(session, () => {
        setResults(session.results);
        const cacheTs = Date.now();
        setResultsCachedAt(cacheTs);
        persistScanSession(session);
        try {
          localStorage.setItem(LS_RESULTS_CACHE_AT, String(cacheTs));
        } catch {}
        completeScreenerJob({
          resultCount: session.results.length,
          status: `${session.results.length} CSP result${session.results.length === 1 ? '' : 's'} ready`,
          resultsHref: `/screener?mode=${request.mode}`,
        });
        const accounting = computeSessionAccounting(session);
        setScanLiveMessage(`Cash-Secured Put scan completed. ${accounting.evaluatedCount} symbols evaluated, ${accounting.qualifiedCandidateCount} candidates qualified, ${accounting.disqualifiedCandidateCount} candidates disqualified.`);
      });
      void committed; // superseded scans simply discard their own late results
    } catch (e: any) {
      // SCREENER-RESULTS-0001 corrective — same staleness guard as
      // runScreen()/runCcScan(): a superseded CSP scan's catch must not
      // clobber a newer scan's loading/status/error/job state.
      if (isScanCurrent(session)) {
        setError(e.message);
        setScanLiveMessage(`Cash-Secured Put scan failed. ${e.message}`);
        failScreenerJob(e.message);
      }
      const reasonCode: ScreenerReasonCode = /token/i.test(e?.message ?? '') ? 'ACCESS_TOKEN_UNAVAILABLE' : 'MARKET_DATA_REQUEST_FAILED';
      try {
        session = errorSession(session, reasonCode);
        commitScanSession(session);
      } catch { /* session already terminal */ }
    } finally {
      if (isScanCurrent(session)) {
        setStatus('');
        setLoading(false);
      }
    }
  };

  // Scan CC-eligible holdings only (TE-0007C). Unlike runCspScan, the
  // universe here is NOT a free-form ticker list -- it's fetched fresh from
  // /api/covered-call-capacity (the ticket's "clear refresh/reload state")
  // and filtered to symbols the trader hasn't hidden. Manual filtering can
  // only narrow this set (toggleCcSymbol above), never add an uncovered
  // symbol, because the scan loop only ever iterates over what the API
  // returned as eligible.
  // TE-0007: bypassUniverse is the explicit "Scan all eligible holdings"
  // override -- it bypasses ONLY the Opportunity Universe narrowing, never
  // the underlying capacity verification (availableCoveredContracts > 0)
  // or the hide-only ccHiddenSymbols filter, which still apply either way.
  // Extracted from runCcScan (Option 1, per Alan/Quinn/Ian/Paul agreement on
  // the CC-modal ticket): capacity/holdings loading is independent of the
  // submitted rule fields, so it no longer waits for modal submission.
  // Fired the moment the modal opens, matching the ticket's "eligible
  // universe summary" requirement and CSP's selectedTickerCount-on-open
  // precedent. runCcScan below still calls this itself before scanning --
  // fetching twice (once for display, once at execution) is the simplest
  // correct way to guarantee the scan never acts on holdings data that's
  // gone stale while the modal sat open, without introducing shared-state
  // staleness tracking for a single cheap API call.
  const loadCcCapacity = async (): Promise<{ ok: boolean; eligibleHoldings: typeof ccEligibleHoldings; bySymbol?: Record<string, CoveredCallCapacity>; committed?: CommittedCallsBySymbol; reason?: string }> => {
    const shadowRequestId = ++ccCapacityShadowRequestRef.current;
    setCcHoldingsLoading(true);
    try {
      const token = await getAccessToken();
      const capacityReport = await getCoveredCallCapacityReport(token);
      if (ccCapacityShadowEnabled) {
        queueMicrotask(() => {
          if (shadowRequestId !== ccCapacityShadowRequestRef.current) return;
          try {
            emitCoveredCallCapacityShadow(
              capacityReport,
              ccCapacityShadowSnapshotRef.current,
              (event, result) => {
                if (process.env.NODE_ENV === 'development') console.info(event, result);
                collectCoveredCallCapacityShadow(result);
              },
            );
          } catch {
            // Imported shadow code is non-authoritative. Even an unexpected synchronous failure
            // at this page boundary must not surface through the legacy capacity workflow.
          }
        });
      }
      setCcHoldingsLoading(false);
      if (capacityReport.status !== 'ok') {
        const reason = capacityReport.unavailableReason
          ?? 'Could not load covered-call capacity — holdings or working-order data unavailable.';
        setCcUnavailableReason(reason);
        setCcEligibleHoldings([]);
        setCcBlockedHoldings([]);
        return { ok: false, eligibleHoldings: [], reason };
      }
      setCcUnavailableReason(null);
      const eligibleEntries = Object.entries(capacityReport.bySymbol).filter(([, c]) => c.grossCoveredContracts > 0);
      const eligibleHoldings = eligibleEntries.map(([symbol, c]) => ({ symbol, ...c }));
      const blockedHoldings = eligibleEntries.filter(([, c]) => c.availableCoveredContracts === 0).map(([symbol]) => symbol);
      setCcEligibleHoldings(eligibleHoldings);
      setCcBlockedHoldings(blockedHoldings);
      return { ok: true, eligibleHoldings, bySymbol: capacityReport.bySymbol, committed: capacityReport.committedCallsBySymbol };
    } catch (e: any) {
      setCcHoldingsLoading(false);
      const reason = e?.message ?? 'Could not load covered-call capacity — holdings or working-order data unavailable.';
      setCcUnavailableReason(reason);
      setCcEligibleHoldings([]);
      setCcBlockedHoldings([]);
      return { ok: false, eligibleHoldings: [], reason };
    }
  };

  const runCcScan = async (bypassUniverse = false, rules: CcRulesType = ccRules, research?: { tickers: string[]; entryPrice: number | null }) => {
    clearResultsCache();
    setCcView(DEFAULT_CC_VIEW); // every new scan starts on the default view (today's rules)
    setError('');
    setScreenMode('filter');
    try { localStorage.setItem(LS_SCREEN_MODE, 'filter'); } catch {}
    setCcHoldingsLoading(true);
    setLoading(true);
    startScreenerJob({
      kind: 'cc', label: 'CC scan', total: 0,
      status: 'Loading eligible holdings...', resultsHref: '/screener?mode=filter',
    });
    const pushStatus = (label: string) => { setStatus(label); updateScreenerJob({ status: label, phase: 'running' }); };
    // Declared outside the try block (unlike the other four scan functions,
    // where the session is constructed before any awaits) because CC's
    // capacity/universe guard clauses below must run BEFORE a session
    // exists — none of them are attempts against a real, in-flight session,
    // so none of them should ever need to terminate one. Once the guards
    // pass and a session IS constructed, the outer catch below still needs
    // to reach it to close it out via errorSession() rather than leaving it
    // stuck 'running' forever, hence the wider scope here.
    let session: ScreenerScanSession | null = null;
    try {
      // Token first -- same order as every other scan function in this file.
      // The earlier version of this function fetched holdings via a Next.js
      // server API route before getting a token at all; that route used a
      // different (cookie-based, server-side) auth mechanism this app's
      // actual login flow never populates. Fixed to match CSP/PMCC/BPS.
      pushStatus('Getting access token...');
      const token = await getAccessToken();

      pushStatus('Loading eligible holdings...');
      const { ok, eligibleHoldings, bySymbol: capacityBySymbolMap, committed: committedCallsMap, reason: capacityFailReason } = await loadCcCapacity();
      // CC-RESEARCH-0001: a research scan reads holdings only to learn what you already own (shares, basis); it does not
      // need coverage to work, so a failed or partial capacity read does not stop it.
      if ((!ok || !capacityBySymbolMap) && !research) {
        const reason = capacityFailReason
          ?? 'Could not load covered-call capacity — holdings or working-order data unavailable.';
        setError(reason);
        failScreenerJob(reason);
        return;
      }

      // CC-WHEEL-0001 S2b: typed cost basis and below-basis opt-ins, read once per scan.
      const ccBasisSettings = await fetchCcBasisSettings();
      // CC-WHEEL-0001 S5: the basis after put premium, proven from the last 12 months of broker transactions. Any failure
      // (network, unprovable lot) just means the typed or broker basis is used, as before.
      let ccTransactions: Array<Record<string, any>> | null = null;
      try { ccTransactions = (await fetchAndReconstructTrades('12m')).transactions; } catch { ccTransactions = null; }

      // TE-0007: the Opportunity Universe may narrow this set (intersect
      // with verified eligible holdings) but can NEVER create eligibility
      // -- a ticker typed into the shared box that isn't a verified,
      // capacity-available holding is simply never in `eligibleHoldings`
      // to begin with, so there's nothing to add here even if we wanted to.
      const allScannable = eligibleHoldings.filter(h => h.availableCoveredContracts > 0 && !ccHiddenSymbols.includes(h.symbol));
      const eligibleSymbols = research ? research.tickers : allScannable.map(h => h.symbol);

      // An empty selected-ticker list means the account is the scope. The
      // launcher makes this explicit by passing bypassUniverse=true; direct
      // callers retain the guard so they cannot widen a selected list by
      // accident.
      if (!research && !bypassUniverse && opportunityUniverse.length === 0) {
        const msg = 'Your Opportunity Universe is empty. Add tickers to it, or use "Scan all eligible holdings" to scan every covered-call-eligible holding.';
        setError(msg);
        failScreenerJob(msg);
        return;
      }

      const universeSymbols = research ? research.tickers : bypassUniverse ? eligibleSymbols : opportunityUniverse;
      const scannable = normalizeSymbols(universeSymbols).filter(s => new Set(eligibleSymbols).has(s));

      if (!scannable.length) {
        if (!bypassUniverse && eligibleSymbols.length > 0) {
          const msg = 'No covered-call-eligible holdings match the current Opportunity Universe.';
          setError(msg);
          failScreenerJob(msg);
          return;
        }
        const msg = 'No eligible covered-call holdings with available capacity to scan.';
        setError(msg);
        failScreenerJob(msg);
        return;
      }
      updateScreenerJob({ progressTotal: scannable.length });

      // SCREENER-RESULTS-0001 — precise per-symbol scope-exclusion reasons
      // for every selected-but-not-planned symbol (TE-0007C protections,
      // now expressed through the canonical model instead of an ad-hoc
      // "no eligible holdings" message that couldn't distinguish WHY a
      // given selected symbol didn't make it into the plan).
      const capacityBySymbol = capacityBySymbolMap ?? {};
      const scopeExclusionReasonCode = (symbol: string): ScreenerReasonCode => {
        if (ccHiddenSymbols.includes(symbol)) return 'CC_HIDDEN_BY_TRADER';
        const capacity = capacityBySymbol[symbol];
        if (!capacity || capacity.grossCoveredContracts <= 0) return 'CC_NO_SHARES_OWNED';
        if (capacity.availableCoveredContracts <= 0) return 'CC_FULLY_COVERED';
        return 'CC_NO_CAPACITY';
      };

      // `s` is a non-null local alias so TypeScript can track the session
      // through every reassignment without the outer, catch-visible
      // `session` variable's `| null` type getting in the way; `session` is
      // kept in sync after every transition purely so the outer catch below
      // can find and close out a session that was already constructed.
      let s = beginScanSession({
        mode: 'filter',
        requestedStrategy: 'cc',
        scope: { universeSymbols, eligibleSymbols, universeOverridden: bypassUniverse },
        scopeExclusionReasonCode,
      });
      session = s;
      setCcReceipt({ sessionId: s.sessionId, rules });
      const loopSymbols = s.plannedScanSymbols;

      pushStatus('Fetching market metrics...');
      const metricsArray = await getMarketMetrics(loopSymbols, token);
      const metricsMap = Object.fromEntries(metricsArray.map((m: any) => [m.symbol, m]));

      for (let ccLoopIdx = 0; ccLoopIdx < loopSymbols.length; ccLoopIdx++) {
        const symbol = loopSymbols[ccLoopIdx];
        pushStatus(`Scanning CC ${symbol}...`);
        updateScreenerJob({ progressCurrent: ccLoopIdx + 1 });
        try {
          const classification = await classifyUnderlying(symbol, token);
          const isEtf = classification === 'index' || classification === 'etf';
          const metrics = metricsMap[symbol] || { symbol, ivRank: null, earningsExpectedDate: null };
          const [chainData, price] = await Promise.all([
            getChain(symbol, token, DEFAULT_RULES, { min: rules.DTE_MIN, max: rules.DTE_MAX }),
            getQuote(symbol, token),
          ]);
          let trendResult: TrendResult | undefined;
          try { trendResult = await getTrend(symbol, isEtf); } catch {}
          // capacityReport.bySymbol[symbol] IS already a CoveredCallCapacity --
          // no need to reconstruct it field-by-field from the flattened
          // eligibleHoldings array (that reconstruction was dead weight left
          // over from the old server-route response shape).
          let result: ScreenResult;
          if (research) {
            // CC-RESEARCH-0001: hypothetical capacity (the shares you hold, else one contract). The entry price is what
            // you typed, else your own position's cost basis, else the current price (labeled assumed).
            const held: CoveredCallCapacity | undefined = capacityBySymbolMap?.[symbol];
            const heldBasis = held && held.costBasisComplete && held.costBasis != null && held.costBasis > 0
              ? { basis: held.costBasis, source: 'broker' as const } : null;
            const entry = resolveResearchEntry({
              typedForScan: research.tickers.length === 1 ? research.entryPrice : null,
              position: heldBasis, stockPrice: price,
            });
            const researchCapacity = buildResearchCapacity(held?.sharesOwned ?? null, entry.entry);
            const raw = runCcChecklist(symbol, chainData, price, metrics, rules, researchCapacity, trendResult);
            result = raw.bestCandidate
              ? { ...raw, bestCandidate: { ...raw.bestCandidate, ccResearch: true, ccEntrySource: entry.source ?? undefined } }
              : raw;
          } else {
            const brokerCapacity: CoveredCallCapacity = capacityBySymbolMap![symbol];
            // CC-WHEEL-0001 S2b: a basis the trader typed wins over the broker's; the opt-in is per position.
            const adjusted = ccTransactions && brokerCapacity.costBasisComplete
              ? computeAdjustedBasis({ transactions: ccTransactions, symbol, sharesOwned: brokerCapacity.sharesOwned, brokerBasis: brokerCapacity.costBasis, hasLongCallOnSymbol: hasOpenLongCall(ccTransactions, symbol) })
              : null;
            // Floor on the HIGHEST lot basis after put premium: a call can be assigned against any lot, so the weighted average can sit below a lot's cost.
            const adjustedBasisValue = adjusted && adjusted.ok ? adjusted.floorBasis : null;
            const resolvedBasis = resolveCcBasis(ccBasisSettings, symbol, brokerCapacity, adjustedBasisValue);
            const capacity = applyTypedBasis(ccBasisSettings, symbol, brokerCapacity, adjustedBasisValue);
            // CC-SIMPLIFY-0001 Phase 2: the scan only fetches (tickers + DTE). It grades wide open and keeps the pool of
            // calls the safety gates let through; delta and width are a view the results screen applies without a rescan.
            const basisOpts = { basisSource: resolvedBasis.source };
            const ccPool = buildCcPool(chainData, { dteMin: rules.DTE_MIN, dteMax: rules.DTE_MAX, stockPrice: price, costBasis: capacity.costBasis });
            const scanned = runCcChecklist(symbol, chainData, price, metrics, ccScanRules(rules), capacity, trendResult, basisOpts, rules);
            result = {
              ...scanned,
              ccBlocked: listCcBlockedCalls(chainData, { dteMin: rules.DTE_MIN, dteMax: rules.DTE_MAX, stockPrice: price }),
              ccCommitted: { sharesOwned: brokerCapacity.sharesOwned, gross: brokerCapacity.grossCoveredContracts, available: brokerCapacity.availableCoveredContracts, calls: committedCallsMap?.[symbol] ?? [] },
              ccRegrade: {
                pool: ccPool, price,
                metrics: { ivRank: metrics?.ivRank ?? null, earningsExpectedDate: metrics?.earningsExpectedDate ?? null, expirationIvxMap: metrics?.expirationIvxMap ?? null },
                capacity, basisOpts, baseRules: rules, isEtfOrIndex: chainData.isEtfOrIndex ?? false, classification: chainData.classification,
              },
            };
          }
          s = recordSymbolEvaluated(s, symbol, [result]);
        } catch (e: any) {
          s = recordSymbolFailed(s, symbol, 'MARKET_DATA_REQUEST_FAILED');
        }
        session = s;
      }

      s = completeSession(s);
      session = s;
      const finalSession = s;
      const committed = commitScanSession(finalSession, () => {
        setResults(finalSession.results);
        const cacheTs = Date.now();
        setResultsCachedAt(cacheTs);
        persistScanSession(finalSession);
        try {
          localStorage.setItem(LS_RESULTS_CACHE_AT, String(cacheTs));
        } catch {}
        completeScreenerJob({
          resultCount: finalSession.results.length,
          status: `${finalSession.results.length} CC result${finalSession.results.length === 1 ? '' : 's'} ready`,
          resultsHref: '/screener?mode=filter',
        });
      });
      void committed;
    } catch (e: any) {
      // Unattributable account-wide covered-call exposure is handled above
      // (capacityReport.status !== 'ok', before any session exists) via the
      // global fail-closed path, exactly as TE-0007C established — it is
      // never reached here as a per-symbol scope exclusion. This catch is
      // for real, unexpected failures — including one that happens after a
      // session was already constructed, which must still be closed out via
      // errorSession() rather than left stuck 'running' forever.
      // SCREENER-RESULTS-0001 corrective — same staleness guard as
      // runScreen(): a superseded CC scan's catch must not clobber a newer
      // scan's loading/status/error/job state.
      if (isScanCurrent(session)) {
        setError(e.message);
        failScreenerJob(e.message);
      }
      if (session && session.status === 'running') {
        try {
          const reasonCode: ScreenerReasonCode = /token/i.test(e?.message ?? '') ? 'ACCESS_TOKEN_UNAVAILABLE' : 'MARKET_DATA_REQUEST_FAILED';
          const errored = errorSession(session, reasonCode);
          commitScanSession(errored);
        } catch { /* session already terminal */ }
      }
    } finally {
      if (isScanCurrent(session)) {
        setStatus('');
        setLoading(false);
      }
    }
  };

  // Post-scan, client-side filters for Filter mode -- same pattern as
  // Rank/Targeted, layered on top of (not replacing) the qualify/disqualify
  // grading: these chips narrow which qualified/disqualified cards show,
  // they never change qualification status or trigger a rescan.
  const [filterPopMin, setFilterPopMin] = useState<number>(0);
  const [filterOtmMin, setFilterOtmMin] = useState<number>(0);
  const [filterCreditRatioMin, setFilterCreditRatioMin] = useState<number>(0);
  // IVR-0001: same post-scan narrowing pattern as the three filters above.
  const [filterIvrMin, setFilterIvrMin] = useState<number>(0);
  // Expiration IVX is candidate-specific for CSPs. It is a post-scan view
  // filter only, never a qualification or scoring gate.
  const [filterIvxMin, setFilterIvxMin] = useState<number>(0);
  // CSP result controls: a post-scan lower DTE bound and delta range for
  // quickly narrowing a completed CSP scan. Scan-time DTE and delta remain
  // immutable in ruleSnapshot; these display filters cannot broaden the broker
  // fetch or alter accounting.
  const [filterDteMin, setFilterDteMin] = useState<number>(0);
  // CSP-DEFAULT-DELTA-0001 (Ian) — the result view previously defaulted this
  // to "Any," so every scan's first view included every strike outside the
  // scan's own preferred delta band (i.e. the near-certain-assignment,
  // low-POP contracts) even though the band is already published right above
  // the results as "ACTIVE CSP RULES." `filterCspDeltaRange` stays the raw,
  // explicit user override (null = not yet touched this session, distinct
  // from "Any" -- see effectiveCspDeltaRange below); `filterCspDeltaTouched`
  // tracks whether the user has ever interacted with this control at all,
  // including picking "Any" itself, which must still mean literal Any.
  const [filterCspDeltaRange, setFilterCspDeltaRangeRaw] = useState<[number, number] | null>(null);
  const [filterCspDeltaTouched, setFilterCspDeltaTouched] = useState(false);
  const setFilterCspDeltaRange = (v: [number, number] | null) => {
    setFilterCspDeltaRangeRaw(v);
    setFilterCspDeltaTouched(true);
  };
  // SCREENER-OI-0001 — this chip list previously only listed BPS/BCS/IC,
  // predating CC/CSP/PMCC (TE-0007C/TE-0007) as Filtered-mode strategies.
  // Since those strategies were never included in the default array AND had
  // no toggle button to add them back, their results were silently excluded
  // from the QUALIFIED/DISQUALIFIED sections entirely -- a pre-existing gap,
  // not something this ticket set out to fix, but one that directly blocks
  // this ticket's own "consistent [OI/sort] behavior across scan modes"
  // requirement for those strategies in Filtered mode. Minimal, in-scope
  // correction: include every strategy Filtered mode can actually produce.
  const [filterStrategies, setFilterStrategies] = useState<string[]>(['BPS', 'BCS', 'IC', 'CSP', 'CC', 'PMCC']);
  const toggleFilterStrategy = (s: string) =>
    setFilterStrategies(prev => prev.includes(s) ? (prev.length === 1 ? prev : prev.filter(x => x !== s)) : [...prev, s]);
  const [filterHiddenSymbols, setFilterHiddenSymbols] = useState<string[]>([]);
  const toggleFilterSymbol = (sym: string) =>
    setFilterHiddenSymbols(prev => prev.includes(sym) ? prev.filter(s => s !== sym) : [...prev, sym]);

  // CSP-DEFAULT-DELTA-0001 (Ian) -- until the user explicitly touches the
  // Delta chip (including picking "Any" itself), the result view defaults to
  // the ACTIVE scan's own preferred delta band (ruleSnapshot.deltaMin/Max),
  // the same band already published as "ACTIVE CSP RULES" above the results.
  // Once touched, the user's explicit choice (including Any = null) always
  // wins. Falls back to true Any when the session has no delta band to
  // default to (e.g. Rank/Targeted sessions, which don't use this control).
  const cspDefaultDeltaRange: [number, number] | null =
    cspView
      ? [cspView.deltaMin, cspView.deltaMax]
      : activeSession?.requestedStrategy === 'csp' && activeSession.ruleSnapshot
        ? [activeSession.ruleSnapshot.deltaMin, activeSession.ruleSnapshot.deltaMax]
        : null;
  const cspDefaultDeltaRangeForIntent: [number, number] | null = cspView && cspView.preset !== 'all' && cspIntent === 'wheel' ? WHEEL_DELTA_BAND : cspDefaultDeltaRange;
  const effectiveCspDeltaRange = filterCspDeltaTouched ? filterCspDeltaRange : cspDefaultDeltaRangeForIntent;

  const applyFilterModeChips = (list: ScreenResult[]) => list.filter(r => {
    if (filterHiddenSymbols.includes(r.symbol)) return false;
    if (activeSession?.requestedStrategy === 'pmcc') return true;
    if (!filterStrategies.includes(r.strategy)) return false;
    // IVR-0001: r.ivr is top-level on ScreenResult (not nested under
    // bestCandidate), so this check applies before the bestCandidate guard
    // below -- a result with no candidate still has an ivr reading and
    // should still be filterable by it.
    if (filterIvrMin > 0 && (r.ivr ?? -1) < filterIvrMin) return false;
    if (activeSession?.requestedStrategy === 'csp' && filterIvxMin > 0 && (r.ivx ?? -1) < filterIvxMin) return false;
    const c = r.bestCandidate;
    if (c) {
      if (activeSession?.requestedStrategy === 'csp' && filterDteMin > 0 && c.dte < filterDteMin) return false;
      if (cspView && !cspWithinViewWindow(r, cspView)) return false;
      if (cspView && cspAffordableOnly && c.cspAccountEligibility !== 'ELIGIBLE') return false;
      if (activeSession?.requestedStrategy === 'csp' && effectiveCspDeltaRange) {
        const delta = Math.abs(c.shortDelta);
        if (delta < effectiveCspDeltaRange[0] || delta > effectiveCspDeltaRange[1]) return false;
      }
      if ((c.pop ?? 0) < filterPopMin) return false;
      if ((c.creditRatio ?? 0) * 100 < filterCreditRatioMin) return false;
      if (filterOtmMin > 0) {
        const price = r.price;
        if (price == null || price <= 0) return false;
        // CSP is a short put (OTM below price, like BPS); CC is a short call (like BCS). Both were
        // missing here, so any OTM >= chip hid every CSP/CC result.
        const otmPct = (c.strategy === 'BPS' || c.strategy === 'CSP') ? ((price - c.shortStrike) / price) * 100
          : (c.strategy === 'BCS' || c.strategy === 'CC') ? ((c.shortStrike - price) / price) * 100
          : c.strategy === 'IC' && c.shortCallStrike != null
            ? Math.min(((price - c.shortStrike) / price) * 100, ((c.shortCallStrike - price) / price) * 100)
            : null;
        if (otmPct == null || otmPct < filterOtmMin) return false;
      }
    }
    return true;
  });

  const qualified = results.filter(r => r.strategy === 'PMCC'
    ? r.pmccDecision?.qualification === 'QUALIFIED'
    : r.qualified);
  const disqualified = results.filter(r => r.strategy === 'PMCC'
    ? r.pmccDecision?.qualification !== 'QUALIFIED'
    : !r.qualified);
  const pmccWaitMonitor = results.filter(r => r.strategy === 'PMCC'
    && r.pmccDecision?.qualification === 'QUALIFIED'
    && r.pmccDecision.readiness === 'WAIT_MONITOR');
  const qualificationDisplayPool = activeSession?.requestedStrategy === 'pmcc'
    ? qualified.filter(r => r.pmccDecision?.readiness !== 'WAIT_MONITOR')
    : qualified;
  // SCREENER-UX-0001 corrective pass: a scan that completed (or was
  // stopped/errored) with zero ScreenResults is a real, distinct outcome
  // from "no scan has run yet" -- it must still render the results panel
  // (scan identity, accounting, and the required Best-Opportunities empty
  // state) instead of falling through to the generic "ADD TICKERS" state.
  const hasCompletedScanForCurrentMode = !!(
    activeSession && activeSession.mode === screenMode && activeSession.status !== 'running'
  );
  // CSP-RANK-FILTER-PARITY-0002 -- this must mirror the CSP result-controls
  // panel's own render condition (screenMode === 'filter' ||
  // (csp && screenMode === 'rank')), not just "mode !== 'filter'". Before
  // this fix it drifted from that condition: Rank-mode CSP sessions already
  // rendered the POP/OTM/DTE/Delta/credit-ratio chip panel (an earlier,
  // already-shipped parity fix), but this gate still routed those sessions
  // around applyFilterModeChips entirely, so every chip rendered fully
  // interactive while silently filtering nothing. Harmless while Filter was
  // still CSP's default (nobody hit the Rank case with real filters set);
  // exposed the moment this fix made Rank the only reachable CSP mode.
  // Targeted is unaffected -- it never rendered this panel, since Targeted
  // narrows the scan itself at scan time.
  const cspNonFilterSession = activeSession?.requestedStrategy === 'csp' && activeSession.mode !== 'filter' && activeSession.mode !== 'rank';
  const activePmccSession = activeSession?.requestedStrategy === 'pmcc';
  // TE-0007H — a fourth real, pre-existing bug found in this same
  // investigation pattern: filteredQualifiedChips/filteredDisqualified
  // bypassed applyFilterModeChips entirely for PMCC, even though that
  // function already has its own correct, internal PMCC early-return
  // (skips the credit-spread-specific POP/creditRatio/OTM checks, but
  // still applies the symbol-hide filter first). The outer bypass meant
  // filterHiddenSymbols/toggleFilterSymbol -- real, working, already
  // used by every other strategy -- silently did nothing for PMCC.
  const filteredQualifiedChips = cspNonFilterSession ? qualificationDisplayPool : applyFilterModeChips(qualificationDisplayPool);
  const filteredDisqualified = cspNonFilterSession ? disqualified : applyFilterModeChips(disqualified);
  const filteredPmccWaitMonitor = applyFilterModeChips(pmccWaitMonitor);
  // PMCC-HELD-BREAKEVEN-0001B-1: held-LEAP display plan over the FULL result list (chips must not change a LEAP's state).
  const heldPmccPlan: HeldDisplayPlan | null = activePmccSession ? planHeldPmccDisplay(results) : null;
  // The per-symbol summary row renders once: on the symbol's first ticker group in page order (READY, then MARKET_CLOSED, then near-miss).
  const heldSummaryOwner = new Map<string, 'READY' | 'MARKET_CLOSED' | 'near-miss'>();
  if (heldPmccPlan) {
    heldPmccPlan.summaryBySymbol.forEach((_summary, symbol) => {
      const symbolQualified = qualificationDisplayPool.filter(r => r.symbol === symbol);
      // The flat qualified list (the default) has no per-symbol header, so the row lives on the always-grouped near-miss section.
      heldSummaryOwner.set(symbol, pmccViewMode !== 'grouped' ? 'near-miss'
        : symbolQualified.some(r => r.pmccDecision?.readiness === 'READY') ? 'READY'
        : symbolQualified.some(r => r.pmccDecision?.readiness === 'MARKET_CLOSED') ? 'MARKET_CLOSED' : 'near-miss');
    });
  }

  // SCREENER-OI-0001 — canonical minimum relevant-leg OI floor + two-level
  // sort, applied to the QUALIFIED section only. Eligibility filters
  // (qualify/disqualify, then the existing chips above) run first, and this
  // ordering runs after -- matching the ticket's "Filtered mode: apply all
  // eligibility filters first, followed by the selected ordering." The
  // disqualified section is left as-is: it's an audit trail of *why*
  // something didn't qualify, not a ranked results list.
  const calcFilteredOtmPct = (r: ScreenResult): number | null => {
    const c = r.bestCandidate;
    const price = r.price;
    if (!c || price == null || price <= 0) return null;
    if (c.strategy === 'BPS') return ((price - c.shortStrike) / price) * 100;
    if (c.strategy === 'BCS') return ((c.shortStrike - price) / price) * 100;
    if (c.strategy === 'IC' && c.shortCallStrike != null) {
      return Math.min(((price - c.shortStrike) / price) * 100, ((c.shortCallStrike - price) / price) * 100);
    }
    if (c.strategy === 'CSP' && c.breakeven != null && price > 0) return ((price - c.shortStrike) / price) * 100;
    return null;
  };
  const filteredOiByResult = new Map<ScreenResult, OiEligibilityResult>();
  // Targeted CSP is fully defined by its immutable launch snapshot. It must
  // not inherit the mutable Filter/Rank result controls that happen to live
  // in this page component.
  const cspTargetedSession = activeSession?.requestedStrategy === 'csp' && activeSession.mode === 'targeted';
  const effectiveFilteredMinOi = cspTargetedSession ? 0
    : activeSession?.requestedStrategy === 'csp' ? cspMinOi
    : activeSession?.requestedStrategy === 'cc' ? ccMinOi
    : filteredMinOi;
  const effectiveFilteredSort = cspTargetedSession
    ? ({ primary: 'score', secondary: 'none' } as SortSpec)
    : filteredSort;
  // TE-0007F — a THIRD real, pre-existing bug found in this same
  // investigation, same class as the other two: the OI eligibility
  // filter itself (not just the controls rendering, not just the
  // sort) was also unconditionally bypassed for PMCC sessions. The
  // floor control rendered, the sort worked, but the floor never
  // actually excluded anything -- confirmed via a genuine test
  // failure (floor set to 300, both results still rendered) before
  // finding this.
  let filteredQualified = filteredQualifiedChips.filter(r => {
    const strat = toOiStrategy(r.strategy);
    if (!strat || !r.bestCandidate) return true; // strategies with no OI mapping are unaffected
    const oi = evaluateOiEligibility(extractOiLegsFromSpreadCandidate(strat, r.bestCandidate), effectiveFilteredMinOi);
    filteredOiByResult.set(r, oi);
    return oi.eligible;
  });
  // PMCC-CREDIT-FILTER-0001 (Ian/Paul-approved) -- credit as a percentage
  // of strike width, same "missing does not pass a positive floor"
  // convention as the OI filter above. cspTargetedSession is exempt for
  // the same reason effectiveFilteredMinOi is.
  const effectiveFilteredMinCreditRatio = cspTargetedSession ? 0 : filteredMinCreditRatio;
  if (effectiveFilteredMinCreditRatio > 0) {
    filteredQualified = filteredQualified.filter(r => {
      const credit = r.bestCandidate?.credit;
      const width = r.bestCandidate?.spreadWidth;
      return credit != null && width != null && width > 0 && (credit / width) >= effectiveFilteredMinCreditRatio;
    });
  }
  // TE-0007F — a second real, pre-existing bug found while wiring PMCC
  // sort/filter: this whole sortItems call was unconditionally skipped
  // for PMCC sessions (activePmccSession ? filteredQualified : ...),
  // meaning PMCC results were never actually sorted by anything at all,
  // matching exactly the "Contract order" complaint that started this
  // thread. Removed the bypass so PMCC gets real sorting like every
  // other strategy.
  filteredQualified = sortItems(filteredQualified, effectiveFilteredSort, (r): SortableMetrics => {
    const c = r.bestCandidate;
    const strat = toOiStrategy(r.strategy);
    // TE-0007F — PMCC's three new sort fields read pmccPair.metrics
    // directly (not the flattened bestCandidate shape, which doesn't
    // carry width-minus-debit% or the raw leg data breakeven needs).
    // Same formulas as PmccResultCard, deliberately kept identical so
    // the sort order and the displayed numbers never silently diverge.
    const pmccMetrics = r.pmccPair?.metrics;
    const pmccBreakeven = pmccMetrics && r.pmccPair ? r.pmccPair.longLeg.strike + pmccMetrics.netDebitPerShare : null;
    // PMCC-RANK-0001 — score was previously falling through to
    // scoreCandidate(), which has no PMCC-specific logic and returns
    // null for it, so the "Score" sort silently did nothing for PMCC
    // results even though the score badge is real and visible on every
    // card. Now reads pmccResultScore(), the same shared helper the
    // group headers and best-in-scan callout also use, so the sort
    // order and every displayed number can never disagree.
    const pmccScore = pmccResultScore(r);
    return {
      score: r.pmccPair
        ? pmccScore
        : c?.strategy === 'CSP'
        ? (c.cspScore?.scoreStatus === 'AVAILABLE' ? c.cspScore.total : null)
        : c?.strategy === 'CC'
        // CC-WHEEL-0001: a covered call is ranked by annualized yield (tight spreads first), not the spread score.
        ? ccRankValue(c, r.ccGrid?.cells.find(g => g.expiration === c.expiration && g.strike === c.shortStrike)?.wide ?? false)
        : (strat ? scoreCandidate(r, rankConfig)?.score ?? null : null),
      pop: c?.pop ?? null,
      creditDollars: c?.credit ?? null,
      creditPct: c?.creditRatio != null ? c.creditRatio * 100 : null,
      rocPct: c?.roc ?? null,
      otmPct: calcFilteredOtmPct(r),
      relevantLegOI: strat && c ? computeRelevantLegOI(extractOiLegsFromSpreadCandidate(strat, c)) : null,
      dte: c?.dte ?? null,
      widthMinusDebitPct: pmccMetrics?.widthMinusDebitPctOfDebit ?? null,
      breakevenPct: pmccBreakeven != null && r.price ? ((r.price - pmccBreakeven) / r.price) * 100 : null,
      annualizedRoiPct: pmccMetrics && r.pmccPair && r.pmccPair.shortLeg.dte > 0
        ? pmccMetrics.shortCreditToNetDebitPct * (365 / r.pmccPair.shortLeg.dte)
        : null,
    };
  });
  // "Score" in PMCC controls means profile-based Best Fit. The card's own
  // PMCC score remains a separate quality-health badge, so a saturated ROI
  // score cannot flatten the recommendation order.
  if (activeSession?.requestedStrategy === 'pmcc' && effectiveFilteredSort.primary === 'score') {
    filteredQualified = [...filteredQualified].sort((a, b) => {
      const delta = (pmccBestFitScore(b, pmccBestFitProfile) ?? -Infinity) - (pmccBestFitScore(a, pmccBestFitProfile) ?? -Infinity);
      if (delta !== 0) return delta;
      const spread = (a.pmccPair?.shortLeg.quote.spreadPct ?? Infinity) - (b.pmccPair?.shortLeg.quote.spreadPct ?? Infinity);
      if (spread !== 0) return spread;
      return (b.pmccPair?.shortLeg.openInterest ?? -Infinity) - (a.pmccPair?.shortLeg.openInterest ?? -Infinity);
    });
  }
  if (cspTargetedSession && cspTargetedReturnSort) {
    const sortable = filteredQualified.flatMap(result => result.bestCandidate?.strategy === 'CSP' ? [{ ...result.bestCandidate, result }] : []);
    filteredQualified = sortCspByThirtyDayEquivalent(sortable, cspTargetedReturnSort).map(item => item.result);
  }

  // SCAN-EXPORT-0001 — the report always starts from the immutable terminal
  // session. The alternate scope merely narrows the already-rendered cards;
  // it never re-runs a scan or requests fresh pricing.
  const canExportPdf = (!!activeSession && activeSession.status !== 'running' && activeSession.mode === screenMode)
    || (screenMode === 'leaps' && leapsScanComplete && !loading);
  const currentPdfViewResults = (() => {
    if (activeSession?.mode === 'targeted') return targetedResults.map(entry => entry.screenResult);
    const visible = [...filteredQualified, ...filteredPmccWaitMonitor, ...filteredDisqualified];
    return visible.filter((result, index) => visible.indexOf(result) === index);
  })();
  // SCAN-HEADER-0001: the decision-tier counts every scan header leads with. Taken from the
  // canonical session accounting when it matches the displayed mode, so the header and the
  // accounting strip below it can never disagree.
  const scanHeaderCounts = (() => {
    if (activeSession && activeSession.mode === screenMode) {
      const accounting = computeSessionAccounting(activeSession);
      return { qualified: accounting.qualifiedCandidateCount, disqualified: accounting.disqualifiedCandidateCount };
    }
    const list = screenMode === 'targeted' ? targetedResults.map(entry => entry.screenResult) : results;
    return { qualified: list.filter(r => r.qualified).length, disqualified: list.filter(r => !r.qualified).length };
  })();
  // QUAL-STATES-0001: Ranked and Targeted spread scans show three states, always derived from each
  // row's checks so saved and fresh scans agree.
  const spreadStateCounts = (() => {
    // CC-SIMPLIFY-0001: the scan-time accounting counts were graded wide open; once the delta/width view re-picks each
    // ticker's best call, the bar must count the same regraded rows the list shows.
    if (ccViewActive) return results.length > 0 ? countQualificationStates(results) : null;
    if (screenMode === 'filter' || activeSession?.requestedStrategy === 'csp') return null;
    const list = screenMode === 'targeted' ? targetedResults.map(entry => entry.screenResult) : results;
    return list.length > 0 ? countQualificationStates(list) : null;
  })();
  const exportPdf = (scope: ScanExportScope) => {
    if (!canExportPdf) return;
    const visibleLeaps = leapsResults.filter(row => {
      if (leapsHiddenSymbols.includes(row.symbol)) return false;
      if (row.dataQuality === 'insufficient') return true;
      if ((row.delta ?? -1) < leapsDeltaMin || (row.delta ?? 2) > leapsDeltaMax) return false;
      if (row.dte < leapsDteMin || row.dte > leapsDteMax) return false;
      if ((row.openInterest ?? 0) < leapsOiMin) return false;
      if (leapsExtrinsicPctMax > 0) {
        const mid = row.bid != null && row.ask != null ? (row.bid + row.ask) / 2 : null;
        const cost = mid != null ? mid * 100 : null;
        const extrinsicPct = row.extrinsicValue != null && cost != null && cost > 0 ? (row.extrinsicValue * 100 / cost) * 100 : null;
        if (extrinsicPct == null || extrinsicPct > leapsExtrinsicPctMax) return false;
      }
      return true;
    });
    const report = screenMode === 'leaps'
      ? buildLeapsExportReport(scope === 'full' ? leapsResults : visibleLeaps, scope, leapsScanCompletedAt, opportunityUniverse, leapsPdfLayout, { deltaMin: leapsDeltaMin, deltaMax: leapsDeltaMax, dteMin: leapsDteMin, dteMax: leapsDteMax, oiMin: leapsOiMin, extrinsicPctMax: leapsExtrinsicPctMax, hiddenSymbols: leapsHiddenSymbols })
      : viewSession ? buildScanExportReport(viewSession, scope, currentPdfViewResults) : null;
    if (!report) return;
    if (!printScanPdfReport(report)) setError('Your browser blocked the print window. Allow pop-ups for TradeEdge and try Export PDF again.');
    setShowPdfExportMenu(false);
  };

  // SCREENER-LAUNCHER-0001 corrective pass — identifies the ONE launcher
  // whose own scan invocation is currently in flight, replacing the
  // page-wide `loading` Boolean that previously made every launcher render
  // "SCANNING..." simultaneously. Read-only and derived entirely from the
  // canonical session: a session's status is 'running' only between
  // beginScanSession() (the real invocation start -- for Spreads, only
  // after RUN SCREENER is confirmed) and its completion/error/stop
  // transition, and beginScanSession() always supersedes any prior running
  // session first, so this can never resolve to more than one strategy at
  // once. No new mutable state, no effect on scanner routing, session
  // construction, qualification, or caching -- purely a render-time view of
  // state that already exists.
  const runningLauncher: LauncherStrategyId | null =
    activeSession?.status === 'running' ? activeSession.requestedStrategy : null;

  return (
    <div className={`min-h-screen max-w-full overflow-x-clip ${th.bg} text-slate-100 transition-colors duration-200`} style={{ fontFamily: "var(--font-inter), system-ui, sans-serif" }}>
      <CcCapacityShadowSnapshotBridge onPortfolioData={captureCcCapacityShadowSnapshot} />
      <span role="status" aria-live="polite" className="sr-only">{scanLiveMessage}</span>
      {/* Header */}
      <AppHeader active="screener" theme={theme} setTheme={setTheme} accent={accent} setAccent={setAccent}
        actions={<>
            <a href="/help" target="_blank" className="text-white/50 hover:text-white/90 text-xs font-medium tracking-wider transition-colors" title="Help">?</a>
        </>}
      />

      <div className="flex h-[calc(100vh-var(--app-header-h,57px))]">
        {/* Sidebar */}
        <div className={`w-80 border-r ${th.border} ${th.sidebar} p-4 overflow-auto flex flex-col gap-3 shrink-0`}>
          {/* TE-0007: Opportunity Universe — the ONE canonical ticker list.
              Replaces the previously-separate general/PMCC/CSP ticker
              cards. Answers "which companies am I willing to evaluate";
              the buttons below answer "which strategy should evaluate
              them." Covered Calls is the one exception -- see its button's
              help text -- the universe can narrow its eligible holdings
              but can never create eligibility that verified share
              ownership doesn't already support. */}
          <div className={`${th.card} border ${th.border} rounded-xl p-3 space-y-3`}>
            <p className={`text-[9px] ${th.textMuted} tracking-widest font-medium`}>OPPORTUNITY UNIVERSE</p>
            <WatchlistBox
              tickers={tickers}
              onChange={handleTickersChange}
              disabled={loading || watchlistLoading}
              onLoadPrompt={showLoadPrompt}
              sessionsPanel={
                <SessionsPanel tickers={tickers} onLoadAll={handleTickersChange} onLoadPrompt={showLoadPrompt} th={th} />
              }
              th={th}
            />
            <p className={`text-[9px] ${th.textFaint}`}>
              {opportunityUniverse.length} ticker{opportunityUniverse.length === 1 ? '' : 's'} in your Opportunity Universe
            </p>
            {/* FINVIZ-REF-0001: static reference only, no live pull -- Quinn:
                Finviz has no official free API, and any automated pull would
                mean scraping their screener page (fragile, likely against
                terms). Ian: static also keeps Dean actually running the
                screen and eyeballing results, rather than trusting an
                unauditable automated feed -- deliberate choice, not a
                shortcut. */}
            <details className={`rounded-lg border ${th.border} p-2`}>
              <summary className={`text-[9px] ${th.textMuted} tracking-widest font-medium cursor-pointer select-none`}>
                FINVIZ PRE-SCREEN CRITERIA
              </summary>
              <ul className={`mt-2 space-y-1 text-[9px] ${th.textFaint} leading-relaxed list-disc list-inside`}>
                <li>Market Cap: <span className={th.text}>+Mid (and above)</span></li>
                <li>Price: <span className={th.text}>$50 – $100</span></li>
                <li>Average Volume: <span className={th.text}>Over 2M</span></li>
                <li>P/E: <span className={th.text}>filter applied</span> — set to your current preferred range</li>
              </ul>
              <a
                href="https://finviz.com/screener.ashx"
                target="_blank"
                rel="noopener noreferrer"
                className="mt-2 inline-block text-[9px] text-cyan-400 hover:underline"
              >
                Open Finviz screener ↗
              </a>
              <p className={`mt-2 text-[9px] ${th.textFaint} leading-relaxed`}>
                Run this screen on Finviz, then paste the resulting tickers into the Opportunity Universe above. This is the same pre-screen LEAPS Advisor assumes has already run — it does not verify fundamentals itself.
              </p>
            </details>

            <div className="grid grid-cols-2 gap-1.5">
              {/* SCREENER-RESULTS-0001 / SCREENER-LAUNCHER-0001 — the
                  selected launcher is derived from
                  activeSession.requestedStrategy alone, never inferred
                  from screenMode, a candidate's shape, hover, focus, or the
                  last-clicked element. Previously FIND SPREADS was always
                  solid-filled regardless of selection while the other
                  three only ever got a translucent tint; LauncherButton
                  gives all four one shared unselected/selected visual
                  model (see its own header comment).

                  SCREENER-LAUNCHER-0001 corrective pass — production defect:
                  every launcher used to render its label from the page-wide
                  `loading` Boolean (`loading ? 'SCANNING...' : label`), so
                  ALL FOUR showed "SCANNING..." whenever any one scan ran.
                  `runningLauncher` fixes this by identifying the ONE
                  launcher whose own scan is actually in flight — derived
                  read-only from the canonical session (`activeSession`),
                  never a separate mutable flag: a session is 'running' only
                  between beginScanSession() (called at the moment a real
                  scan invocation starts — for Spreads, only after RUN
                  SCREENER is confirmed, never merely from opening the
                  config modal) and its completion/error/stop transition.
                  beginScanSession() also immediately supersedes any prior
                  still-running session, so this can never point at more
                  than one launcher, and a slow/failed older scan can never
                  clobber a newer one's running state — the same
                  stale-session guarantee every other canonical-session
                  consumer on this page already relies on. This performs NO
                  scanning, session, or qualification logic of its own. */}
              <LauncherButton
                strategy="spreads"
                label="FIND SPREADS"
                isSelected={activeSession?.requestedStrategy === 'spreads'}
                isRunning={runningLauncher === 'spreads'}
                onClick={() => setShowRunModal(true)}
                disabled={loading || !opportunityUniverse.length}
                title={!opportunityUniverse.length ? 'Add a ticker to the Opportunity Universe first.' : undefined}
              >
                {runningLauncher === 'spreads' ? 'SCANNING...' : 'FIND SPREADS'}
              </LauncherButton>
              <LauncherButton
                strategy="csp"
                label="FIND CSPs"
                isSelected={activeSession?.requestedStrategy === 'csp'}
                isRunning={runningLauncher === 'csp'}
                onClick={() => setShowCspRunModal(true)}
                disabled={loading || !opportunityUniverse.length}
                title={!opportunityUniverse.length ? 'Add a ticker to the Opportunity Universe first.' : undefined}
              >
                {runningLauncher === 'csp' ? 'SCANNING...' : 'FIND CSPs'}
              </LauncherButton>
              <LauncherButton
                strategy="cc"
                label="FIND CCs"
                isSelected={activeSession?.requestedStrategy === 'cc'}
                isRunning={runningLauncher === 'cc'}
                onClick={() => { setCcBypassUniverse(opportunityUniverse.length === 0); setShowCcScanModal(true); void loadCcCapacity(); }}
                disabled={loading}
                title="Scans verified stock holdings. Selected tickers narrow holdings; with none selected, scans every eligible holding."
              >
                {runningLauncher === 'cc' ? 'SCANNING...' : 'FIND CCs'}
              </LauncherButton>
              <LauncherButton
                strategy="pmcc"
                label="FIND PMCCs"
                isSelected={activeSession?.requestedStrategy === 'pmcc'}
                isRunning={runningLauncher === 'pmcc'}
                onClick={launchPmccDiscovery}
                disabled={loading}
                title="Scans short calls against eligible long calls already held in your portfolio. Selected tickers only narrow those holdings."
              >
                {runningLauncher === 'pmcc' ? 'SCANNING...' : 'FIND PMCCs'}
              </LauncherButton>
              <LauncherButton
                strategy="spreads"
                label="FIND LEAPS"
                isSelected={screenMode === 'leaps'}
                isRunning={false}
                onClick={() => setShowLeapsScanModal(true)}
                disabled={loading || !opportunityUniverse.length}
                title={!opportunityUniverse.length ? 'Add a ticker to the Opportunity Universe first.' : 'Finds new long-call candidates for the selected tickers.'}
              >
                FIND LEAPS
              </LauncherButton>
              <LauncherButton
                strategy="spreads"
                label="POST LOOKUP"
                isSelected={showTradeLookup}
                isRunning={false}
                onClick={() => setShowTradeLookup(true)}
                title="Paste a trading-group post to see it on the live option chain and compare nearby strikes."
              >
                POST LOOKUP
              </LauncherButton>
            </div>

          </div>

          {/* CC status — compact, informational only (TE-0007C's verified-
              holdings display). Not a separate ticker-list card: the CC
              scan universe is never a free-form list, so there's nothing
              to "consolidate" here beyond showing what the button above
              will act on and offering the explicit "Scan all eligible
              holdings" override when the Opportunity Universe is narrowing
              it. */}
          <div className={`${th.card} border ${th.border} rounded-xl p-3 space-y-2`}>
            <p className={`text-[9px] ${th.textMuted} tracking-widest font-medium`}>COVERED CALL — ELIGIBLE HOLDINGS</p>
            {ccUnavailableReason ? (
              // TE-0007C final corrective pass: account-level data-integrity
              // failure -- open option exposure that couldn't be matched to a
              // holding. Deliberately NOT the "no eligible holdings loaded
              // yet" copy below, which would misrepresent this as an
              // ordinary empty result. Scanning stays blocked (the button
              // below still exists to retry, but runCcScan re-checks this
              // same condition and will not scan while it's set).
              <p className="text-[10px] text-red-400 bg-red-500/10 border border-red-500/30 rounded-lg p-2 leading-relaxed font-medium">
                {ccUnavailableReason}
              </p>
            ) : ccEligibleHoldings.length === 0 ? (
              <p className={`text-[10px] ${th.textFaint}`}>
                {ccHoldingsLoading ? 'Loading eligible holdings…' : 'No eligible holdings loaded yet — choose FIND CCs to check your account.'}
              </p>
            ) : opportunityUniverse.length === 0 ? (
              <div className="space-y-1.5">
                <p className={`text-[10px] ${th.textFaint}`}>
                  FIND CCs scans every eligible stock holding when no ticker is selected. Add tickers only to narrow the account holdings it checks.
                </p>
                <button onClick={() => runCcScan(true)} disabled={loading}
                  className="w-full text-[10px] font-bold tracking-widest py-1.5 rounded-lg border border-cyan-500 text-cyan-400 hover:bg-cyan-500/10 transition-colors disabled:opacity-40">
                  SCAN ALL ELIGIBLE HOLDINGS
                </button>
              </div>
            ) : ccUniverseNarrowsCc && ccAllScannableHoldings.every(h => !opportunityUniverse.includes(h.symbol)) ? (
              // TE-0007: the Opportunity Universe currently overlaps none of
              // the verified eligible holdings -- a real distinct empty
              // state from "no eligible holdings at all," per the ticket.
              <div className="space-y-1.5">
                <p className="text-[10px] text-amber-300 bg-amber-500/10 border border-amber-500/30 rounded-lg p-2 leading-relaxed font-medium">
                  No covered-call-eligible holdings match the current Opportunity Universe.
                </p>
                <button onClick={() => runCcScan(true)} disabled={loading}
                  className="w-full text-[10px] font-bold tracking-widest py-1.5 rounded-lg border border-cyan-500 text-cyan-400 hover:bg-cyan-500/10 transition-colors disabled:opacity-40">
                  SCAN ALL ELIGIBLE HOLDINGS
                </button>
              </div>
            ) : (
              <div className="space-y-1.5">
                <p className={`text-[9px] ${th.textFaint}`}>
                  {ccEligibleHoldings.length} holding{ccEligibleHoldings.length === 1 ? '' : 's'} ·{' '}
                  {ccEligibleHoldings.reduce((sum, h) => sum + h.availableCoveredContracts, 0)} available contract
                  {ccEligibleHoldings.reduce((sum, h) => sum + h.availableCoveredContracts, 0) === 1 ? '' : 's'}
                </p>
                <div className="flex flex-wrap gap-1">
                  {ccEligibleHoldings.map(h => {
                    const hidden = ccHiddenSymbols.includes(h.symbol);
                    const blocked = h.availableCoveredContracts === 0;
                    return (
                      <button key={h.symbol} onClick={() => !blocked && toggleCcSymbol(h.symbol)} disabled={blocked}
                        title={blocked ? 'Fully covered — no available capacity' : h.hasUnclassifiedExposure ? 'Some option exposure could not be classified — capacity was reduced conservatively' : undefined}
                        className={`text-[9px] px-2 py-0.5 rounded border font-bold transition-colors ${
                          blocked
                            ? `${th.border} ${th.textFaint} line-through opacity-40 cursor-not-allowed`
                            : hidden
                            ? `${th.border} ${th.textFaint} line-through opacity-40`
                            : h.hasUnclassifiedExposure
                            ? 'border-amber-500 text-amber-300 bg-amber-500/10'
                            : 'border-cyan-600 text-cyan-300 bg-cyan-500/10'
                        }`}>
                        {h.symbol} <span className="opacity-60">({h.availableCoveredContracts})</span>{h.hasUnclassifiedExposure ? ' ⚠' : ''}
                      </button>
                    );
                  })}
                </div>
                {ccBlockedHoldings.length > 0 && (
                  <p className={`text-[9px] ${th.textFaint}`}>Fully covered / blocked: {ccBlockedHoldings.join(', ')}</p>
                )}
                {ccEligibleHoldings.some(h => h.hasUnclassifiedExposure) && (
                  // TE-0007C final corrective pass: per-symbol conservative-
                  // reservation disclosure -- the report stays 'ok'/usable,
                  // but the reduced capacity number must never be presented
                  // as fully verified. Never restores capacity by itself.
                  <p className="text-[9px] text-amber-400 bg-amber-500/10 border border-amber-500/30 rounded p-1.5 leading-relaxed">
                    ⚠ Some option exposure could not be classified. Available covered-call capacity was reduced conservatively.
                  </p>
                )}
                {ccUniverseNarrowsCc && (
                  // TE-0007: explicit override -- bypasses ONLY the
                  // Opportunity Universe narrowing, never capacity
                  // verification. Only shown when the universe is actually
                  // narrowing the eligible set.
                  <button onClick={() => runCcScan(true)} disabled={loading}
                    className="w-full text-[9px] font-medium tracking-wide py-1 rounded border border-cyan-600/50 text-cyan-300/80 hover:bg-cyan-500/10 transition-colors disabled:opacity-40">
                    Scan all eligible holdings (ignore Opportunity Universe)
                  </button>
                )}
              </div>
            )}
            {/* TE-0007 final corrective pass: this card used to also render
                its own "SCAN ELIGIBLE HOLDINGS FOR CC" button -- a second
                ordinary entry point for the exact same scan as the unified
                launcher's "FIND CCs" button above. Removed.
                FIND CCs is now the sole ordinary Covered Call
                scan action; this card is status/output only (verified
                capacity, blocked holdings, conservative-exposure warnings,
                fail-closed state, per-symbol hide controls) plus the
                explicit "Scan all eligible holdings" universe-bypass
                override rendered above when it's actually applicable. */}
          </div>

          {/* Transient alerts — not boxed, so they read as messages rather than a fixed section */}
          {error && <div className="text-[10px] text-red-400 bg-red-500/10 border border-red-500/30 rounded-lg p-2 leading-relaxed font-medium">
            {error}
            {pmccReadFailure && error === pmccReadFailure.message && (
              <>
                {pmccReadFailure.details && <details className="mt-1 font-normal text-red-300"><summary className="cursor-pointer">Details</summary>{pmccReadFailure.details}</details>}
                {/* Reopens FIND PMCCs once per click (discovery refreshes the portfolio itself); no auto-loop. */}
                <button type="button" onClick={launchPmccDiscovery} className="mt-2 rounded border border-red-500/60 px-2 py-0.5 text-[10px] font-bold text-red-300 hover:bg-red-500/10">Refresh Portfolio</button>
              </>
            )}
          </div>}
          {loading && screenMode === 'targeted' && (
            <button onClick={() => { targetedCancelRef.current = true; }}
              className="w-full py-2 rounded-lg text-xs font-bold tracking-widest border border-red-600 text-red-400 hover:bg-red-600/20 transition-colors">
              ⏹ STOP SCAN
            </button>
          )}

          {/* Last Rules Used — hidden in rank mode */}
          {screenMode === 'filter' && activeSession?.requestedStrategy !== 'csp' && activeSession?.requestedStrategy !== 'pmcc' && (
            <CollapsiblePanel id="active-rules-generic" title="Active rules">
            <div className={`${th.card} border ${th.border} rounded-xl p-3 text-[9px] space-y-1`}>
              <div className="space-y-3">
                {[
                  { label: '📈 Stock', rules: runtimeStockRules, preset: stockPresetLabel },
                  { label: '🏦 ETF/Index', rules: runtimeEtfRules, preset: etfPresetLabel },
                ].map(({ label, rules, preset }) => (
                  <div key={label}>
                    <p className={`${th.textFaint} font-bold mb-1`}>{label} <span className="font-normal opacity-60">({preset})</span></p>
                    {[
                      ['IVR', `≥ ${rules.IVR_MIN}%`],
                      ['DTE', `${rules.DTE_MIN}–${rules.DTE_MAX}d`],
                      ['Credit ratio', `≥ ${(rules.CREDIT_RATIO_MIN * 100).toFixed(0)}%`],
                      ['OI per leg', `≥ ${rules.OI_MIN}`],
                      ['Bid-Ask', `≤ $${rules.BID_ASK_MAX}`],
                      ['Max width', `$${rules.MAX_SPREAD_WIDTH}`],
                      ['Min ROC spread', `${rules.ROC_MIN_SPREAD}%`],
                      ['Min ROC IC', `${rules.ROC_MIN_IC}%`],
                    ].map(([k, v]) => (
                      <div key={k} className="flex justify-between">
                        <span className={th.textFaint}>{k}</span>
                        <span className={`${th.textMuted} font-medium`}>{v}</span>
                      </div>
                    ))}
                  </div>
                ))}
              </div>
            </div>
            </CollapsiblePanel>
          )}

        </div>

        {/* Main content */}
        <div className="flex-1 overflow-auto p-5">

          {pmccRestoreNotice && (
            <div role="status" className="mb-4 flex items-center justify-between gap-3 rounded-lg border border-amber-600/60 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
              <span>{pmccRestoreNotice}</span>
              <button onClick={() => setPmccRestoreNotice(null)} className="text-amber-300 hover:text-white" aria-label="Dismiss PMCC rescan notice">Dismiss</button>
            </div>
          )}

          {/* Real-time Interactive Preset Filter Bar */}
          {screenMode === 'filter' && activeSession?.requestedStrategy !== 'csp' && activeSession?.requestedStrategy !== 'pmcc' && (
            <div className={`mb-4 p-3 ${th.card} border ${th.border} rounded-xl flex items-center justify-between gap-4 flex-wrap`}>
              <div className="flex items-center gap-2">
                <span className={`text-[10px] font-bold uppercase tracking-wider ${th.textFaint}`}>Quick Rule Presets:</span>
                <div className="flex gap-1.5 flex-wrap">
                  {[
                    { key: 'strict', label: 'Strict', rules: { IVR_MIN: 40, OI_MIN: 500, BID_ASK_MAX: 0.10, CREDIT_RATIO_MIN: 0.35, ROC_MIN_SPREAD: 25, ROC_MIN_IC: 35 } },
                    { key: 'course', label: 'Course', rules: { IVR_MIN: 30, OI_MIN: 500, BID_ASK_MAX: 0.10, CREDIT_RATIO_MIN: 0.33, ROC_MIN_SPREAD: 20, ROC_MIN_IC: 30 } },
                    { key: 'relaxed', label: 'Relaxed', rules: { IVR_MIN: 25, OI_MIN: 300, BID_ASK_MAX: 0.15, CREDIT_RATIO_MIN: 0.28, ROC_MIN_SPREAD: 15, ROC_MIN_IC: 25 } },
                    { key: 'lowvol', label: 'Low Vol', rules: { IVR_MIN: 20, OI_MIN: 200, BID_ASK_MAX: 0.20, CREDIT_RATIO_MIN: 0.22, ROC_MIN_SPREAD: 12, ROC_MIN_IC: 20 } },
                  ].map(p => {
                    const isActive = stockPresetLabel === p.label;
                    return (
                      <button
                        key={p.key}
                        onClick={() => {
                          const updatedRules = { ...runtimeStockRules, ...p.rules };
                          setRuntimeStockRules(updatedRules);
                          setStockPresetLabel(p.label);
                          try { 
                            localStorage.setItem('hunter-active-preset', p.key); 
                          } catch (e) {}
                        }}
                        className={`px-2.5 py-1 text-[10px] font-bold border rounded-lg transition-all ${
                          isActive 
                            ? 'bg-blue-500/10 border-blue-500 text-blue-400' 
                            : `${th.border} ${th.textFaint} hover:border-slate-500`
                        }`}
                      >
                        {p.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className={`text-[10px] ${th.textFaint}`}>
                Active Stock DTE: <span className={`${th.text} font-medium`}>{runtimeStockRules.DTE_MIN}–{runtimeStockRules.DTE_MAX}d</span>
              </div>
            </div>
          )}

          {/* SCREENER-UX-0001 corrective pass: a completed scan that
              legitimately produced zero ScreenResults (every symbol
              failed/was skipped/produced no candidate) must still render
              the results panel -- including the required "no qualified
              opportunities" empty state -- rather than looking identical
              to "never ran a scan." hasCompletedScanForCurrentMode makes
              that distinction explicit. */}
          {screenMode !== 'leaps' && results.length === 0 && targetedResults.length === 0 && !loading && !hasCompletedScanForCurrentMode && (
            <div className={`h-full flex flex-col items-center justify-center ${th.textFaint}`}>
              <div className="text-4xl mb-3 opacity-20">◈</div>
              <p className={`text-[10px] tracking-widest ${th.textMuted}`}>ADD TICKERS AND RUN HUNTER</p>
              <p className={`text-[9px] mt-2 ${th.textFaint}`}>Save sessions · Load scan lists · Upload Finviz screenshots</p>
            </div>
          )}
          {/* TE-0007D corrective — this used to show the full-screen
              spinner unconditionally whenever loading was true, which
              also hid the entire results panel below (its own gate
              required !loading) -- during a refresh of an already-
              displayed session, that synchronously hid prior valid
              results the instant the refresh started, the same
              user-facing defect this file's own comments already
              documented as "now fixed" for an older version of this UI,
              reintroduced here through a different mechanism. Now only
              shown for a genuine first scan (nothing to show yet); a
              refresh gets its own smaller indicator inside the still-
              visible panel below instead. */}
          {screenMode !== 'leaps' && loading && results.length === 0 && targetedResults.length === 0 && <div className="h-full flex flex-col items-center justify-center gap-2"><div className={`text-[10px] tracking-widest ${th.textMuted} animate-pulse font-medium`}>{status || 'SCANNING...'}</div></div>}

          {screenMode !== 'leaps' && (results.length > 0 || targetedResults.length > 0 || hasCompletedScanForCurrentMode) && (!loading || results.length > 0 || targetedResults.length > 0) && (
            <div className="space-y-4">
              {loading && (results.length > 0 || targetedResults.length > 0) && (
                <div className={`text-[10px] tracking-widest ${th.textMuted} animate-pulse font-medium px-1`}>
                  {status || 'Refreshing...'}
                </div>
              )}
              {/* TE-0007D corrective — opportunityError/opportunityState
                  were correctly SET by the recommendations effect's catch
                  block (confirmed via debug instrumentation: the real
                  error message reaches this state precisely), but nothing
                  in the render tree ever displayed them -- a genuinely
                  missing UI element, not a gating bug. role="alert" per
                  the real Ranked Scan orchestration test's explicit
                  requirement, distinguishable from the "Refreshing..."
                  banner above (role via the browser's implicit ARIA,
                  not role="status") -- a refresh failure must be
                  genuinely, accessibly distinct from a normal in-progress
                  refresh, not just styled differently. */}
              {!loading && opportunityState === 'error' && opportunityError && (
                <div role="alert" className="text-[10px] text-red-400 px-1">
                  {opportunityError}
                  {/* TE-0007D corrective — a second, real, missing piece:
                      when a refresh failure preserves prior valid
                      recommendations (per the earlier fix above), the
                      person looking at this needs to be told explicitly
                      that what they're seeing is the last GOOD data, not
                      something new or corrupted. Only shown when there's
                      genuinely something preserved to reassure about. */}
                  {opportunityRecommendations.length > 0 && (
                    <span className="block opacity-80">Ranking was not updated: any Best opportunity tab or reasoning shown below is from the last successful evaluation.</span>
                  )}
                </div>
              )}
              {/* TE-0007D corrective — Finding 5's own store field
                  (lastResultsAffectingJobId) and capture logic already
                  exist and are already correct; page.tsx never read them.
                  Never hides the presentation -- results stay fully
                  visible/inspectable underneath, matching the real Ranked
                  Scan orchestration test's explicit requirement. */}
              {isPresentationStale && (
                <div role="status" className={`text-[10px] ${th.textMuted} px-1`}>
                  Superseded by a newer scan — this presentation may be out of date.
                </div>
              )}
              {/* TE-0007D corrective — Finding 3 added `skipped` as a real,
                  typed field (opportunityRecommendationsFromApiResponse's
                  return value), documented in that file's own header as
                  "the canonical evidence for a genuine partial-evaluation
                  disclosure," but page.tsx never actually read it -- the
                  plumbing was complete, only this rendering step was
                  missing. Never fabricated: skipped.length comes straight
                  from the route's own response, verbatim. */}
              {!loading && opportunitySkipped.length > 0 && (
                <div className={`text-[10px] ${th.textMuted} px-1`}>
                  Partial evaluation: {opportunitySkipped.length} of {opportunityEvaluatedCount} scan results could not be evaluated.
                </div>
              )}
              {/* SCREENER-UX-0001 — item 1 of the required hierarchy: scan
                  identity always leads. Falls back to the prior static
                  "⬢ FILTERED SCAN" label when no activeSession is available
                  for the currently displayed mode (matches the same guard
                  the accounting summary below has always used). */}
              {activeSession && activeSession.mode === screenMode ? (
                <ScanIdentityHeader
                  mode={activeSession.mode}
                  requestedStrategy={activeSession.requestedStrategy}
                  accentClassName={screenMode === 'filter' ? 'text-amber-400' : th.text}
                  textFaintClassName={th.textFaint}
                />
              ) : screenMode === 'filter' ? (
                <p className="text-sm font-bold tracking-wide text-amber-400">⬢ FILTERED SCAN</p>
              ) : null}
              {/* CC-VISIBILITY-0001: the expirations this covered-call scan actually looked at, so a result is never read against the wrong window. */}
              {ccViewActive && (() => {
                const rg = scanResults.find(r => !!r.ccRegrade)?.ccRegrade;
                const lo = rg?.baseRules?.DTE_MIN, hi = rg?.baseRules?.DTE_MAX;
                return typeof lo === 'number' && typeof hi === 'number'
                  ? <p data-testid="cc-scan-dte-range" className={`text-[9px] tracking-wide ${th.textFaint}`}>Expirations scanned: <span className="font-medium">{lo}–{hi} DTE</span></p>
                  : null;
              })()}
              <div className="flex items-center justify-between">
                <div className="flex gap-4 text-[10px] tracking-wider font-medium">
                  {screenMode === 'filter' || activeSession?.requestedStrategy === 'csp' ? (
                    activePmccSession ? <>
                      <span className="text-emerald-500">{qualified.length} QUALIFIED</span>
                      <span className="text-emerald-400">{filteredQualified.filter(r => r.pmccDecision?.readiness === 'READY').length} READY NOW</span>
                      <span className="text-amber-400">{filteredQualified.filter(r => r.pmccDecision?.readiness === 'MARKET_CLOSED').length} MARKET CLOSED</span>
                      <span className="text-amber-500">{filteredPmccWaitMonitor.length} WAIT/MONITOR</span>
                      <span className={th.textFaint}>{filteredDisqualified.length} DISQUALIFIED</span>
                    </> : <>
                      <span className="text-emerald-500">{filteredQualified.length} of {qualified.length} QUALIFIED</span>
                      <span className={th.textFaint}>{filteredDisqualified.length} of {disqualified.length} DISQUALIFIED</span>
                    </>
                  ) : screenMode === 'targeted' ? (
                    <>
                      <QualificationCounts qualified={spreadStateCounts?.qualified ?? scanHeaderCounts.qualified} caution={spreadStateCounts?.caution} disqualified={spreadStateCounts?.disqualified ?? scanHeaderCounts.disqualified} textFaintClassName={th.textFaint} />
                      <span className="text-teal-400">{targetedResults.length} SETUPS</span>
                      <span className={th.textFaint}>{Array.from(new Set(targetedResults.map(e => e.symbol))).length} SYMBOLS</span>
                    </>
                  ) : (
                    <>
                      <QualificationCounts qualified={spreadStateCounts?.qualified ?? scanHeaderCounts.qualified} caution={spreadStateCounts?.caution} disqualified={spreadStateCounts?.disqualified ?? scanHeaderCounts.disqualified} textFaintClassName={th.textFaint} />
                      <RankedScoreTierSummary results={results} rankConfig={rankConfig} />
                    </>
                  )}
                  {/* SCREENER-UX-0001 corrective pass: the non-targeted
                      "${results.length} SCANNED" label reintroduced the
                      exact scanned/attempted conflation this ticket exists
                      to remove -- `results` is actually the evaluated
                      candidate list, not a count of symbols scanned.
                      AccountingSummaryBar's own "evaluated" segment below
                      already states this precisely, so the label is
                      removed rather than relabeled. Targeted mode's
                      ENTRIES count is not a scanned/attempted conflation
                      (targetedResults is genuinely a count of setups) and
                      is kept. */}
                  {/* SCREENER-RESULTS-0001 — canonical accounting summary,
                      reconciling every selected symbol (never labeling
                      attemptedCount as "scanned," never showing a fraction
                      whose denominator merely repeats its own numerator).
                      Rendered whenever activeSession's mode matches what's
                      currently displayed, for every workflow (Filtered,
                      Ranked, Targeted, CSP, CC, PMCC alike) — see
                      lib/screener/scanSession.ts's formatSessionAccountingSummary. */}
                  {activeSession && activeSession.mode === screenMode && (
                    <AccountingSummaryBar session={activeSession} borderClassName={th.border} textFaintClassName={th.textFaint} stateCounts={spreadStateCounts ?? undefined} />
                  )}
                  {mounted && screenMode === 'targeted' && targetedResults.length > 0 && targetedResultsCachedAt && (
                    <ScanProvenanceChip completedAt={targetedResultsCachedAt} restored />
                  )}
                  {mounted && screenMode !== 'targeted' && results.length > 0 && resultsCachedAt && (
                    <ScanProvenanceChip completedAt={resultsCachedAt} restored={rawScanCache.length === 0} />
                  )}
                </div>
                <div className="flex items-center gap-2">
                  {results.some(r => !r.qualified && r.earningsDate && earningsIsUpcomingNy(r.earningsDate) && r.failReasons.some(f => f.includes('Earnings'))) && (
                    <button onClick={() => {
                      const toSchedule = results.filter(r => !r.qualified && r.earningsDate && earningsIsUpcomingNy(r.earningsDate) && r.failReasons.some(f => f.includes('Earnings')));
                      const stored = (() => { try { const s = localStorage.getItem(LS_CAL); return s ? JSON.parse(s) : {}; } catch { return {}; } })();
                      toSchedule.forEach((r, i) => {
                        const followUpIso = toIsoDate(getPostEarningsRescreenDate(r.earningsDate!));
                        const key = `${r.symbol}-${r.earningsDate}-${followUpIso}`;
                        if (!stored[key]) {
                          setTimeout(() => window.open(buildEarningsCalUrl(r.symbol, r.strategy, r.earningsDate!, r.ivr), '_blank'), i * 300);
                          stored[key] = true;
                        }
                      });
                      try { localStorage.setItem(LS_CAL, JSON.stringify(stored)); } catch {}
                    }}
                    className={`text-[10px] px-3 py-1.5 border ac-border-faint rounded-lg text-blue-400 ac-hover-border hover:ac-text transition-colors tracking-wider`}>
                      📅 Schedule All Earnings Follow-ups
                    </button>
                  )}
                  <button onClick={downloadCSV} className={`text-[10px] px-3 py-1.5 border ${th.border} rounded-lg ${th.textMuted} ac-hover-border ac-hover-text transition-colors tracking-wider`}>↓ CSV</button>
                  {canExportPdf && (
                    <div className="relative">
                      <button
                        type="button"
                        aria-haspopup="menu"
                        aria-expanded={showPdfExportMenu}
                        onClick={() => setShowPdfExportMenu(open => !open)}
                        className={`text-[10px] px-3 py-1.5 border ${th.border} rounded-lg ${th.textMuted} ac-hover-border ac-hover-text transition-colors tracking-wider`}
                      >
                        ↓ Export PDF
                      </button>
                      {showPdfExportMenu && (
                        <div role="menu" aria-label="PDF export scope" className={`absolute right-0 top-full mt-1 z-40 w-72 border ${th.border} rounded-lg ${th.card} shadow-xl p-2 text-left`}>
                          <button type="button" role="menuitem" onClick={() => exportPdf('full')} className={`w-full rounded p-2 text-left ${th.textMuted} ac-hover-bg`}>
                            <span className="block text-xs font-bold">Full completed scan</span>
                            <span className={`block text-[10px] ${th.textFaint}`}>Recommended — includes all completed scan results.</span>
                          </button>
                          <button type="button" role="menuitem" onClick={() => exportPdf('current-view')} className={`w-full rounded p-2 text-left ${th.textMuted} ac-hover-bg`}>
                            <span className="block text-xs font-bold">Current filtered view</span>
                            <span className={`block text-[10px] ${th.textFaint}`}>Exports only the results currently shown.</span>
                          </button>
                          <p className={`px-2 pt-2 text-[10px] ${th.textFaint}`}>Opens print preview. Choose Save as PDF to create your report.</p>
                        </div>
                      )}
                    </div>
                  )}
                  {activeSession?.requestedStrategy === 'pmcc' ? (
                    <button onClick={() => void runPMCCScan()} className={`text-[10px] px-3 py-1.5 border ${th.border} rounded-lg text-cyan-300 hover:border-cyan-500 transition-colors tracking-wider`}>
                      RESCAN PMCC ↺
                    </button>
                  ) : (
                    <button onClick={() => activeSession?.requestedStrategy === 'csp' ? setShowCspRunModal(true) : setShowRunModal(true)} className={`text-[10px] px-3 py-1.5 border ${th.border} rounded-lg ${th.textMuted} hover:border-purple-500 hover:text-purple-400 transition-colors tracking-wider`}>
                      {screenMode === 'filter' ? '⊘ Filter' : screenMode === 'rank' ? '⬡ Rank' : '⊕ Targeted'} ↺
                    </button>
                  )}
                </div>
              </div>

              {activeSession?.requestedStrategy === 'cc' && ccReceipt?.sessionId === activeSession.sessionId && (
                <CollapsiblePanel id="active-rules-cc" title="Active rules">
                <ActiveCcRules
                  values={{ rules: ccViewActive ? ccViewRules(ccReceipt.rules, ccView) : ccReceipt.rules }}
                  counts={summarizeCcResults(results)}
                  onEdit={() => { setCcBypassUniverse(opportunityUniverse.length === 0); setShowCcScanModal(true); void loadCcCapacity(); }}
                />
                </CollapsiblePanel>
              )}

              {activePmccSession && activeSession?.pmccSnapshot && (
                <CollapsiblePanel id="active-rules-pmcc" title="Active rules">
                  <ActivePmccRules snapshot={activeSession.pmccSnapshot} entryMode={pmccScanEntryMode(results)} />
                </CollapsiblePanel>
              )}

              {activeSession?.requestedStrategy === 'csp' && activeSession.ruleSnapshot && (
                <CollapsiblePanel id="active-rules-csp" title="Active rules">
                <ActiveCspRules
                  snapshot={(viewSession ?? activeSession).ruleSnapshot!}
                  counts={summarizeCspResults(results)}
                  capital={{
                    affordableOnly: cspView ? cspAffordableOnly : (cspRequestsByMode[activeSession.ruleSnapshot.mode]?.affordableOnly ?? false),
                    capitalLimit: cspRequestsByMode[activeSession.ruleSnapshot.mode]?.capitalLimit ?? null,
                  }}
                  onEdit={() => {
                    const s = activeSession.ruleSnapshot!;
                    const restored: CspScanRequest = {
                      mode: s.mode, preset: s.preset,
                      rules: { IVR_MIN: s.ivrMin, IVR_MAX: s.ivrMax, DELTA_MIN: s.deltaMin, DELTA_MAX: s.deltaMax, DTE_MIN: s.dteMin, DTE_MAX: s.dteMax, OI_MIN: s.oiMin, BID_ASK_MAX: s.bidAskMax },
                      popMin: s.popMin, otmMin: s.otmMin, rocMin: s.rocMin,
                      rankSecondary: s.rankSecondary,
                      // The capital filter is a per-mode draft setting, not
                      // part of the market-rule snapshot. Preserve the
                      // confirmed draft when reopening this session so an
                      // explicit cash ceiling is never silently discarded.
                      capitalLimit: cspRequestsByMode[s.mode].capitalLimit ?? null,
                      affordableOnly: cspRequestsByMode[s.mode].affordableOnly ?? false,
                    };
                    setLastCspMode(s.mode);
                    setCspRequestsByMode(prev => ({ ...prev, [s.mode]: restored }));
                    setShowCspRunModal(true);
                  }}
                />
                </CollapsiblePanel>
              )}

              {screenMode === 'filter' && activeSession?.requestedStrategy !== 'csp' && activeSession?.requestedStrategy !== 'pmcc' && (
                <SmartSuggestionsPanel results={results} rules={runtimeStockRules} th={th} onApplyAndRerun={(r) => {
                  setRuntimeStockRules(r);
                  if (rawScanCache.length > 0) {
                    applyRules(r, runtimeEtfRules, stockPresetLabel, etfPresetLabel);
                  } else {
                    runScreen(r, runtimeEtfRules, stockPresetLabel, etfPresetLabel);
                  }
                }} />
              )}

              {/* SCREENER-UX-0001 — Filtered mode: controls/filters (item 3)
                  now render BEFORE Best Opportunities (item 4), fixing the
                  hierarchy violation the ticket exists to correct. Ranked
                  and Targeted modes are unchanged (their own filter rows
                  already precede their result lists) — see the ticket's
                  documented Filtered-mode-first scope decision. */}
              {/* TE-0007F — a real, pre-existing bug found while scoping
                  PMCC sort/filter work (Ian/Paul, this session): the
                  pmcc-result-controls branch below was added inside this
                  ternary on 2026-08-15 (c6dda04, "PMCC/CC result-label and
                  OI tooltip accuracy"), correctly wired to real state
                  (filteredMinOi/filteredSort) with correct copy -- but the
                  outer !activePmccSession guard predates that commit and
                  was never updated, structurally preventing a PMCC
                  session from ever reaching its own branch. Confirmed via
                  git log -S and direct definition read
                  (activePmccSession = requestedStrategy === 'pmcc') that
                  this made the PMCC branch dead code since the day it was
                  added. This is exactly what produced the screenshot with
                  zero visible controls that started this whole thread. */}
              {(screenMode === 'filter' || (activeSession?.requestedStrategy === 'csp' && screenMode === 'rank')) && (
                activeSession?.requestedStrategy === 'csp' ? (
                  <>
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <div role="group" aria-label="Strategy intent" data-testid="csp-intent" className="inline-flex overflow-hidden rounded-lg border border-slate-600 text-xs">
                      {(['premium', 'wheel'] as const).map(k => (
                        <button key={k} type="button" aria-pressed={cspIntent === k} onClick={() => setCspIntent(k)}
                          className={`min-h-[36px] px-3 ${cspIntent === k ? 'bg-emerald-600 text-white' : th.textFaint}`}>
                          {k === 'premium' ? 'Premium only' : 'Wheel'}
                        </button>
                      ))}
                    </div>
                    <CardViewToggle />
                  </div>
                  <CollapsiblePanel id="result-controls-csp" title="Result controls">
                  <section aria-label="CSP result controls" className={`mb-4 rounded-xl border ${th.border} p-3`} data-testid="csp-result-controls">
                    {/* SCREENER-CSP-CC-FILTER-PARITY-0001 -- CSP previously
                        rendered only OiAndSortControls, missing the ticker
                        filter row and the POP/OTM/credit-ratio minimum
                        filters FilteredResultControls already has working
                        for the generic spreads path. The underlying state
                        (filterPopMin/filterOtmMin/filterCreditRatioMin/
                        filterHiddenSymbols) already applied to CSP results
                        via applyFilterModeChips -- confirmed by reading
                        that function before touching anything -- so this
                        was a missing UI, not missing logic. Strategy
                        toggle hidden: a CSP-only scan page has no other
                        strategy's results to toggle. */}
                    {cspView && (
                      <CspViewControls
                        view={cspView}
                        th={th}
                        affordableOnly={cspAffordableOnly}
                        setAffordableOnly={setCspAffordableOnly}
                        groupByExpiration={cspGroupByExp}
                        setGroupByExpiration={setCspGroupByExp}
                        onPreset={key => {
                          setCspViewOverride(cspViewFromPreset(key, cspView.dteMin, cspView.dteMax));
                          setCspSavedPreset(key);
                          try { localStorage.setItem(LS_CSP_VIEW_PRESET, key); } catch {}
                          setFilterCspDeltaRangeRaw(null);
                          setFilterCspDeltaTouched(false);
                        }}
                        onChange={patch => {
                          const next = { ...cspView, ...patch };
                          setCspViewOverride({ ...next, preset: detectCspPreset(next) });
                          if ('deltaMin' in patch || 'deltaMax' in patch) {
                            setFilterCspDeltaRangeRaw(null);
                            setFilterCspDeltaTouched(false);
                          }
                        }}
                      />
                    )}
                    <FilteredResultControls
                      results={results}
                      qualifiedTotal={qualified.length}
                      filteredQualifiedCount={filteredQualified.length}
                      popMin={filterPopMin}
                      setPopMin={setFilterPopMin}
                      otmMin={filterOtmMin}
                      setOtmMin={setFilterOtmMin}
                      ivrMin={filterIvrMin}
                      setIvrMin={setFilterIvrMin}
                      ivxMin={filterIvxMin}
                      setIvxMin={setFilterIvxMin}
                      showIvx
                      dteMin={filterDteMin}
                      setDteMin={setFilterDteMin}
                      deltaRange={effectiveCspDeltaRange}
                      setDeltaRange={setFilterCspDeltaRange}
                      creditRatioMin={filterCreditRatioMin}
                      setCreditRatioMin={setFilterCreditRatioMin}
                      strategies={filterStrategies as FilterStrategy[]}
                      toggleStrategy={toggleFilterStrategy}
                      hiddenSymbols={filterHiddenSymbols}
                      toggleSymbol={toggleFilterSymbol}
                      setHiddenSymbols={setFilterHiddenSymbols}
                      th={th}
                      showStrategyToggle={false}
                      showCreditRatio={false}
                      popLabel="POP Est."
                      oiAndSortControls={part => (
                        <OiAndSortControls part={part} th={th} minOi={cspMinOi} setMinOi={setCspMinOi} sort={filteredSort} setSort={setFilteredSort} accent="amber" oiLabel="Put OI" oiHelper="Open interest on the short put. Missing OI does not pass a positive floor." sortLabels={{ rocPct: 'Cash Return', creditDollars: 'Premium $', relevantLegOI: 'Put OI', pop: 'POP Est.' }} sortFields={['score','rocPct','creditDollars','otmPct','pop','relevantLegOI','dte']} />
                      )}
                    />
                    {cspTargetedSession && <div className="mt-2 flex items-center gap-2">
                      <span className={`text-[9px] ${th.textFaint}`}>Targeted CSP order</span>
                      <button onClick={() => setCspTargetedReturnSort(previous => previous === 'desc' ? 'asc' : 'desc')}
                        title="Sort only targeted CSP results by bid-based 30-day equivalent return. First click descending; repeat click ascending. Unavailable values always remain last."
                        className={`text-[9px] px-2 py-0.5 rounded border font-bold ${cspTargetedReturnSort ? 'border-amber-500 text-amber-300 bg-amber-500/15' : `${th.border} ${th.textFaint}`}`}>
                        30-day Eq. Return {cspTargetedReturnSort === 'asc' ? '↑' : '↓'}
                      </button>
                      <span className={`text-[9px] ${th.textFaint}`}>Bid-based estimate; legacy midpoint ROC is unchanged.</span>
                    </div>}
                  </section>
                  </CollapsiblePanel>
                  </>
                ) : activeSession?.requestedStrategy === 'cc' ? (
                  <CollapsiblePanel id="result-controls-cc" title="Result controls">
                  <section aria-label="CC result controls" className={`mb-4 rounded-xl border ${th.border} p-3`} data-testid="cc-result-controls">
                    <div className="mb-2 flex items-center justify-between">
                      <CcRsiCutoffControl />
                      <button
                        onClick={() => setShowCcAdvisorPanel(v => !v)}
                        disabled={filteredQualified.length < 1}
                        className="text-[9px] px-2 py-0.5 rounded border font-bold transition-colors border-violet-500 text-violet-300 bg-violet-500/10 hover:bg-violet-500/20 disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        {showCcAdvisorPanel ? 'Hide Recommendation' : 'Get Recommendation'}
                      </button>
                    </div>
                    {showCcAdvisorPanel && (
                      <AdvisorPanel
                        th={th}
                        strategy="cc"
                        resultIdentifiers={filteredQualified.filter(r => r.bestCandidate).map(r => `${r.symbol}-${r.bestCandidate!.shortStrike}-${r.bestCandidate!.expiration}`)}
                        filters={{ minOi: ccMinOi }}
                        onClose={() => setShowCcAdvisorPanel(false)}
                        describePick={identifier => {
                          const r = filteredQualified.find(item => item.bestCandidate && `${item.symbol}-${item.bestCandidate.shortStrike}-${item.bestCandidate.expiration}` === identifier);
                          if (!r || !r.bestCandidate) return null;
                          const c = r.bestCandidate;
                          return buildCcPickSummary({
                            strike: c.shortStrike, dte: c.dte, delta: c.shortDelta ?? null,
                            premiumPerContract: c.ccPremiumPerContract ?? null, annualizedYieldPct: c.ccAnnualizedYieldOnShares ?? null,
                            strikeVsStockPct: c.ccStrikeVsStockPct ?? null, strikeVsCostBasisPct: c.ccStrikeVsCostBasisPct ?? null,
                          });
                        }}
                        summarize={() => filteredQualified.filter(r => r.bestCandidate).map(r => {
                          const c = r.bestCandidate!;
                          return {
                            symbol: r.symbol, strike: c.shortStrike, expiration: c.expiration, dte: c.dte,
                            delta: c.shortDelta, underlyingPrice: r.price, costBasis: c.ccCostBasis,
                            premiumPerContract: c.ccPremiumPerContract, strikeVsStockPct: c.ccStrikeVsStockPct,
                            strikeVsCostBasisPct: c.ccStrikeVsCostBasisPct, sharesOwned: c.ccSharesOwned,
                            annualizedYieldPct: c.ccAnnualizedYieldOnShares,
                            plainFacts: ccAdvisorFacts({ strike: c.shortStrike, underlyingPrice: r.price, costBasis: c.ccCostBasis ?? null }),
                          };
                        })}
                      />
                    )}
                    {/* SCREENER-CSP-CC-FILTER-PARITY-0001 -- same gap and
                        same fix as CSP above. Credit-ratio also hidden
                        here per Ian's explicit call: covered-call yield
                        math doesn't translate cleanly to the same
                        credit-ratio threshold CSP/BPS/BCS use. */}
                    {ccViewActive && (
                      <CcViewControls
                        view={ccView}
                        th={th}
                        hiddenCount={results.reduce((sum, r) => sum + (r.ccViewHidden ?? 0), 0)}
                        onChange={setCcView}
                        loadHidden={() => results.flatMap(r => {
                          const g = r.ccRegrade;
                          if (!g) return [];
                          const input = { dteMin: g.baseRules.DTE_MIN, dteMax: g.baseRules.DTE_MAX, stockPrice: g.price, costBasis: g.capacity.costBasis };
                          return [{ symbol: r.symbol, floor: ccStrikeFloor(g.price, g.capacity.costBasis).floor, calls: listCcViewHidden(g.pool, ccView, input) }];
                        })}
                      />
                    )}
                    <FilteredResultControls
                      results={results}
                      qualifiedTotal={qualified.length}
                      filteredQualifiedCount={filteredQualified.length}
                      popMin={filterPopMin}
                      setPopMin={setFilterPopMin}
                      otmMin={filterOtmMin}
                      setOtmMin={setFilterOtmMin}
                      ivrMin={filterIvrMin}
                      setIvrMin={setFilterIvrMin}
                      creditRatioMin={filterCreditRatioMin}
                      setCreditRatioMin={setFilterCreditRatioMin}
                      strategies={filterStrategies as FilterStrategy[]}
                      toggleStrategy={toggleFilterStrategy}
                      hiddenSymbols={filterHiddenSymbols}
                      toggleSymbol={toggleFilterSymbol}
                      setHiddenSymbols={setFilterHiddenSymbols}
                      th={th}
                      showStrategyToggle={false}
                      showCreditRatio={false}
                      oiAndSortControls={part => (
                        <OiAndSortControls part={part} th={th} minOi={ccMinOi} setMinOi={setCcMinOi} sort={filteredSort} setSort={setFilteredSort} accent="amber" oiLabel="Call OI" oiHelper="Open interest on the short call. Missing OI does not pass a positive floor." sortLabels={{ score: 'Yield', relevantLegOI: 'Call OI' }} sortFields={['score', 'creditDollars', 'pop', 'otmPct', 'relevantLegOI', 'dte']} />
                      )}
                    />
                  </section>
                  </CollapsiblePanel>
                ) : activeSession?.requestedStrategy === 'pmcc' ? (
                  <CollapsiblePanel id="result-controls-pmcc" title="Result controls">
                  <section aria-label="PMCC result controls" className={`mb-4 rounded-xl border ${th.border} p-3`} data-testid="pmcc-result-controls">
                    <div className="mb-2 flex items-center justify-between">
                      <button
                        onClick={() => setShowPmccAdvisorPanel(v => !v)}
                        disabled={filteredQualified.length < 1}
                        className="text-[9px] px-2 py-0.5 rounded border font-bold transition-colors border-violet-500 text-violet-300 bg-violet-500/10 hover:bg-violet-500/20 disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        {showPmccAdvisorPanel ? 'Hide Recommendation' : 'Get Recommendation'}
                      </button>
                    </div>
                    {showPmccAdvisorPanel && (
                      <AdvisorPanel
                        th={th}
                        strategy="pmcc"
                        resultIdentifiers={filteredQualified.filter(r => r.pmccPair).map(r => `${r.pmccPair!.longLeg.occSymbol}-${r.pmccPair!.shortLeg.occSymbol}`)}
                        filters={{ bestFitProfile: pmccBestFitProfile, minOi: filteredMinOi }}
                        onClose={() => setShowPmccAdvisorPanel(false)}
                        describePick={identifier => {
                          const r = filteredQualified.find(item => item.pmccPair && `${item.pmccPair.longLeg.occSymbol}-${item.pmccPair.shortLeg.occSymbol}` === identifier);
                          if (!r || !r.pmccPair) return null;
                          const pair = r.pmccPair;
                          return buildPmccPickSummary({
                            shortStrike: pair.shortLeg.strike, shortDte: pair.shortLeg.dte, shortDelta: pair.shortLeg.delta, shortCredit: pair.shortLeg.executablePrice,
                            shortSpreadPct: pair.shortLeg.quote.spreadPct, underlyingPrice: r.price,
                            netDebitPerShare: pair.metrics?.netDebitPerShare ?? null, strikeWidth: pair.metrics?.strikeWidth ?? null, widthMinusDebitPerShare: pair.metrics?.widthMinusDebitPerShare ?? null,
                          });
                        }}
                        summarize={() => filteredQualified.filter(r => r.pmccPair).map(r => {
                          const pair = r.pmccPair!;
                          return {
                            symbol: r.symbol, longOccSymbol: pair.longLeg.occSymbol, shortOccSymbol: pair.shortLeg.occSymbol,
                            longStrike: pair.longLeg.strike, longExpiration: pair.longLeg.expiration, longDte: pair.longLeg.dte,
                            shortStrike: pair.shortLeg.strike, shortExpiration: pair.shortLeg.expiration, shortDte: pair.shortLeg.dte,
                            shortDelta: pair.shortLeg.delta, shortCredit: pair.shortLeg.executablePrice,
                            shortOpenInterest: pair.shortLeg.openInterest, shortSpreadPct: pair.shortLeg.quote.spreadPct,
                          };
                        })}
                      />
                    )}
                    {/* FILTER-LAYOUT-0001 (Ian): same shape on every result screen, three lines max.
                        Line 1 = what to rank by and can I trade it (Best fit, Leg OI, credit floor);
                        line 2 = ordering and view (Sort, View); line 3 = Tickers. The two explanatory
                        sentences moved into the Best fit tooltip. */}
                    {((renderOiSort: (part: 'oi' | 'sort') => React.ReactNode) => (
                      <>
                        <div className="mb-2 flex items-center gap-3 flex-wrap">
                          <div className="flex items-center gap-1.5">
                            <span title="Ranks qualified PMCCs; it never relaxes eligibility. The Quality badge measures qualification health. Selecting Score ranks by the active Best Fit profile." className={`text-[9px] ${th.textFaint} shrink-0`}>Best fit</span>
                            {(['balanced', 'income', 'upside'] as const).map(profile => (
                              <button key={profile} onClick={() => { setPmccBestFitProfile(profile); setFilteredSort({ primary: 'score', secondary: 'none' }); }}
                                className={`text-[9px] px-2 py-0.5 rounded border transition-colors font-bold ${
                                  pmccBestFitProfile === profile ? 'border-amber-500 text-amber-300 bg-amber-500/15' : `${th.border} ${th.textFaint} hover:border-amber-500/50`
                                }`}>
                                {profile[0].toUpperCase() + profile.slice(1)}
                              </button>
                            ))}
                          </div>
                          <div className={`w-px h-4 ${th.border} border-l`} />
                          {renderOiSort('oi')}
                        </div>
                        {/* PMCC-VIEW-MODE-0001 -- flat is the true cross-ticker
                            rank (Diane's original score mockup); grouped is
                            Ian's per-ticker triage view (PmccTickerDisclosure).
                            Both real, both wanted -- this is an explicit either/
                            or, not a replacement of one by the other. */}
                        <div className="mb-2 flex items-center gap-3 flex-wrap">
                          {renderOiSort('sort')}
                          <div className={`w-px h-4 ${th.border} border-l`} />
                          <div className="flex items-center gap-1.5">
                            <span className={`text-[9px] ${th.textFaint} shrink-0`}>View</span>
                            {(['flat', 'grouped'] as const).map(mode => (
                              <button key={mode} onClick={() => setPmccViewMode(mode)}
                                className={`text-[9px] px-2 py-0.5 rounded border transition-colors font-bold ${
                                  pmccViewMode === mode ? 'border-amber-500 text-amber-300 bg-amber-500/15' : `${th.border} ${th.textFaint} hover:border-amber-500/50`
                                }`}>
                                {mode === 'flat' ? 'Flat ranked list' : 'Grouped by ticker'}
                              </button>
                            ))}
                          </div>
                        </div>
                      </>
                    ))((part) => (
                      <OiAndSortControls part={part} th={th} minOi={filteredMinOi} setMinOi={setFilteredMinOi} sort={filteredSort} setSort={setFilteredSort} accent="amber" oiLabel="Leg OI" oiHelper="The lower open interest of the held LEAPS call and short call. Missing OI does not pass a positive floor." sortLabels={{ creditDollars: 'Premium $', relevantLegOI: 'Leg OI' }} sortFields={['score', 'creditDollars', 'widthMinusDebitPct', 'annualizedRoiPct', 'breakevenPct', 'relevantLegOI', 'dte']} minCreditRatio={filteredMinCreditRatio} setMinCreditRatio={setFilteredMinCreditRatio} />
                    ))}
                    {/* TE-0007H — reuses the exact filterHiddenSymbols/
                        toggleFilterSymbol state and interaction pattern
                        already real and working in FilteredResultControls's
                        own Tickers row -- not a new mechanism. That
                        component wasn't reused wholesale here since it
                        also renders credit-spread-specific sliders (POP/
                        OTM/credit ratio minimums) that don't apply to a
                        debit structure. Genuine, related bug found and
                        fixed alongside this: filteredQualifiedChips's own
                        activePmccSession bypass meant hiding a symbol via
                        this state never actually took effect for PMCC,
                        the same dead-guard class fixed three times
                        earlier this session -- see the fix below. */}
                    {(() => {
                      const pmccAllSymbols = Array.from(new Set(qualified.map(r => r.symbol))).sort();
                      return pmccAllSymbols.length > 1 && (
                        <div className="mt-2 flex items-center gap-1.5 flex-wrap">
                          <span className={`text-[9px] ${th.textFaint} shrink-0`}>Tickers</span>
                          {pmccAllSymbols.map(sym => {
                            const hidden = filterHiddenSymbols.includes(sym);
                            return (
                              <button key={sym} onClick={() => toggleFilterSymbol(sym)}
                                className={`text-[9px] px-2 py-0.5 rounded border transition-colors font-bold ${
                                  hidden ? `${th.border} ${th.textFaint} line-through opacity-40` : 'border-amber-600 text-amber-300 bg-amber-500/10'
                                }`}>
                                {sym} <span className="opacity-60">({qualified.filter(r => r.symbol === sym).length})</span>
                              </button>
                            );
                          })}
                          <button onClick={() => setFilterHiddenSymbols(pmccAllSymbols)}
                            className={`text-[9px] px-2 py-0.5 rounded border ${th.border} ${th.textFaint} hover:border-amber-500/50`}>
                            Hide all
                          </button>
                          <button onClick={() => setFilterHiddenSymbols([])}
                            className={`text-[9px] px-2 py-0.5 rounded border ${th.border} ${th.textFaint} hover:border-amber-500/50`}>
                            Reset ticker filter
                          </button>
                        </div>
                      );
                    })()}
                  </section>
                  </CollapsiblePanel>
                ) : <CollapsiblePanel id="result-controls-generic" title="Result controls"><FilteredResultControls
                  results={results}
                  qualifiedTotal={qualified.length}
                  filteredQualifiedCount={filteredQualified.length}
                  popMin={filterPopMin}
                  setPopMin={setFilterPopMin}
                  otmMin={filterOtmMin}
                  setOtmMin={setFilterOtmMin}
                  ivrMin={filterIvrMin}
                  setIvrMin={setFilterIvrMin}
                  creditRatioMin={filterCreditRatioMin}
                  setCreditRatioMin={setFilterCreditRatioMin}
                  strategies={filterStrategies as FilterStrategy[]}
                  toggleStrategy={toggleFilterStrategy}
                  hiddenSymbols={filterHiddenSymbols}
                  toggleSymbol={toggleFilterSymbol}
                  setHiddenSymbols={setFilterHiddenSymbols}
                  th={th}
                  oiAndSortControls={part => (
                    <OiAndSortControls part={part} th={th} minOi={filteredMinOi} setMinOi={setFilteredMinOi} sort={filteredSort} setSort={setFilteredSort} accent="amber" />
                  )}
                /></CollapsiblePanel>
              )}

              {/* OE-0002A: first production activation of OE-0001. Real,
                  ranked OpportunityRecommendation[] derived from this
                  page's own current scan results via the existing,
                  unmodified pipeline -- see the effect above.
                  SCREENER-RESULTS-0001: a disqualified/rejected candidate
                  can never appear here (the effect above only ever sends
                  qualified results) — when a completed session has results
                  but none qualified, this shows the required explicit empty
                  state instead of silently rendering nothing (which read as
                  "no opinion yet" rather than "nothing qualified").
                  SCREENER-UX-0001 corrective pass: Ranked mode now also
                  uses the collapsed top-3 BestOpportunitiesShortlist.
                  session.results (and therefore `results`) holds both
                  qualified and disqualified candidates -- see
                  computeSessionAccounting's own qualifiedCandidateCount/
                  disqualifiedCandidateCount split over the same array --
                  so this filters to qualified-only before building rows,
                  the same boundary Filtered mode's filteredQualified
                  already enforces; a disqualified candidate can never
                  reach a recommendation card in either mode. Targeted mode
                  has no OpportunityRecommendation source of its own
                  (opportunityRecommendations is derived from `results`,
                  which Targeted never populates) and would show a
                  meaningless/misleading empty state if wired to either
                  Best-Opportunities component -- it is deliberately
                  excluded, not merely deferred. */}
              {/* SCAN-TOP-0002 -- no Best Opportunities strip on any strategy: the ranked qualified cards below are the list.
                  Earned top picks carry the gold tab (TopOpportunityFrame) and every card with advisor reasoning has a collapsed
                  "Why this ranks here" panel. This line only labels the list and shows the required empty state. */}
              {!activePmccSession && (results.length > 0 || hasCompletedScanForCurrentMode) && (screenMode === 'filter' || activeSession?.requestedStrategy === 'csp') && (
                <RankedListHeader hasQualified={filteredQualified.length > 0} rankedBy={activeSession?.requestedStrategy === 'cc' ? 'annualized yield' : activeSession?.requestedStrategy === 'csp' ? (cspTargetedReturnSort ? '30-day return' : cspSortLabel(filteredSort.primary)) : undefined} borderClassName={th.border} textFaintClassName={th.textFaint}
                  emptyHint={(() => {
                    // IVR-CAP-HINT-0001: say plainly when the view's IVR cap is what emptied the list.
                    if (!cspView || filteredQualified.length > 0) return null;
                    const capped = results.filter(r => r.strategy === 'CSP' && r.bestCandidate?.cspMarketQualification === 'DISQUALIFIED_IVR');
                    if (capped.length === 0) return null;
                    const ivr = capped[0].ivr;
                    return `${capped.length} contracts are above the IVR cap of ${cspView.ivrMax}%${ivr != null ? ` (${capped[0].symbol} IVR ${ivr.toFixed(1)})` : ''}. Raise "IVR cap" or choose the All preset.`;
                  })()} />
              )}
              {(results.length > 0 || hasCompletedScanForCurrentMode) && screenMode === 'rank' && rankDisplayWidth != null && (
                <p className={`mb-3 text-xs ${th.textFaint}`}>Best Opportunities uses the full scan. The selected-width results below have their own candidate scores; show all scanned widths to see the full-scan shortlist.</p>
              )}

              {(results.length > 0 || hasCompletedScanForCurrentMode) && screenMode === 'rank' && activeSession?.requestedStrategy !== 'csp' && (
                <RankedListHeader hasQualified={results.some(r => r.qualified && !rankHiddenSymbols.includes(r.symbol))} borderClassName={th.border} textFaintClassName={th.textFaint} />
              )}

              {screenMode === 'targeted' && activeSession?.requestedStrategy !== 'csp' ? (
                <>
                  <TargetedScanResultsPanel
                    entries={targetedResults}
                    sort={targetedSort}
                    setSort={setTargetedSort}
                    popMin={targetedPopMin}
                    // Older cached cards predate the immutable launch field;
                    // treat their unknown floor as Any rather than borrowing
                    // the user's current (possibly later) launch setting.
                    scanMinimumCreditRatio={targetedResults[0]?.scanMinimumCreditRatio ?? 0}
                    th={th}
                    rankConfig={rankConfig}
                    rules={runtimeStockRules}
                    etfRules={runtimeEtfRules}
                    existingPositions={existingPositions}
                    onTrade={setTradeResult}
                  />
                  {/* SCREENER-UX-0001 corrective pass: item 7 of the
                      required hierarchy, wired into Targeted mode.
                      Targeted has no qualified/disqualified split (every
                      entry TargetedScanResultsPanel receives already
                      passed its own eligibility checks) and no
                      OpportunityRecommendation source, but symbol-level
                      failures/skips are still a real, session-level fact
                      and belong in their own disclosure here too. */}
                  {activeSession && activeSession.mode === 'targeted' && (
                    <SymbolOutcomesDisclosure
                      session={activeSession}
                      borderClassName={th.border}
                      textFaintClassName={th.textFaint}
                    />
                  )}
                </>
              ) : screenMode === 'filter' || activeSession?.requestedStrategy === 'csp' ? (() => {
                const topOpportunityRows = buildBestOpportunityRows(filteredQualified, excludeHiddenSymbols(opportunityRecommendations, filterHiddenSymbols))
                  .filter(row => row.strategy !== 'CC' || ccCrownEligible(filteredQualified.find(q => (q.candidateId ?? `${q.symbol}-${q.strategy}`) === row.resultKey)));
                const topOpportunityIds = pickTopOpportunityIds(topOpportunityRows);
                // CSP-WORKFLOW-0001 — match back to the ScreenResult being
                // rendered via each row's `resultKey` (the ScreenResult's
                // own candidateId for CSP; symbol+strategy for strategies
                // not yet migrated), never a re-derived symbol+strategy key
                // for CSP, which would collide across multiple contracts on
                // the same symbol. Closes BLOCKER-02.
                const topOpportunityResultKeys = new Set(
                  topOpportunityRows.filter(row => topOpportunityIds.has(row.candidateId)).map(row => row.resultKey),
                );
                // SCAN-TOP-0001 -- badge number = the row's position among the earned top picks; the reasoning
                // panel is keyed the same way (rows only exist for candidates the advisor actually evaluated).
                const topOpportunityRankByKey = new Map(
                  topOpportunityRows.map((row, index) => [row.resultKey, index + 1] as const).filter(([key]) => topOpportunityResultKeys.has(key)),
                );
                const whyRowByKey = new Map(topOpportunityRows.map(row => [row.resultKey, row] as const));
                const renderQualifiedCandidate = (r: ScreenResult) => {
                  const resultKey = r.candidateId ?? `${r.symbol}-${r.strategy}`;
                  const isTopOpportunity = topOpportunityResultKeys.has(resultKey);
                  const isJumpHighlighted = highlightedResultKey === resultKey;
                  return (
                    <div
                      key={resultKey}
                      ref={el => { qualifiedCardRefs.current[resultKey] = el; }} data-testid="ranked-card"
                      className={isJumpHighlighted ? 'transition-colors duration-500 ring-2 ring-cyan-400 rounded-xl' : 'transition-colors duration-500'}
                    >
                      <TopOpportunityFrame rank={isTopOpportunity ? topOpportunityRankByKey.get(resultKey) ?? null : null} row={whyRowByKey.get(resultKey) ?? null} borderClassName={th.border} textFaintClassName={th.textFaint} textMutedClassName={th.textMuted}>
                      <ResultCard hideLeapNotes={r.pmccPair?.entryMode === 'covered-short-call-against-held-leaps' && filteredQualified.find(q => q.symbol === r.symbol && q.pmccPair?.entryMode === 'covered-short-call-against-held-leaps') !== r} result={r} th={th} rules={r.isEtf ? runtimeEtfRules : runtimeStockRules} screenMode={screenMode} rankConfig={rankConfig} onTrade={setTradeResult} onTradeCsp={setCspTradeResult} onTradeCc={openCcFromScan} cachedEntry={rawScanCache.find(e => e.symbol === r.symbol && e.strategy === r.strategy)} existingPositions={existingPositions} allocBook={allocBook}
                        pmccBestFit={pmccBestFitWinner?.result === r ? { profile: pmccBestFitProfile, score: pmccBestFitWinner.score, runnerUp: pmccBestFitRanked[1]?.result ?? null, earningsBlocksRecommendation: pmccEarningsBlocksBestFit(r) } : undefined} />
                      {(filteredOiByResult.get(r)?.protectiveLegWarnings ?? []).map((w, wi) => <p key={wi} className="mt-1 text-[9px] text-amber-400" data-testid="oi-protective-leg-warning">⚠ {w}</p>)}
                      </TopOpportunityFrame>
                      {r.pmccPair?.entryMode === 'covered-short-call-against-held-leaps' && filteredQualified.find(q => q.symbol === r.symbol && q.pmccPair?.entryMode === 'covered-short-call-against-held-leaps') === r && (
                        <div className="mt-2"><HeldCompareForPairs pairs={filteredQualified.filter(q => q.symbol === r.symbol).map(q => q.pmccPair)} spot={r.price} symbol={r.symbol} th={th} /></div>
                      )}
                    </div>
                  );
                };
                const cspExpirationGroups = activeSession?.requestedStrategy === 'csp'
                  ? Array.from(filteredQualified.reduce((groups, result) => {
                      const expiration = result.bestCandidate?.expiration ?? 'Unknown expiration';
                      const group = groups.get(expiration) ?? [];
                      group.push(result); groups.set(expiration, group); return groups;
                    }, new Map<string, ScreenResult[]>()).entries()).sort(([a], [b]) => a.localeCompare(b))
                  : [];
                const pmccBestFitRanked = activePmccSession
                  ? filteredQualified.filter(result => pmccDecisionRankEligible(result.pmccDecision)).map(result => ({ result, score: pmccBestFitScore(result, pmccBestFitProfile) }))
                    .filter((item): item is { result: ScreenResult; score: number } => item.score != null)
                    .sort((a, b) => b.score - a.score || (a.result.pmccPair?.shortLeg.quote.spreadPct ?? Infinity) - (b.result.pmccPair?.shortLeg.quote.spreadPct ?? Infinity) || (b.result.pmccPair?.shortLeg.openInterest ?? -Infinity) - (a.result.pmccPair?.shortLeg.openInterest ?? -Infinity))
                  : [];
                const pmccBestFitWinner = pmccBestFitRanked[0] ?? null;
                // TE-0007H — Ian's real, priority addition: "I'd want a
                // collapsed view: ticker, best width-minus-debit%, best
                // annualized ROI, count of qualified structures... more
                // valuable to me day-to-day than the AI box, since it's
                // the thing that actually helps me triage 171 results
                // down to the 5 I'll seriously look at." Same real
                // grouping pattern as cspExpirationGroups above, grouped
                // by symbol instead of expiration. bestWidthMinusDebitPct
                // reads the real, already-computed metrics field
                // directly; bestAnnualizedRoiPct reuses pmccAnnualizedRoi
                // (the shared helper extracted above PmccResultCard's own
                // use of it), so the "best" figures shown here are
                // guaranteed to match what each individual card
                // underneath actually displays, never a separately
                // computed, potentially-drifting copy.
                const pmccTickerGroups = activePmccSession
                  ? Array.from(filteredQualified.reduce((groups, result) => {
                      const group = groups.get(result.symbol) ?? [];
                      group.push(result); groups.set(result.symbol, group); return groups;
                    }, new Map<string, ScreenResult[]>()).entries())
                    .map(([symbol, group]): [string, ScreenResult[], number | null, number | null, number | null] => {
                      const widthPcts = group.map(r => r.pmccPair?.metrics?.widthMinusDebitPctOfDebit).filter((v): v is number => v != null);
                      const roiPcts = group.map(r => pmccAnnualizedRoi(r)).filter((v): v is number => v != null);
                      // PMCC-CARD-SCORE-HEADER-0001 -- Diane's approved
                      // mockup: group headers lead with score, not width/
                      // ROI. Uses the same shared pmccResultScore() the
                      // sort and best-in-scan callout use.
                      const scores = group.map(r => pmccBestFitScore(r, pmccBestFitProfile)).filter((v): v is number => v != null);
                      return [
                        symbol, group,
                        widthPcts.length > 0 ? Math.max(...widthPcts) : null,
                        roiPcts.length > 0 ? Math.max(...roiPcts) : null,
                        scores.length > 0 ? Math.max(...scores) : null,
                      ];
                    })
                    // PMCC-CARD-SCORE-HEADER-0001 -- groups now explicitly
                    // sorted by best score descending (missing score
                    // sorts last, same "missing loses" convention used
                    // throughout screenerResultOrdering.ts). Previously
                    // relied on the Map's natural insertion order tracking
                    // whatever sort field was selected (see
                    // fix/pmcc-ticker-group-sort below) -- correct when
                    // sort=Score, but the group HEADER itself needs to
                    // consistently lead with score regardless of which
                    // sort field the operator has selected for the cards
                    // inside each group, per the mockup Ian/Paul signed
                    // off on.
                    .sort(([, , , , aScore], [, , , , bScore]) => (bScore ?? -Infinity) - (aScore ?? -Infinity))
                  : [];
                // PMCC-CARD-SCORE-HEADER-0001 -- "Best in this scan" is a
                // fixed, score-specific claim ("the highest-scoring
                // structure in this scan"), independent of whatever sort
                // field is currently selected -- computed as its own
                // max-by-score reduction over every group, NOT read from
                // pmccTickerGroups[0] (which tracks the selected sort
                // field, not always score). Keeps the callout correct
                // regardless of display order.
                const pmccBestInScan = pmccTickerGroups.length > 1 ? pmccBestFitWinner : null;
                const renderPmccQualifiedBucket = (readiness: 'READY' | 'MARKET_CLOSED', label: string, labelClass: string) => {
                  const bucket = filteredQualified.filter(result => result.pmccDecision?.readiness === readiness);
                  if (bucket.length === 0) return null;
                  const grouped = pmccTickerGroups
                    .map(([symbol, group]) => {
                      const matching = group.filter(result => result.pmccDecision?.readiness === readiness);
                      const widths = matching.map(result => result.pmccPair?.metrics?.widthMinusDebitPctOfDebit).filter((value): value is number => value != null);
                      const rois = matching.map(pmccAnnualizedRoi).filter((value): value is number => value != null);
                      const scores = matching.map(result => pmccBestFitScore(result, pmccBestFitProfile)).filter((value): value is number => value != null);
                      return [symbol, matching, widths.length ? Math.max(...widths) : null, rois.length ? Math.max(...rois) : null, scores.length ? Math.max(...scores) : null] as const;
                    })
                    .filter(([, group]) => group.length > 0);
                  return <div>
                    <p className={`mb-2 text-[9px] font-medium tracking-widest ${labelClass}`}>{label}</p>
                    <div className="space-y-2">
                      {pmccViewMode === 'grouped' ? grouped.map(([symbol, group, bestWidth, bestRoi, bestScore]) => (
                        <PmccTickerDisclosure key={`${readiness}-${symbol}`} symbol={symbol} price={group[0]?.price ?? null} candidateCount={group.length}
                          bestWidthMinusDebitPct={bestWidth} bestAnnualizedRoiPct={bestRoi} bestScore={bestScore} bestScoreLabel="Best Fit"
                          summaryLine={heldSummaryOwner.get(symbol) === readiness ? heldPmccPlan?.summaryBySymbol.get(symbol) : null}
                          defaultOpen={grouped.length === 1} borderClassName={th.border}>
                          {group.map(renderQualifiedCandidate)}
                        </PmccTickerDisclosure>
                      )) : bucket.map(renderQualifiedCandidate)}
                    </div>
                  </div>;
                };
                return (
                <>
                  {activePmccSession && (
                    <>
                      {pmccBestInScan && (
                        <div className="mb-2 flex items-center gap-2 rounded-lg border border-cyan-600/60 bg-cyan-500/5 px-3 py-2 text-xs">
                          <span className={th.textFaint}>{pmccEarningsBlocksBestFit(pmccBestInScan.result) ? 'Best Fit (informational)' : pmccBestInScan.result.pmccDecision?.readiness === 'MARKET_CLOSED' ? 'Top ranked at market-closed snapshot' : 'Best in this scan'}</span>
                          <span className="rounded bg-cyan-500/10 px-2 py-0.5 text-[11px] font-bold text-cyan-300">Best {pmccBestFitProfile[0].toUpperCase() + pmccBestFitProfile.slice(1)} {pmccBestInScan.score}</span>
                          <span className="font-bold">{pmccBestInScan.result.symbol} {pmccBestInScan.result.pmccPair?.shortLeg.strike}C</span>
                        </div>
                      )}
                      {renderPmccQualifiedBucket('READY', 'PMCC QUALIFIED AND READY', 'text-emerald-500')}
                      {renderPmccQualifiedBucket('MARKET_CLOSED', 'PMCC QUALIFIED — MARKET CLOSED', 'text-amber-400')}
                    </>
                  )}
                  {!activePmccSession && filteredQualified.length > 0 && (
                    <div>
                      {/* FIX: this ternary's true-branch was dead code --
                          the surrounding condition already requires
                          !activePmccSession, so `activePmccSession ? ... :`
                          could never take the first branch. Found while
                          tracing a test failure; simplified to the only
                          value this could ever actually produce. The real,
                          reachable header for an active PMCC session is
                          renderPmccQualifiedBucket's own label
                          ("PMCC QUALIFIED AND READY" / "PMCC QUALIFIED —
                          MARKET CLOSED"), a few lines above this block. */}
                      <p className="text-[9px] text-emerald-500 tracking-widest mb-2 font-medium">QUALIFIED</p>
                      {/* PMCC-CARD-SCORE-HEADER-0001 -- one-line best-in-scan
                          callout, per Diane's approved mockup. Only shown
                          when there's more than one ticker group to pick
                          from -- with a single ticker, the callout would
                          just repeat that group's own header, adding
                          nothing. Deliberately scoped to PMCC's own
                          qualified results only -- not Best Opportunities,
                          which stays BPS/BCS/IC/CSP-only per standing
                          project scope (see memory: "Best Opportunities
                          never shows PMCC or CC candidates -- intentional,
                          documented scope"). */}
                      {pmccBestInScan && (
                        <div className="mb-2 flex items-center gap-2 rounded-lg border border-cyan-600/60 bg-cyan-500/5 px-3 py-2 text-xs">
                          <span className={th.textFaint}>{pmccEarningsBlocksBestFit(pmccBestInScan.result) ? 'Best Fit (informational)' : pmccBestInScan.result.pmccDecision?.readiness === 'MARKET_CLOSED' ? 'Top ranked at market-closed snapshot' : 'Best in this scan'}</span>
                          <span className="rounded bg-cyan-500/10 px-2 py-0.5 text-[11px] font-bold text-cyan-300">Best {pmccBestFitProfile[0].toUpperCase() + pmccBestFitProfile.slice(1)} {pmccBestInScan.score}</span>
                          <span className="font-bold">{pmccBestInScan.result.symbol} {pmccBestInScan.result.pmccPair?.shortLeg.strike}C</span>
                          {pmccBestInScan.result.price != null && <span className={th.textFaint}>${pmccBestInScan.result.price.toFixed(2)}</span>}
                        </div>
                      )}
                      <div className="space-y-2">
                        {activeSession?.requestedStrategy === 'csp' && !cspTargetedReturnSort && cspGroupByExp ? cspExpirationGroups.map(([expiration, group]) => (
                          <ExpirationDisclosure key={expiration} expiration={expiration}
                            dte={group[0]?.bestCandidate?.dte ?? null} candidateCount={group.length}
                            kind="qualified" defaultOpen borderClassName={th.border}>
                            {group.map(renderQualifiedCandidate)}
                          </ExpirationDisclosure>
                        )) : activeSession?.requestedStrategy === 'csp' ? (() => {
                          // CSP-DTE-BEST-0001: best picks per 7/14/21/28/35/42 DTE (income rank), then the rest in current sort.
                          const split = cspTargetedReturnSort ? { groups: [], rest: filteredQualified } : splitCspByDte(filteredQualified, cspIntent);
                          return (
                            <>
                              {split.groups.length > 0 && (
                                <div data-testid="csp-best-by-dte" className="space-y-2">
                                  <p className="text-[9px] text-emerald-500 tracking-widest font-medium">BEST BY DTE · INCOME RANK</p>
                                  {split.groups.filter(g => g.results.length > 0).map(g => (
                                    <div key={g.bucket} className="space-y-2">
                                      <p className={`text-[10px] font-semibold ${th.textFaint}`}>{g.bucket} DTE</p>
                                      {g.results.map(renderQualifiedCandidate)}
                                    </div>
                                  ))}
                                  {cspEmptyBucketNotes(split.groups).map(n => <p key={n} data-testid="csp-dte-empty-note" className={`text-[10px] ${th.textFaint}`}>{n}</p>)}
                                  {split.rest.length > 0 && <p className="pt-2 text-[9px] text-emerald-500 tracking-widest font-medium">ALL OTHERS · BY {cspSortLabel(filteredSort.primary).toUpperCase()}</p>}
                                </div>
                              )}
                              {split.rest.map(renderQualifiedCandidate)}
                            </>
                          );
                        })() : activePmccSession && pmccViewMode === 'grouped' ? pmccTickerGroups.map(([symbol, group, bestWidth, bestRoi, bestScore]) => (
                          <PmccTickerDisclosure key={symbol} symbol={symbol}
                            price={group[0]?.price ?? null} candidateCount={group.length}
                            bestWidthMinusDebitPct={bestWidth} bestAnnualizedRoiPct={bestRoi} bestScore={bestScore} bestScoreLabel="Best Fit"
                            defaultOpen={pmccTickerGroups.length === 1} borderClassName={th.border}>
                            {group.map(renderQualifiedCandidate)}
                          </PmccTickerDisclosure>
                        )) : activePmccSession ? (
                          // PMCC-VIEW-MODE-0001 -- flat mode: filteredQualified
                          // is already correctly sorted by filteredSort (the
                          // Sort control), rendered directly with no ticker
                          // grouping at all -- this is the true cross-ticker
                          // rank, matching Diane's original score mockup. A
                          // structure on AMD with a higher score than a
                          // structure on TSLA will render above it here,
                          // which grouped mode can never show regardless of
                          // sort field, since grouping itself clusters every
                          // ticker's structures together first.
                          filteredQualified.map((r, index) => (
                            <PmccComparisonRow
                              key={r.candidateId ?? `${r.symbol}-${r.strategy}`}
                              rank={index + 1}
                              result={r}
                              th={th}
                              isBest={pmccBestInScan?.result === r}
                            >
                              {renderQualifiedCandidate(r)}
                            </PmccComparisonRow>
                          ))
                        ) : filteredQualified.map(r => {
                          // CSP-WORKFLOW-0001 — candidateId (when present,
                          // i.e. CSP results) is the stable identity; other
                          // strategies fall back to symbol+strategy exactly
                          // as before, since they still produce at most one
                          // ScreenResult per symbol.
                          const resultKey = r.candidateId ?? `${r.symbol}-${r.strategy}`;
                          const isTopOpportunity = topOpportunityResultKeys.has(resultKey);
                          // TE-0007D — reuses the exact aligned/against
                          // comparison already live in Targeted mode's
                          // panel (line ~5978), against data that's
                          // already on every ScreenResult regardless of
                          // which scan mode produced it (runChecklist
                          // includes trendResult in its return; confirmed
                          // via direct read, not assumed). Only meaningful
                          // for BPS/BCS/IC -- trend's strategy field only
                          // ever resolves to one of those three, so CSP/
                          // CC/PMCC results never show a badge either way.
                          const trendAligned = r.trendResult?.strategy === r.strategy;
                          const trendAgainst = r.trendResult != null && r.trendResult.strategy !== 'NO_TRADE' && !trendAligned && r.strategy !== 'IC' && (r.strategy === 'BPS' || r.strategy === 'BCS');
                          return (
                          <div key={resultKey} data-testid="ranked-card">
                            {trendAligned && (
                              <p className="text-[9px] text-emerald-400 mb-1" title="Trend aligned" data-testid="trend-aligned-marker">↑✓ Trend aligned</p>
                            )}
                            {trendAgainst && (
                              <p className="text-[9px] text-amber-400 mb-1" title="Against trend" data-testid="trend-against-marker">⚠ Against trend</p>
                            )}
                            <TopOpportunityFrame rank={isTopOpportunity ? topOpportunityRankByKey.get(resultKey) ?? null : null} row={whyRowByKey.get(resultKey) ?? null} borderClassName={th.border} textFaintClassName={th.textFaint} textMutedClassName={th.textMuted}>
                            <ResultCard
                              result={r}
                              th={th}
                              rules={r.isEtf ? runtimeEtfRules : runtimeStockRules}
                              screenMode={screenMode}
                              rankConfig={rankConfig}
                              onTrade={setTradeResult} onTradeCsp={setCspTradeResult} onTradeCc={openCcFromScan}
                              cachedEntry={rawScanCache.find(e => e.symbol === r.symbol && e.strategy === r.strategy)}
                              existingPositions={existingPositions}
                            />
                            {(filteredOiByResult.get(r)?.protectiveLegWarnings ?? []).map((w, wi) => (
                              <p key={wi} className="mt-1 text-[9px] text-amber-400" data-testid="oi-protective-leg-warning">
                                ⚠ {w}
                              </p>
                            ))}
                            </TopOpportunityFrame>
                          </div>
                          );
                        })}
                      </div>
                    </div>
                  )}
                  {activePmccSession ? (
                    <>
                      {filteredPmccWaitMonitor.length > 0 && (
                        <div>
                          <p className="mb-2 text-[9px] font-medium tracking-widest text-amber-400">PMCC WAIT / MONITOR</p>
                          <div className="space-y-2">
                            {filteredPmccWaitMonitor.map(result => (
                              <PmccResultCard key={result.candidateId} result={result} th={th} rules={runtimeStockRules} />
                            ))}
                          </div>
                        </div>
                      )}
                      {/* SCREENER-PMCC-DISQUALIFIED-GROUPING-0001 -- Dean's
                          explicit direction: "It should behave just like
                          the qualified list." Near-miss and audit results
                          are now grouped by ticker via PmccTickerDisclosure
                          (the same component the qualified section uses),
                          each collapsed by default -- not a flat,
                          always-expanded list of every disqualified card.
                          Near-miss groups still show best width-minus-debit/
                          ROI (a near-miss pair has real metrics, same as a
                          qualified one); audit groups show only ticker and
                          count, since an audit-only result (pmccPair ==
                          null) never has metrics to summarize. */}
                      {(() => {
                        // PMCC-HELD-UNDERWATER-0001B4: uncovered held short calls (strike not above the LEAP strike) are never listed.
                        const nearMissAll = filteredDisqualified.filter(result => result.pmccPair != null);
                        const uncoveredSkipped = nearMissAll.filter(result => isUncoveredHeldShort(result.pmccPair));
                        const nearMissResults = nearMissAll.filter(result => !isUncoveredHeldShort(result.pmccPair));
                        const uncoveredLongStrike = uncoveredSkipped.length > 0
                          ? Math.min(...uncoveredSkipped.map(result => result.pmccPair?.longLeg.strike).filter((v): v is number => typeof v === 'number'))
                          : null;
                        const qualifiedHeldShown = filteredQualified.some(result => result.pmccPair?.entryMode === 'covered-short-call-against-held-leaps');
                        const nearMissTickerGroups = Array.from(nearMissResults.reduce((groups, result) => {
                          const group = groups.get(result.symbol) ?? [];
                          group.push(result); groups.set(result.symbol, group); return groups;
                        }, new Map<string, ScreenResult[]>()).entries())
                          // PMCC-HELD-BREAKEVEN-0001B-1: results, then floor-not-met, then not-checked (stable);
                          // one card per LEAP that has no results.
                          .map(([symbol, group]): [string, ScreenResult[]] => [symbol, heldPmccPlan ? orderHeldGroup(group, heldPmccPlan) : group])
                          .map(([symbol, group]): [string, ScreenResult[], number | null, number | null] => {
                            const widthPcts = group.map(r => r.pmccPair?.metrics?.widthMinusDebitPctOfDebit).filter((v): v is number => v != null);
                            const roiPcts = group.map(r => pmccAnnualizedRoi(r)).filter((v): v is number => v != null);
                            return [
                              symbol, group,
                              widthPcts.length > 0 ? Math.max(...widthPcts) : null,
                              roiPcts.length > 0 ? Math.max(...roiPcts) : null,
                            ];
                          });
                        const heldLeapCandidatesOnly = nearMissResults.length > 0 && nearMissResults.every(result => result.pmccPair?.entryMode === 'covered-short-call-against-held-leaps');
                        const uncoveredNotice = uncoveredSkipped.length > 0 && (
                          <p className="mb-2 text-[10px] text-amber-200" data-testid="held-uncovered-skipped">
                            {heldUncoveredSkippedLine(uncoveredSkipped.length, Number.isFinite(uncoveredLongStrike as number) ? uncoveredLongStrike : null, nearMissResults.length === 0 && !qualifiedHeldShown)}
                          </p>
                        );
                        if (nearMissResults.length === 0) return uncoveredNotice || null;
                        return (
                          <div>
                            {uncoveredNotice}
                            <p className="mb-2 text-[9px] font-medium tracking-widest text-amber-400">{heldLeapCandidatesOnly ? 'HELD LEAP SHORT-CALL CANDIDATES' : 'PMCC NEAR-MISS STRUCTURES'}</p>
                            <div className="space-y-2">
                              {nearMissTickerGroups.map(([symbol, group, bestWidth, bestRoi]) => (
                                <PmccTickerDisclosure key={symbol} symbol={symbol}
                                  price={group[0]?.price ?? null} candidateCount={group.length}
                                  bestWidthMinusDebitPct={bestWidth} bestAnnualizedRoiPct={bestRoi}
                                  itemLabel={heldLeapCandidatesOnly ? 'short-call candidate' : 'near-miss structure'}
                                  summaryLine={heldSummaryOwner.get(symbol) === 'near-miss' ? heldPmccPlan?.summaryBySymbol.get(symbol) : null}
                                  defaultOpen={heldLeapCandidatesOnly} borderClassName={th.border}>
                                  {!filteredQualified.some(q => q.symbol === symbol && q.pmccPair?.entryMode === 'covered-short-call-against-held-leaps') && (
                                    <HeldCompareForPairs pairs={group.map(r => r.pmccPair)} spot={group[0]?.price} symbol={symbol} th={th} />
                                  )}
                                  {group.map((result, groupIndex) => (
                                    <PmccResultCard key={result.candidateId} result={result} th={th} rules={runtimeStockRules}
                                      hideLeapNotes={groupIndex > 0 || filteredQualified.some(q => q.symbol === result.symbol && q.pmccPair?.entryMode === 'covered-short-call-against-held-leaps')}
                                      heldLeapHasResults={result.candidateId != null && heldPmccPlan?.leapHasResultsIds.has(result.candidateId) === true}
                                      onRefreshPortfolio={refreshHeldPortfolio} />
                                  ))}
                                </PmccTickerDisclosure>
                              ))}
                            </div>
                          </div>
                        );
                      })()}
                      {(() => {
                        const auditResults = filteredDisqualified.filter(result => result.pmccPair == null);
                        const auditTickerGroups = Array.from(auditResults.reduce((groups, result) => {
                          const group = groups.get(result.symbol) ?? [];
                          group.push(result); groups.set(result.symbol, group); return groups;
                        }, new Map<string, ScreenResult[]>()).entries());
                        return auditResults.length > 0 && (
                          <div>
                            <p className="mb-2 text-[9px] font-medium tracking-widest text-amber-400">PMCC AUDIT RESULTS</p>
                            <div className="space-y-2">
                              {auditTickerGroups.map(([symbol, group]) => (
                                <PmccTickerDisclosure key={symbol} symbol={symbol}
                                  price={group[0]?.price ?? null} candidateCount={group.length}
                                  bestWidthMinusDebitPct={null} bestAnnualizedRoiPct={null}
                                  itemLabel="audit result"
                                  defaultOpen={false} borderClassName={th.border}>
                                  {group.map(result => (
                                    <PmccResultCard key={result.candidateId ?? `pmcc-audit-${result.symbol}`} result={result} th={th} rules={runtimeStockRules} />
                                  ))}
                                </PmccTickerDisclosure>
                              ))}
                            </div>
                          </div>
                        );
                      })()}
                    </>
                  ) : (
                    <DisqualifiedSection
                      results={filteredDisqualified}
                      hasQualifiedCandidates={filteredQualified.length > 0}
                      groupByExpiration={activeSession?.requestedStrategy === 'csp'}
                      borderClassName={th.border}
                      textFaintClassName={th.textFaint}
                      textMutedClassName={th.textMuted}
                      renderRowAction={r => renderCcEarningsRescreen(r, th)}
                      renderSymbolLink={r => <CcRowChartLink symbol={r.symbol} th={th} />}
                      renderCcCard={r => r.ccGrid ? <CcCallsCard grid={r.ccGrid} blocked={r.ccBlocked ?? null} symbol={r.symbol} shares={r.ccGrid.contracts * 100} th={th} themeName={theme} rsiLine={(() => { const b = ccRsiBand({ rsi: trendRsiForDisplay(r.trendResult?.metrics), floor: readCcRsiCutoff() }); return b.label ? `Timing: ${b.label}${b.subLabel ? ` (${b.subLabel})` : ''}. ${b.reason}` : `Timing: ${b.reason}`; })()} onSell={cell => { const o = ccOrderInputFromCell(r, cell); if (o) openCcFromScan(r, o); }} /> : null}
                      renderRowMeta={r => r.strategy === 'CC' ? <RsiCallsChips symbol={r.symbol} rsi={trendRsiForDisplay(r.trendResult?.metrics)} price={r.price} costBasis={r.ccRegrade?.capacity.costBasis ?? null} /> : null}
                    />
                  )}
                  {activeSession && (activeSession.requestedStrategy === 'csp' || activeSession.mode === 'filter') ? (
                    <SymbolOutcomesDisclosure
                      session={activeSession!}
                      borderClassName={th.border}
                      textFaintClassName={th.textFaint}
                    />
                  ) : null}
                </>
                );
              })() : (() => {
                // SCAN-TOP-0002 -- same earned-pick rule as the filter list: top 3 advisor rows get the gold tab; any card with a row gets the reasoning panel.
                const rankTopRows = buildBestOpportunityRows(results.filter(r => r.qualified && !rankHiddenSymbols.includes(r.symbol)), excludeHiddenSymbols(opportunityRecommendations, rankHiddenSymbols))
                  .filter(row => row.strategy !== 'CC' || ccCrownEligible(results.find(q => (q.candidateId ?? `${q.symbol}-${q.strategy}`) === row.resultKey)));
                const rankTopIds = pickTopOpportunityIds(rankTopRows);
                const rankTopRankByKey = new Map(rankTopRows.map((row, index) => [row.resultKey, index + 1] as const).filter(([, n]) => rankTopRows[n - 1] != null && rankTopIds.has(rankTopRows[n - 1].candidateId)));
                const rankTopRowByKey = new Map(rankTopRows.map(row => [row.resultKey, row] as const));
                const claimRankFrame = createRankFrameClaimer(rankTopRankByKey); // RANK-FRAME-0001
                // Post-scan, client-side filters over the already-fetched `results`
                // array — same approach Targeted mode uses, so loosening a filter
                // never requires a rescan. Order: DTE -> strategy -> POP -> OTM ->
                // credit ratio, then slice to the Show-top count.
                const calcRankedOtmPct = (r: ScreenResult): number | null => {
                  const c = r.bestCandidate;
                  const price = r.price;
                  if (!c || price == null || price <= 0) return null;
                  if (c.strategy === 'BPS') return ((price - c.shortStrike) / price) * 100;
                  if (c.strategy === 'BCS') return ((c.shortStrike - price) / price) * 100;
                  if (c.strategy === 'IC' && c.shortCallStrike != null) {
                    return Math.min(((price - c.shortStrike) / price) * 100, ((c.shortCallStrike - price) / price) * 100);
                  }
                  return null;
                };
                const getRankedOi = (r: ScreenResult): OiEligibilityResult | null => {
                  const strat = toOiStrategy(r.strategy);
                  if (!strat || !r.bestCandidate) return null;
                  return evaluateOiEligibility(extractOiLegsFromSpreadCandidate(strat, r.bestCandidate), rankMinOi);
                };
                // SCREENER-SORT-0001: metrics come from the shared builder Targeted
                // also uses. PMCC only ever runs in Filter mode, so Rank mode never
                // receives a PMCC result and the PMCC-only fields stay null.
                const getRankedMetrics = (r: ScreenResult): SortableMetrics => {
                  const strat = toOiStrategy(r.strategy);
                  return buildSpreadSortMetrics({
                    score: (strat ? scoreCandidate(r, rankConfig)?.score : null) ?? null,
                    pop: r.bestCandidate?.pop ?? null,
                    otmPct: calcRankedOtmPct(r),
                    strategy: strat,
                    candidate: r.bestCandidate,
                  });
                };

                let filtered = results.filter(r => {
                  if (rankHiddenSymbols.includes(r.symbol)) return false;
                  if (!matchesDisplayedWidth(r.bestCandidate, rankDisplayWidth)) return false;
                  const dte = r.bestCandidate?.dte ?? 0;
                  if (dte < rankDteMin || dte > rankDteMax) return false;
                  if (!rankStrategies.includes(r.strategy)) return false;
                  const c = r.bestCandidate;
                  if (c) {
                    if ((c.pop ?? 0) < rankPopMin) return false;
                    if ((c.creditRatio ?? 0) * 100 < rankCreditRatioMin) return false;
                    if (rankOtmMin > 0) {
                      const otmPct = calcRankedOtmPct(r);
                      if (otmPct == null || otmPct < rankOtmMin) return false;
                    }
                  }
                  return true;
                });
                // SCREENER-OI-0001 — canonical minimum relevant-leg OI floor,
                // applied (fail-closed) before the sort and before Show Top N.
                const rankOiByResult = new Map<ScreenResult, OiEligibilityResult>();
                filtered = filtered.filter(r => {
                  const oi = getRankedOi(r);
                  if (oi) rankOiByResult.set(r, oi);
                  return oi ? oi.eligible : true; // strategies with no OI mapping are unaffected
                });
                // Canonical two-level sort (see the module for the documented
                // score-band rule: Score has always been a flat descending
                // sort here, never grouped/tolerance-based -- unchanged).
                filtered = sortItems(filtered, rankSort, getRankedMetrics);
                const display = filtered.slice(0, rankTopN);
                const rankOiAndSort = (part: 'oi' | 'sort') => (
                  <OiAndSortControls part={part} th={th} minOi={rankMinOi} setMinOi={setRankMinOi} sort={rankSort} setSort={setRankSort} accent="purple" />
                );

                return (
                <div>
                  <p className="text-sm font-bold tracking-wide text-purple-400 mb-2">⬡ RANKED SCAN</p>
                  {/* FILTER-LAYOUT-0001 (Ian): same shape on every result screen, three lines max.
                      Line 1 = which contract and can I trade it (POP, OTM, Cr Ratio, Strategy, OI);
                      line 2 = tenor and display/ordering (count, DTE, Sort, Show top, Show width);
                      line 3 = Tickers. */}
                  <div className="flex items-center gap-3 mb-2 flex-wrap">
                    <div className="flex items-center gap-1.5">
                      <span className={`text-[9px] ${th.textFaint} shrink-0`}>POP ≥</span>
                      {[0, 50, 60, 70, 80].map(v => (
                        <button key={v} onClick={() => setRankPopMin(v)}
                          className={`text-[9px] px-2 py-0.5 rounded border transition-colors font-bold ${
                            rankPopMin === v
                              ? 'border-purple-500 text-purple-300 bg-purple-500/15'
                              : `${th.border} ${th.textFaint} hover:border-purple-500/50`
                          }`}>
                          {v === 0 ? 'Any' : `${v}%`}
                        </button>
                      ))}
                    </div>
                    <div className={`w-px h-4 ${th.border} border-l`} />
                    <div className="flex items-center gap-1.5">
                      <span className={`text-[9px] ${th.textFaint} shrink-0`}>OTM ≥</span>
                      {[0, 4, 8, 12, 16].map(v => (
                        <button key={v} onClick={() => setRankOtmMin(v)}
                          className={`text-[9px] px-2 py-0.5 rounded border transition-colors font-bold ${
                            rankOtmMin === v
                              ? 'border-purple-500 text-purple-300 bg-purple-500/15'
                              : `${th.border} ${th.textFaint} hover:border-purple-500/50`
                          }`}>
                          {v === 0 ? 'Any' : `${v}%`}
                        </button>
                      ))}
                    </div>
                    <div className={`w-px h-4 ${th.border} border-l`} />
                    <div className="flex items-center gap-1.5">
                      <span className={`text-[9px] ${th.textFaint} shrink-0`}>Cr Ratio ≥</span>
                      {[0, 15, 20, 25, 33].map(v => (
                        <button key={v} onClick={() => setRankCreditRatioMin(v)}
                          className={`text-[9px] px-2 py-0.5 rounded border transition-colors font-bold ${
                            rankCreditRatioMin === v
                              ? 'border-purple-500 text-purple-300 bg-purple-500/15'
                              : `${th.border} ${th.textFaint} hover:border-purple-500/50`
                          }`}>
                          {v === 0 ? 'Any' : `${v}%`}
                        </button>
                      ))}
                    </div>
                    <div className={`w-px h-4 ${th.border} border-l`} />
                    <div className="flex items-center gap-1.5">
                      <span className={`text-[9px] ${th.textFaint} shrink-0`}>Strategy</span>
                      {(['BPS', 'BCS', 'IC'] as const).map(s => {
                        const on = rankStrategies.includes(s);
                        const c  = s === 'BPS' ? 'border-emerald-600 text-emerald-400 bg-emerald-500/10'
                                 : s === 'BCS' ? 'border-red-600 text-red-400 bg-red-500/10'
                                 :               'border-blue-600 text-blue-400 bg-blue-500/10';
                        return (
                          <button key={s} onClick={() => toggleRankStrategy(s)}
                            className={`text-[9px] px-2 py-0.5 rounded border transition-colors font-bold ${
                              on ? c : `${th.border} ${th.textFaint} opacity-40`
                            }`}>
                            {s}
                          </button>
                        );
                      })}
                    </div>
                    <div className={`w-px h-4 ${th.border} border-l`} />
                    {/* SCREENER-OI-0001 — canonical minimum relevant-leg OI (sort half is on line 2) */}
                    {rankOiAndSort('oi')}
                  </div>

                  <div className="flex items-center gap-3 mb-3 flex-wrap">
                    <p className="text-[9px] text-purple-400 tracking-widest font-medium shrink-0">
                      {display.length} of {filtered.length} SHOWN
                    </p>
                    <div className={`w-px h-4 ${th.border} border-l`} />
                    <div className="flex items-center gap-1.5">
                      <span className={`text-[9px] ${th.textFaint}`}>DTE</span>
                      {[
                        { label: 'All', min: 0, max: 999 },
                        { label: '< 21', min: 0, max: 20 },
                        { label: '21-45', min: 21, max: 45 },
                        { label: '30-45', min: 30, max: 45 },
                        { label: '> 45', min: 46, max: 999 },
                      ].map(d => (
                        <button key={d.label} onClick={() => { setRankDteMin(d.min); setRankDteMax(d.max); }}
                          className={`text-[9px] px-2 py-0.5 rounded border transition-colors font-bold ${
                            rankDteMin === d.min && rankDteMax === d.max
                              ? 'border-blue-500 text-blue-300 bg-blue-500/15'
                              : `${th.border} ${th.textFaint} hover:border-blue-500/50`
                          }`}>
                          {d.label}
                        </button>
                      ))}
                    </div>
                    <div className={`w-px h-4 ${th.border} border-l`} />
                    {rankOiAndSort('sort')}
                    <div className={`w-px h-4 ${th.border} border-l`} />
                    <div className="flex items-center gap-1.5">
                      <span className={`text-[9px] ${th.textFaint}`}>Show top</span>
                      {[10, 20, 50, 999].map(n => (
                        <button key={n} onClick={() => setRankTopN(n)}
                          className={`text-[9px] px-2 py-0.5 rounded border transition-colors font-bold ${
                            rankTopN === n
                              ? 'border-purple-500 text-purple-300 bg-purple-500/15'
                              : `${th.border} ${th.textFaint} hover:border-purple-500/50`
                          }`}>
                          {n === 999 ? 'All' : n}
                        </button>
                      ))}
                    </div>
                    <label className={`text-[10px] ${th.textFaint}`}>Show width <select aria-label="Show Ranked spread width" value={rankDisplayWidth ?? 'all'} onChange={e => setRankDisplayWidth(e.target.value === 'all' ? null : Number(e.target.value))} className={`ml-1 rounded border ${th.border} ${th.input} p-1`}><option value="all">All scanned</option>{SPREAD_WIDTH_CHOICES.map(width => <option key={width} value={width}>${width} only</option>)}</select></label>
                  </div>

                  {/* Filter row 3 -- per-ticker breakdown/toggle, same pattern as Targeted mode */}
                  {(() => {
                    const allRankSymbols = Array.from(new Set(results.map(r => r.symbol))).sort();
                    if (allRankSymbols.length <= 1) return null;
                    return (
                      <div className="flex items-center gap-1.5 mb-3 flex-wrap">
                        <span className={`text-[9px] ${th.textFaint} shrink-0`}>Tickers</span>
                        {allRankSymbols.map(sym => {
                          const hidden = rankHiddenSymbols.includes(sym);
                          return (
                            <button key={sym} onClick={() => toggleRankSymbol(sym)}
                              className={`text-[9px] px-2 py-0.5 rounded border transition-colors font-bold ${
                                hidden
                                  ? `${th.border} ${th.textFaint} line-through opacity-40`
                                  : 'border-purple-600 text-purple-300 bg-purple-500/10'
                              }`}>
                              {sym} <span className="opacity-60">({results.filter(r => r.symbol === sym).length})</span>
                            </button>
                          );
                        })}
                        <button onClick={() => setRankHiddenSymbols(allRankSymbols)}
                            className={`text-[9px] px-2 py-0.5 rounded border ${th.border} ${th.textFaint} hover:border-purple-500/50`}>
                            Hide all
                          </button>
                        <button onClick={() => setRankHiddenSymbols([])}
                            className={`text-[9px] px-2 py-0.5 rounded border ${th.border} ${th.textFaint} hover:border-purple-500/50`}>
                            Reset ticker filter
                          </button>
                      </div>
                    );
                  })()}

                  <div className="space-y-2">
                    {display.map((r, i) => {
                      // TE-0007D — same aligned/against comparison as
                      // Filter mode above, against trendResult already
                      // present on every ScreenResult regardless of scan
                      // mode (exploreAllCandidatesForRank/errResult both
                      // include it; confirmed via direct read of
                      // lib/scans/rank-scoring.ts and
                      // lib/scans/ranked-scan-runner.ts, not assumed).
                      const trendAligned = r.trendResult?.strategy === r.strategy;
                      const trendAgainst = r.trendResult != null && r.trendResult.strategy !== 'NO_TRADE' && !trendAligned && r.strategy !== 'IC' && (r.strategy === 'BPS' || r.strategy === 'BCS');
                      const topKey = r.candidateId ?? `${r.symbol}-${r.strategy}`;
                      const frameRank = claimRankFrame(topKey, r.qualified === true);
                      return (
                        <div data-testid="ranked-card" key={`${r.symbol}-${r.strategy}-${r.bestCandidate?.expiration}-${r.bestCandidate?.shortStrike}-${r.bestCandidate?.longStrike}-${r.bestCandidate?.shortCallStrike ?? ''}-${r.bestCandidate?.longCallStrike ?? ''}`} className="flex items-start gap-2">
                          <div className="flex flex-col items-center gap-1 shrink-0 mt-3">
                            <span className={`text-[9px] ${th.textFaint} w-5 text-right`}>{i + 1}</span>
                            <span className={`text-[9px] px-1.5 py-0.5 border rounded font-bold ${dteBadgeColor(r.bestCandidate?.dte ?? 0)}`}>
                              {r.bestCandidate?.dte ?? '—'}d
                            </span>
                            {trendAligned && <span className="text-[8px] text-emerald-400" title="Trend aligned">↑✓</span>}
                            {trendAgainst && <span className="text-[8px] text-amber-400" title="Against trend">⚠</span>}
                          </div>
                          <div className="flex-1">
                            <TopOpportunityFrame rank={frameRank} row={frameRank != null ? rankTopRowByKey.get(topKey) ?? null : null} borderClassName={th.border} textFaintClassName={th.textFaint} textMutedClassName={th.textMuted}>
                            <ResultCard result={r} th={th} rules={r.isEtf ? runtimeEtfRules : runtimeStockRules} screenMode={screenMode} rankConfig={rankConfig} onTrade={setTradeResult} onTradeCsp={setCspTradeResult} onTradeCc={openCcFromScan} cachedEntry={rawScanCache.find(e => e.symbol === r.symbol && e.strategy === r.strategy)} existingPositions={existingPositions} allocBook={allocBook} />
                            {(rankOiByResult.get(r)?.protectiveLegWarnings ?? []).map((w, wi) => (
                              <p key={wi} className="mt-1 text-[9px] text-amber-400" data-testid="oi-protective-leg-warning">
                                ⚠ {w}
                              </p>
                            ))}
                            </TopOpportunityFrame>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                  {/* SCREENER-UX-0001 corrective pass: items 6-7 of the
                      required hierarchy, wired into Ranked mode.
                      `disqualified` (module-level, derived from `results`
                      the same way Filtered mode's is -- see its
                      declaration above) was never previously surfaced in
                      Ranked mode; the ranked/scored list above is left
                      completely untouched (no scanner/ranking-logic
                      change), this is purely additive. */}
                  <DisqualifiedSection
                    results={disqualified}
                    hasQualifiedCandidates={display.length > 0}
                    borderClassName={th.border}
                    textFaintClassName={th.textFaint}
                    textMutedClassName={th.textMuted}
                    renderRowAction={r => renderCcEarningsRescreen(r, th)}
                    renderSymbolLink={r => <CcRowChartLink symbol={r.symbol} th={th} />}
                      renderCcCard={r => r.ccGrid ? <CcCallsCard grid={r.ccGrid} blocked={r.ccBlocked ?? null} symbol={r.symbol} shares={r.ccGrid.contracts * 100} th={th} themeName={theme} rsiLine={(() => { const b = ccRsiBand({ rsi: trendRsiForDisplay(r.trendResult?.metrics), floor: readCcRsiCutoff() }); return b.label ? `Timing: ${b.label}${b.subLabel ? ` (${b.subLabel})` : ''}. ${b.reason}` : `Timing: ${b.reason}`; })()} onSell={cell => { const o = ccOrderInputFromCell(r, cell); if (o) openCcFromScan(r, o); }} /> : null}
                      renderRowMeta={r => r.strategy === 'CC' ? <RsiCallsChips symbol={r.symbol} rsi={trendRsiForDisplay(r.trendResult?.metrics)} price={r.price} costBasis={r.ccRegrade?.capacity.costBasis ?? null} /> : null}
                  />
                  {activeSession && activeSession.mode === 'rank' && (
                    <SymbolOutcomesDisclosure
                      session={activeSession}
                      borderClassName={th.border}
                      textFaintClassName={th.textFaint}
                    />
                  )}
                </div>
                );
              })()}
            </div>
          )}

          {/* LEAPS-0003: inline, full-width, sibling to the Filter/Rank/
              Targeted ternary above -- not nested inside it, to avoid
              touching that already-complex, deeply-nested chain at all.
              Replaces LEAPS-0001/0002's centered popup modal, which was
              the root cause of both "why is this so cramped" and "why
              doesn't this match the rest of the app" (Diane, confirmed by
              checking the code directly: LEAPS was the only result type
              rendered as a fixed-position overlay instead of page
              content). */}
          {screenMode === 'leaps' && (() => {
            const allSymbols = Array.from(new Set(leapsResults.map(r => r.symbol))).sort();
            const visible = leapsResults.filter(r => !leapsHiddenSymbols.includes(r.symbol));
            // LEAPS-0001: split ok vs insufficient BEFORE applying
            // delta/DTE/OI/extrinsic filters -- an insufficient-data
            // candidate has nothing numeric to filter on anyway, and
            // belongs in its own audit section (Alan), not silently swept
            // up or down by whatever filter values happen to be set.
            const okCandidates = visible.filter(r => r.dataQuality === 'ok');
            const insufficientCandidates = visible.filter(r => r.dataQuality === 'insufficient');
            const filtered = okCandidates.filter(r => {
              if ((r.delta ?? -1) < leapsDeltaMin || (r.delta ?? 2) > leapsDeltaMax) return false;
              if (r.dte < leapsDteMin || r.dte > leapsDteMax) return false;
              if ((r.openInterest ?? 0) < leapsOiMin) return false;
              // LEAPS-0003: extrinsic% filter -- Alan's requirement, a
              // candidate whose extrinsic%-of-cost can't be computed
              // (missing bid/ask/underlying price) goes to the same
              // insufficient-data bucket above, never silently excluded
              // OR silently passed by this new filter. Reachable here
              // only for candidates with dataQuality 'ok' (real delta/OI),
              // where extrinsicValue can still independently be null if
              // bid/ask/underlying price weren't available -- treated the
              // same insufficient way rather than assumed to pass.
              if (leapsExtrinsicPctMax > 0) {
                const mid = r.bid != null && r.ask != null ? (r.bid + r.ask) / 2 : null;
                const cost = mid != null ? mid * 100 : null;
                const extrinsicPct = r.extrinsicValue != null && cost != null && cost > 0 ? (r.extrinsicValue * 100 / cost) * 100 : null;
                if (extrinsicPct == null || extrinsicPct > leapsExtrinsicPctMax) return false;
              }
              return true;
            });
            const sortValue = (r: typeof leapsResults[number]): number => {
              switch (leapsSort) {
                case 'score': return r.score ?? -1;
                case 'delta': return r.delta ?? -1;
                case 'dte': return r.dte;
                case 'openInterest': return r.openInterest ?? -1;
                case 'spreadPct': return r.spreadPct ?? Number.POSITIVE_INFINITY;
                case 'extrinsicValue': return r.extrinsicValue ?? Number.POSITIVE_INFINITY;
                case 'extrinsicPctOfCost': {
                  const mid = r.bid != null && r.ask != null ? (r.bid + r.ask) / 2 : null;
                  const totalCost = mid != null ? mid * 100 : null;
                  return r.extrinsicValue != null && totalCost != null && totalCost > 0
                    ? (r.extrinsicValue * 100 / totalCost) * 100
                    : Number.POSITIVE_INFINITY;
                }
              }
            };
            const sorted = [...filtered].sort((a, b) => {
              const aValue = sortValue(a);
              const bValue = sortValue(b);
              // Missing evidence is unknown, not a low or high value. Keep it
              // after comparable candidates in every sort, regardless of direction.
              const aMissing = !Number.isFinite(aValue);
              const bMissing = !Number.isFinite(bValue);
              if (aMissing !== bMissing) return aMissing ? 1 : -1;
              return (aValue - bValue) * (leapsSortDir === 'asc' ? 1 : -1);
            });
            // LEAPS-0002 (Diane): matches the Targeted Scan's own
            // active-chip color exactly (border-emerald-500
            // text-emerald-400 bg-emerald-500/10, confirmed directly from
            // its "Trend aligned only" toggle) -- Dean's reference
            // screenshots were specifically Targeted Scan, which uses
            // this green convention, distinct from FilteredResultControls'
            // separate amber one used for CSP/CC/Filter-mode results.
            const chip = (active: boolean) => `text-[9px] px-2 py-0.5 rounded border transition-colors font-bold ${
              active ? 'border-emerald-500 text-emerald-400 bg-emerald-500/10' : `${th.border} ${th.textMuted} hover:border-emerald-500/50`
            }`;
            return (
              <div>
                <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h2 className={`text-sm font-bold ${th.text}`}>LEAPS CANDIDATES</h2>
                    <p className={`mt-1 text-[10px] ${th.textMuted}`}>New long-call candidates only; review before opening a trade.</p>
                  </div>
                  {/* FILTER-LAYOUT-0001: actions live with the title so the filter panel is filters only. */}
                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => setShowLeapsAdvisorPanel(v => !v)}
                      disabled={opportunityUniverse.length < 2}
                      title={opportunityUniverse.length < 2 ? 'Add at least 2 tickers to your Opportunity Universe first.' : undefined}
                      className="text-[9px] px-2 py-0.5 rounded border font-bold transition-colors border-violet-500 text-violet-300 bg-violet-500/10 hover:bg-violet-500/20 disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      {showLeapsAdvisorPanel ? 'Hide Recommendation' : 'Get Recommendation'}
                    </button>
                    {canExportPdf && (
                      <div className="relative">
                        <button type="button" aria-haspopup="menu" aria-expanded={showPdfExportMenu} onClick={() => setShowPdfExportMenu(open => !open)} className={`text-[10px] px-3 py-1.5 border ${th.border} rounded-lg ${th.textMuted} ac-hover-border ac-hover-text transition-colors tracking-wider`}>
                          ↓ Export PDF
                        </button>
                        {showPdfExportMenu && (
                          <div role="menu" aria-label="PDF export scope" className={`absolute right-0 top-full mt-1 z-40 w-72 border ${th.border} rounded-lg ${th.card} shadow-xl p-2 text-left`}>
                            <div role="group" aria-label="PDF layout" className="flex gap-1 px-1 pb-2">
                              {([['summary', 'Summary table'], ['cards', 'Detailed cards']] as const).map(([value, label]) => (
                                <button key={value} type="button" role="menuitemradio" aria-checked={leapsPdfLayout === value} onClick={() => setLeapsPdfLayout(value)} className={`flex-1 rounded border px-2 py-1 text-[10px] font-bold ${leapsPdfLayout === value ? 'border-emerald-400 text-emerald-300' : `${th.border} ${th.textMuted}`}`}>{label}</button>
                              ))}
                            </div>
                            <button type="button" role="menuitem" onClick={() => exportPdf('full')} className={`w-full rounded p-2 text-left ${th.textMuted} ac-hover-bg`}><span className="block text-xs font-bold">Full completed scan</span><span className={`block text-[10px] ${th.textFaint}`}>Recommended — includes all completed scan results.</span></button>
                            <button type="button" role="menuitem" onClick={() => exportPdf('current-view')} className={`w-full rounded p-2 text-left ${th.textMuted} ac-hover-bg`}><span className="block text-xs font-bold">Current filtered view</span><span className={`block text-[10px] ${th.textFaint}`}>Exports only the results currently shown.</span></button>
                            <p className={`px-2 pt-2 text-[10px] ${th.textFaint}`}>Opens print preview. Choose Save as PDF to create your report.</p>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </div>

                <CollapsiblePanel id="result-controls-leaps" title="Result controls">
                <div className={`mb-4 rounded-xl border ${th.border} p-3`} data-testid="leaps-result-controls">
                  <div className="flex flex-wrap items-center gap-3">
                    <div className="flex items-center gap-1.5">
                      <span className={`text-[9px] font-bold ${th.text} shrink-0`}>Delta ≥</span>
                      {[0.60, 0.65, 0.70, 0.75, 0.80].map(v => (
                        <button key={v} onClick={() => setLeapsDeltaMin(v)} className={chip(leapsDeltaMin === v)}>{v.toFixed(2)}</button>
                      ))}
                    </div>
                    <div className="flex items-center gap-1.5">
                      <span className={`text-[9px] font-bold ${th.text} shrink-0`}>Delta ≤</span>
                      {[0.80, 0.85, 0.90, 0.95, 1.00].map(v => (
                        <button key={v} onClick={() => setLeapsDeltaMax(v)} className={chip(leapsDeltaMax === v)}>{v.toFixed(2)}</button>
                      ))}
                    </div>
                    {/* LEAPS-SCAN-MODAL-0001: only options that narrow the
                        actually-scanned DTE range are offered -- nothing
                        wider than what was fetched. Before any scan has run
                        (leapsScanBounds is null), show the full preset list
                        since there's no dataset yet to constrain against. */}
                    <div className="flex items-center gap-1.5">
                      <span className={`text-[9px] font-bold ${th.text} shrink-0`}>DTE ≥</span>
                      {LEAPS_DTE_MIN_CHIPS
                        .filter(v => !leapsScanBounds || (v >= leapsScanBounds.dteMin && v <= leapsScanBounds.dteMax))
                        .map(v => (
                        <button key={v} onClick={() => setLeapsDteMin(v)} className={chip(leapsDteMin === v)}>{v}</button>
                      ))}
                    </div>
                    <div className="flex items-center gap-1.5">
                      <span className={`text-[9px] font-bold ${th.text} shrink-0`}>DTE ≤</span>
                      {LEAPS_DTE_MAX_CHIPS
                        .filter(v => !leapsScanBounds || (v >= leapsScanBounds.dteMin && v <= leapsScanBounds.dteMax))
                        .map(v => (
                        <button key={v} onClick={() => setLeapsDteMax(v)} className={chip(leapsDteMax === v)}>{v}</button>
                      ))}
                    </div>
                  </div>
                  {/* FILTER-LAYOUT-0001 (Ian): three lines max. Line 1 = delta and tenor window; line 2 = liquidity, extrinsic, then Sort; line 3 = Tickers. */}
                  <div className="mt-2 flex flex-wrap items-center gap-3">
                    <div className="flex items-center gap-1.5">
                      <span className={`text-[9px] font-bold ${th.text} shrink-0`}>OI ≥</span>
                      {[0, 50, 100, 250, 500].map(v => (
                        <button key={v} onClick={() => setLeapsOiMin(v)} className={chip(leapsOiMin === v)}>{v === 0 ? 'Any' : v}</button>
                      ))}
                    </div>
                    <div className="flex items-center gap-1.5">
                      {/* LEAPS-0003: the 20% extrinsic ceiling is the
                          default; Any remains an explicit trader choice. */}
                      <span className={`text-[9px] font-bold ${th.text} shrink-0`}>Extrinsic ≤</span>
                      {[0, 10, 15, 20, 25, 30].map(v => (
                        <button key={v} onClick={() => setLeapsExtrinsicPctMax(v)} className={chip(leapsExtrinsicPctMax === v)}>{v === 0 ? 'Any' : `${v}%`}</button>
                      ))}
                    </div>
                    <div className="flex items-center gap-1.5">
                      <span className={`text-[9px] font-bold ${th.text} shrink-0`}>Sort</span>
                      {([['score', 'Score'], ['delta', 'Delta'], ['dte', 'DTE'], ['openInterest', 'OI'], ['spreadPct', 'Spread %'], ['extrinsicValue', 'Extrinsic $'], ['extrinsicPctOfCost', 'Extrinsic % Cost']] as const).map(([field, label]) => (
                        <button
                          key={field}
                          onClick={() => {
                            if (leapsSort === field) {
                              setLeapsSortDir(direction => direction === 'asc' ? 'desc' : 'asc');
                            } else {
                              setLeapsSort(field);
                              setLeapsSortDir(field === 'score' || field === 'openInterest' ? 'desc' : 'asc');
                            }
                          }}
                          className={chip(leapsSort === field)}
                        >
                          {label}{leapsSort === field && (leapsSortDir === 'asc' ? ' ↑' : ' ↓')}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="mt-2 flex flex-wrap items-center gap-3">
                    {allSymbols.length > 1 && (
                      <div className="flex items-center gap-1.5">
                        <span className={`text-[9px] font-bold ${th.text} shrink-0`}>Tickers</span>
                        {allSymbols.map(sym => (
                          <button key={sym} onClick={() => setLeapsHiddenSymbols(prev => prev.includes(sym) ? prev.filter(s => s !== sym) : [...prev, sym])}
                            className={chip(!leapsHiddenSymbols.includes(sym))}>{sym}</button>
                        ))}
                        <button onClick={() => setLeapsHiddenSymbols([...allSymbols])} className={chip(false)}>Hide all</button>
                        <button onClick={() => setLeapsHiddenSymbols([])} className={chip(false)}>Reset ticker filter</button>
                      </div>
                    )}
                  </div>
                </div>
                </CollapsiblePanel>

                {showLeapsAdvisorPanel && (
                  <LeapsAdvisorPanel
                    th={th}
                    candidates={sorted}
                    pmccShortDeltaMax={DEFAULT_PMCC_SHORT_DELTA_RANGE.max}
                    pmccShortDteMin={PMCC_SHORT_DTE_MIN}
                    filters={{ deltaMin: leapsDeltaMin, deltaMax: leapsDeltaMax, dteMin: leapsDteMin, dteMax: leapsDteMax, oiMin: leapsOiMin, extrinsicPctMax: leapsExtrinsicPctMax }}
                    onClose={() => setShowLeapsAdvisorPanel(false)}
                    onVerify={(occSymbol) => {
                      leapsRowRefs.current[occSymbol]?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                      setLeapsVerifyTarget(occSymbol);
                    }}
                  />
                )}

                <div className="mb-2 flex flex-wrap items-center gap-4 text-[10px] font-medium tracking-wider" data-testid="leaps-scan-summary">
                  <span className="text-emerald-500">{sorted.length} of {okCandidates.length} QUALIFIED</span>
                  {insufficientCandidates.length > 0 && <span className={th.textFaint}>{insufficientCandidates.length} INSUFFICIENT DATA</span>}
                  <span className={th.textFaint}>{opportunityUniverse.length} SYMBOLS</span>
                  {mounted && leapsScanCompletedAt && <ScanProvenanceChip completedAt={leapsScanCompletedAt} restored={false} />}
                </div>

                {sorted.length > 0 ? <div className="space-y-2">{sorted.map(candidate => (
                  <LeapsResultRow key={candidate.occSymbol ?? `${candidate.symbol}-${candidate.expiration}-${candidate.strike}`}
                    candidate={candidate} th={th} deltaMin={leapsDeltaMin} deltaMax={leapsDeltaMax} dteMin={leapsDteMin} dteMax={leapsDteMax} oiMin={leapsOiMin} extrinsicPctMax={leapsExtrinsicPctMax} pmccShortDeltaMax={DEFAULT_PMCC_SHORT_DELTA_RANGE.max} pmccShortDteMin={PMCC_SHORT_DTE_MIN}
                    onTrade={() => setLeapsTradeCandidate(candidate)}
                    rowRef={candidate.occSymbol ? (el => { leapsRowRefs.current[candidate.occSymbol!] = el; }) : undefined}
                    autoOpenAnalysis={candidate.occSymbol != null && leapsVerifyTarget === candidate.occSymbol}
                    onAutoOpenConsumed={() => setLeapsVerifyTarget(null)}
                  />
                ))}</div> : <p className={`rounded border ${th.border} p-3 text-[11px] ${th.textMuted}`}>No candidates matched the current delta, DTE, liquidity, and extrinsic filters.</p>}

                {insufficientCandidates.length > 0 && (
                  <div className="mt-4">
                    <p className="mb-2 text-[9px] font-medium tracking-widest text-amber-400">INSUFFICIENT DATA — EXCLUDED FROM FILTERS ABOVE</p>
                    <div className="space-y-2">{insufficientCandidates.map(candidate => (
                      <LeapsResultRow key={candidate.occSymbol ?? `${candidate.symbol}-${candidate.expiration}-${candidate.strike}-insufficient`}
                        candidate={candidate} th={th} deltaMin={leapsDeltaMin} deltaMax={leapsDeltaMax} dteMin={leapsDteMin} dteMax={leapsDteMax} oiMin={leapsOiMin} extrinsicPctMax={leapsExtrinsicPctMax} pmccShortDeltaMax={DEFAULT_PMCC_SHORT_DELTA_RANGE.max} pmccShortDteMin={PMCC_SHORT_DTE_MIN}
                        onTrade={() => setLeapsTradeCandidate(candidate)} />
                    ))}</div>
                  </div>
                )}
              </div>
            );
          })()}
        </div>
      </div>

      {tradeResult?.strategy === 'PMCC' && tradeResult.pmccPair && (
        <PmccTradeModal
          result={tradeResult} th={th} onClose={() => setTradeResult(null)}
          shortDeltaMin={pmccShortDeltaMin} shortDeltaMax={pmccShortDeltaMax} shortDteMin={pmccShortDteMin} shortDteMax={pmccShortDteMax}
          shortOiMin={pmccShortOiMin} maxSpreadPct={pmccMaxSpreadPct} shortWidthCeiling={pmccWidthCeiling}
        />
      )}
      {tradeResult && tradeResult.strategy !== 'PMCC' && tradeResult.bestCandidate && (() => {
        const derivation = (screenMode === 'rank' || screenMode === 'targeted') ? deriveSpreadQualification(tradeResult) : null;
        return <TradeModal result={tradeResult} th={th} onClose={() => setTradeResult(null)}
          scanCompletedAt={activeSession?.completedAt ?? (screenMode === 'targeted' ? targetedResultsCachedAt : resultsCachedAt) ?? null}
          qualification={derivation ? { derivation, checks: tradeResult.checks, scanMode: screenMode as 'rank' | 'targeted' } : null} />;
      })()}
      {cspTradeResult && cspTradeResult.bestCandidate && (() => {
        const q = deriveCspQualification(cspTradeResult);
        return <CspTradeModal result={cspTradeResult} th={th} onClose={() => { setCspTradeResult(null); finishLookupOrder(); }} onPlaced={() => { if (tradeLookupOrderOpen) lookupOrderPlacedRef.current = true; }} qualification={q ? { derivation: q.derivation, checks: q.checks } : null} />;
      })()}
      {showTradeLookup && (
        <TradeLookupModal
          th={th}
          deps={defaultLookupDeps}
          suspended={tradeLookupOrderOpen && (cspTradeResult !== null || ccLookupOrder !== null)}
          onClose={() => { setShowTradeLookup(false); setTradeLookupOrderOpen(false); setCcLookupOrder(null); }}
          onOrderCsp={(order) => { setTradeLookupOrderOpen(true); setCspTradeResult(order); }}
          onOrderCc={(order) => { setTradeLookupOrderOpen(true); setCcLookupOrder(order); }}
        />
      )}
      {ccLookupOrder && <CcTradeModal th={th} order={ccLookupOrder} deps={defaultCcOrderDeps} onClose={() => { setCcLookupOrder(null); finishLookupOrder(); }} onPlaced={() => { if (tradeLookupOrderOpen) lookupOrderPlacedRef.current = true; }} />}
      {leapsTradeCandidate && <LeapsTradeModal candidate={leapsTradeCandidate} th={th} deltaMin={leapsDeltaMin} deltaMax={leapsDeltaMax} dteMin={leapsDteMin} dteMax={leapsDteMax} oiMin={leapsOiMin} extrinsicPctMax={leapsExtrinsicPctMax} onClose={() => setLeapsTradeCandidate(null)} />}
      <LoadPromptModal state={loadPrompt} onClose={() => setLoadPrompt(p => ({ ...p, show: false }))} th={th} />
      {showRunModal && (
        <RunModeModal
          th={th}
          // LEAPS-0003: RunModeModal only knows Filter/Rank/Targeted --
          // correctly so, since LEAPS has its own separate "FIND LEAPS"
          // button/flow and never opens this modal. Falls back to
          // 'filter' on the rare chance screenMode is 'leaps' when this
          // opens, rather than widening a 3-way selector to a 4th option
          // it has no UI for.
          lastMode={screenMode === 'leaps' ? 'filter' : screenMode}
          lastPreset={stockPresetLabel}
          activeRankRules={runtimeStockRules}
          lastTargetedDteMin={targetedDteMin}
          lastTargetedDteMax={targetedDteMax}
          lastTargetedPopMin={targetedPopMin}
          lastTargetedOtmMin={targetedOtmMin}
          lastTargetedIvrMin={targetedIvrMin}
          lastTargetedCreditRatioMin={targetedCreditRatioMin}
          lastTargetedCreditRatioOverride={targetedCreditRatioOverride}
          lastTargetedPreset={targetedPreset}
          lastScanWidth={scanWidth}
          onClose={() => setShowRunModal(false)}
          onRun={(mode, preset, targetedOpts, selectedWidth = DEFAULT_SPREAD_WIDTH_RANGE) => {
            setShowRunModal(false);
            setScreenMode(mode);
            setScanWidth(selectedWidth);
            setRankDisplayWidth(null);
            try { localStorage.setItem(LS_SCREEN_MODE, mode); } catch {}
            if (mode === 'targeted' && targetedOpts) {
              setTargetedDteMin(targetedOpts.dteMin);
              setTargetedDteMax(targetedOpts.dteMax);
              setTargetedPopMin(targetedOpts.popMin);
              setTargetedOtmMin(targetedOpts.otmMin);
              setTargetedIvrMin(targetedOpts.ivrMin);
              setTargetedCreditRatioMin(targetedOpts.creditRatioMin);
              setTargetedCreditRatioOverride(targetedOpts.creditRatioOverride);
              setTargetedPreset(targetedOpts.preset);
              try { localStorage.setItem(LS_TARGETED_MIN_CREDIT_RATIO, String(targetedOpts.creditRatioMin)); } catch {}
              // Find rules for chosen preset
              const foundPreset = RULE_PRESETS.find(p => p.key === targetedOpts.preset);
              const tRules: RulesType = foundPreset ? { ...DEFAULT_RULES, ...foundPreset.rules } : runtimeStockRules;
              const tEtfRules: RulesType = foundPreset ? { ...DEFAULT_ETF_RULES, ...foundPreset.rules } : runtimeEtfRules;
              const activeSymbols = tickers.filter(t => t.active).map(t => t.symbol);
              clearResultsCache();
              runTargetedScan(activeSymbols, targetedOpts.dteMin, targetedOpts.dteMax, targetedOpts.popMin, targetedOpts.otmMin, targetedOpts.ivrMin, targetedOpts.creditRatioMin / 100, targetedOpts.preset, targetedOpts.creditRatioOverride, selectedWidth, tRules, tEtfRules, rankConfig, setLoading, setStatus, setError, setTargetedResults, setTargetedResultsCachedAt, targetedCancelRef, (scope, scopeExclusionReasonCode, targetedSnapshot) => beginScanSession({ mode: 'targeted', requestedStrategy: 'spreads', scope, scopeExclusionReasonCode, targetedSnapshot }), commitScanSession, isScanCurrent, excludeHeldPositions);
            } else if (mode === 'rank') {
              // Ranked refresh intentionally retains the last valid shortlist
              // while its replacement is running. startRankedScan replaces it
              // only once the new task completes successfully.
              startRankedScan(runtimeStockRules, runtimeEtfRules, stockPresetLabel, etfPresetLabel, selectedWidth);
            } else {
              const found = FILTER_PRESETS.find(p => p.key === preset);
              if (found) {
                setStockPresetLabel(found.label);
                setShowRulesModal(false);
              }
              runScreen(runtimeStockRules, runtimeEtfRules, found?.label ?? stockPresetLabel, etfPresetLabel, 'filter');
            }
          }}
        />
      )}
      <label className="flex items-center gap-2 mb-2 text-[10px] cursor-pointer select-none">
        <input
          type="checkbox"
          checked={excludeHeldPositions}
          onChange={e => setExcludeHeldPositions(e.target.checked)}
        />
        <span className={th.textMuted} title="Applies to CSP and spreads (Filter/Rank/Targeted) scans only -- not offered on CC or PMCC, which scan holdings by design.">
          Exclude tickers where a current position exists
        </span>
      </label>
      {showCspRunModal && (
        <CspScanModal
          th={th}
          selectedTickerCount={opportunityUniverse.length}
          initial={cspRequestsByMode[lastCspMode]}
          requestsByMode={cspRequestsByMode}
          onClose={() => {
            setShowCspRunModal(false);
            requestAnimationFrame(() => document.querySelector<HTMLButtonElement>('button[aria-label="FIND CSPs"]')?.focus());
          }}
          onRun={(request) => {
            setShowCspRunModal(false);
            void runCspScan(request);
          }}
        />
      )}
      {showPmccScanModal && (
        <PmccScanModal
          th={th}
          heldCandidates={pmccHeldCandidates}
          hiddenSymbols={pmccHiddenLeapsSymbols}
          onToggleSymbol={togglePmccLeapsSymbol}
          discoveryLoading={pmccDiscoveryLoading}
          exclusions={pmccDiscoveryExclusions}
          initial={{ shortDteMin: pmccShortDteMin, shortDteMax: pmccShortDteMax, shortDeltaMin: pmccShortDeltaMin, shortDeltaMax: pmccShortDeltaMax, shortOiMin: pmccShortOiMin, shortMinAbovePricePct: pmccMinAbovePct, maxSpreadPct: pmccMaxSpreadPct, widthCeiling: pmccWidthCeiling }}
          onClose={() => setShowPmccScanModal(false)}
          onRun={(request: PmccScanRequest) => {
            setPmccShortDteMin(request.shortDteMin); setPmccShortDteMax(request.shortDteMax);
            setPmccShortDeltaMin(request.shortDeltaMin); setPmccShortDeltaMax(request.shortDeltaMax);
            setPmccShortOiMin(request.shortOiMin); setPmccMinAbovePct(request.shortMinAbovePricePct); setPmccMaxSpreadPct(request.maxSpreadPct); setPmccWidthCeiling(request.widthCeiling);
            // PMCC-OI-DEFAULT-0001 -- Dean's request: the post-scan "Leg OI"
            // filter was always defaulting to "Any" regardless of what OI
            // floor was actually configured in the scan itself, which read
            // as the scan's own filter silently not applying. Sync it to
            // match what was just run.
            setFilteredMinOi(request.shortOiMin);
            try { localStorage.setItem(LS_PMCC_DTE, JSON.stringify({ rangeV: 2, shortMin: request.shortDteMin, shortMax: request.shortDteMax, shortDeltaMin: request.shortDeltaMin, shortDeltaMax: request.shortDeltaMax, shortOiMin: request.shortOiMin, shortMinAbovePricePct: request.shortMinAbovePricePct, maxSpreadPct: request.maxSpreadPct, widthCeiling: request.widthCeiling })); } catch {}
            setShowPmccScanModal(false); void runPMCCScan(request);
          }}
        />
      )}
      {showCcScanModal && (
        <CcScanModal
          th={th}
          selectedTickerCount={ccEligibleHoldings.length}
          holdings={ccEligibleHoldings}
          hiddenSymbols={ccHiddenSymbols}
          onToggleSymbol={toggleCcSymbol}
          holdingsLoading={ccHoldingsLoading}
          initial={{ rules: ccRules }}
          onClose={() => {
            setShowCcScanModal(false);
            requestAnimationFrame(() => document.querySelector<HTMLButtonElement>('button[aria-label="FIND CCs"]')?.focus());
          }}
          onRun={(request) => {
            setShowCcScanModal(false);
            setCcRules(request.rules);
            void runCcScan(ccBypassUniverse, request.rules, request.research);
          }}
        />
      )}
      {showLeapsScanModal && (
        <LeapsScanModal
          th={th}
          selectedTickerCount={opportunityUniverse.length}
          initial={{ deltaMin: leapsDeltaMin, deltaMax: leapsDeltaMax, dteMin: leapsDteMin, dteMax: leapsDteMax, oiMin: leapsOiMin, extrinsicPctMax: leapsExtrinsicPctMax }}
          onClose={() => setShowLeapsScanModal(false)}
          onRun={(request: LeapsScanRequest) => {
            setShowLeapsScanModal(false);
            void runLeapsScan(request);
          }}
        />
      )}
      {showRulesModal && <RulesModal stockRules={runtimeStockRules} etfRules={runtimeEtfRules} rankConfig={rankConfig} onClose={() => setShowRulesModal(false)} onRun={(sRules, eRules, sLabel, eLabel, rCfg) => { setShowRulesModal(false); setRuntimeStockRules(sRules); setRuntimeEtfRules(eRules); setStockPresetLabel(sLabel); setEtfPresetLabel(eLabel); setRankConfig(rCfg); if (rawScanCache.length > 0) { applyRules(sRules, eRules, sLabel, eLabel); } else if (screenMode === 'rank') { startRankedScan(sRules, eRules, sLabel, eLabel, scanWidth); } else { runScreen(sRules, eRules, sLabel, eLabel); } }} th={th} />}
    </div>
  );
}
