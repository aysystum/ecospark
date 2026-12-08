import "server-only";

import type { DemoArenaRound } from "@/lib/arena/demo";
import { ratioToNumber } from "@/lib/arena/math";
import { minesCurrentMultiplier, minesNextMultiplier, type MinesState } from "@/lib/arena/games/mines";
import type { TowerState } from "@/lib/arena/games/tower";
import { hiloCurrentCard, hiloMultiplierRatio, hiloOdds, type HiloState } from "@/lib/arena/games/hilo";
import { legalActions, type BlackjackState } from "@/lib/arena/games/blackjack";

/**
 * Sanitized views of live Arena rounds — everything the client may see while
 * a round is open. The mine layout, the deck order and the shoe stay in the
 * round state until the round settles; these builders are the only path out.
 * The actions import the same builders, so a resumed round renders exactly
 * like one that never left the screen.
 */

export function minesViewOf(round: DemoArenaRound): Record<string, unknown> {
  const st = round.state as MinesState;
  const settled = round.status !== "open";
  return {
    roundId: round.id,
    stake: st.stake,
    mineCount: st.mineCount,
    revealed: [...st.revealed],
    status: st.status,
    nextMultiplier: st.status === "active" ? minesNextMultiplier(st) : null,
    currentMultiplier: minesCurrentMultiplier(st),
    mines: settled ? [...st.mines] : null,
    hitMine: st.hitMine,
    multiplier: st.multiplier,
    payout: st.payout,
  };
}

export function towerViewOf(round: DemoArenaRound): Record<string, unknown> {
  const st = round.state as TowerState;
  const settled = round.status !== "open";
  return {
    roundId: round.id,
    stake: st.stake,
    difficulty: st.difficulty,
    picks: [...st.picks],
    status: st.status,
    multiplier: st.multiplier,
    payout: st.payout,
    traps: settled ? st.traps.map((row) => [...row]) : null,
  };
}

export function hiloViewOf(round: DemoArenaRound): Record<string, unknown> {
  const st = round.state as HiloState;
  const odds = hiloOdds(st);
  return {
    roundId: round.id,
    stake: st.stake,
    currentCard: hiloCurrentCard(st),
    history: st.history.map((h) => ({ guess: h.guess, card: h.card, outcome: h.outcome, winChance: h.winChance })),
    wins: st.wins,
    status: st.status,
    multiplier: ratioToNumber(hiloMultiplierRatio(st)),
    odds: { higher: odds.higher, lower: odds.lower },
    payout: st.payout,
  };
}

export function blackjackViewOf(round: DemoArenaRound): Record<string, unknown> {
  const st = round.state as BlackjackState;
  const settled = round.status !== "open" || st.phase === "settled";
  return {
    roundId: round.id,
    baseStake: st.baseStake,
    totalStake: st.totalStake,
    hands: st.hands.map((h) => ({ cards: [...h.cards], stake: h.stake, doubled: h.doubled, fromSplit: h.fromSplit, done: h.done, outcome: h.outcome })),
    active: st.active,
    dealer: settled ? [...st.dealer] : st.dealer.length > 0 ? [st.dealer[0]] : [],
    phase: st.phase,
    legal: st.phase === "player" ? [...legalActions(st)] : [],
    payout: st.payout,
  };
}

export function roundViewOf(round: DemoArenaRound): Record<string, unknown> {
  switch (round.game) {
    case "mines":
      return minesViewOf(round);
    case "tower":
      return towerViewOf(round);
    case "hilo":
      return hiloViewOf(round);
    case "blackjack":
      return blackjackViewOf(round);
    default:
      return { roundId: round.id, stake: round.stake };
  }
}
