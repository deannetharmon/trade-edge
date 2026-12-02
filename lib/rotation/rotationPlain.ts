// lib/rotation/rotationPlain.ts
//
// ROTATION-0016 -- say it plainly. The "What this means" box on every card is built here from the same numbers the tables use, so the words
// cannot disagree with the tables. It never changes a verdict. Math and history, not a forecast.

import type { RotationVerdict } from './rotationVerdict';

export interface PlainInput {
  base: string;
  leveraged: string;
  multiple: number;
  /** Your loss limit, as % under what you paid. */
  stopFloorPct: number;
  stopKind: RotationVerdict['stopKind'];
  down: boolean;
  lossPct: number;
  paid: number;
  /** True when the position is still above the floor (the floor can still sell you); false when it is already past it. */
  floorIn: boolean;
  /** The leveraged price where the floor sells, and how far under today's price that is (%). */
  floorPrice: number;
  floorDistancePct: number;
  /** How far the 1x fund must rise to get you back to what you paid: holding the leveraged fund vs selling to the 1x fund. */
  needBasePctHold: number;
  needBasePctRotate: number;
  hasHalf: boolean;
  /** Shares tied up by short calls (they cannot be sold). 0 or missing when none. */
  pausedShares?: number;
  /** The six-month chances shown in the table. Null while loading or when there is no history. */
  odds: { sellAll: number; hold: number; holdStopped: number } | null;
  /** Chance of losing another 25% or more, six months out, with no floor. Null while loading. */
  risk: { holdDown25: number; rotateDown25: number } | null;
  /** Past times this stop fired on the 1x fund, and how many of them had the 1x fund higher six months later. Null when there is none. */
  history: { n: number; higher: number } | null;
}

const money = (n: number) => `$${Math.round(n).toLocaleString('en-US')}`;
const r1 = (n: number) => Math.round(n * 10) / 10;
const pct = (p: number) => (p < 0.005 ? 'under 1%' : `${Math.round(p * 100)}%`);

/** ROTATION-0019: what shows on the card (lead) and what waits under "More" (more). The lead is the decision; the rest is the working. */
export function plainSections(i: PlainInput): { lead: string[]; more: string[] } {
  const lead: string[] = []; const more: string[] = [];
  if ((i.pausedShares ?? 0) > 0) lead.push(`Paused: ${i.pausedShares!.toLocaleString('en-US')} of these shares are covered by short calls, so nothing can be sold until the calls are closed or rolled. What follows is what your rules say once they are.`);
  const trend = `${i.base} has been under its 200-day average (its long-term trend line) for several days in a row`;
  const limit = `${i.leveraged} is more than ${i.stopFloorPct}% under what you paid, which is your loss limit`;
  if (i.stopKind === 'both') lead.push(`Both of your sell rules fired. ${trend[0].toUpperCase()}${trend.slice(1)}, and ${limit}.`);
  else if (i.stopKind === 'trend') lead.push(`${trend[0].toUpperCase()}${trend.slice(1)}. Your trend rule says leave ${i.leveraged}, because a ${i.multiple}× fund does worst in a downtrend.`);
  else if (i.stopKind === 'floor') lead.push(`${limit[0].toUpperCase()}${limit.slice(1)}, so your rules say sell.`);
  else lead.push(`Neither of your sell rules has fired, so your rules do not say sell. The choices below show what each would mean for you.`);

  if (i.odds) {
    const o = i.odds;
    const head = `Next 6 months, if ${i.base} goes nowhere on average.`;
    if (i.down && i.floorIn) lead.push(`${head} Hold ${i.leveraged}: about ${pct(o.hold)} to get back to ${money(i.paid)} (your floor sells you out in about ${pct(o.holdStopped)} of cases). Sell to ${i.base}: about ${pct(o.sellAll)} to get back.`);
    else if (i.down) lead.push(`${head} Hold ${i.leveraged}: about ${pct(o.hold)} to get back to ${money(i.paid)}${i.risk ? `, about ${pct(i.risk.holdDown25)} to lose another 25% or more` : ''}. Sell to ${i.base}: about ${pct(o.sellAll)} to get back${i.risk ? `, about ${pct(i.risk.rotateDown25)} to lose another 25% or more` : ''}.`);
    else lead.push(`${head} Hold ${i.leveraged}: about ${pct(o.hold)} to finish above today's value. Sell to ${i.base}: about ${pct(o.sellAll)}.`);
  }
  if (i.history && i.history.n > 0) lead.push(`In ${i.history.n} past stop${i.history.n === 1 ? '' : 's'} on ${i.base}, it was higher 6 months later in ${i.history.higher}. ${i.history.n < 10 ? 'That is a small sample' : 'Past stops often overlap in time'}, so treat it as a hint, not a rule.`);
  lead.push(`This is math and history, not a forecast. No one knows where ${i.base} goes next.`);

  if ((i.stopKind === 'floor' || i.stopKind === 'both') && !i.floorIn && i.down) more.push(`Your loss limit is measured from what you paid, so a position that was already down when you started tracking it triggers right away. On its own, that does not mean something just broke${i.stopKind === 'both' ? '; the trend rule is the live signal' : ''}.`);
  if (i.floorIn && i.floorDistancePct > 0) more.push(`Your loss limit is $${i.floorPrice.toFixed(2)} for ${i.leveraged}, ${i.floorDistancePct}% under today's price. If it keeps falling to there, the floor sells it too.`);
  if (i.down && i.needBasePctHold > 0) more.push(`To get back to your ${money(i.paid)}, ${i.base} has to rise about ${r1(i.needBasePctHold)}% if you hold ${i.leveraged}, but about ${r1(i.needBasePctRotate)}% if you sell to ${i.base}. Selling makes the recovery roughly ${i.multiple}× slower.`);
  if (i.hasHalf) more.push(`Selling half is the in-between: less risk than holding, and some chance to recover kept.`);
  return { lead, more };
}

/** Every line, lead first. */
export function plainSummary(i: PlainInput): string[] {
  const s = plainSections(i);
  return [...s.lead, ...s.more];
}

export interface GlossaryEntry { term: string; meaning: string }

/** The words the page uses, in one place, in plain language. */
export const GLOSSARY: GlossaryEntry[] = [
  { term: '200-day average', meaning: 'The average closing price over the last 200 trading days. Traders use it as the line between an uptrend (price above it) and a downtrend (price below it).' },
  { term: 'Trend stop', meaning: 'A rule that says leave the leveraged fund once the 1x fund has closed under its 200-day average, by at least your buffer, for your number of closes in a row. It exists because leveraged funds do worst in downtrends.' },
  { term: 'Floor (loss limit)', meaning: 'The price where the leveraged fund is down your floor % (35% unless you changed it) from what you paid. Under it, your rules say sell.' },
  { term: 'Decay', meaning: 'A 2× or 3× fund resets every day. In choppy markets that costs it value even if the stock ends where it started. The higher the volatility, the bigger the cost.' },
  { term: 'Volatility', meaning: 'How much the price swings, as a yearly percentage. Higher means bigger swings both ways.' },
  { term: 'Back to cost', meaning: 'The chance, from a day-by-day simulation, that this choice is worth what you paid within 6 months, assuming the stock goes nowhere on average.' },
  { term: 'Typical vs average', meaning: 'Typical is the middle result. Average is pulled up by a few big wins. For a leveraged fund the typical result sits below the average because of decay.' },
  { term: 'Worst drop', meaning: 'The biggest fall from a high point to a later low during the test.' },
];
