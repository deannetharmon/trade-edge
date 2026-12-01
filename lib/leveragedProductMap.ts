// lib/leveragedProductMap.ts
//
// LEV-MAP-0001 -- the leveraged and inverse product map, from Dean's Leveraged Stock & ETF Reference (December 2026).
// One row per product: what it follows, the 1x ticker for that exposure, and its DAILY target multiple (negative = inverse).
// These are daily targets, not long-term multiples. A missing product here is not proof it does not exist; confirm with the broker.

export type LeveragedProductKind = 'single-stock' | 'index-sector-commodity-crypto' | 'volatility';

export interface LeveragedProduct {
  symbol: string;
  /** What the product follows (a company, an index, a commodity...). */
  follows: string;
  /** The 1x ticker for the same exposure (the stock or plain ETF). Null for volatility futures, which have no 1x stock to hold. */
  base: string | null;
  /** Daily target multiple. 3 = triple, -2 = inverse double. */
  multiple: number;
  kind: LeveragedProductKind;
  /** Exchange-traded notes carry issuer credit risk, which ETFs do not. */
  isEtn?: boolean;
}

export const LEVERAGED_PRODUCTS: ReadonlyArray<LeveragedProduct> = [
  { symbol: 'NVDL', follows: 'NVIDIA', base: 'NVDA', multiple: 2, kind: 'single-stock' },
  { symbol: 'NVDU', follows: 'NVIDIA', base: 'NVDA', multiple: 2, kind: 'single-stock' },
  { symbol: 'NVDD', follows: 'NVIDIA', base: 'NVDA', multiple: -1, kind: 'single-stock' },
  { symbol: 'NVD', follows: 'NVIDIA', base: 'NVDA', multiple: -2, kind: 'single-stock' },
  { symbol: 'NVDQ', follows: 'NVIDIA', base: 'NVDA', multiple: -2, kind: 'single-stock' },
  { symbol: 'TSLL', follows: 'Tesla', base: 'TSLA', multiple: 2, kind: 'single-stock' },
  { symbol: 'TSLT', follows: 'Tesla', base: 'TSLA', multiple: 2, kind: 'single-stock' },
  { symbol: 'TSLS', follows: 'Tesla', base: 'TSLA', multiple: -1, kind: 'single-stock' },
  { symbol: 'TSLQ', follows: 'Tesla', base: 'TSLA', multiple: -2, kind: 'single-stock' },
  { symbol: 'TSDD', follows: 'Tesla', base: 'TSLA', multiple: -2, kind: 'single-stock' },
  { symbol: 'GGLL', follows: 'Alphabet', base: 'GOOGL', multiple: 2, kind: 'single-stock' },
  { symbol: 'AAPU', follows: 'Apple', base: 'AAPL', multiple: 2, kind: 'single-stock' },
  { symbol: 'AAPD', follows: 'Apple', base: 'AAPL', multiple: -1, kind: 'single-stock' },
  { symbol: 'MSFU', follows: 'Microsoft', base: 'MSFT', multiple: 2, kind: 'single-stock' },
  { symbol: 'MSFD', follows: 'Microsoft', base: 'MSFT', multiple: -1, kind: 'single-stock' },
  { symbol: 'AMZU', follows: 'Amazon', base: 'AMZN', multiple: 2, kind: 'single-stock' },
  { symbol: 'AMZD', follows: 'Amazon', base: 'AMZN', multiple: -1, kind: 'single-stock' },
  { symbol: 'METU', follows: 'Meta', base: 'META', multiple: 2, kind: 'single-stock' },
  { symbol: 'METD', follows: 'Meta', base: 'META', multiple: -1, kind: 'single-stock' },
  { symbol: 'AMDL', follows: 'AMD', base: 'AMD', multiple: 2, kind: 'single-stock' },
  { symbol: 'AMUU', follows: 'AMD', base: 'AMD', multiple: 2, kind: 'single-stock' },
  { symbol: 'AMDD', follows: 'AMD', base: 'AMD', multiple: -1, kind: 'single-stock' },
  { symbol: 'AVL', follows: 'Broadcom', base: 'AVGO', multiple: 2, kind: 'single-stock' },
  { symbol: 'AVS', follows: 'Broadcom', base: 'AVGO', multiple: -1, kind: 'single-stock' },
  { symbol: 'NFXL', follows: 'Netflix', base: 'NFLX', multiple: 2, kind: 'single-stock' },
  { symbol: 'NFXS', follows: 'Netflix', base: 'NFLX', multiple: -1, kind: 'single-stock' },
  { symbol: 'PLTU', follows: 'Palantir', base: 'PLTR', multiple: 2, kind: 'single-stock' },
  { symbol: 'PTIR', follows: 'Palantir', base: 'PLTR', multiple: 2, kind: 'single-stock' },
  { symbol: 'PLTD', follows: 'Palantir', base: 'PLTR', multiple: -1, kind: 'single-stock' },
  { symbol: 'MUU', follows: 'Micron', base: 'MU', multiple: 2, kind: 'single-stock' },
  { symbol: 'MUD', follows: 'Micron', base: 'MU', multiple: -1, kind: 'single-stock' },
  { symbol: 'CONL', follows: 'Coinbase', base: 'COIN', multiple: 2, kind: 'single-stock' },
  { symbol: 'CONX', follows: 'Coinbase', base: 'COIN', multiple: 2, kind: 'single-stock' },
  { symbol: 'MSTU', follows: 'Strategy', base: 'MSTR', multiple: 2, kind: 'single-stock' },
  { symbol: 'MSTX', follows: 'Strategy', base: 'MSTR', multiple: 2, kind: 'single-stock' },
  { symbol: 'MSTZ', follows: 'Strategy', base: 'MSTR', multiple: -2, kind: 'single-stock' },
  { symbol: 'HODU', follows: 'Robinhood', base: 'HOOD', multiple: 2, kind: 'single-stock' },
  { symbol: 'ORCU', follows: 'Oracle', base: 'ORCL', multiple: 2, kind: 'single-stock' },
  { symbol: 'LINT', follows: 'Intel', base: 'INTC', multiple: 2, kind: 'single-stock' },
  { symbol: 'BABU', follows: 'Alibaba', base: 'BABA', multiple: 2, kind: 'single-stock' },
  { symbol: 'PALU', follows: 'Palo Alto Networks', base: 'PANW', multiple: 2, kind: 'single-stock' },
  { symbol: 'PALD', follows: 'Palo Alto Networks', base: 'PANW', multiple: -1, kind: 'single-stock' },
  { symbol: 'MRVU', follows: 'Marvell', base: 'MRVL', multiple: 2, kind: 'single-stock' },
  { symbol: 'SMCL', follows: 'Super Micro Computer', base: 'SMCI', multiple: 2, kind: 'single-stock' },
  { symbol: 'QCMU', follows: 'Qualcomm', base: 'QCOM', multiple: 2, kind: 'single-stock' },
  { symbol: 'QCML', follows: 'Qualcomm', base: 'QCOM', multiple: 2, kind: 'single-stock' },
  { symbol: 'QCMD', follows: 'Qualcomm', base: 'QCOM', multiple: -1, kind: 'single-stock' },
  { symbol: 'CSCL', follows: 'Cisco', base: 'CSCO', multiple: 2, kind: 'single-stock' },
  { symbol: 'CSCS', follows: 'Cisco', base: 'CSCO', multiple: -1, kind: 'single-stock' },
  { symbol: 'BRKU', follows: 'Berkshire Hathaway', base: 'BRK.B', multiple: 2, kind: 'single-stock' },
  { symbol: 'LMTL', follows: 'Lockheed Martin', base: 'LMT', multiple: 2, kind: 'single-stock' },
  { symbol: 'RDTL', follows: 'Reddit', base: 'RDDT', multiple: 2, kind: 'single-stock' },
  { symbol: 'RVNL', follows: 'Rivian', base: 'RIVN', multiple: 2, kind: 'single-stock' },
  { symbol: 'QLD', follows: 'Nasdaq-100', base: 'QQQ', multiple: 2, kind: 'index-sector-commodity-crypto' },
  { symbol: 'TQQQ', follows: 'Nasdaq-100', base: 'QQQ', multiple: 3, kind: 'index-sector-commodity-crypto' },
  { symbol: 'PSQ', follows: 'Nasdaq-100', base: 'QQQ', multiple: -1, kind: 'index-sector-commodity-crypto' },
  { symbol: 'QID', follows: 'Nasdaq-100', base: 'QQQ', multiple: -2, kind: 'index-sector-commodity-crypto' },
  { symbol: 'SQQQ', follows: 'Nasdaq-100', base: 'QQQ', multiple: -3, kind: 'index-sector-commodity-crypto' },
  { symbol: 'SSO', follows: 'S&P 500', base: 'SPY', multiple: 2, kind: 'index-sector-commodity-crypto' },
  { symbol: 'UPRO', follows: 'S&P 500', base: 'SPY', multiple: 3, kind: 'index-sector-commodity-crypto' },
  { symbol: 'SPXL', follows: 'S&P 500', base: 'SPY', multiple: 3, kind: 'index-sector-commodity-crypto' },
  { symbol: 'SH', follows: 'S&P 500', base: 'SPY', multiple: -1, kind: 'index-sector-commodity-crypto' },
  { symbol: 'SDS', follows: 'S&P 500', base: 'SPY', multiple: -2, kind: 'index-sector-commodity-crypto' },
  { symbol: 'SPXU', follows: 'S&P 500', base: 'SPY', multiple: -3, kind: 'index-sector-commodity-crypto' },
  { symbol: 'SPXS', follows: 'S&P 500', base: 'SPY', multiple: -3, kind: 'index-sector-commodity-crypto' },
  { symbol: 'UWM', follows: 'Russell 2000', base: 'IWM', multiple: 2, kind: 'index-sector-commodity-crypto' },
  { symbol: 'TNA', follows: 'Russell 2000', base: 'IWM', multiple: 3, kind: 'index-sector-commodity-crypto' },
  { symbol: 'URTY', follows: 'Russell 2000', base: 'IWM', multiple: 3, kind: 'index-sector-commodity-crypto' },
  { symbol: 'RWM', follows: 'Russell 2000', base: 'IWM', multiple: -1, kind: 'index-sector-commodity-crypto' },
  { symbol: 'TWM', follows: 'Russell 2000', base: 'IWM', multiple: -2, kind: 'index-sector-commodity-crypto' },
  { symbol: 'TZA', follows: 'Russell 2000', base: 'IWM', multiple: -3, kind: 'index-sector-commodity-crypto' },
  { symbol: 'DDM', follows: 'Dow Jones 30', base: 'DIA', multiple: 2, kind: 'index-sector-commodity-crypto' },
  { symbol: 'UDOW', follows: 'Dow Jones 30', base: 'DIA', multiple: 3, kind: 'index-sector-commodity-crypto' },
  { symbol: 'DOG', follows: 'Dow Jones 30', base: 'DIA', multiple: -1, kind: 'index-sector-commodity-crypto' },
  { symbol: 'DXD', follows: 'Dow Jones 30', base: 'DIA', multiple: -2, kind: 'index-sector-commodity-crypto' },
  { symbol: 'SDOW', follows: 'Dow Jones 30', base: 'DIA', multiple: -3, kind: 'index-sector-commodity-crypto' },
  { symbol: 'USD', follows: 'Semiconductors', base: 'SOXX', multiple: 2, kind: 'index-sector-commodity-crypto' },
  { symbol: 'SOXL', follows: 'Semiconductors', base: 'SOXX', multiple: 3, kind: 'index-sector-commodity-crypto' },
  { symbol: 'SOXS', follows: 'Semiconductors', base: 'SOXX', multiple: -3, kind: 'index-sector-commodity-crypto' },
  { symbol: 'ROM', follows: 'Technology', base: 'XLK', multiple: 2, kind: 'index-sector-commodity-crypto' },
  { symbol: 'TECL', follows: 'Technology', base: 'XLK', multiple: 3, kind: 'index-sector-commodity-crypto' },
  { symbol: 'REW', follows: 'Technology', base: 'XLK', multiple: -2, kind: 'index-sector-commodity-crypto' },
  { symbol: 'TECS', follows: 'Technology', base: 'XLK', multiple: -3, kind: 'index-sector-commodity-crypto' },
  { symbol: 'UYG', follows: 'Financials', base: 'XLF', multiple: 2, kind: 'index-sector-commodity-crypto' },
  { symbol: 'FAS', follows: 'Financials', base: 'XLF', multiple: 3, kind: 'index-sector-commodity-crypto' },
  { symbol: 'FAZ', follows: 'Financials', base: 'XLF', multiple: -3, kind: 'index-sector-commodity-crypto' },
  { symbol: 'ERX', follows: 'Energy', base: 'XLE', multiple: 2, kind: 'index-sector-commodity-crypto' },
  { symbol: 'ERY', follows: 'Energy', base: 'XLE', multiple: -2, kind: 'index-sector-commodity-crypto' },
  { symbol: 'LABU', follows: 'Biotechnology', base: 'XBI', multiple: 3, kind: 'index-sector-commodity-crypto' },
  { symbol: 'LABD', follows: 'Biotechnology', base: 'XBI', multiple: -3, kind: 'index-sector-commodity-crypto' },
  { symbol: 'DPST', follows: 'Regional banks', base: 'KRE', multiple: 3, kind: 'index-sector-commodity-crypto' },
  { symbol: 'DFEN', follows: 'Aerospace & defense', base: 'ITA', multiple: 3, kind: 'index-sector-commodity-crypto' },
  { symbol: 'GUSH', follows: 'Oil exploration', base: 'XOP', multiple: 2, kind: 'index-sector-commodity-crypto' },
  { symbol: 'DRIP', follows: 'Oil exploration', base: 'XOP', multiple: -2, kind: 'index-sector-commodity-crypto' },
  { symbol: 'NUGT', follows: 'Gold miners', base: 'GDX', multiple: 2, kind: 'index-sector-commodity-crypto' },
  { symbol: 'GDXU', follows: 'Gold miners', base: 'GDX', multiple: 3, kind: 'index-sector-commodity-crypto', isEtn: true },
  { symbol: 'DUST', follows: 'Gold miners', base: 'GDX', multiple: -2, kind: 'index-sector-commodity-crypto' },
  { symbol: 'GDXD', follows: 'Gold miners', base: 'GDX', multiple: -3, kind: 'index-sector-commodity-crypto', isEtn: true },
  { symbol: 'JNUG', follows: 'Junior gold miners', base: 'GDXJ', multiple: 2, kind: 'index-sector-commodity-crypto' },
  { symbol: 'JDST', follows: 'Junior gold miners', base: 'GDXJ', multiple: -2, kind: 'index-sector-commodity-crypto' },
  { symbol: 'UBT', follows: '20+ year Treasury', base: 'TLT', multiple: 2, kind: 'index-sector-commodity-crypto' },
  { symbol: 'TMF', follows: '20+ year Treasury', base: 'TLT', multiple: 3, kind: 'index-sector-commodity-crypto' },
  { symbol: 'TBF', follows: '20+ year Treasury', base: 'TLT', multiple: -1, kind: 'index-sector-commodity-crypto' },
  { symbol: 'TBT', follows: '20+ year Treasury', base: 'TLT', multiple: -2, kind: 'index-sector-commodity-crypto' },
  { symbol: 'TMV', follows: '20+ year Treasury', base: 'TLT', multiple: -3, kind: 'index-sector-commodity-crypto' },
  { symbol: 'UGL', follows: 'Gold', base: 'GLD', multiple: 2, kind: 'index-sector-commodity-crypto' },
  { symbol: 'GLL', follows: 'Gold', base: 'GLD', multiple: -2, kind: 'index-sector-commodity-crypto' },
  { symbol: 'AGQ', follows: 'Silver', base: 'SLV', multiple: 2, kind: 'index-sector-commodity-crypto' },
  { symbol: 'ZSL', follows: 'Silver', base: 'SLV', multiple: -2, kind: 'index-sector-commodity-crypto' },
  { symbol: 'UCO', follows: 'Crude oil', base: 'USO', multiple: 2, kind: 'index-sector-commodity-crypto' },
  { symbol: 'SCO', follows: 'Crude oil', base: 'USO', multiple: -2, kind: 'index-sector-commodity-crypto' },
  { symbol: 'BOIL', follows: 'Natural gas', base: 'UNG', multiple: 2, kind: 'index-sector-commodity-crypto' },
  { symbol: 'KOLD', follows: 'Natural gas', base: 'UNG', multiple: -2, kind: 'index-sector-commodity-crypto' },
  { symbol: 'BITX', follows: 'Bitcoin', base: 'IBIT', multiple: 2, kind: 'index-sector-commodity-crypto' },
  { symbol: 'BITU', follows: 'Bitcoin', base: 'IBIT', multiple: 2, kind: 'index-sector-commodity-crypto' },
  { symbol: 'BITI', follows: 'Bitcoin', base: 'IBIT', multiple: -1, kind: 'index-sector-commodity-crypto' },
  { symbol: 'SBIT', follows: 'Bitcoin', base: 'IBIT', multiple: -2, kind: 'index-sector-commodity-crypto' },
  { symbol: 'ETHU', follows: 'Ethereum', base: 'ETHA', multiple: 2, kind: 'index-sector-commodity-crypto' },
  { symbol: 'VIXY', follows: 'VIX futures', base: null, multiple: 1, kind: 'volatility' },
  { symbol: 'UVXY', follows: 'VIX futures', base: null, multiple: 1.5, kind: 'volatility' },
  { symbol: 'UVIX', follows: 'VIX futures', base: null, multiple: 2, kind: 'volatility' },
  { symbol: 'SVXY', follows: 'VIX futures', base: null, multiple: -0.5, kind: 'volatility' },
  { symbol: 'SVIX', follows: 'VIX futures', base: null, multiple: -1, kind: 'volatility' },
];

const BY_SYMBOL = new Map(LEVERAGED_PRODUCTS.map(p => [p.symbol, p]));

export const leveragedProduct = (symbol: string): LeveragedProduct | null => BY_SYMBOL.get(symbol.trim().toUpperCase()) ?? null;

/** Products that follow the same exposure as this symbol (given as the 1x ticker or any leveraged ticker), lowest multiple first. */
export function relatedLeveragedProducts(symbol: string): LeveragedProduct[] {
  const s = symbol.trim().toUpperCase();
  const base = BY_SYMBOL.get(s)?.base ?? s;
  return LEVERAGED_PRODUCTS.filter(p => p.base === base).sort((a, b) => a.multiple - b.multiple);
}

/** The long (positive-multiple) product with the highest multiple for an exposure: the "3x or 2x" side of a rotation. */
export function longLeveragedFor(base: string): LeveragedProduct | null {
  const list = relatedLeveragedProducts(base).filter(p => p.multiple > 1);
  return list.length ? list.reduce((a, b) => (b.multiple > a.multiple ? b : a)) : null;
}
