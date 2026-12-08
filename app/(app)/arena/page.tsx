import { Suspense } from "react";
import { connection } from "next/server";
import type { Metadata } from "next";
import { isDemoMode } from "@/lib/env";
import { readDemoSession, walletView } from "@/lib/demo/session";
import { arenaGate, arenaSlice, casinoMaxBet, seedView, sessionReminderDue, statsView } from "@/lib/arena/demo";
import { roundViewOf } from "@/lib/arena/round-views";
import { liveRecentBets, userSeedView, type UserSeedView } from "@/lib/arena/live";
import { liveOpenRounds } from "@/lib/arena/live-resume";
import { getServerSupabase } from "@/lib/supabase/server";
import type { ArenaPageData } from "@/lib/arena/views";
import { TRADING_CLASSES, TRADING_SYMBOLS, type TradingClassView } from "@/lib/arena/trading";
import { ArenaView } from "@/components/arena/ArenaView";
import { Skeleton } from "@/components/ui/Skeleton";

/** Per-request route: render on demand rather than blocking the prerender. */
export const instant = false;

export const metadata: Metadata = {
  title: "Arena",
  description: "Ten provably fair games, played only with earned Spark. Sapling tier and 18+.",
};

export default function ArenaPage() {
  return (
    <Suspense fallback={<ArenaSkeleton />}>
      <Arena />
    </Suspense>
  );
}

/**
 * The Arena loads in one shot: the committed seed pair (hash only), this
 * session's stats, the recent-bet feed and any open round to resume — with
 * the same sanitized views the actions return, so a resumed round renders
 * exactly like one that never left the screen.
 */
async function Arena() {
  // Resolve the request boundary before any concurrent read, or a prerender
  // can reach a time read (the oracle's staleness check) too early.
  await connection();
  const [data, trading] = await Promise.all([loadArena(), loadTradingCards()]);
  return <ArenaView initial={data} trading={trading} />;
}

/**
 * The trading floor's five cards. Marks come from the `markets` rows the
 * oracle advances; if the read fails (offline, demo) the seeded base prices
 * stand in, so the lobby never renders an empty trading section.
 */
async function loadTradingCards(): Promise<TradingClassView[]> {
  const base: TradingClassView[] = TRADING_CLASSES.map((c) => ({
    ...c,
    markets: c.markets.map((m) => ({ ...m, price: m.basePrice, prevPrice: m.basePrice, changePct: 0 })),
  }));
  if (isDemoMode) return base;
  const supabase = await getServerSupabase();
  if (!supabase) return base;
  const { data } = await supabase.from("markets").select("symbol, price, prev_price").in("symbol", TRADING_SYMBOLS);
  if (!data) return base;
  const rows = new Map(data.map((r) => [String(r.symbol), r]));
  return base.map((c) => ({
    ...c,
    markets: c.markets.map((m) => {
      const row = rows.get(m.symbol);
      const price = row ? Number(row.price) : m.basePrice;
      const prevPrice = row?.prev_price == null ? price : Number(row.prev_price);
      return { ...m, price, prevPrice, changePct: prevPrice > 0 ? ((price - prevPrice) / prevPrice) * 100 : 0 };
    }),
  }));
}

/**
 * Live: the committed pair (hash only) from the user's own RPC, the wallet,
 * and the recent settled bets under RLS. Open stateful rounds read from
 * casino_bets; a resumable round is surfaced to its game on mount.
 */
async function loadLiveArena(): Promise<ArenaPageData | null> {
  const supabase = await getServerSupabase();
  if (!supabase) return null;
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return null;
  const { data: profile } = await supabase.rpc("get_my_profile");
  const tier = Number((profile as { tier?: number } | null)?.tier ?? 0);
  const [walletRes, seed, bets, openRounds] = await Promise.all([
    supabase.from("wallets").select("balance, locked").eq("user_id", auth.user.id).maybeSingle(),
    userSeedView(),
    liveRecentBets(auth.user.id),
    liveOpenRounds(auth.user.id),
  ]);
  const w = (walletRes.data ?? { balance: 0, locked: 0 }) as { balance: number; locked: number };
  const excluded = String((profile as { self_excluded_until?: string | null } | null)?.self_excluded_until ?? "");
  const excludedNow = excluded && excluded !== "infinity" ? Date.parse(excluded) > Date.now() : excluded === "infinity";
  const seedViewLive: UserSeedView | null = seed;
  // The bar must agree with itself: net, wagered, best win and RTP all come
  // from the same settled bets, so "Net +202" can never sit over "Wagered 0".
  const staked = bets.reduce((a, b) => a + Number(b.stake), 0);
  const returnedSum = bets.reduce((a, b) => a + Number(b.payout), 0);
  const deltas = bets.map((b) => Number(b.payout) - Number(b.stake));
  return {
    mode: "live",
    eligible: !excludedNow,
    gateReason: excludedNow ? "excluded" : tier < 1 ? "tier" : null,
    balance: { balance: Number(w.balance), locked: Number(w.locked) },
    maxBet: casinoMaxBet((Math.min(5, Math.max(0, tier))) as never),
    seed: seedViewLive
      ? { serverSeedHash: seedViewLive.serverSeedHash, clientSeed: seedViewLive.clientSeed, nonce: seedViewLive.nonce, createdAt: seedViewLive.createdAt }
      : { serverSeedHash: "", clientSeed: "", nonce: 0, createdAt: new Date().toISOString() },
    stats: {
      wagered: staked,
      won: returnedSum,
      plays: bets.length,
      net: returnedSum - staked,
      bestWin: deltas.length ? Math.max(0, ...deltas) : 0,
      worstLoss: deltas.length ? Math.min(0, ...deltas) : 0,
      sessionRtp: staked > 0 ? (returnedSum / staked) * 100 : null,
    },
    bets: bets as never,
    revealed: [],
    crash: null,
    openRounds,
    reminder: false,
  };
}

async function loadArena(): Promise<ArenaPageData> {
  await connection();
  if (!isDemoMode) {
    const data = await loadLiveArena();
    if (data) return data;
  }
  const s = await readDemoSession();
  const wallet = walletView(s);
  const slice = arenaSlice(s);
  const gate = arenaGate(s);

  const openRounds = slice.rounds
    .filter((r) => r.status === "open" && r.game !== "crash")
    .map((r) => ({ game: r.game as "mines" | "tower" | "hilo" | "blackjack", roundId: r.id, view: roundViewOf(r) }));

  const crashRound = slice.rounds.find((r) => r.status === "open" && r.game === "crash");
  const crashState = crashRound ? (crashRound.state as { autoCashOut: number | null }) : null;

  return {
    mode: isDemoMode ? "demo" : "live",
    eligible: gate.ok,
    gateReason: gate.ok ? null : gate.reason,
    balance: { balance: wallet.balance, locked: wallet.locked },
    maxBet: casinoMaxBet(wallet.tier),
    seed: seedView(slice.seed),
    stats: statsView(slice),
    bets: slice.bets.map((b) => ({ ...b })),
    revealed: slice.revealed.map((r) => ({ ...r })),
    crash: crashRound && crashState
      ? { roundId: crashRound.id, stake: crashRound.stake, startedAt: crashRound.startedAt, autoCashOut: crashState.autoCashOut }
      : null,
    openRounds,
    reminder: sessionReminderDue(slice),
  };
}

function ArenaSkeleton() {
  return (
    <div className="mx-auto max-w-[1400px] px-4 pb-16 pt-6" aria-busy="true" aria-label="Loading the Arena">
      <Skeleton className="h-36 w-full rounded-3xl" />
      <div className="mt-5 grid grid-cols-5 gap-2 md:grid-cols-10">
        {Array.from({ length: 10 }, (_, i) => (
          <Skeleton key={i} className="h-16 rounded-2xl" />
        ))}
      </div>
      <div className="mt-5 grid gap-5 xl:grid-cols-[1fr_340px]">
        <Skeleton className="h-[420px] rounded-3xl" />
        <Skeleton className="h-64 rounded-3xl" />
      </div>
    </div>
  );
}
