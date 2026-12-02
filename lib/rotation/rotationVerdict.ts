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
import { buildHoldVsRotate, type HoldVsRotate } from './rotationScenarios';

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
  /** ROTATION-0004c: dollars a stop would lock in as a loss (0 when ahead or not a stop). */
  realizedLoss: number;
  /** A stop on a position down this much or more needs an explicit OK before it is recorded. */
  lossLock: boolean;
  /** The base amount actually kept in: never more than what you hold. */
  effectiveBase: number;
  /** Hold vs rotate numbers, shown when the position is a stop or under what you paid. */
  scenario: HoldVsRotate | null;
  /** ROTATION-0016: which sell rule fired: the 1x fund's trend, the loss limit (hard floor), or both. Null when no stop fired. */
  stopKind?: 'trend' | 'floor' | 'both' | null;
}

export const LOSS_LOCK_PCT = 25;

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
  const minLev = rot.minLeveragedShares ?? ROTATION_GUARDRAIL_DEFAULTS.minLeveragedShares;
  /** ROTATION-0015: a heads-up, never a block, when a re-lever would buy fewer leveraged shares than the covered-call minimum. Null when it is fine or switched off. */
  const tooFew = (buyShares: number): string | null => (minLev > 0 && prices.leveraged && prices.leveraged > 0 && buyShares > 0 && buyShares < minLev
    ? `Heads up: this buys only ${buyShares.toLocaleString('en-US')} ${rot.leveraged} share${buyShares === 1 ? '' : 's'}. You cannot write covered calls on it until you hold ${minLev.toLocaleString('en-US')} (about ${money(minLev * prices.leveraged)}).`
    : null);
  const value = adv.positionValue ?? 0;
  const paidNow = rot.shares * (rot.leg === 'leveraged' ? rot.legEntryPrice : 0);
  const done = (kind: RotationVerdictKind, headline: string, reasons: string[], advice: RotationAdvice = adv, stop = false, stopKind: RotationVerdict['stopKind'] = null): RotationVerdict => {
    const underwater = rot.leg === 'leveraged' && value > 0 && value < paidNow;
    const scenario = rot.leg === 'leveraged' && (stop || underwater) ? buildHoldVsRotate(rot, prices) : null;
    const realizedLoss = stop && underwater ? Math.round((paidNow - value) * 100) / 100 : 0;
    return {
      kind, headline, reasons: reasons.slice(0, 3), effective, advice, stop, realizedLoss,
      lossLock: stop && underwater && (1 - value / paidNow) * 100 >= LOSS_LOCK_PCT,
      effectiveBase: value > 0 ? Math.min(rot.baseAmount, value) : rot.baseAmount,
      scenario, stopKind: stop ? stopKind : null,
    };
  };

  if (adv.positionValue == null) return done('WAIT', adv.headline, adv.lines);

  if (rot.leg === 'leveraged') {
    const paid = rot.shares * rot.legEntryPrice;
    const bufferPct = rot.stopBufferPct ?? ROTATION_GUARDRAIL_DEFAULTS.stopBufferPct;
    const confirmN = rot.confirmCloses ?? ROTATION_GUARDRAIL_DEFAULTS.confirmCloses;
    const streak = ctx?.baseBelowSmaStreak;
    let trendHit = false;
    let trendReason = '';
    let trendPending = '';
    if (trendStopOn && ctx?.baseAboveSma200 === false && ctx.baseSma200 != null) {
      const gap = ctx.baseClose != null ? Math.round((1 - ctx.baseClose / ctx.baseSma200) * 1000) / 10 : null;
      const levels = `${ctx.baseClose?.toFixed(2)} against its 200-day average of ${ctx.baseSma200.toFixed(2)}`;
      if (streak == null) { trendHit = true; trendReason = `${rot.base} closed at ${ctx.baseClose?.toFixed(2)}, below its 200-day average of ${ctx.baseSma200.toFixed(2)}. The trend stop says leave ${rot.leveraged}.`; }
      else if (streak >= confirmN) { trendHit = true; trendReason = `Trend stop: ${rot.base} has closed ${streak >= 5 ? '5 or more' : streak} days in a row at least ${bufferPct}% under its 200-day average (${levels}). The rule says leave ${rot.leveraged}.`; }
      else trendPending = `${rot.base} is ${gap}% under its 200-day average (${levels}), but the stop waits for ${confirmN} closes in a row at least ${bufferPct}% under it. That is ${streak} so far, so one dip below the line is not yet a stop.`;
    }
    const floorHit = adv.positionValue <= paid * (1 - floor / 100);
    if (trendHit || floorHit) {
      const why = [trendHit ? trendReason : '', floorHit ? `Hard floor: ${rot.leveraged} is ${money(adv.positionValue)}, ${Math.round((1 - adv.positionValue / paid) * 100)}% below the ${money(paid)} you paid. Your stop floor is ${floor}%.` : ''].filter(Boolean).join(' ');
      const cash = Math.max(0, Math.round((adv.positionValue - rot.baseAmount) * 100) / 100);
      const buyShares = prices.base && prices.base > 0 ? Math.floor((adv.positionValue - cash) / prices.base) : 0;
      const stopKind: NonNullable<RotationVerdict['stopKind']> = trendHit && floorHit ? 'both' : trendHit ? 'trend' : 'floor';
      // ROTATION-0016: plain words. The old label ("trend stop and floor") explained nothing.
      const label = stopKind === 'both' ? `${rot.base}'s trend broke and ${rot.leveraged} is past your loss limit` : stopKind === 'trend' ? `${rot.base}'s trend broke` : `${rot.leveraged} is past your loss limit`;
      const stopAdvice: RotationAdvice = { ...adv, action: 'ROTATE_TO_BASE', cashOut: cash, buy: buyShares ? { symbol: rot.base, shares: buyShares } : null, headline: `Sell ${rot.leveraged}, buy ${rot.base}: ${label}` };
      const loss = paid - adv.positionValue;
      const lossLine = loss > 0 ? `This sells at a loss of ${money(loss)} (${Math.round((loss / paid) * 100)}% under what you paid). If ${rot.leveraged} recovers, you would not be in it. The choices above show what each one costs you.` : '';
      const trade = `Sell ${rot.shares.toLocaleString('en-US')} ${rot.leveraged} (about ${money(adv.positionValue)}) and buy about ${buyShares.toLocaleString('en-US')} ${rot.base}${cash > 0 ? `, keeping ${money(cash)} as cash` : ''}.`;
      return done('ROTATE_NOW', stopAdvice.headline, [why, lossLine, trade].filter(Boolean), stopAdvice, true, stopKind);
    }
    const pendingNote = trendPending ? [trendPending] : [];
    if (adv.action === 'ROTATE_TO_BASE') return done('ROTATE_NOW', adv.headline, [...adv.lines, ...note]);
    const target = Math.max(rot.baseAmount, paid * (1 + effective.rallyPct / 100));
    const close = adv.positionValue >= target * 0.85 || trendPending !== '';
    return done(close ? 'GETTING_CLOSE' : 'HOLD', adv.headline, [...pendingNote, ...adv.lines, ...note]);
  }

  // 1x leg
  // ROTATION-0008: the way back in. After the 1x has broken its trend (a stop, or a later break after a rally cash-out), return to the leveraged
  // fund once the 1x closes back above its 200-day average, with the same buffer and closes in a row the stop uses. This one is not capped by
  // the re-lever limit (that limit guards buying dips); the volatility limit still applies. Without it the rule never comes back after a stop.
  const reentryOn = rot.trendReentry ?? ROTATION_GUARDRAIL_DEFAULTS.trendReentry;
  const needUp = rot.confirmCloses ?? ROTATION_GUARDRAIL_DEFAULTS.confirmCloses;
  if (reentryOn && ctx?.baseBrokeTrendSinceExit === true && (ctx.baseAboveSmaStreak ?? 0) >= needUp && prices.leveraged && prices.leveraged > 0) {
    if (ctx.baseVolPct != null && ctx.baseVolPct > HIGH_BASE_VOL_PCT) {
      return done('WAIT', `Wait: do not return to ${rot.leveraged} yet`, [`${rot.base} is back above its 200-day average, but its volatility is ${Math.round(ctx.baseVolPct)}% a year (the limit is ${HIGH_BASE_VOL_PCT}%). A leveraged fund loses much more to decay when it is this high.`], { ...adv, action: 'HOLD', buy: null });
    }
    const buyShares = Math.floor(value / prices.leveraged);
    const few = tooFew(buyShares);
    const advice: RotationAdvice = { ...adv, action: 'ROTATE_TO_LEVERAGED', cashOut: null, buy: buyShares ? { symbol: rot.leveraged, shares: buyShares } : null, headline: `Return ${rot.base} → ${rot.leveraged}: trend is back` };
    return done('ROTATE_NOW', advice.headline, [
      `${rot.base} broke its trend earlier and has now closed ${ctx.baseAboveSmaStreak! >= 5 ? '5 or more' : ctx.baseAboveSmaStreak} days in a row at least ${rot.stopBufferPct ?? ROTATION_GUARDRAIL_DEFAULTS.stopBufferPct}% above its 200-day average of ${ctx.baseSma200?.toFixed(2)}. The rule says go back into ${rot.leveraged}.`,
      `Sell all of ${rot.base} (about ${money(value)}) and buy about ${buyShares.toLocaleString('en-US')} ${rot.leveraged}.`,
      ...(few ? [few] : []),
    ], advice);
  }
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
    const dipFew = tooFew(prices.leveraged && prices.leveraged > 0 ? Math.floor(value / prices.leveraged) : 0);
    return done('ROTATE_NOW', adv.headline, [...adv.lines.slice(0, 2), ...(dipFew ? [dipFew] : []), ...adv.lines.slice(2), ...note]);
  }
  const trigger = rot.legEntryPrice * (1 - effective.dipPct / 100);
  const held = prices.base ?? 0;
  return done(held > 0 && held <= trigger * 1.025 ? 'GETTING_CLOSE' : 'HOLD', adv.headline, [...adv.lines, ...note]);
}
