import "server-only";

/**
 * The trading floor's real market feed.
 *
 * Every symbol the Arena trades has a public exchange listing, so the desk
 * charts and marks the *actual* market instead of a synthetic walk.
 *
 * Quotes come from TradingView's public scanner endpoint first — it streams
 * near-latest prints for FX, COMEX, NSE and crypto in one keyless call, which
 * is what the trading floor's badges promise. Yahoo's chart endpoint supplies
 * the candle *history* (and the quote when TradingView is unreachable), with
 * Coinbase as a crypto spot fallback.
 *
 * Cached per (symbol, timeframe) so a room full of desks polling every few
 * seconds costs one upstream request per cache window, and in-flight requests
 * are shared — a page load with five cards and one open terminal still makes
 * one call per symbol.
 *
 * Nothing here is authoritative for settlement: the keeper route posts these
 * marks through `arena_oracle_tick`, which is what positions settle against.
 */

export type { Timeframe } from "./trading";
import type { Timeframe } from "./trading";

export const TIMEFRAMES: { id: Timeframe; label: string; range: string; ttl: number }[] = [
  { id: "1m", label: "1m", range: "1d", ttl: 12_000 },
  { id: "5m", label: "5m", range: "5d", ttl: 45_000 },
  { id: "15m", label: "15m", range: "5d", ttl: 90_000 },
  { id: "1h", label: "1h", range: "1mo", ttl: 240_000 },
  { id: "1d", label: "1D", range: "1y", ttl: 600_000 },
];

export function isTimeframe(v: string): v is Timeframe {
  return TIMEFRAMES.some((t) => t.id === v);
}

export interface FeedCandle {
  /** Epoch seconds (lightweight-charts' UTCTimestamp). */
  t: number;
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
}

export interface FeedQuote {
  symbol: string;
  price: number;
  prevClose: number;
  change: number;
  changePct: number;
  /** Epoch ms of the last exchange print. */
  at: number;
  /** `live` = printed within the last few minutes, `delayed` = exchange delay. */
  freshness: "live" | "delayed";
  /** Human-readable upstream, for the honest badge in the UI. */
  venue: string;
}

export interface FeedSnapshot {
  quote: FeedQuote;
  candles: FeedCandle[];
  timeframe: Timeframe;
  fetchedAt: number;
}

interface Listing {
  /** TradingView scanner symbol (EXCHANGE:TICKER) — the primary quote. */
  tv: string;
  /** Yahoo Finance chart symbol — candle history and quote fallback. */
  yahoo: string;
  /** Coinbase product, when one exists — a faster spot fallback. */
  coinbase?: string;
  venue: string;
}

/**
 * Arena symbol → real listing. Gold and silver use the COMEX front month
 * (spot XAU/XAG are not served by the public chart endpoint); everything else
 * is the cash market or the index itself.
 */
export const FEED_LISTINGS: Record<string, Listing> = {
  EURUSD: { tv: "FX:EURUSD", yahoo: "EURUSD=X", venue: "FX · TradingView" },
  GBPUSD: { tv: "FX:GBPUSD", yahoo: "GBPUSD=X", venue: "FX · TradingView" },
  USDJPY: { tv: "FX:USDJPY", yahoo: "JPY=X", venue: "FX · TradingView" },
  USDINR: { tv: "FX_IDC:USDINR", yahoo: "INR=X", venue: "FX · TradingView" },
  XAUUSD: { tv: "COMEX:GC1!", yahoo: "GC=F", venue: "COMEX gold · TradingView" },
  XAGUSD: { tv: "COMEX:SI1!", yahoo: "SI=F", venue: "COMEX silver · TradingView" },
  RELIANCE: { tv: "NSE:RELIANCE", yahoo: "RELIANCE.NS", venue: "NSE · TradingView" },
  TCS: { tv: "NSE:TCS", yahoo: "TCS.NS", venue: "NSE · TradingView" },
  HDFCBANK: { tv: "NSE:HDFCBANK", yahoo: "HDFCBANK.NS", venue: "NSE · TradingView" },
  NIFTY50: { tv: "NSE:NIFTY", yahoo: "^NSEI", venue: "NSE · TradingView" },
  BANKNIFTY: { tv: "NSE:BANKNIFTY", yahoo: "^NSEBANK", venue: "NSE · TradingView" },
  BTCUSD: { tv: "BINANCE:BTCUSDT", yahoo: "BTC-USD", coinbase: "BTC-USD", venue: "Crypto · TradingView" },
  ETHUSD: { tv: "BINANCE:ETHUSDT", yahoo: "ETH-USD", coinbase: "ETH-USD", venue: "Crypto · TradingView" },
  SOLUSD: { tv: "BINANCE:SOLUSDT", yahoo: "SOL-USD", coinbase: "SOL-USD", venue: "Crypto · TradingView" },
};

export function feedSymbols(): string[] {
  return Object.keys(FEED_LISTINGS);
}

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const HOSTS = ["https://query1.finance.yahoo.com", "https://query2.finance.yahoo.com"];

/* ── Cache ──────────────────────────────────────────────────────────────── */

const cache = new Map<string, FeedSnapshot>();
const inflight = new Map<string, Promise<FeedSnapshot | null>>();
/** A symbol that just failed is not retried for this long, so a dead upstream
 *  costs one timeout rather than one per poll. */
const cooldown = new Map<string, number>();
const COOLDOWN_MS = 20_000;

function ttlFor(tf: Timeframe): number {
  return TIMEFRAMES.find((t) => t.id === tf)?.ttl ?? 15_000;
}

/** Last good snapshot for a symbol on any timeframe — the graceful fallback. */
function lastSnapshot(symbol: string): FeedSnapshot | null {
  let best: FeedSnapshot | null = null;
  for (const [key, snap] of cache) {
    if (!key.startsWith(`${symbol}|`)) continue;
    if (!best || snap.fetchedAt > best.fetchedAt) best = snap;
  }
  return best;
}

/* ── Upstream ───────────────────────────────────────────────────────────── */

interface YahooChart {
  chart?: {
    result?: {
      meta?: {
        regularMarketPrice?: number;
        chartPreviousClose?: number;
        previousClose?: number;
        regularMarketTime?: number;
        currency?: string;
      };
      timestamp?: number[];
      indicators?: { quote?: { open?: (number | null)[]; high?: (number | null)[]; low?: (number | null)[]; close?: (number | null)[]; volume?: (number | null)[] }[] };
    }[];
    error?: { code?: string; description?: string } | null;
  };
}

async function fetchYahoo(yahoo: string, tf: Timeframe): Promise<FeedSnapshot | null> {
  const range = TIMEFRAMES.find((t) => t.id === tf)?.range ?? "1d";
  const path = `/v8/finance/chart/${encodeURIComponent(yahoo)}?interval=${tf}&range=${range}&includePrePost=false`;
  for (const host of HOSTS) {
    try {
      const res = await fetch(host + path, {
        cache: "no-store",
        signal: AbortSignal.timeout(7_000),
        headers: { "user-agent": UA, accept: "application/json" },
      });
      if (!res.ok) continue;
      const json = (await res.json()) as YahooChart;
      const result = json.chart?.result?.[0];
      if (!result) continue;
      const meta = result.meta ?? {};
      const stamps = result.timestamp ?? [];
      const q = result.indicators?.quote?.[0] ?? {};
      const candles: FeedCandle[] = [];
      for (let i = 0; i < stamps.length; i++) {
        const close = q.close?.[i];
        if (close == null || !Number.isFinite(close)) continue;
        const open = q.open?.[i] ?? close;
        const high = q.high?.[i] ?? close;
        const low = q.low?.[i] ?? close;
        candles.push({
          t: Math.floor(stamps[i]),
          o: open,
          h: Math.max(high, open, close),
          l: Math.min(low, open, close),
          c: close,
          v: Number(q.volume?.[i]) || 0,
        });
      }
      if (candles.length === 0) continue;
      const last = candles[candles.length - 1];
      const price = Number(meta.regularMarketPrice) || last.c;
      const prevClose = Number(meta.chartPreviousClose ?? meta.previousClose) || candles[0].o;
      const at = (Number(meta.regularMarketTime) || last.t) * 1000;
      return {
        quote: {
          symbol: "",
          price,
          prevClose,
          change: price - prevClose,
          changePct: prevClose > 0 ? ((price - prevClose) / prevClose) * 100 : 0,
          at,
          freshness: Date.now() - at < 4 * 60_000 ? "live" : "delayed",
          venue: "",
        },
        candles,
        timeframe: tf,
        fetchedAt: Date.now(),
      };
    } catch {
      // try the next host
    }
  }
  return null;
}

/* ── TradingView: the primary quote ─────────────────────────────────────── */

interface TVQuote {
  price: number;
  changePct: number;
  changeAbs: number;
  asOf: number;
}

/**
 * One keyless call to TradingView's public scanner returns a *streaming*
 * near-latest print for any listed symbol across FX, COMEX, NSE and crypto.
 * It is the floor's primary quote; any failure is silent so the caller can
 * fall through to the candle history or a spot source.
 */
async function fetchTradingView(tvSymbol: string): Promise<TVQuote | null> {
  try {
    const url =
      "https://scanner.tradingview.com/symbol?symbol=" +
      encodeURIComponent(tvSymbol) +
      "&fields=close,change,change_abs,update_mode";
    const res = await fetch(url, {
      cache: "no-store",
      signal: AbortSignal.timeout(6_000),
      headers: { "user-agent": UA, accept: "application/json" },
    });
    if (!res.ok) return null;
    const j = (await res.json()) as { close?: number; change?: number; change_abs?: number };
    const price = Number(j.close);
    if (!Number.isFinite(price) || price <= 0) return null;
    return {
      price,
      changePct: Number(j.change) || 0,
      changeAbs: Number(j.change_abs) || 0,
      // The scanner does not stamp a print time; a successful read is current
      // enough to call live, and the badge says which venue answered.
      asOf: Date.now(),
    };
  } catch {
    return null;
  }
}

/** Crypto spot, straight from the exchange — used only when Yahoo is unreachable. */
async function fetchCoinbase(product: string): Promise<number | null> {
  try {
    const res = await fetch(`https://api.coinbase.com/v2/prices/${product}/spot`, {
      cache: "no-store",
      signal: AbortSignal.timeout(5_000),
      headers: { accept: "application/json" },
    });
    if (!res.ok) return null;
    const json = (await res.json()) as { data?: { amount?: string } };
    const n = Number(json.data?.amount);
    return Number.isFinite(n) && n > 0 ? n : null;
  } catch {
    return null;
  }
}

/** A flat synthetic history at `price`, used when an upstream has no candles
 *  (a market that has not opened yet). It is labelled `delayed` so the UI can
 *  say so rather than pretend. */
function flatSeries(price: number, tf: Timeframe, symbol: string, venue: string, minutes = 60): FeedSnapshot {
  const bucket = { "1m": 60, "5m": 300, "15m": 900, "1h": 3600, "1d": 86400 }[tf];
  const now = Math.floor(Date.now() / 1000 / bucket) * bucket;
  const candles: FeedCandle[] = [];
  for (let i = minutes - 1; i >= 0; i--) candles.push({ t: now - i * bucket, o: price, h: price, l: price, c: price, v: 0 });
  return {
    quote: { symbol, price, prevClose: price, change: 0, changePct: 0, at: Date.now(), freshness: "delayed", venue },
    candles,
    timeframe: tf,
    fetchedAt: Date.now(),
  };
}

/**
 * One symbol's quote + candles, cached. Returns the last good snapshot for any
 * timeframe when the upstream is down, so a chart never blanks mid-session.
 */
export async function getFeed(symbol: string, tf: Timeframe = "1m", seedPrice = 0): Promise<FeedSnapshot | null> {
  const listing = FEED_LISTINGS[symbol];
  if (!listing) return null;
  const key = `${symbol}|${tf}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.fetchedAt < ttlFor(tf)) return decorate(hit, symbol, listing.venue);

  const blocked = cooldown.get(`${symbol}|${tf}`);
  if (blocked && Date.now() < blocked) {
    const stale = hit ?? lastSnapshot(symbol);
    if (stale) return decorate(stale, symbol, listing.venue);
    return seedPrice > 0 ? flatSeries(seedPrice, tf, symbol, listing.venue) : null;
  }

  const pending = inflight.get(key);
  if (pending) return pending;

  const task = (async () => {
    // Both in parallel: TradingView owns the headline quote, Yahoo owns the
    // candle history a chart needs. Whichever answers, the caller gets a desk.
    const [tv, snap] = await Promise.all([fetchTradingView(listing.tv), fetchYahoo(listing.yahoo, tf)]);
    if (snap) {
      if (tv) {
        // Overlay the fresher print onto the history's quote block.
        snap.quote.price = tv.price;
        snap.quote.change = tv.changeAbs;
        snap.quote.changePct = tv.changePct;
        snap.quote.prevClose = tv.price - tv.changeAbs;
        snap.quote.at = tv.asOf;
        snap.quote.freshness = "live";
        snap.quote.venue = listing.venue;
      }
      cache.set(key, snap);
      return snap;
    }
    if (tv) {
      // No history available, but the market price is real: chart it flat at
      // the true last print rather than inventing a series.
      const flat = flatSeries(tv.price, tf, symbol, listing.venue);
      flat.quote.prevClose = tv.price - tv.changeAbs;
      flat.quote.change = tv.changeAbs;
      flat.quote.changePct = tv.changePct;
      flat.quote.freshness = "live";
      cache.set(key, flat);
      return flat;
    }
    // Crypto has a second, faster source; everything else falls back to the
    // last mark we saw, then to the seeded price.
    if (listing.coinbase) {
      const spot = await fetchCoinbase(listing.coinbase);
      if (spot) {
        const prev = lastSnapshot(symbol);
        const flat = flatSeries(spot, tf, symbol, `${listing.venue} · Coinbase`);
        if (prev) {
          flat.quote.prevClose = prev.quote.prevClose;
          flat.quote.change = spot - prev.quote.prevClose;
          flat.quote.changePct = prev.quote.prevClose > 0 ? ((spot - prev.quote.prevClose) / prev.quote.prevClose) * 100 : 0;
        } else {
          flat.quote.prevClose = spot;
          flat.quote.change = 0;
        }
        flat.quote.freshness = "live";
        cache.set(key, flat);
        return flat;
      }
    }
    cooldown.set(`${symbol}|${tf}`, Date.now() + COOLDOWN_MS);
    const stale = hit ?? lastSnapshot(symbol);
    if (stale) return stale;
    return seedPrice > 0 ? flatSeries(seedPrice, tf, symbol, listing.venue) : null;
  })().finally(() => inflight.delete(key));

  inflight.set(key, task);
  const out = await task;
  return out ? decorate(out, symbol, listing.venue) : null;
}

/** Quotes are stored symbol-less so one snapshot can serve any caller. */
function decorate(snap: FeedSnapshot, symbol: string, venue: string): FeedSnapshot {
  return { ...snap, quote: { ...snap.quote, symbol, venue: snap.quote.venue || venue } };
}

/** Just the mark, for the keeper route. */
export async function getQuote(symbol: string, seedPrice = 0): Promise<FeedQuote | null> {
  const snap = await getFeed(symbol, "1m", seedPrice);
  return snap ? snap.quote : null;
}

/** Every arena symbol in parallel; failures are simply absent from the map. */
export async function getQuotes(seeds: Record<string, number> = {}): Promise<Record<string, FeedQuote>> {
  const symbols = feedSymbols();
  const out: Record<string, FeedQuote> = {};
  const results = await Promise.all(symbols.map((s) => getQuote(s, seeds[s] ?? 0).catch(() => null)));
  results.forEach((q, i) => {
    if (q) out[symbols[i]] = q;
  });
  return out;
}
