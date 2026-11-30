# CC-FLOOR-0001 -- Replace the hard "never below cost" floor with a called-away ceiling (draft v1, 2026-11-30)

Status (2026-11-30): approved at defaults (ceiling 0.25 by delta, flat, no depth scaling; Dean "go"). Slice A (engine) built; B (screen copy, after Diane's mock) and C (settings control) open. Until C ships every screen uses the 0.25 default.
Was: DRAFT v1 for review. Not built. Reverses CC-PMCC-GUIDANCE-0001 R1 ("no strike below cost; no opt-in, no switch"), which Dean approved 2026-11-16.
Reason (Dean, 2026-11-30): on shares under water every call below cost loses money if called, so the floor removes the whole strategy for exactly the stocks that need income. GGLL: 100 shares, basis $28.00, stock about $13.29, Dec 11, RSI 36 -> zero picks, "Below your cost" on every row.

## Team positions (2026-11-30)
- Ian: the floor answers the wrong question. Risk is the chance of being called, not strike vs cost. Below-cost calls are allowed only inside a called-away ceiling (default 25%, by delta). Consequence shown on every below-cost row. The real cost is the recovery given up above the strike.
- Alan: cost basis is sunk; the decision is "would I sell the shares at this strike today". A call's premium is about the value of the upside it caps, so there is no free edge; friction (selling at the bid) is real. "Called away ~%" is delta, which runs 8-11 points above the model chance of finishing above the strike (GGLL: 29% shown, about 21%). Label both as model estimates. Chance of getting back to $28: about 0.2% in 11 days, 3% in 30, 9% in 90, 11% in 180 (lognormal, implied vol about 155% back-solved from the chain, stock inferred from the screenshot; estimates). Show a second anchor, "vs today's price", beside "vs your cost". Income on a wide quote is the bid, never the mid.
- Quinn: agree with conditions. The ceiling is Dean's preference (avoid realizing losses), not risk math: make it a setting, default 25%. One function decides pick eligibility for every screen. Lot-aware loss (`ccLotLoss.ts`: oldest lot, highest lot) drives the consequence line, never the average basis. Rewrite the tests that encode R1 on purpose. Do not quote the GGLL result until it runs through the real code (done below).
- Paul / Diane: pending (scope; mock of the consequence line and the "nothing qualifies" reason before slice B).

## GGLL golden fixture (run through the real `buildCcAllRows` on 2026-11-30)
Basis $28.00, stock $13.29, Dec 11 (11 DTE), minimum pay chip Any ($10 floor), rows from Dean's screenshots (strike, bid/ask, delta = shown "called away", OI).
- Today on main: 0 picks; every row carries `below_cost`.
- New rule, ceiling 0.25: **0 picks**. Every strike at or under 25% called (16.50 and up) is `wide` (gap over max($0.01, 10% of mid)) or `pays_under`. The only rows that pass the gap and pay rules are 13.50 (53% called), 14.50 (43%) and 15 (38%), all above the ceiling.
- Ceiling 0.40: exactly one pick, $15 (38% called, collect $83 mid / $79 bid; if called -$1,300 + premium vs cost, +$171 vs today's price).
- Therefore the screen must say why: "Nothing qualifies: calls under 25% likely to be called have wide price gaps; the $15 call is 38% likely to be called." Not "Below your cost".

## Rule
A call is a pick only if ALL hold:
1. Strike at or above the stock price (no in-the-money calls; unchanged).
2. Delta is present. Missing delta -> not a pick (fail closed).
3. If the strike is below cost (any lot price above the strike, per `ccLotLoss`): delta <= ceiling (setting `ccBelowCostMaxDelta`, default 0.25). At or above cost: the goal bands as today.
4. Price-gap rule, minimum pay ($10 floor), earnings, open-interest preference, RSI Wait: unchanged.
5. Cost basis unknown: still no candidates (fail closed). Without a basis there is no loss figure to show.
Order dialog unchanged: `belowCostBasisAcknowledged` stays a hard requirement (test kept).

## Slices (one push each; full suite, shared logic)
A. Engine, no UI. New pure `lib/scans/ccPickRule.ts` (single eligibility function: reasons, `belowCost` tag, ceiling). Replace the floor in `covered-call-finder.ts` (single pick ~351, grid ~404-420, eligible set ~467-492, second selection ~606), `ccAllCalls.ts` (`below_cost` becomes a TAG; new blocking reason `too_likely_called`; `isPick` accordingly), `ccRecovery.ts` (its candidate filter must ignore both `below_cost` and `too_likely_called`; Recovery keeps its own delta 0.15-0.25 band independent of the ceiling), `ccView.ts`, `ccGridTypes.ts` (`left.belowCost` now counts below-cost calls cut by the ceiling; rename and test), `ccRegistry.ts` hint copy. `ccStrikeFloor.ts` keeps the fail-closed basis check but no longer sets the minimum strike above the stock price. `ccGuidance.ts` "Small & safe" drops its at-or-above-cost condition (its POP >= 90% already sits far inside the ceiling).
B. Screen copy (after Diane's mock): consequence line on every below-cost row, amber, from `ccLotLoss` ("If called: -$X vs your cost (~Y% chance)  |  +$Z vs today"); "Nothing qualifies" reason line with the nearest candidates; remove the stale "Show below cost basis" switch text in `ccBlocked.ts` and `CcViewControls.tsx` (the switch no longer exists on main); update the grid footer ("No call below your cost").
C. Settings control for the ceiling, next to the CC RSI cutoff (Dane to locate that surface).

## Fixtures (Alan / Quinn, must pass before merge)
1. GGLL as above (ceiling 0.25 -> 0 picks with the named reasons; 0.40 -> $15 only).
2. Delta exactly at the ceiling is a pick; just over is not.
3. Missing delta -> not a pick, reason shown. Missing basis -> no candidates (unchanged).
4. Multiple lots: highest lot decides "below cost"; consequence uses the oldest lot.
5. Wide quote: income shown on the bid; gap rule still blocks.
6. At-or-above-cost call: unchanged behavior and goal bands.
7. Recovery panel candidates unchanged for a ceiling of 0.20, 0.25 and 0.40.
8. Order path: below-cost order without the acknowledgment is refused.
9. Every screen (scan card, grid, Show all, Trade Lookup, order dialog) agrees on the same call (one function, parity test).
10. The 21 existing test files that encode R1 are rewritten deliberately, each with the reason, not loosened to pass.

## Out of scope / open
- LEAP short calls: different floor (PMCC-HELD-BREAKEVEN-0001); handled in LEAP-CC-GOALS-0001.
- Income Engine and the Advisor AI (CC-WHEEL S6, not started) must adopt `ccPickRule` when built, or the screens will disagree.
- No wash-sale or tax wording in product copy (untestable; we are not tax advisors).
- Open for review: ceiling number (25% by delta, about 17% by model) and whether it should scale with depth below cost.
