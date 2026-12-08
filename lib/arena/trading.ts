/**
 * The trading floor's public shape. Five asset classes, each a card on the
 * Arena home and its own terminal. Symbols here mirror the rows the
 * `markets` table carries (see the trading migration); the base prices are
 * the seed marks used when the oracle can't be reached or in demo mode.
 */

export type TradingClassId = "forex" | "metals" | "equities" | "indices" | "crypto";

/** Chart timeframes the terminal offers. Shared shape; the server feed owns
 *  the upstream interval/range each one maps to. */
export type Timeframe = "1m" | "5m" | "15m" | "1h" | "1d";

export interface TradingSymbolMeta {
  symbol: string;
  name: string;
  basePrice: number;
}

export interface TradingClassMeta {
  id: TradingClassId;
  label: string;
  /** One-word noun for buttons and headers. */
  noun: string;
  blurb: string;
  accent: string;
  /** Text colour that sits on `accent`. */
  ink: string;
  markets: TradingSymbolMeta[];
}

export interface TradingMarketView extends TradingSymbolMeta {
  price: number;
  prevPrice: number;
  changePct: number;
}

export interface TradingClassView extends Omit<TradingClassMeta, "markets"> {
  markets: TradingMarketView[];
}

export const TRADING_CLASSES: TradingClassMeta[] = [
  {
    id: "forex",
    label: "Forex",
    noun: "currencies",
    blurb: "Majors and the rupee. Twenty-four hours a day, five days a week.",
    accent: "#4fd8ff",
    ink: "#04131c",
    markets: [
      { symbol: "EURUSD", name: "Euro / US Dollar", basePrice: 1.085 },
      { symbol: "GBPUSD", name: "Pound / US Dollar", basePrice: 1.274 },
      { symbol: "USDJPY", name: "Dollar / Yen", basePrice: 152.4 },
      { symbol: "USDINR", name: "Dollar / Rupee", basePrice: 83.42 },
    ],
  },
  {
    id: "metals",
    label: "Gold & Silver",
    noun: "metals",
    blurb: "The hedge trade — spot gold and silver, long or short.",
    accent: "#ffcb5c",
    ink: "#1c1403",
    markets: [
      { symbol: "XAUUSD", name: "Gold Spot", basePrice: 2385.5 },
      { symbol: "XAGUSD", name: "Silver Spot", basePrice: 29.42 },
    ],
  },
  {
    id: "equities",
    label: "Indian Stocks",
    noun: "stocks",
    blurb: "Large-cap India — Reliance, TCS and HDFC Bank, per share.",
    accent: "#ff8fab",
    ink: "#20060f",
    markets: [
      { symbol: "RELIANCE", name: "Reliance Industries", basePrice: 2938.4 },
      { symbol: "TCS", name: "Tata Consultancy Services", basePrice: 4102.6 },
      { symbol: "HDFCBANK", name: "HDFC Bank", basePrice: 1684.25 },
    ],
  },
  {
    id: "indices",
    label: "Nifty & Bank Nifty",
    noun: "indices",
    blurb: "India's benchmarks in one line — the broad market and its banks.",
    accent: "#b27dff",
    ink: "#120726",
    markets: [
      { symbol: "NIFTY50", name: "Nifty 50", basePrice: 24852.3 },
      { symbol: "BANKNIFTY", name: "Bank Nifty", basePrice: 53210.75 },
    ],
  },
  {
    id: "crypto",
    label: "Crypto",
    noun: "coins",
    blurb: "Bitcoin, Ethereum and Solana — the 24/7 risk barometer.",
    accent: "#f7931a",
    ink: "#1a0e00",
    markets: [
      { symbol: "BTCUSD", name: "Bitcoin", basePrice: 96420 },
      { symbol: "ETHUSD", name: "Ethereum", basePrice: 3418.8 },
      { symbol: "SOLUSD", name: "Solana", basePrice: 214.6 },
    ],
  },
];

export const TRADING_SYMBOLS: string[] = TRADING_CLASSES.flatMap((c) => c.markets.map((m) => m.symbol));

export function tradingClass(id: string): TradingClassMeta | null {
  return TRADING_CLASSES.find((c) => c.id === id) ?? null;
}

export function isTradingClassId(v: string): v is TradingClassId {
  return TRADING_CLASSES.some((c) => c.id === v);
}

/** Decimal places that read naturally for a class's price scale. */
export function priceDecimals(price: number): number {
  if (price >= 1000) return 2;
  if (price >= 10) return 2;
  if (price >= 1) return 4;
  return 6;
}

export function formatPrice(price: number): string {
  const decimals = priceDecimals(price);
  return price.toLocaleString("en-US", { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
}
