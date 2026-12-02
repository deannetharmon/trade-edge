// lib/rotation/rotationChoices.ts
//
// ROTATION-0010 -- the chance of each choice working out, with the stop floor IN FORCE for the choices that keep the leveraged fund.
// A daily-reset leveraged fund is simulated day by day from the 1x fund's volatility (so real decay is in it), with a fixed seed so the
// numbers do not change between draws of the page. When the leveraged fund closes at or under the floor, that choice sells it at that
// close (a gap past the floor is therefore counted at the worse price) and the money goes into the 1x fund for the rest of the period,
// which is what the rule does ("Exit TQQQ -> QQQ"), so it keeps moving with the 1x fund afterwards.
// Sell all is the 1x fund alone. Sell half is half in each. No drift: the 1x fund goes nowhere on average. Math, not a forecast.

export const CHOICE_PATHS = 20000;
const YEAR = 252;

export interface ChoiceInput {
  multiple: number;
  /** Annual volatility of the 1x fund, in %. */
  volPct: number;
  days: number;
  /** Ratio to aim for, against today's value: paid/value when down, 1 when ahead. */
  target: number;
  /** The leveraged fund's floor as a ratio of today's value. Null when there is no floor to wait for (none set, or already past). */
  floorRatio: number | null;
  paths?: number;
  seed?: number;
}

export interface ChoiceOdds {
  sellAll: number;
  sellHalf: number;
  hold: number;
  /** Share of paths on which the floor sold the leveraged fund. 0 when floorRatio is null. */
  holdStopped: number;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

export function simulateChoices(inp: ChoiceInput): ChoiceOdds | null {
  const { multiple, volPct, days, target, floorRatio } = inp;
  if (!(multiple > 1) || !(volPct > 0) || !(days >= 1) || !(target > 0)) return null;
  const n = inp.paths ?? CHOICE_PATHS;
  const rand = mulberry32(inp.seed ?? 20261202);
  const s = volPct / 100 / Math.sqrt(YEAR); const drift = -(s * s) / 2; // arithmetic drift 0: log mean is minus half the variance
  let allHit = 0; let halfHit = 0; let holdHit = 0; let stopped = 0;
  for (let p = 0; p < n; p += 1) {
    let x = 1; let lev = 1; let sold: number | null = null; let xAtSale = 1;
    for (let d = 0; d < days; d += 1) {
      const u1 = Math.max(rand(), 1e-12); const u2 = rand();
      const z = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
      const r = Math.exp(drift + s * z) - 1;
      x *= 1 + r;
      if (sold == null) {
        lev *= Math.max(0, 1 + multiple * r);
        if (floorRatio != null && lev <= floorRatio) { sold = lev; xAtSale = x; }
      }
    }
    const levEnd = sold != null ? sold * (x / xAtSale) : lev;
    if (sold != null) stopped += 1;
    if (x >= target) allHit += 1;
    if (0.5 * levEnd + 0.5 * x >= target) halfHit += 1;
    if (levEnd >= target) holdHit += 1;
  }
  return { sellAll: allHit / n, sellHalf: halfHit / n, hold: holdHit / n, holdStopped: stopped / n };
}
