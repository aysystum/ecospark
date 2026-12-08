import { clientIp, rateLimit } from "@/lib/auth/guards";
import { getFeed, getQuotes, isTimeframe } from "@/lib/arena/market-feed";
import { TRADING_CLASSES } from "@/lib/arena/trading";

/**
 * The trading floor's live tape.
 *
 *   /api/arena/market?symbol=BTCUSD&tf=1m  → one symbol's quote and candles
 *   /api/arena/market?all=1                → every symbol's quote (the lobby)
 *
 * Real exchange data, fetched server-side so no venue CORS or key ever reaches
 * the browser. Cached in `lib/arena/market-feed`; a failure answers 200 with
 * `stale: true` and whatever the last good snapshot was, because a chart that
 * keeps its last tape is better than one that empties.
 */

const SEEDS: Record<string, number> = Object.fromEntries(
  TRADING_CLASSES.flatMap((c) => c.markets.map((m) => [m.symbol, m.basePrice])),
);

export async function GET(request: Request) {
  const limit = rateLimit(`tape:${await clientIp()}`, 900, 60_000);
  if (!limit.ok) return Response.json({ error: "Too many tape requests." }, { status: 429 });

  const url = new URL(request.url);
  const all = url.searchParams.get("all");
  const symbol = (url.searchParams.get("symbol") ?? "").toUpperCase();
  const tfParam = url.searchParams.get("tf") ?? "1m";
  const tf = isTimeframe(tfParam) ? tfParam : "1m";

  if (all) {
    const quotes = await getQuotes(SEEDS);
    return Response.json(
      { quotes, at: Date.now() },
      { headers: { "cache-control": "no-store" } },
    );
  }

  if (!symbol || !(symbol in SEEDS)) {
    return Response.json({ error: "Unknown symbol." }, { status: 400 });
  }

  const snap = await getFeed(symbol, tf, SEEDS[symbol]);
  if (!snap) {
    return Response.json({ error: "That market has no tape right now.", symbol }, { status: 503 });
  }
  return Response.json(
    {
      symbol,
      timeframe: snap.timeframe,
      quote: snap.quote,
      candles: snap.candles,
      fetchedAt: snap.fetchedAt,
      stale: Date.now() - snap.quote.at > 15 * 60_000,
    },
    { headers: { "cache-control": "no-store" } },
  );
}
