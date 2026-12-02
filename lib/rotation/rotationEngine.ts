// lib/rotation/rotationEngine.ts
//
// ROTATION-0001 -- the leverage rotation advisor ("Create cash flow without selling an option").
//
// The method: keep a base amount (for example $100K) in play. Own the 3x fund on the way up and park in the 1x fund while it cools.
//   After a rally  : sell the leveraged fund, buy the 1x fund with the base amount, take everything above the base out as cash.
//   After a dip    : sell the 1x fund and put the whole position back into the leveraged fund, now cheaper than where you sold it.
// This file only decides and records. It never places an order. Daily-reset funds can lose value over time even when the underlying
// goes nowhere, so every number here is a snapshot of what the rule says today, not a forecast.

export type RotationLeg = 'leveraged' | 'base';
export type RotationAction = 'HOLD' | 'ROTATE_TO_BASE' | 'ROTATE_TO_LEVERAGED';

export interface RotationLedgerEntry {
  id: string;
  date: string; // ISO date the rotation was done
  kind: 'open' | 'to-base' | 'to-leveraged' | 'trim';
  sold: { symbol: string; shares: number; price: number } | null;
  bought: { symbol: string; shares: number; price: number };
  /** Cash taken out: what the sale brought in minus what was put back into the new position. 0 on open. */
  cashOut: number;
}

export interface Rotation {
  id: string;
  /** The 1x fund or stock (for example SOXX). */
  base: string;
  /** The leveraged fund (for example SOXL). */
  leveraged: string;
  /** Dollars that stay in play. Everything above this comes out as cash. */
  baseAmount: number;
  /** A leveraged position counts as rallied when it is this % above what it was bought for. */
  rallyPct: number;
  /** The 1x position counts as dipped when it is this % below what it was bought for. */
  dipPct: number;
  leg: RotationLeg;
  shares: number;
  /** Price paid per share for the current position. */
  legEntryPrice: number;
  /** Price the leveraged fund was last sold at (the starting point for the discount). Null until the first rotation out of it. */
  lastLeveragedExitPrice: number | null;
  ledger: RotationLedgerEntry[];
  createdAt: string;
  /** ROTATION-0004a guardrails. Missing means the default in ROTATION_GUARDRAIL_DEFAULTS. */
  stopFloorPct?: number;
  maxRelevers?: number;
  trendStop?: boolean;
  /** ROTATION-0004c: the trend stop needs the 1x to close this % under its 200-day average, for this many closes in a row. */
  stopBufferPct?: number;
  confirmCloses?: number;
  /** ROTATION-0008: go back into the leveraged fund once the 1x has broken its trend and then closes back above the 200-day average (same buffer and closes). Missing means on. */
  trendReentry?: boolean;
  /** ROTATION-0013: a re-lever buy must reach at least this many leveraged shares, so covered calls stay possible. 0 turns it off. Missing means the default. */
  minLeveragedShares?: number;
}

export const ROTATION_DEFAULTS = { baseAmount: 100_000, rallyPct: 30, dipPct: 10 } as const;
/** Stop floor: exit the leveraged fund when it is this % below what you paid. Re-lever cap: per cash-out cycle. Trend stop: exit when the 1x closes below its 200-day average. */
export const ROTATION_GUARDRAIL_DEFAULTS = { stopFloorPct: 35, maxRelevers: 2, trendStop: true, stopBufferPct: 2, confirmCloses: 2, trendReentry: true, minLeveragedShares: 100 } as const;

const nyDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' });
/** YYYY-MM-DD on the New York (market) calendar, so a rotation made after 5pm Mountain is not dated tomorrow. */
export const nyDateOf = (ms: number): string => nyDay.format(new Date(ms));

const r2 = (n: number) => Math.round(n * 100) / 100;
const pct = (n: number) => `${Math.abs(Math.round(n * 10) / 10)}%`;
const money = (n: number) => `${n < 0 ? '-' : ''}$${Math.abs(Math.round(n)).toLocaleString('en-US')}`;

export interface RotationPrices { base: number | null; leveraged: number | null }

export interface RotationAdvice {
  action: RotationAction;
  headline: string;
  /** Plain-language lines that explain the headline with the real numbers. */
  lines: string[];
  positionValue: number | null;
  /** For ROTATE_TO_BASE: the cash to take out. */
  cashOut: number | null;
  /** For a rotation: the fund to buy and roughly how many whole shares. */
  buy: { symbol: string; shares: number } | null;
  /** For ROTATE_TO_LEVERAGED: points of discount versus the 1x move (leveraged fell more than the 1x fund). Null when not computable. */
  netDiscountPct: number | null;
}

export function currentSymbol(rot: Rotation): string {
  return rot.leg === 'leveraged' ? rot.leveraged : rot.base;
}

export function evaluateRotation(rot: Rotation, prices: RotationPrices): RotationAdvice {
  const nothing = { cashOut: null, buy: null, netDiscountPct: null } as const;
  const heldPrice = rot.leg === 'leveraged' ? prices.leveraged : prices.base;
  if (heldPrice == null || !(heldPrice > 0) || !(rot.shares > 0)) {
    return { action: 'HOLD', headline: 'Waiting for a price', lines: [`No usable price for ${currentSymbol(rot)} yet.`], positionValue: null, ...nothing };
  }
  const value = r2(rot.shares * heldPrice);
  const paid = r2(rot.shares * rot.legEntryPrice);

  if (rot.leg === 'leveraged') {
    const target = Math.max(rot.baseAmount, paid * (1 + rot.rallyPct / 100));
    const moved = paid > 0 ? (value / paid - 1) * 100 : 0;
    if (value >= target && value > rot.baseAmount) {
      const cash = r2(value - rot.baseAmount);
      const buyShares = prices.base && prices.base > 0 ? Math.floor(rot.baseAmount / prices.base) : 0;
      return {
        action: 'ROTATE_TO_BASE',
        headline: `Rotate ${rot.leveraged} → ${rot.base}: take ${money(cash)} out`,
        lines: [
          `${rot.leveraged} is ${money(value)}, up ${pct(moved)} from the ${money(paid)} you paid. The rally rule is ${rot.rallyPct}%.`,
          `Sell all of ${rot.leveraged}, buy ${money(rot.baseAmount)} of ${rot.base}${buyShares ? ` (about ${buyShares.toLocaleString('en-US')} shares)` : ''}, and keep the ${money(cash)} as cash.`,
        ],
        positionValue: value, cashOut: cash, buy: buyShares ? { symbol: rot.base, shares: buyShares } : null, netDiscountPct: null,
      };
    }
    const needValue = Math.ceil(target);
    return {
      action: 'HOLD',
      headline: `Hold ${rot.leveraged}`,
      lines: [
        `${rot.leveraged} is ${money(value)} (${moved >= 0 ? 'up' : 'down'} ${pct(moved)} from the ${money(paid)} you paid).`,
        `Rotate out at ${money(needValue)}: ${money(Math.max(0, needValue - value))} more (about ${pct(rot.shares > 0 ? (needValue / rot.shares / heldPrice - 1) * 100 : 0)} higher).`,
      ],
      positionValue: value, ...nothing,
    };
  }

  // base leg: wait for a dip from the price you bought at
  const trigger = r2(rot.legEntryPrice * (1 - rot.dipPct / 100));
  const moved = rot.legEntryPrice > 0 ? (heldPrice / rot.legEntryPrice - 1) * 100 : 0;
  let discount: number | null = null;
  if (rot.lastLeveragedExitPrice && prices.leveraged && rot.lastLeveragedExitPrice > 0) {
    const levMove = (prices.leveraged / rot.lastLeveragedExitPrice - 1) * 100;
    discount = Math.round((Math.abs(Math.min(levMove, 0)) - Math.abs(Math.min(moved, 0))) * 10) / 10;
  }
  if (heldPrice <= trigger) {
    const buyShares = prices.leveraged && prices.leveraged > 0 ? Math.floor(value / prices.leveraged) : 0;
    const lines = [
      `${rot.base} is ${money(value)}, down ${pct(moved)} from where you bought it. The dip rule is ${rot.dipPct}%.`,
      `Sell all of ${rot.base} and put ${money(value)} into ${rot.leveraged}${buyShares ? ` (about ${buyShares.toLocaleString('en-US')} shares)` : ''}.`,
    ];
    if (discount != null && prices.leveraged && rot.lastLeveragedExitPrice) {
      lines.push(`${rot.leveraged} is ${pct((prices.leveraged / rot.lastLeveragedExitPrice - 1) * 100)} ${prices.leveraged <= rot.lastLeveragedExitPrice ? 'below' : 'above'} where you sold it, while ${rot.base} is down ${pct(Math.min(moved, 0))}: a net ${discount >= 0 ? 'discount' : 'premium'} of ${pct(discount)}.`);
    }
    return {
      action: 'ROTATE_TO_LEVERAGED',
      headline: `Rotate ${rot.base} → ${rot.leveraged}: re-leverage`,
      lines, positionValue: value, cashOut: null, buy: buyShares ? { symbol: rot.leveraged, shares: buyShares } : null, netDiscountPct: discount,
    };
  }
  return {
    action: 'HOLD',
    headline: `Hold ${rot.base}`,
    lines: [
      `${rot.base} is ${money(value)} (${moved >= 0 ? 'up' : 'down'} ${pct(moved)} from the price you bought at).`,
      `Re-leverage if ${rot.base} falls to ${trigger.toFixed(2)} (${rot.dipPct}% below your ${rot.legEntryPrice.toFixed(2)}). It is ${pct(((heldPrice - trigger) / heldPrice) * 100)} away.`,
    ],
    positionValue: value, cashOut: null, buy: null, netDiscountPct: discount,
  };
}

export interface NewRotationInput {
  base: string; leveraged: string; leg: RotationLeg; shares: number; entryPrice: number;
  baseAmount?: number; rallyPct?: number; dipPct?: number; date?: string; now?: Date;
}

const newId = (prefix: string, now: Date, salt: string) => `${prefix}-${now.getTime().toString(36)}-${salt}`;

export function createRotation(input: NewRotationInput): Rotation {
  const now = input.now ?? new Date();
  const symbol = input.leg === 'leveraged' ? input.leveraged : input.base;
  const date = input.date ?? nyDateOf(now.getTime());
  return {
    id: newId('rot', now, input.base.toLowerCase()),
    base: input.base.trim().toUpperCase(), leveraged: input.leveraged.trim().toUpperCase(),
    baseAmount: input.baseAmount ?? ROTATION_DEFAULTS.baseAmount,
    rallyPct: input.rallyPct ?? ROTATION_DEFAULTS.rallyPct,
    dipPct: input.dipPct ?? ROTATION_DEFAULTS.dipPct,
    leg: input.leg, shares: input.shares, legEntryPrice: input.entryPrice, lastLeveragedExitPrice: null,
    ledger: [{ id: newId('led', now, '0'), date, kind: 'open', sold: null, bought: { symbol: symbol.toUpperCase(), shares: input.shares, price: input.entryPrice }, cashOut: 0 }],
    createdAt: now.toISOString(),
  };
}

export interface LoggedRotation { date?: string; soldPrice: number; boughtPrice: number; boughtShares: number; now?: Date }

/** Records a rotation you actually did, with the real fill prices and shares, and moves the position to the other fund. */
export function applyRotation(rot: Rotation, done: LoggedRotation): Rotation {
  const now = done.now ?? new Date();
  const toBase = rot.leg === 'leveraged';
  const soldSymbol = currentSymbol(rot);
  const boughtSymbol = toBase ? rot.base : rot.leveraged;
  const soldValue = rot.shares * done.soldPrice;
  const boughtValue = done.boughtShares * done.boughtPrice;
  const entry: RotationLedgerEntry = {
    id: newId('led', now, String(rot.ledger.length)),
    date: done.date ?? nyDateOf(now.getTime()),
    kind: toBase ? 'to-base' : 'to-leveraged',
    sold: { symbol: soldSymbol, shares: rot.shares, price: done.soldPrice },
    bought: { symbol: boughtSymbol, shares: done.boughtShares, price: done.boughtPrice },
    cashOut: r2(soldValue - boughtValue),
  };
  return {
    ...rot,
    leg: toBase ? 'base' : 'leveraged',
    shares: done.boughtShares,
    legEntryPrice: done.boughtPrice,
    lastLeveragedExitPrice: toBase ? done.soldPrice : rot.lastLeveragedExitPrice,
    ledger: [...rot.ledger, entry],
  };
}

export interface LoggedTrim { date?: string; sellShares: number; soldPrice: number; boughtShares: number; boughtPrice: number; now?: Date }

/**
 * ROTATION-0005b: selling PART of the leveraged position into the 1x fund. A rotation tracks one fund at a time, so the position becomes two:
 * the original keeps the shares not sold (same entry price, its base amount scaled to match), and a new rotation tracks the 1x shares just
 * bought, carrying the same rules, so each half then follows the rules on its own (the 1x half can come back on the trend or on a dip).
 * Null unless a leveraged position is being split into two non-empty parts.
 */
export function splitRotationAfterTrim(rot: Rotation, done: LoggedTrim): { kept: Rotation; added: Rotation } | null {
  if (rot.leg !== 'leveraged' || !(done.sellShares > 0) || !(done.sellShares < rot.shares) || !(done.boughtShares > 0) || !(done.soldPrice > 0) || !(done.boughtPrice > 0)) return null;
  const now = done.now ?? new Date();
  const date = done.date ?? nyDateOf(now.getTime());
  const keptShares = rot.shares - done.sellShares;
  const keptFraction = keptShares / rot.shares;
  const soldValue = done.sellShares * done.soldPrice;
  const boughtValue = done.boughtShares * done.boughtPrice;
  const kept: Rotation = {
    ...rot, shares: keptShares, baseAmount: r2(rot.baseAmount * keptFraction),
    ledger: [...rot.ledger, { id: newId('led', now, String(rot.ledger.length)), date, kind: 'trim', sold: { symbol: rot.leveraged, shares: done.sellShares, price: done.soldPrice }, bought: { symbol: rot.base, shares: done.boughtShares, price: done.boughtPrice }, cashOut: r2(soldValue - boughtValue) }],
  };
  const fresh = createRotation({ base: rot.base, leveraged: rot.leveraged, leg: 'base', shares: done.boughtShares, entryPrice: done.boughtPrice, baseAmount: r2(rot.baseAmount * (1 - keptFraction)), rallyPct: rot.rallyPct, dipPct: rot.dipPct, date, now });
  const added: Rotation = {
    ...fresh, id: fresh.id === rot.id ? `${fresh.id}-b` : fresh.id, lastLeveragedExitPrice: done.soldPrice,
    ...(rot.stopFloorPct != null ? { stopFloorPct: rot.stopFloorPct } : {}), ...(rot.maxRelevers != null ? { maxRelevers: rot.maxRelevers } : {}),
    ...(rot.trendStop != null ? { trendStop: rot.trendStop } : {}), ...(rot.stopBufferPct != null ? { stopBufferPct: rot.stopBufferPct } : {}),
    ...(rot.confirmCloses != null ? { confirmCloses: rot.confirmCloses } : {}), ...(rot.trendReentry != null ? { trendReentry: rot.trendReentry } : {}),
    ...(rot.minLeveragedShares != null ? { minLeveragedShares: rot.minLeveragedShares } : {}),
  };
  return { kept, added };
}

export interface RotationRulesPatch { baseAmount: number; rallyPct: number; dipPct: number; stopFloorPct: number; maxRelevers: number; trendStop: boolean; stopBufferPct?: number; confirmCloses?: number; trendReentry?: boolean; minLeveragedShares?: number }

/** Changes the rules of a tracked rotation. Returns null when any number is not usable. */
export function updateRotationRules(rot: Rotation, p: RotationRulesPatch): Rotation | null {
  const ok = p.baseAmount > 0 && p.rallyPct > 0 && p.dipPct > 0 && p.stopFloorPct > 0 && p.stopFloorPct < 100 && Number.isInteger(p.maxRelevers) && p.maxRelevers >= 1 && p.maxRelevers <= 10;
  const bufferOk = p.stopBufferPct == null || (p.stopBufferPct >= 0 && p.stopBufferPct < 20);
  const confirmOk = p.confirmCloses == null || (Number.isInteger(p.confirmCloses) && p.confirmCloses >= 1 && p.confirmCloses <= 5);
  const minOk = p.minLeveragedShares == null || (Number.isInteger(p.minLeveragedShares) && p.minLeveragedShares >= 0 && p.minLeveragedShares <= 100000);
  if (!ok || !bufferOk || !confirmOk || !minOk) return null;
  return {
    ...rot, baseAmount: p.baseAmount, rallyPct: p.rallyPct, dipPct: p.dipPct, stopFloorPct: p.stopFloorPct, maxRelevers: p.maxRelevers, trendStop: p.trendStop,
    ...(p.stopBufferPct != null ? { stopBufferPct: p.stopBufferPct } : {}), ...(p.confirmCloses != null ? { confirmCloses: p.confirmCloses } : {}),
    ...(p.trendReentry != null ? { trendReentry: p.trendReentry } : {}),
    ...(p.minLeveragedShares != null ? { minLeveragedShares: p.minLeveragedShares } : {}),
  };
}

/** Re-leverages since the last cash-out (or the start): the count the cap applies to. */
export function releversThisCycle(rot: Rotation): number {
  let n = 0;
  for (const e of rot.ledger) {
    if (e.kind === 'open' || (e.kind === 'to-base' && e.cashOut > rot.baseAmount * 0.01)) n = 0; // a real cash-out, not rounding left over from a fill
    else if (e.kind === 'to-leveraged') n += 1;
  }
  return n;
}

export const totalCashOut = (rot: Rotation): number => r2(rot.ledger.reduce((sum, e) => sum + e.cashOut, 0));

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const sym = (v: unknown): string | null => (typeof v === 'string' && /^[A-Za-z.]{1,8}$/.test(v.trim()) ? v.trim().toUpperCase() : null);

/** Cleans what comes back from storage or the browser: bad rotations are dropped, never repaired by guessing. */
export function sanitizeRotations(input: unknown): Rotation[] {
  if (!Array.isArray(input)) return [];
  const out: Rotation[] = [];
  for (const raw of input.slice(0, 50)) {
    if (!raw || typeof raw !== 'object') continue;
    const r = raw as Record<string, unknown>;
    const base = sym(r.base); const leveraged = sym(r.leveraged);
    const baseAmount = num(r.baseAmount); const rallyPct = num(r.rallyPct); const dipPct = num(r.dipPct);
    const shares = num(r.shares); const legEntryPrice = num(r.legEntryPrice);
    if (!base || !leveraged || base === leveraged || baseAmount == null || baseAmount <= 0 || rallyPct == null || rallyPct <= 0 || dipPct == null || dipPct <= 0) continue;
    if (r.leg !== 'leveraged' && r.leg !== 'base') continue;
    if (shares == null || shares <= 0 || legEntryPrice == null || legEntryPrice <= 0) continue;
    if (typeof r.id !== 'string' || !r.id) continue;
    const ledger: RotationLedgerEntry[] = [];
    for (const e of Array.isArray(r.ledger) ? r.ledger.slice(0, 500) : []) {
      const x = e as Record<string, any>;
      const b = x?.bought; const cash = num(x?.cashOut);
      if (!x || typeof x.id !== 'string' || typeof x.date !== 'string' || !['open', 'to-base', 'to-leveraged', 'trim'].includes(x.kind) || cash == null) continue;
      if (!b || !sym(b.symbol) || num(b.shares) == null || num(b.price) == null) continue;
      const s = x.sold && sym(x.sold.symbol) && num(x.sold.shares) != null && num(x.sold.price) != null ? { symbol: sym(x.sold.symbol)!, shares: x.sold.shares as number, price: x.sold.price as number } : null;
      ledger.push({ id: x.id, date: x.date, kind: x.kind, sold: s, bought: { symbol: sym(b.symbol)!, shares: b.shares, price: b.price }, cashOut: cash });
    }
    out.push({
      id: r.id, base, leveraged, baseAmount, rallyPct, dipPct, leg: r.leg, shares, legEntryPrice,
      lastLeveragedExitPrice: num(r.lastLeveragedExitPrice) != null && (r.lastLeveragedExitPrice as number) > 0 ? (r.lastLeveragedExitPrice as number) : null,
      ledger, createdAt: typeof r.createdAt === 'string' ? r.createdAt : new Date(0).toISOString(),
      ...(num(r.stopFloorPct) != null && (r.stopFloorPct as number) > 0 && (r.stopFloorPct as number) < 100 ? { stopFloorPct: r.stopFloorPct as number } : {}),
      ...(Number.isInteger(r.maxRelevers) && (r.maxRelevers as number) >= 1 && (r.maxRelevers as number) <= 10 ? { maxRelevers: r.maxRelevers as number } : {}),
      ...(typeof r.trendStop === 'boolean' ? { trendStop: r.trendStop } : {}),
      ...(typeof r.trendReentry === 'boolean' ? { trendReentry: r.trendReentry } : {}),
      ...(Number.isInteger(r.minLeveragedShares) && (r.minLeveragedShares as number) >= 0 && (r.minLeveragedShares as number) <= 100000 ? { minLeveragedShares: r.minLeveragedShares as number } : {}),
      ...(num(r.stopBufferPct) != null && (r.stopBufferPct as number) >= 0 && (r.stopBufferPct as number) < 20 ? { stopBufferPct: r.stopBufferPct as number } : {}),
      ...(Number.isInteger(r.confirmCloses) && (r.confirmCloses as number) >= 1 && (r.confirmCloses as number) <= 5 ? { confirmCloses: r.confirmCloses as number } : {}),
    });
  }
  return out;
}
