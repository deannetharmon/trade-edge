// lib/rotation/rotationVerdict.ts
//
// ROTATION-0004a -- the rotation verdict: Rotate now / Getting close / Hold / Wait, with the reasons.
// The sheet's rally and dip rules decide WHEN; these guardrails decide whether it is SAFE to act (Ian, Frank, Dec 2026):
//  - The rally and dip percentages widen and narrow with the 1x fund's volatility, within limits (a third either way for the rally,
//    -30% to +50% for the dip), so a quiet or a panicking market cannot stretch them into nothing.
//  - Re-leveraging needs the 1x fund above its 200-day average and a calm enough market, and is capped per cash-out cycle.
//    Anything that cannot be confirmed (not enough history, no volatility reading) is Wait, never a guess.
//  - Leaving the leveraged fund for the 1x fund is never held back by missing data.
//  - A stop leaves the leveraged fund when the 1x closes below its 200-day average, or the leveraged fund is the floor % under what you paid.
//  - RSI is shown as context. It never changes the verdict.
// These are practitioner rules with limited evidence behind them, not advice.

import { evaluateRotation, releversThisCycle, ROTATION_GUARDRAIL_DEFAULTS, type Rotation, type RotationAdvice, type RotationPrices } from './rotationEngine';
import { REFERENCE_BASE_VOL_PCT, type RotationContext } from './rotationSignals';

export type RotationVerdictKind = 'ROTATE_NOW' | 'GETTING_CLOSE' | 'HOLD' | 'WAIT';

export interface RotationVerdict {
  kind: RotationVerdictKind;
  headline: string;
  /** Up to three plain sentences. */
  reasons: string[];
  /** The numbers the verdict used (shown so you can see the rule was scaled). */
  effective: { rallyPct: number; dipPct: number };
  /** The trade the verdict describes: cash to take out and what to buy. Null for Hold and Wait. */
  advice: RotationAdvice;
  stop: boolean;
}

/** Above this annual volatility of the 1x fund, re-leveraging waits. */
export const HIGH_BASE_VOL_PCT = 60;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const r1 = (n: number) => Math.round(n * 10) / 10;
const money = (n: number) => `${n < 0 ? '-' : ''}$${Math.abs(Math.round(n)).toLocaleString('en-US')}`;

export function effectiveRules(rot: Rotation, ctx: RotationContext | null): { rallyPct: number; dipPct: number } {
  const scale = ctx?.baseVolPct ? ctx.baseVolPct / REFERENCE_BASE_VOL_PCT : 1;
  return {
    rallyPct: r1(clamp(rot.rallyPct * scale, rot.rallyPct * (2 / 3), rot.rallyPct * (4 / 3))),
    dipPct: r1(clamp(rot.dipPct * scale, rot.dipPct * 0.7, rot.dipPct * 1.5)),
  };
}

export function evaluateRotationVerdict(rot: Rotation, prices: RotationPrices, ctx: RotationContext | null): RotationVerdict {
  const effective = effectiveRules(rot, ctx);
  const eff: Rotation = { ...rot, ...effective };
  const adv = evaluateRotation(eff, prices);
  const scaled = effective.rallyPct !== rot.rallyPct || effective.dipPct !== rot.dipPct;
  const note = scaled ? [`Your ${rot.rallyPct}% rally and ${rot.dipPct}% dip rules are ${effective.rallyPct}% and ${effective.dipPct}% today because the 1x fund's volatility is ${ctx?.baseVolPct ? Math.round(ctx.baseVolPct) : '?'}%.`] : [];
  const trendStopOn = rot.trendStop ?? ROTATION_GUARDRAIL_DEFAULTS.trendStop;
  const floor = rot.stopFloorPct ?? ROTATION_GUARDRAIL_DEFAULTS.stopFloorPct;
  const maxRelevers = rot.maxRelevers ?? ROTATION_GUARDRAIL_DEFAULTS.maxRelevers;
  const done = (kind: RotationVerdictKind, headline: string, reasons: string[], advice: RotationAdvice = adv, stop = false): RotationVerdict =>
    ({ kind, headline, reasons: reasons.slice(0, 3), effective, advice, stop });

  if (adv.positionValue == null) return done('WAIT', adv.headline, adv.lines);

  if (rot.leg === 'leveraged') {
    const paid = rot.shares * rot.legEntryPrice;
    const stopReasons: string[] = [];
    if (trendStopOn && ctx?.baseAboveSma200 === false && ctx.baseSma200 != null) stopReasons.push(`${rot.base} closed at ${ctx.baseClose?.toFixed(2)}, below its 200-day average of ${ctx.baseSma200.toFixed(2)}. The trend stop says leave ${rot.leveraged}.`);
    if (adv.positionValue <= paid * (1 - floor / 100)) stopReasons.push(`${rot.leveraged} is ${money(adv.positionValue)}, ${Math.round((1 - adv.positionValue / paid) * 100)}% below the ${money(paid)} you paid. Your stop floor is ${floor}%.`);
    if (stopReasons.length > 0) {
      const cash = Math.max(0, Math.round((adv.positionValue - rot.baseAmount) * 100) / 100);
      const buyShares = prices.base && prices.base > 0 ? Math.floor((adv.positionValue - cash) / prices.base) : 0;
      const stopAdvice: RotationAdvice = { ...adv, action: 'ROTATE_TO_BASE', cashOut: cash, buy: buyShares ? { symbol: rot.base, shares: buyShares } : null, headline: `Exit ${rot.leveraged} → ${rot.base}: stop` };
      return done('ROTATE_NOW', stopAdvice.headline, [...stopReasons, `Sell all of ${rot.leveraged} and buy ${rot.base}${cash > 0 ? `, keeping ${money(cash)} as cash` : ''}.`], stopAdvice, true);
    }
    if (adv.action === 'ROTATE_TO_BASE') return done('ROTATE_NOW', adv.headline, [...adv.lines, ...note]);
    const target = Math.max(rot.baseAmount, paid * (1 + effective.rallyPct / 100));
    return done(adv.positionValue >= target * 0.85 ? 'GETTING_CLOSE' : 'HOLD', adv.headline, [...adv.lines, ...note]);
  }

  // 1x leg
  if (adv.action === 'ROTATE_TO_LEVERAGED') {
    const blockers: string[] = [];
    if (!ctx || ctx.baseSma200 == null || ctx.baseVolPct == null) blockers.push(`The dip rule is met, but ${rot.base}'s trend and volatility cannot be confirmed (not enough price history). It is not re-leveraging without them.`);
    else {
      if (ctx.baseAboveSma200 === false) blockers.push(`${rot.base} closed at ${ctx.baseClose?.toFixed(2)}, below its 200-day average of ${ctx.baseSma200.toFixed(2)}. Re-leveraging into a downtrend is the biggest risk in this method, so it waits for a close back above. This also skips some bargains.`);
      if (ctx.baseVolPct > HIGH_BASE_VOL_PCT) blockers.push(`${rot.base}'s volatility is ${Math.round(ctx.baseVolPct)}% a year (the limit is ${HIGH_BASE_VOL_PCT}%). A leveraged fund loses much more to decay when it is this high.`);
    }
    const count = releversThisCycle(rot);
    if (count >= maxRelevers) blockers.push(`You have re-leveraged ${count} time${count === 1 ? '' : 's'} since the last cash-out. The limit is ${maxRelevers}.`);
    if (blockers.length > 0) return done('WAIT', `Wait: do not re-leverage into ${rot.leveraged} yet`, [...blockers, `The dip rule itself is met: ${adv.lines[0]}`], { ...adv, action: 'HOLD', buy: null });
    return done('ROTATE_NOW', adv.headline, [...adv.lines, ...note]);
  }
  const trigger = rot.legEntryPrice * (1 - effective.dipPct / 100);
  const held = prices.base ?? 0;
  return done(held > 0 && held <= trigger * 1.025 ? 'GETTING_CLOSE' : 'HOLD', adv.headline, [...adv.lines, ...note]);
}
