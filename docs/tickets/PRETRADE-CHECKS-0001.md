# PRETRADE-CHECKS-0001 -- Sell Short Call dialogs: live checks, reasons, Retry (2026-11-30)

Status: built, on branch `pretrade-checks-0001`. Reporter: Dean (UBER held LEAP, market open, "data unavailable or stale", no way forward).

## Defects (verified in code on main 36a3344)
1. Quote age graded from the SCAN's quote with a 15 s limit and never refreshed: once the scan is older than 15 s the gate cannot clear.
2. Halt status was only set (to false) if the event-calendar call succeeded; otherwise "unavailable".
3. Event data came only from FMP legacy v3 calendar endpoints. On any failure the dialog caught the error, showed nothing, kept the defaults. No reason, no retry (the 2026-11-17 Retry note lives only on branch trade-visible-0001).
4. After a dry-run or load error the dialog stayed in phase `error` with every button disabled (held dialog).
5. New-entry PMCC ticket had defects 1-3 (silent grey VALIDATE button).

## Change
- `lib/scans/preTradeChecks.ts` (pure): re-reads the exact option quotes and their `is-trading-halted` flag; earnings / ex-dividend from FMP, falling back to Tastytrade market-metrics; per-check reasons; fail closed.
- `lib/scans/preTradeChecksBrowser.ts`: the real browser reads. `getExecutableOptionQuotes` now returns `tradingHalted`; `getMarketMetrics` returns `dividendExDate`.
- Both dialogs: PRE-TRADE CHECKS panel (quote, trading status, events, OCC) with RETRY CHECKS; the checks run on open, on Retry, and again right before a dry run or submit; TRY AGAIN in the held dialog's error state.

## Rulings (Ian, inline)
- Quote age limit for these dialogs: 60 s per leg (OPTMAP-0001 gate v2; the 2026-11-17 spike saw near-the-money UBER legs at 29 s in a live market). Policy version string unchanged.
- Fallback event source cannot see splits / symbol changes: shown as a caution, never as a pass.
- Past dates and the provider's 1970 "none" placeholder are ignored.
- Still hard blocks: missing/crossed/zero-bid short quote, halted or unreported trading status, no event source, earnings on or before short expiry, OCC acknowledgment missing.

## Not changed
- New-entry ticket's `verifyExecutionQuotes` (15 s, must match the review snapshot) is untouched.
- Server routes re-verify the order; unchanged.
- FMP endpoint replacement: FMP stays first; remove or replace later if it stays dead.

## Tests
`lib/scans/__tests__/preTradeChecks.test.ts` (16). Dialog wiring is not covered by a render test (page.tsx dialogs are not exported); Dean's live check is the proof.
