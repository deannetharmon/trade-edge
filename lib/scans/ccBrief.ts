// lib/scans/ccBrief.ts
//
// CC-SIMPLIFY-0001G -- the one-line reason a covered-call ticker did not qualify. Pure. The long diagnostic sentence stays
// in the scan's failReasons; this is what the results screen shows.

export interface CcBriefInput {
  capacityBlocked: boolean;
  oversubscribed: boolean;
  floorMissing: boolean;
  deltaMin: number;
  deltaMax: number;
  nearest: { strike: number; delta: number } | null;
  /** Calls whose POP is inside the range but whose price gap is too big (counted from the strike grid). */
  widePopInRange?: number;
  /** Of those wide calls, the one closest to passing: its strike, its gap and the most gap that would pass, in cents. */
  wideNearest?: { strike: number; gapCents: number; limitCents: number } | null;
  floor: number | null;
  price: number | null;
}

const d2 = (n: number) => n.toFixed(2);
const usd = (n: number) => `$${Number.isInteger(n) ? n : n.toFixed(2)}`;

export interface CcFloorExplanationInput {
  floor: number | null;
  price: number | null;
}

/**
 * CC-VISIBILITY-0001: when the cost-basis floor sits above the stock price, say so in plain words with the numbers, so an
 * empty scan is not mistaken for a delta or DTE problem. Null when the floor is not what is blocking (no floor, or floor
 * at or below the price). Display only.
 */
export function ccFloorExplanation(i: CcFloorExplanationInput): string | null {
  if (i.floor === null || i.price === null || !(i.price > 0) || !(i.floor > i.price)) return null;
  const pct = Math.round((i.floor / i.price - 1) * 100);
  return `Your floor is your cost basis, ${usd(i.floor)}, ${pct}% above the price, ${usd(i.price)}. No call is offered below it.`;
}

/** Not used for the earnings advisory: it carries the report date, so it keeps its own sentence. */
export function ccBriefReason(i: CcBriefInput): string {
  if (i.capacityBlocked) return i.oversubscribed ? 'Short calls already cover your shares' : 'Shares already covered';
  if (i.floorMissing) return 'Cost basis unknown';
  // CC-PMCC-GUIDANCE-0001: POP, not delta. POP = (1 - delta) x 100.
  const pop = (d: number) => Math.round((1 - d) * 100);
  const range = `${pop(i.deltaMax)}–${pop(i.deltaMin)}%`;
  // The real blocker: calls exist in the range, but none can be filled near the middle price.
  if ((i.widePopInRange ?? 0) > 0) {
    const n = i.widePopInRange as number;
    // Say what the gap is against what would pass, so "too big" has a size.
    const near = i.wideNearest ? ` Closest: ${usd(i.wideNearest.strike)} call, gap ${i.wideNearest.gapCents}¢, most allowed ${i.wideNearest.limitCents}¢.` : '';
    return `${n} call${n === 1 ? ' has' : 's have'} POP ${range}, but the price gap is too big on ${n === 1 ? 'it' : 'every one'}.${near}`;
  }
  const parts = [`No call with POP ${range}`];
  if (i.nearest) parts.push(`nearest POP ${pop(i.nearest.delta)}% at ${usd(i.nearest.strike)}`);
  // The floor is not repeated here: the cost line and the timing line under the row already say it.
  return parts.join(' · ');
}

/**
 * CC-SCANCARD-0001 (new view): the wide-spread brief in plainer words.
 * "9 calls have POP 65-80%, but the price gap is too big on every one. Closest: $26 call, gap 30¢, most allowed 8¢."
 * becomes "No pick: spreads too wide on all 9 calls with POP 65-80%. Closest: $26 call, gap 30¢ (8¢ allowed)."
 * Any other brief is returned unchanged.
 */
export function ccBriefPlain(brief: string): string {
  const m = /^(\d+) calls? (?:has|have) POP ([^,]+), but the price gap is too big on (?:it|every one)\.(?: Closest: (\$[\d.,]+) call, gap (\d+)¢, most allowed (\d+)¢\.)?$/.exec(brief);
  if (!m) return brief;
  const n = Number(m[1]);
  const lead = n === 1 ? `No pick: the spread is too wide on the 1 call with POP ${m[2]}.` : `No pick: spreads too wide on all ${n} calls with POP ${m[2]}.`;
  return m[3] ? `${lead} Closest: ${m[3]} call, gap ${m[4]}¢ (${m[5]}¢ allowed).` : lead;
}
