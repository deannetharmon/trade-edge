// lib/scans/underlyingPrice.ts
//
// CC-PRICE-0001: one price for a stock everywhere. The stock card shows the broker's mark (the middle of the bid and ask),
// falling back to the close. The scan and All calls used the last trade, which after hours can be an old print outside the
// bid-ask range (METU: last 23.15 while bid 22.96 / ask 23.01). The scan now follows the card: mark, else the middle of a
// sane bid and ask, else the last trade. Pure.

const num = (v: unknown): number | null => {
  if (v === null || v === undefined || v === '') return null;
  const n = typeof v === 'number' ? v : parseFloat(String(v));
  return Number.isFinite(n) ? n : null;
};

export function pickUnderlyingPrice(item: { mark?: unknown; bid?: unknown; ask?: unknown; last?: unknown } | null | undefined): number | null {
  if (!item) return null;
  const mark = num(item.mark);
  if (mark !== null && mark > 0) return mark;
  const bid = num(item.bid), ask = num(item.ask);
  if (bid !== null && ask !== null && bid > 0 && ask >= bid) return (bid + ask) / 2;
  const last = num(item.last);
  return last !== null && last > 0 ? last : null;
}
