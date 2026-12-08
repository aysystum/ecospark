import { fairFloatSource } from "@/lib/arena/fair";
import { ratioToNumber } from "@/lib/arena/math";
import { minesMultiplier } from "@/lib/arena/games/mines";
import { cashOutTower, pickTowerTile, startTower, type TowerDifficulty } from "@/lib/arena/games/tower";
import { cashOutHilo, guessHilo, hiloCurrentCard, hiloMultiplierRatio, hiloOdds, startHilo } from "@/lib/arena/games/hilo";
import { applyAction, deal, legalActions } from "@/lib/arena/games/blackjack";
import { openRoundSecret } from "@/lib/arena/live";
import { getServerSupabase } from "@/lib/supabase/server";

/**
 * Resuming live rounds.
 *
 * A stateful round is dealt and decided on the server; the client only ever
 * holds a view. If someone reloads mid-round the bet stays `open` and its
 * stake stays locked — so the Arena page rebuilds the same view here by
 * replaying the recorded moves against the committed seed. Nothing secret
 * leaks: mines and tower traps stay `null` until the round settles, and
 * blackjack keeps the dealer's hole card hidden.
 */

export interface OpenRound {
  game: "mines" | "tower" | "hilo" | "blackjack";
  roundId: string;
  view: Record<string, unknown>;
}

type Move = Record<string, unknown>;

const TILES = 25;

function minesView(roundId: string, stake: number, mineCount: number, revealed: number[], mineCountRaw: number) {
  const k = revealed.length;
  return {
    roundId,
    stake,
    mineCount,
    revealed,
    status: "active",
    nextMultiplier: k + 1 > TILES - mineCountRaw ? null : minesMultiplier(mineCountRaw, k + 1),
    currentMultiplier: k === 0 ? 1 : minesMultiplier(mineCountRaw, k),
    mines: null,
    hitMine: null,
    multiplier: 0,
    payout: 0,
  };
}

export async function liveOpenRounds(userId: string): Promise<OpenRound[]> {
  const supabase = await getServerSupabase();
  if (!supabase) return [];

  const { data } = await supabase
    .from("casino_bets")
    .select("id, casino_games(slug)")
    .eq("user_id", userId)
    .eq("state", "open")
    .order("created_at", { ascending: false })
    .limit(4);

  const rows = (data ?? []) as { id: string; casino_games: { slug: string } | { slug: string }[] | null }[];
  const out: OpenRound[] = [];

  for (const row of rows) {
    const secret = await openRoundSecret(userId, row.id);
    if ("error" in secret) continue;
    const moves = Array.isArray(secret.outcome.moves) ? (secret.outcome.moves as Move[]) : [];
    const source = fairFloatSource(secret.seed);

    if (secret.game === "mines") {
      const mineCount = Number(secret.params.mines ?? 3);
      const revealed = Array.isArray(secret.outcome.revealed) ? (secret.outcome.revealed as number[]) : [];
      out.push({ game: "mines", roundId: row.id, view: minesView(row.id, secret.stake, mineCount, revealed, mineCount) });
      continue;
    }

    if (secret.game === "tower") {
      let st = startTower(String(secret.params.difficulty ?? "medium") as TowerDifficulty, secret.stake, source);
      for (const m of moves) st = "cashout" in m ? cashOutTower(st) : pickTowerTile(st, Number(m.t));
      if (st.status !== "active") continue;
      out.push({
        game: "tower",
        roundId: row.id,
        view: {
          roundId: row.id,
          stake: secret.stake,
          difficulty: String(secret.params.difficulty ?? "medium"),
          picks: [...st.picks],
          status: st.status,
          multiplier: st.multiplier,
          payout: 0,
          traps: null,
        },
      });
      continue;
    }

    if (secret.game === "hilo") {
      let st = startHilo(secret.stake, source);
      for (const m of moves) st = "cashout" in m ? cashOutHilo(st) : guessHilo(st, String(m.g) as "higher" | "lower");
      if (st.status !== "active") continue;
      const odds = hiloOdds(st);
      out.push({
        game: "hilo",
        roundId: row.id,
        view: {
          roundId: row.id,
          stake: st.stake,
          currentCard: hiloCurrentCard(st),
          history: st.history.map((h) => ({ guess: h.guess, card: h.card, outcome: h.outcome, winChance: h.winChance })),
          wins: st.wins,
          status: st.status,
          multiplier: ratioToNumber(hiloMultiplierRatio(st)),
          odds: { higher: odds.higher, lower: odds.lower },
          payout: 0,
        },
      });
      continue;
    }

    if (secret.game === "blackjack") {
      let st = deal(secret.stake, source);
      for (const m of moves) st = applyAction(st, String(m.a) as "hit" | "stand" | "double" | "split");
      if (st.phase !== "player") continue;
      out.push({
        game: "blackjack",
        roundId: row.id,
        view: {
          roundId: row.id,
          baseStake: st.baseStake,
          totalStake: st.totalStake,
          hands: st.hands.map((h) => ({ cards: [...h.cards], stake: h.stake, doubled: h.doubled, fromSplit: h.fromSplit, done: h.done, outcome: h.outcome })),
          active: st.active,
          dealer: st.dealer.length > 0 ? [st.dealer[0]] : [],
          phase: st.phase,
          legal: [...legalActions(st)],
          payout: 0,
        },
      });
    }
  }

  return out;
}
