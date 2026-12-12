import { clientIp, rateLimit } from "@/lib/auth/guards";
import { isSupabaseConfigured } from "@/lib/env";
import { getAdminSupabase } from "@/lib/supabase/admin";
import { callRpcRow, withPg } from "@/lib/supabase/dbpg";
import { defaultOracleParams, oracleStep, ORACLE_TICK_DAYS, ORACLE_TICK_MS, type OracleParams } from "@/lib/arena/oracle";
import { getQuotes } from "@/lib/arena/market-feed";
import { TRADING_CLASSES } from "@/lib/arena/trading";
import { mulberry32 } from "@/lib/three/random";

/**
 * The trading floor's keeper (§20.5).
 *
 * Every desk and every lobby card polls this route. Each call:
 *
 *   1. reads the live exchange print for each market (`lib/arena/market-feed`);
 *   2. posts it through `arena_oracle_tick`, which folds candles, moves the
 *      mark and sweeps liquidations, stops and take-profits server-side —
 *      the same committed path the synthetic oracle used, so settlement stays
 *      authoritative and replayable;
 *   3. only when the venue is unreachable does it fall back to the
 *      mean-reverting jump-diffusion tick, seeded from (market id, bucket) so
 *      the offline sequence is deterministic.
 *
 * A market whose seeded mark is far from the real price is re-anchored through
 * `arena_market_reprice`, which closes what is open at the last mark the desk
 * showed, instead of liquidating every position in one tick.
 */

interface MarketRow {
  id: string;
  symbol: string;
  price: number;
  updated_at: string;
  oracle_config: Record<string, number | string | undefined> | null;
  volatility: number | null;
}

const MAX_TICKS_PER_CALL = 8;
/** Real prints are written at most this often per market; the response still
 *  carries the newest quote on every poll. */
const SYNC_MIN_MS = 4_000;
/** Beyond this relative gap the market is re-anchored, not ticked. */
const REPRICE_GAP = 0.12;

const SEEDS: Record<string, number> = Object.fromEntries(
  TRADING_CLASSES.flatMap((c) => c.markets.map((m) => [m.symbol, m.basePrice])),
);

export async function GET() {
  const limit = rateLimit(`oracle:${await clientIp()}`, 300, 60_000);
  if (!limit.ok) return Response.json({ error: "Too many price requests." }, { status: 429 });

  const now = Date.now();
  const quotes = await getQuotes(SEEDS);

  // No database: still a live tape, so the demo lobby ticks with the real
  // market. Nothing settles here — there is nothing to settle against.
  if (!isSupabaseConfigured) {
    const prices: Record<string, number> = {};
    const sources: Record<string, string> = {};
    for (const [symbol, q] of Object.entries(quotes)) {
      prices[symbol] = q.price;
      sources[symbol] = q.freshness;
    }
    return Response.json({ mode: "demo", prices, sources, at: now });
  }

  let markets: MarketRow[] | null = null;
  const admin = getAdminSupabase();
  if (admin) {
    const { data } = await admin.from("markets").select("id, symbol, price, updated_at, oracle_config, volatility").eq("enabled", true);
    markets = (data ?? null) as MarketRow[] | null;
  } else {
    markets = await withPg(async (db) => {
      const r = await db.query("select id, symbol, price::float8 as price, updated_at, oracle_config, volatility::float8 as volatility from public.markets where enabled = true");
      return r.rows as unknown as MarketRow[];
    });
  }
  if (!markets) return Response.json({ mode: "demo", prices: {}, at: now });

  const prices: Record<string, number> = {};
  const sources: Record<string, string> = {};
  const advanced: string[] = [];
  /** Writes to make once every quote is known: one per market, run together below. */
  const writes: { symbol: string; source: string; price?: number; run: () => Promise<boolean> }[] = [];

  const callTick = async (marketId: string, ticks: { t: number; p: number; v: number }[]): Promise<boolean> => {
    // `arena_oracle_tick` asserts jsonb_typeof(p_ticks) = 'array'. A
    // JSON.stringify'd string arrives as a jsonb *string*, the RPC raises
    // `invalid_ticks`, and — because the failure used to be swallowed here —
    // the mark froze and every open/market call then died on `price_stale`.
    // Pass the array itself; supabase-js serialises it correctly.
    if (admin) {
      const r = await admin.rpc("arena_oracle_tick", { p_market: marketId, p_ticks: ticks });
      if (r.error && process.env.NODE_ENV !== "production") {
        console.error("[arena] oracle tick refused:", r.error.message);
      }
      return !r.error;
    }
    const out = await callRpcRow<{ liquidated?: number }>("arena_oracle_tick", [marketId, ticks]);
    return out != null;
  };

  const callReprice = async (marketId: string, price: number): Promise<boolean> => {
    if (admin) {
      const r = await admin.rpc("arena_market_reprice", { p_market: marketId, p_price: price });
      return !r.error;
    }
    const out = await callRpcRow<{ price?: number }>("arena_market_reprice", [marketId, price]);
    return out != null;
  };

  for (const raw of markets) {
    const stored = Number(raw.price);
    prices[raw.symbol] = stored;
    sources[raw.symbol] = "seeded";
    const last = Date.parse(raw.updated_at);
    const fresh = quotes[raw.symbol];

    // A real print: answer with it immediately, and write it at most every
    // few seconds so a room full of pollers is one tick per market.
    if (fresh && fresh.price > 0) {
      prices[raw.symbol] = fresh.price;
      sources[raw.symbol] = fresh.freshness;
      if (Number.isFinite(last) && now - last >= SYNC_MIN_MS) {
        const gap = stored > 0 ? Math.abs(fresh.price - stored) / stored : 0;
        writes.push({
          symbol: raw.symbol,
          source: fresh.freshness,
          run: () =>
            gap > REPRICE_GAP ? callReprice(raw.id, fresh.price) : callTick(raw.id, [{ t: now, p: fresh.price, v: 0 }]),
        });
      }
      continue;
    }

    // Offline venue: deterministic synthetic tick, as before.
    if (!Number.isFinite(last) || now - last < ORACLE_TICK_MS) continue;
    const bucket = Math.floor(last / ORACLE_TICK_MS);
    const due = Math.min(MAX_TICKS_PER_CALL, Math.floor((now - last) / ORACLE_TICK_MS));
    const params = oracleParamsFor(raw);
    let p = stored;
    const ticks: { t: number; p: number; v: number }[] = [];
    const span = Math.max(now - last, 1);
    for (let i = 1; i <= due; i++) {
      const rng = mulberry32(hashSeed(`${raw.id}:${bucket + i}`));
      p = oracleStep(p, params, ORACLE_TICK_DAYS, rng);
      ticks.push({ t: Math.min(now, last + Math.round((i * span) / due)), p, v: 1 });
    }
    if (ticks.length === 0) continue;
    writes.push({
      symbol: raw.symbol,
      source: "simulated",
      price: ticks[ticks.length - 1].p,
      run: () => callTick(raw.id, ticks),
    });
  }

  // The writes are independent per market, so they go together: a poll over
  // seventeen markets used to pay seventeen sequential round-trips.
  let cursor = 0;
  const worker = async () => {
    while (cursor < writes.length) {
      const write = writes[cursor++];
      if (!(await write.run())) continue;
      if (write.price !== undefined) prices[write.symbol] = write.price;
      sources[write.symbol] = write.source;
      advanced.push(write.symbol);
    }
  };
  await Promise.all(Array.from({ length: Math.min(6, writes.length) }, worker));

  return Response.json({ mode: "live", prices, sources, advanced, at: now });
}

function oracleParamsFor(m: MarketRow): OracleParams {
  const cfg = m.oracle_config ?? {};
  const mu = Number(cfg.mu ?? m.price ?? 100);
  const base = defaultOracleParams(mu);
  return {
    ...base,
    mu,
    kappa: Number(cfg.kappa ?? base.kappa),
    sigma: Number(cfg.sigma ?? m.volatility ?? base.sigma),
    jumpIntensity: Number(cfg.jump_prob != null ? Number(cfg.jump_prob) * 5_760 : base.jumpIntensity),
    jumpScale: Number(cfg.jump_scale ?? base.jumpScale),
  };
}

/** FNV-1a → 32-bit seed for mulberry32. */
function hashSeed(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}
