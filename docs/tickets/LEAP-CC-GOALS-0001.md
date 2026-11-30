# LEAP-CC-GOALS-0001 -- Keep more upside / Balanced / More income for LEAP short calls (draft, 2026-11-30)

Status: DRAFT v1 for team review. Not built. Requested by Dean after comparing another tool's covered-call goal selector (UBER).

## Finding
The three goals already exist for share-based covered calls (`CC_GOALS` in `lib/scans/ccGridView.ts`, UI in `features/screener/components/CcStrikeGrid.tsx`, mounted on Find Covered Calls cards). The held-LEAP short-call screen (`HeldPmccOrderModal` and its result card) has no goals, no POP and no "if called" numbers. Dean holds LEAPs (UBER, NFLX), not shares.

## Proposal
- Same selector, same labels, same POP / price-gap / fill-label helpers (`lib/scans/ccGuidance.ts`) on the held-LEAP short-call list.
- Underwater LEAP (current value below cost): bands follow PMCC-COMPARE-0001 amendment 3 (Delta .15-.20); More income (.30-.40) disabled with the reason ("a closer call caps the rally this LEAP needs"). At or above cost: Delta .30-.40 is available.
- Replace the other tool's income/upside pie with two lines: "Collect $X (kept in every outcome)" and "If called: +$Y more, chance Z%". No pie: it mixes certain income with contingent appreciation.
- No headline "total trade profit"; no default pick by biggest total (the farthest strike always wins).
- "If called" for a LEAP-backed call is measured against the LEAP's cost and model value (PMCC-COMPARE-0001 S1 scenario table), not share basis. Alan to validate; labeled a model estimate.

## Gates
Ian: band rules and the underwater rule. Alan: if-called math. Diane: mock before UI. Paul: scope. Quinn: fixtures. Dane builds after all four.

## Out of scope
Chart strike overlay, EMA clouds (EMA-CLOUDS-0001), share-based CC changes.
