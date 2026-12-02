// lib/rotation/rotationBroker.ts
//
// ROTATION-0005a -- the only file that talks to the broker for rotation orders. Each call is one HTTP request, made on a button
// press from the Rotation tab, with the access token and the active broker account. The caller (RotationOrderFlow) is responsible
// for the LIVE-mode, kill-switch, market-hours and price checks BEFORE it calls submit.

import { BASE } from '@/lib/scans/constants';
import { getAccessToken } from '@/lib/auth/tastytradeToken';
import { requireActiveBrokerAccount } from '@/lib/tastytrade/accountSelection';
import { getBrokerPositionsRaw, getQuote, ttFetch } from '@/lib/scans/tastytrade-client';
import { coveredSharesBySymbol, heldBySymbol } from './rotationCandidates';
import { parseOrderStatus, type ParsedOrderStatus, type RotationStockOrder } from './rotationOrders';
import type { RotationStopOrder } from './rotationStop';

export type RotationBrokerOrder = RotationStockOrder | RotationStopOrder;

export interface DryRunResult { ok: boolean; message: string; warnings: string[] }

export interface RotationBrokerDeps {
  /** Shares of `symbol` free to sell (owned minus covered-call commitments), or null when the account cannot be read. */
  sellableShares: (symbol: string) => Promise<number | null>;
  quote: (symbol: string) => Promise<number | null>;
  dryRun: (order: RotationBrokerOrder) => Promise<DryRunResult>;
  submit: (order: RotationBrokerOrder) => Promise<{ orderId: string }>;
  orderStatus: (orderId: string) => Promise<ParsedOrderStatus>;
  cancel: (orderId: string) => Promise<void>;
}

const messageOf = (body: any): string => {
  const errs = body?.error?.errors ?? body?.errors;
  if (Array.isArray(errs) && errs.length) return errs.map((e: any) => e?.message ?? e?.code).filter(Boolean).join('; ');
  return body?.error?.message ?? body?.message ?? 'The broker refused the order.';
};

async function call(path: string, method: 'GET' | 'POST' | 'DELETE', token: string, body?: unknown) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  if (res.status === 401) throw new Error('Your broker session expired. Sign in again, then retry. Nothing was sent.');
  const json = await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, json };
}

export const realRotationBroker: RotationBrokerDeps = {
  async sellableShares(symbol) {
    const token = await getAccessToken();
    const raw = await getBrokerPositionsRaw(token);
    if (!raw) return null;
    const owned = heldBySymbol(raw)[symbol]?.shares ?? 0;
    return Math.max(0, owned - (coveredSharesBySymbol(raw)[symbol] ?? 0));
  },
  async quote(symbol) { return getQuote(symbol, await getAccessToken()); },
  async dryRun(order) {
    const token = await getAccessToken();
    const account = await requireActiveBrokerAccount(token, ttFetch);
    const r = await call(`/accounts/${account}/orders/dry-run`, 'POST', token, order);
    if (!r.ok) return { ok: false, message: messageOf(r.json), warnings: [] };
    const warnings = (r.json?.data?.warnings ?? []).map((w: any) => w?.message).filter(Boolean);
    return { ok: true, message: 'The broker accepted the order as a test. Nothing was sent.', warnings };
  },
  async submit(order) {
    const token = await getAccessToken();
    const account = await requireActiveBrokerAccount(token, ttFetch);
    const r = await call(`/accounts/${account}/orders`, 'POST', token, order);
    if (!r.ok) throw new Error(`Order rejected: ${messageOf(r.json)}`);
    const id = r.json?.data?.order?.id ?? r.json?.data?.id;
    if (id == null) throw new Error('The broker did not return an order id. Check your broker before trying again.');
    return { orderId: String(id) };
  },
  async orderStatus(orderId) {
    const token = await getAccessToken();
    const account = await requireActiveBrokerAccount(token, ttFetch);
    const r = await call(`/accounts/${account}/orders/${encodeURIComponent(orderId)}`, 'GET', token);
    if (!r.ok) throw new Error(`Could not read the order: ${messageOf(r.json)}`);
    return parseOrderStatus(r.json);
  },
  async cancel(orderId) {
    const token = await getAccessToken();
    const account = await requireActiveBrokerAccount(token, ttFetch);
    const r = await call(`/accounts/${account}/orders/${encodeURIComponent(orderId)}`, 'DELETE', token);
    if (!r.ok) throw new Error(`Cancel failed: ${messageOf(r.json)}`);
  },
};
