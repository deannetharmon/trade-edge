// features/screener/components/DisqualifiedSection.tsx
//
// SCREENER-UX-0001 — "Disqualified candidates," item 6 in the required
// hierarchy: an audit trail, not a second Best-Opportunities list.
// Section-level collapse (default collapsed whenever qualified candidates
// exist, per the ticket) with a count in the heading; each candidate is
// itself collapsed by default, showing symbol/strategy/essential
// structure/primary reason/additional-failure count without expanding.
// Uses "Disqualified," never "Rejected" (no documented distinct product
// meaning for "rejected" in this codebase). Never uses a red badge alone —
// every collapsed card also carries the reason text.
//
// Corrective pass: every expand/collapse toggle here uses
// useDisclosureA11y, which adds a polite live-region announcement of the
// new state and returns focus to the trigger button on collapse (see that
// module's header for why).

import { useId, type ReactNode } from 'react';
import type { ScreenResult } from '@/lib/scans/types';
import { useDisclosureA11y } from '../lib/useDisclosureA11y';
import { CspFundamentalsRow } from './CspFundamentalsRow';
import { CommittedCallsLine } from './CommittedCallsLine';
import { CcOutsideView } from './CcOutsideView';
import { ccBriefPlain } from '@/lib/scans/ccBrief';
import { useCcVerdictFlag } from '@/features/screener/useCcVerdictFlag';
import { ExpirationDisclosure } from './ExpirationDisclosure';

export interface DisqualifiedSectionProps {
  results: ScreenResult[];
  /** Whether qualified candidates exist alongside these — when true, the
   * section itself starts collapsed, per the ticket. */
  hasQualifiedCandidates: boolean;
  borderClassName?: string;
  textFaintClassName?: string;
  textMutedClassName?: string;
  groupByExpiration?: boolean;
  /** Optional per-row action (e.g. the post-earnings re-screen button), rendered in the collapsed row. */
  renderRowAction?: (result: ScreenResult) => ReactNode;
  /** Optional per-row info (e.g. RSI), rendered before the reason. */
  renderRowMeta?: (result: ScreenResult) => ReactNode;
  /** CC-VISIBILITY-0001: the covered-call card for a CC row that has a grid; replaces the old outside-your-view block and popup button. */
  renderCcCard?: (result: ScreenResult) => ReactNode;
  /** CC-CHART-LINK-0001: the quick chart link shown under a covered-call row's symbol. */
  renderSymbolLink?: (result: ScreenResult) => ReactNode;
}

function essentialStructure(result: ScreenResult): string {
  const c = result.bestCandidate;
  if (!c) return '—';
  if (c.strategy === 'CSP' || c.strategy === 'CC') return `${c.shortStrike} strike`;
  if (c.strategy === 'IC' && c.shortCallStrike != null) {
    return `${c.shortStrike}/${c.longStrike} · ${c.shortCallStrike}/${c.longCallStrike}`;
  }
  return `${c.shortStrike}/${c.longStrike}`;
}

type BlockerSummary = { label: string; symbols: string[]; contractCount: number };

function blockerLabel(result: ScreenResult): string {
  const reason = result.failReasons[0] ?? 'Other qualification blocker';
  if (/earnings/i.test(reason)) return 'Event-risk exclusion';
  if (/IVR/i.test(reason)) return 'Volatility-risk exclusion';
  if (/liquidity|bid\/ask|wide market/i.test(reason)) return 'Poor-liquidity exclusion';
  if (/market-state|foundation/i.test(reason)) return 'Underlying eligibility blocker';
  if (/capital|cash|account/i.test(reason)) return 'Account eligibility blocker';
  return reason;
}

export function summarizeDisqualifiedCspResults(results: ScreenResult[]): BlockerSummary[] {
  const groups = new Map<string, { symbols: Set<string>; contractCount: number }>();
  results.forEach(result => {
    const label = blockerLabel(result);
    const group = groups.get(label) ?? { symbols: new Set<string>(), contractCount: 0 };
    group.symbols.add(result.symbol);
    group.contractCount += 1;
    groups.set(label, group);
  });
  return Array.from(groups.entries()).map(([label, group]) => ({
    label,
    symbols: Array.from(group.symbols).sort(),
    contractCount: group.contractCount,
  }));
}

function DisqualifiedCard({
  result,
  th,
  renderRowAction,
  renderRowMeta,
  renderCcCard,
  renderSymbolLink,
}: {
  result: ScreenResult;
  th: { border: string; textFaint: string; textMuted: string };
  renderRowAction?: (result: ScreenResult) => ReactNode;
  renderRowMeta?: (result: ScreenResult) => ReactNode;
  renderCcCard?: (result: ScreenResult) => ReactNode;
  renderSymbolLink?: (result: ScreenResult) => ReactNode;
}) {
  const panelId = useId();
  const candidateLabel = result.bestCandidate
    ? `${result.symbol} ${result.bestCandidate.expiration} ${result.bestCandidate.shortStrike} put`
    : result.symbol;
  const { open: expanded, toggle, buttonRef, liveMessage } = useDisclosureA11y(
    `${candidateLabel} checks expanded`,
    `${candidateLabel} checks collapsed`,
  );
  const [primaryReason, ...additional] = result.failReasons;
  const checkEntries = Object.entries(result.checks) as [string, ScreenResult['checks']['ivr']][];
  const failedChecks = checkEntries.filter(([, c]) => c.status === 'fail' || c.status === 'warn');
  // The row already shows its headline (the CC brief, else the first reason). The panel adds only what the row does not say.
  const [verdictOn] = useCcVerdictFlag();
  const plainBrief = result.ccBrief && verdictOn && result.strategy === 'CC' ? ccBriefPlain(result.ccBrief) : result.ccBrief;
  // CC-VISIBILITY-0001: with the card below, "No pick" reads as a contradiction. Say what happened and where the calls are.
  const cardBelow = result.strategy === 'CC' && !!result.ccGrid && !!renderCcCard;
  const shownBrief = cardBelow && plainBrief && plainBrief.startsWith('No pick')
    ? 'Your scan rules auto-picked no call (the price gap is wide). Every call is listed below, with a recommendation for your goal.'
    : plainBrief;
  const headline = shownBrief ?? primaryReason;
  const extraReasons = result.ccBrief ? [] : additional;
  const extraChecks = failedChecks.filter(([, check]) => check.reason !== headline && !result.failReasons.includes(check.reason));
  const hasMore = extraReasons.length > 0 || extraChecks.length > 0;

  return (
    <div className={`border ${th.border} rounded-lg overflow-hidden`}>
      <div className="flex items-center gap-3 px-3 py-2 text-[10px]">
        <span className="shrink-0 font-semibold w-14">
          {result.symbol}
          {result.strategy === 'CC' && renderSymbolLink ? <span className="block font-normal">{renderSymbolLink(result)}</span> : null}
        </span>
        <span className={`shrink-0 ${th.textFaint} w-10`}>{result.strategy}</span>
        <span className={`shrink-0 ${th.textFaint} w-28`}>{essentialStructure(result)}</span>
        {/* Never a bare color badge -- the reason text itself is always
            visible in the collapsed row, color is a secondary cue only. */}
        {renderRowMeta ? <span className="shrink-0">{renderRowMeta(result)}</span> : null}
        <span className={`flex-1 text-amber-400/90 truncate ${result.ccBrief ? 'text-xs' : ''}`} title={shownBrief ?? primaryReason}>
          {shownBrief ?? primaryReason ?? 'Did not qualify'}
        </span>
        {!result.ccBrief && additional.length > 0 && (
          <span className={`shrink-0 ${th.textFaint}`}>+{additional.length} more</span>
        )}
        {renderRowAction ? <span className="shrink-0">{renderRowAction(result)}</span> : null}
        {hasMore && (
          <button
            ref={buttonRef}
            type="button"
            aria-expanded={expanded}
            aria-controls={panelId}
            onClick={toggle}
            aria-label={`${expanded ? 'Hide' : 'Show'} checks for ${candidateLabel}`}
            className={`shrink-0 text-[9px] px-2 py-1 border ${th.border} rounded ${th.textMuted} hover:border-slate-400`}
          >
            {expanded ? 'Hide checks' : 'Show checks'}
          </button>
        )}
      </div>
      {result.strategy === 'CC' && result.ccCommitted && (
        <div className="px-3 pb-1"><CommittedCallsLine symbol={result.symbol} {...result.ccCommitted} className={th.textFaint} /></div>
      )}
      {result.strategy === 'CC' && result.ccGrid && renderCcCard ? <div className="px-3 pb-2">{renderCcCard(result)}</div>
        : result.strategy === 'CC' && (result.ccFloorInfo || result.ccBasis) && <CcOutsideView result={result} textFaint={th.textFaint} />}
      {result.bestCandidate && (
        <CspFundamentalsRow
          candidate={result.bestCandidate}
          price={result.price}
          textMutedClassName={th.textMuted}
          testId="csp-disqualified-fundamentals"
        />
      )}
      {expanded && hasMore && (
        <div id={panelId} className={`px-3 pb-3 space-y-1 border-t ${th.border} pt-2`}>
          {extraReasons.map((reason, i) => (
            <p key={i} className="text-[9px] text-amber-400/90">✕ {reason}</p>
          ))}
          {extraChecks.map(([name, check]) => (
            <p key={name} className={`text-[9px] ${th.textFaint}`}>
              <span className="uppercase tracking-wide">{name}</span>: {check.value} — {check.reason}
            </p>
          ))}
        </div>
      )}
      <span role="status" aria-live="polite" className="sr-only">{liveMessage}</span>
    </div>
  );
}

export function DisqualifiedSection({
  results,
  hasQualifiedCandidates,
  borderClassName = 'border-slate-700',
  textFaintClassName = 'text-slate-500',
  textMutedClassName = 'text-slate-300',
  groupByExpiration = false,
  renderRowAction,
  renderRowMeta,
  renderCcCard,
  renderSymbolLink,
}: DisqualifiedSectionProps) {
  const th = { border: borderClassName, textFaint: textFaintClassName, textMuted: textMutedClassName };
  const panelId = useId();
  const { open: sectionOpen, toggle: toggleSection, buttonRef, liveMessage } = useDisclosureA11y(
    'Disqualified section expanded',
    'Disqualified section collapsed',
    !hasQualifiedCandidates,
  );

  if (results.length === 0) return null;
  const isCspAudit = groupByExpiration && results.every(result => result.strategy === 'CSP');
  const tickerCount = new Set(results.map(result => result.symbol)).size;
  const blockerSummary = isCspAudit ? summarizeDisqualifiedCspResults(results) : [];

  return (
    <section aria-label="Disqualified candidates" data-testid="disqualified-section">
      <button
        ref={buttonRef}
        type="button"
        aria-expanded={sectionOpen}
        aria-controls={panelId}
        onClick={toggleSection}
        className={`w-full flex items-center justify-between text-[9px] tracking-widest uppercase font-bold ${th.textFaint} py-1`}
      >
        <span>{isCspAudit ? `Disqualified audit (${results.length} contracts)` : `Disqualified (${results.length})`}</span>
        <span aria-hidden="true">{sectionOpen ? '▾' : '▸'}</span>
      </button>
      <span role="status" aria-live="polite" className="sr-only">{liveMessage}</span>
      {sectionOpen && (
        <div id={panelId} className="space-y-2 mt-1">
          {isCspAudit && (
            <div className={`rounded-lg border ${th.border} p-3`} aria-label="CSP disqualification summary">
              <p className="text-[10px] font-bold text-amber-300">Why contracts did not qualify</p>
              <p className={`mt-0.5 text-[9px] ${th.textFaint}`}>{tickerCount} ticker{tickerCount === 1 ? '' : 's'} · {results.length} contracts excluded</p>
              <div className="mt-2 space-y-1.5">
                {blockerSummary.map(summary => (
                  <div key={summary.label} className="text-[9px]">
                    <span className="font-semibold text-amber-400">Eligibility blocker — {summary.label}:</span>{' '}
                    <span className={th.textMuted}>{summary.symbols.join(', ')}</span>{' '}
                    <span className={th.textFaint}>· {summary.contractCount} contract{summary.contractCount === 1 ? '' : 's'} affected</span>
                  </div>
                ))}
              </div>
              <p className={`mt-2 text-[9px] ${th.textFaint}`}>Expand an expiration and then a contract’s checks for the complete audit, including quality warnings that did not cause exclusion.</p>
            </div>
          )}
          {isCspAudit && <p className={`pt-1 text-[9px] font-bold uppercase tracking-widest ${th.textFaint}`}>Contract audit</p>}
          {groupByExpiration ? Array.from(results.reduce((groups, result) => {
            const expiration = result.bestCandidate?.expiration ?? 'Unknown expiration';
            const group = groups.get(expiration) ?? [];
            group.push(result); groups.set(expiration, group); return groups;
          }, new Map<string, ScreenResult[]>()).entries()).sort(([a], [b]) => a.localeCompare(b)).map(([expiration, group]) => (
            <ExpirationDisclosure key={expiration} expiration={expiration}
              dte={group[0]?.bestCandidate?.dte ?? null} candidateCount={group.length}
              kind="disqualified" defaultOpen={false} borderClassName={th.border}>
              {group.map(r => <DisqualifiedCard renderRowMeta={renderRowMeta} renderCcCard={renderCcCard} renderSymbolLink={renderSymbolLink} key={r.candidateId ?? `${r.symbol}-${r.strategy}`} result={r} th={th} renderRowAction={renderRowAction} />)}
            </ExpirationDisclosure>
          )) : results.map(r => (
            // CSP-WORKFLOW-0001 — candidateId (present for CSP results)
            // disambiguates multiple disqualified contracts on the same
            // symbol; other strategies fall back to symbol+strategy exactly
            // as before, since they still produce at most one disqualified
            // ScreenResult per symbol. Closes IMPORTANT-04.
            <DisqualifiedCard renderRowMeta={renderRowMeta} renderCcCard={renderCcCard} renderSymbolLink={renderSymbolLink} key={r.candidateId ?? `${r.symbol}-${r.strategy}`} result={r} th={th} renderRowAction={renderRowAction} />
          ))}
        </div>
      )}
    </section>
  );
}
