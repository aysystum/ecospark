"use server";

import { LIVE_ERROR_MAP } from "@/lib/arena/live-errors";
import { fairFloatSource, type FloatSource } from "@/lib/arena/fair";
import { playDice } from "@/lib/arena/games/dice";
import { playLimbo } from "@/lib/arena/games/limbo";
import { playPlinko, plinkoPaytable } from "@/lib/arena/games/plinko";
import { playKeno } from "@/lib/arena/games/keno";
import { playWheel, wheelLayout } from "@/lib/arena/games/wheel";
import { cashOutMines, minesCurrentMultiplier, minesNextMultiplier, revealMinesTile, startMines } from "@/lib/arena/games/mines";
import { cashOutTower, pickTowerTile, startTower, type TowerDifficulty } from "@/lib/arena/games/tower";
import { cashOutHilo, guessHilo, hiloCurrentCard, hiloMultiplierRatio, hiloOdds, startHilo } from "@/lib/arena/games/hilo";
import { applyAction, deal, legalActions } from "@/lib/arena/games/blackjack";
import { ratioToNumber } from "@/lib/arena/math";
import {
  applyMove,
  liveSeed,
  liveStream,
  liveWallet,
  openRoundSecret,
  placeBet,
  userRotateSeed,
  userSeedView,
  userSetClientSeed,
  type LiveSeed,
} from "@/lib/arena/live";
import { crashPoint, crashMultiplierAt } from "@/lib/arena/games/crash";
import type { ActionResult } from "./actions";

/**
 * Live Arena implementations (§4.3, §20) — the client renders, Postgres owns
 * the money. Outcomes are computed by the same pure lib from the committed
 * seed, then handed to the arena_srv_* RPCs, which re-validate seed
 * currency, nonce, caps, eligibility and the ledger before anything lands.
 */


function liveNote(message: string): string {
  return LIVE_ERROR_MAP[message] ?? "The table refused that — try again in a moment.";
}

async function liveAuth(): Promise<{ userId: string } | { error: string }> {
  const { getServerSupabase } = await import("@/lib/supabase/server");
  const supabase = await getServerSupabase();
  if (!supabase) return { error: "The live Arena needs the Supabase project connected." };
  const { data } = await supabase.auth.getUser();
  if (!data.user) return { error: "Please sign in again." };
  return { userId: data.user.id };
}

/** One instant bet live: play locally with the committed seed, settle atomically. */
async function liveInstant(
  game: string,
  stake: number,
  play: (source: FloatSource, stake: number) => { multiplier: number; payout: number; detail: Record<string, unknown>; note: string },
): Promise<ActionResult> {
  const gate = await liveAuth();
  if ("error" in gate) return { ok: false, error: gate.error };
  const seed = await liveSeed(gate.userId);
  if (!seed) return { ok: false, error: "The fairness seed isn't ready — try again in a moment." };
  const { nonce, source } = liveStream(seed);
  const r = play(source, stake);
  const placed = await placeBet({
    userId: gate.userId,
    game,
    seed,
    stake,
    params: { note: r.note },
    outcome: r.detail,
    state: "settled",
    payout: r.payout,
    multiplier: r.multiplier,
    idempotencyKey: `instant:${game}:${nonce}`,
  });
  if (!placed.ok) return { ok: false, error: liveNote(placed.error) };
  const balance = await liveWallet(gate.userId);
  return {
    ok: true,
    balance,
    reminder: false,
    bet: { id: placed.betId, game: game as never, stake, multiplier: r.multiplier, payout: r.payout, nonce, createdAt: new Date().toISOString(), detail: r.detail },
  };
}

/* ── Instant games ─────────────────────────────────────────────────────── */

export async function diceLive(input: { target: number; direction: "under" | "over"; stake: number }): Promise<ActionResult> {
  return liveInstant("dice", input.stake, (source, s) => {
    const r = playDice({ target: input.target, direction: input.direction }, source, s);
    return {
      multiplier: r.multiplier,
      payout: r.payout,
      note: `rolled ${r.roll.toFixed(2)} ${input.direction} ${input.target}`,
      detail: { roll: r.roll, target: r.target, direction: r.direction, winChance: r.winChance, winMultiplier: r.winMultiplier, win: r.win },
    };
  });
}

export async function limboLive(input: { target: number; stake: number }): Promise<ActionResult> {
  return liveInstant("limbo", input.stake, (source, s) => {
    const r = playLimbo({ target: input.target }, source, s);
    return { multiplier: r.multiplier, payout: r.payout, note: `${r.result.toFixed(2)}× vs ${input.target}×`, detail: { result: r.result, target: r.target, winChance: r.winChance, win: r.win } };
  });
}

export async function plinkoLive(input: { rows: 8 | 12 | 16; risk: "low" | "medium" | "high"; stake: number }): Promise<ActionResult> {
  const table = plinkoPaytable(input.rows, input.risk);
  return liveInstant("plinko", input.stake, (source, s) => {
    const r = playPlinko({ rows: input.rows, risk: input.risk }, source, s);
    return {
      multiplier: r.multiplier,
      payout: r.payout,
      note: `bucket ${r.bucket} — ${r.multiplier}×`,
      detail: { rows: input.rows, risk: input.risk, path: [...r.path], bucket: r.bucket, landingMultiplier: table[r.bucket] },
    };
  });
}

export async function kenoLive(input: { picks: number[]; stake: number }): Promise<ActionResult> {
  return liveInstant("keno", input.stake, (source, s) => {
    const r = playKeno({ picks: input.picks }, source, s);
    return { multiplier: r.multiplier, payout: r.payout, note: `${r.hitCount} of ${input.picks.length}`, detail: { picks: [...r.picks], drawn: [...r.drawn], hits: [...r.hits], hitCount: r.hitCount } };
  });
}

export async function wheelLive(input: { segments: 10 | 20 | 50; risk: "low" | "medium" | "high"; stake: number }): Promise<ActionResult> {
  return liveInstant("wheel", input.stake, (source, s) => {
    const r = playWheel({ segments: input.segments, risk: input.risk }, source, s);
    return {
      multiplier: r.multiplier,
      payout: r.payout,
      note: `segment ${r.segment} — ${r.multiplier}×`,
      detail: { segments: input.segments, risk: input.risk, segment: r.segment, landingMultiplier: wheelLayout(input.segments, input.risk)[r.segment] },
    };
  });
}

/* ── Stateful rounds ─────────────────────────────────────────────────────
 * One move live: fetch the open round with its plaintext seed, replay the
 * recorded moves exactly (the same floats), apply the new one, and hand the
 * appended outcome to the RPC. The moves array IS the audit trail.
 */

type Move = Record<string, unknown>;

interface ReplayOutcome {
  outcome: Record<string, unknown>;
  state: "open" | "settled";
  payout: number;
  multiplier: number;
  extraStake: number;
  view: Record<string, unknown>;
  settled: boolean;
}

async function liveMove(betId: string, replay: (seed: LiveSeed, stake: number, params: Record<string, unknown>, moves: Move[], next: Move) => ReplayOutcome, next: Move): Promise<ActionResult> {
  const gate = await liveAuth();
  if ("error" in gate) return { ok: false, error: gate.error };
  const secret = await openRoundSecret(gate.userId, betId);
  if ("error" in secret) return { ok: false, error: liveNote(secret.error) };
  const moves = Array.isArray(secret.outcome.moves) ? (secret.outcome.moves as Move[]) : [];
  const r = replay(secret.seed, secret.stake, secret.params, moves, next);
  const moved = await applyMove({
    userId: gate.userId,
    betId,
    movesSoFar: moves.length,
    outcome: r.outcome,
    extraStake: r.extraStake,
    state: r.state,
    payout: r.payout,
    multiplier: r.multiplier,
  });
  if (!moved.ok) return { ok: false, error: liveNote(moved.error) };
  const balance = await liveWallet(gate.userId);
  const result: ActionResult = { ok: true, balance, reminder: false, view: r.view };
  if (r.settled) {
    result.bet = { id: betId, game: secret.game as never, stake: secret.stake, multiplier: r.multiplier, payout: r.payout, nonce: 0, createdAt: secret.createdAt, detail: r.outcome };
    result.settled = { win: r.payout > 0 };
  }
  return result;
}

/* ── Mines ─────────────────────────────────────────────────────────────── */

export async function minesStartLive(input: { mines: number; stake: number }): Promise<ActionResult> {
  const gate = await liveAuth();
  if ("error" in gate) return { ok: false, error: gate.error };
  const seed = await liveSeed(gate.userId);
  if (!seed) return { ok: false, error: "The fairness seed isn't ready — try again in a moment." };
  const { nonce, source } = liveStream(seed);
  const st = startMines(input.mines, input.stake, source);
  const placed = await placeBet({
    userId: gate.userId,
    game: "mines",
    seed,
    stake: input.stake,
    params: { mines: input.mines },
    outcome: { moves: [] },
    state: "open",
    payout: 0,
    multiplier: 0,
    idempotencyKey: `round:mines:${nonce}`,
  });
  if (!placed.ok) return { ok: false, error: liveNote(placed.error) };
  const balance = await liveWallet(gate.userId);
  return {
    ok: true,
    balance,
    reminder: false,
    view: { roundId: placed.betId, stake: input.stake, mineCount: input.mines, revealed: [], status: "active", nextMultiplier: null, currentMultiplier: 1, mines: null, hitMine: null, multiplier: 0, payout: 0 },
  };
}

export async function minesRevealLive(input: { roundId: string; tile: number }): Promise<ActionResult> {
  return liveMove(input.roundId, (seed, stake, params, moves, next) => {
    const source = fairFloatSource({ serverSeed: seed.serverSeed, clientSeed: seed.clientSeed, nonce: seed.nonce });
    let st = startMines(Number(params.mines ?? 3), stake, source);
    for (const m of [...moves, next]) st = "cashout" in m ? cashOutMines(st) : revealMinesTile(st, Number(m.t));
    const settled = st.status !== "active";
    return {
      outcome: { moves: [...moves, next], mines: [...st.mines], hitMine: st.hitMine, revealed: [...st.revealed] },
      state: settled ? "settled" : "open",
      payout: st.payout,
      multiplier: st.multiplier,
      extraStake: 0,
      view: { roundId: input.roundId, stake, mineCount: Number(params.mines ?? 3), revealed: [...st.revealed], status: st.status, nextMultiplier: st.status === "active" ? minesNextMultiplier(st) : null, currentMultiplier: minesCurrentMultiplier(st), mines: settled ? [...st.mines] : null, hitMine: st.hitMine, multiplier: st.multiplier, payout: st.payout },
      settled,
    };
  }, { t: input.tile });
}

export async function minesCashOutLive(input: { roundId: string }): Promise<ActionResult> {
  return liveMove(input.roundId, (seed, stake, params, moves, next) => {
    const source = fairFloatSource({ serverSeed: seed.serverSeed, clientSeed: seed.clientSeed, nonce: seed.nonce });
    let st = startMines(Number(params.mines ?? 3), stake, source);
    for (const m of [...moves, next]) st = "cashout" in m ? cashOutMines(st) : revealMinesTile(st, Number(m.t));
    const settled = st.status !== "active";
    return {
      outcome: { moves: [...moves, next], mines: [...st.mines], revealed: [...st.revealed] },
      state: settled ? "settled" : "open",
      payout: st.payout,
      multiplier: st.multiplier,
      extraStake: 0,
      view: { roundId: input.roundId, stake, mineCount: Number(params.mines ?? 3), revealed: [...st.revealed], status: st.status, nextMultiplier: st.status === "active" ? minesNextMultiplier(st) : null, currentMultiplier: minesCurrentMultiplier(st), mines: settled ? [...st.mines] : null, hitMine: st.hitMine, multiplier: st.multiplier, payout: st.payout },
      settled,
    };
  }, { cashout: true });
}

/* ── Tower ─────────────────────────────────────────────────────────────── */

export async function towerStartLive(input: { difficulty: TowerDifficulty; stake: number }): Promise<ActionResult> {
  const gate = await liveAuth();
  if ("error" in gate) return { ok: false, error: gate.error };
  const seed = await liveSeed(gate.userId);
  if (!seed) return { ok: false, error: "The fairness seed isn't ready — try again in a moment." };
  const { nonce, source } = liveStream(seed);
  const st = startTower(input.difficulty, input.stake, source);
  const placed = await placeBet({
    userId: gate.userId,
    game: "tower",
    seed,
    stake: input.stake,
    params: { difficulty: input.difficulty },
    outcome: { moves: [] },
    state: "open",
    payout: 0,
    multiplier: 0,
    idempotencyKey: `round:tower:${nonce}`,
  });
  if (!placed.ok) return { ok: false, error: liveNote(placed.error) };
  const balance = await liveWallet(gate.userId);
  return {
    ok: true,
    balance,
    reminder: false,
    view: { roundId: placed.betId, stake: input.stake, difficulty: input.difficulty, picks: [], status: "active", multiplier: 0, payout: 0, traps: null },
  };
}

export async function towerPickLive(input: { roundId: string; tile: number }): Promise<ActionResult> {
  return liveMove(input.roundId, (seed, stake, params, moves, next) => {
    const source = fairFloatSource({ serverSeed: seed.serverSeed, clientSeed: seed.clientSeed, nonce: seed.nonce });
    let st = startTower(String(params.difficulty ?? "medium") as TowerDifficulty, stake, source);
    for (const m of [...moves, next]) st = "cashout" in m ? cashOutTower(st) : pickTowerTile(st, Number(m.t));
    const settled = st.status !== "active";
    return {
      outcome: { moves: [...moves, next], traps: st.traps.map((row) => [...row]), picks: [...st.picks] },
      state: settled ? "settled" : "open",
      payout: st.payout,
      multiplier: st.multiplier,
      extraStake: 0,
      view: { roundId: input.roundId, stake, difficulty: String(params.difficulty ?? "medium"), picks: [...st.picks], status: st.status, multiplier: st.multiplier, payout: st.payout, traps: settled ? st.traps.map((row) => [...row]) : null },
      settled,
    };
  }, { t: input.tile });
}

export async function towerCashOutLive(input: { roundId: string }): Promise<ActionResult> {
  return liveMove(input.roundId, (seed, stake, params, moves, next) => {
    const source = fairFloatSource({ serverSeed: seed.serverSeed, clientSeed: seed.clientSeed, nonce: seed.nonce });
    let st = startTower(String(params.difficulty ?? "medium") as TowerDifficulty, stake, source);
    for (const m of [...moves, next]) st = "cashout" in m ? cashOutTower(st) : pickTowerTile(st, Number(m.t));
    const settled = st.status !== "active";
    return {
      outcome: { moves: [...moves, next], traps: st.traps.map((row) => [...row]), picks: [...st.picks] },
      state: settled ? "settled" : "open",
      payout: st.payout,
      multiplier: st.multiplier,
      extraStake: 0,
      view: { roundId: input.roundId, stake, difficulty: String(params.difficulty ?? "medium"), picks: [...st.picks], status: st.status, multiplier: st.multiplier, payout: st.payout, traps: settled ? st.traps.map((row) => [...row]) : null },
      settled,
    };
  }, { cashout: true });
}

/* ── Hi-Lo ─────────────────────────────────────────────────────────────── */

export async function hiloStartLive(input: { stake: number }): Promise<ActionResult> {
  const gate = await liveAuth();
  if ("error" in gate) return { ok: false, error: gate.error };
  const seed = await liveSeed(gate.userId);
  if (!seed) return { ok: false, error: "The fairness seed isn't ready — try again in a moment." };
  const { nonce, source } = liveStream(seed);
  const st = startHilo(input.stake, source);
  const placed = await placeBet({
    userId: gate.userId,
    game: "hilo",
    seed,
    stake: input.stake,
    params: {},
    outcome: { moves: [] },
    state: "open",
    payout: 0,
    multiplier: 0,
    idempotencyKey: `round:hilo:${nonce}`,
  });
  if (!placed.ok) return { ok: false, error: liveNote(placed.error) };
  const balance = await liveWallet(gate.userId);
  const odds = hiloOdds(st);
  return {
    ok: true,
    balance,
    reminder: false,
    view: {
      roundId: placed.betId,
      stake: input.stake,
      currentCard: hiloCurrentCard(st),
      history: [],
      wins: 0,
      status: "active",
      multiplier: 1,
      odds: { higher: odds.higher, lower: odds.lower },
      payout: 0,
    },
  };
}

function hiloViewOfLive(st: ReturnType<typeof startHilo>, roundId: string): Record<string, unknown> {
  const odds = hiloOdds(st);
  return {
    roundId,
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

export async function hiloGuessLive(input: { roundId: string; guess: "higher" | "lower" }): Promise<ActionResult> {
  return liveMove(input.roundId, (seed, stake, _params, moves, next) => {
    const source = fairFloatSource({ serverSeed: seed.serverSeed, clientSeed: seed.clientSeed, nonce: seed.nonce });
    let st = startHilo(stake, source);
    for (const m of [...moves, next]) st = "cashout" in m ? cashOutHilo(st) : guessHilo(st, String(m.g) as "higher" | "lower");
    const settled = st.status !== "active";
    return {
      outcome: { moves: [...moves, next] },
      state: settled ? "settled" : "open",
      payout: st.payout,
      multiplier: st.multiplier,
      extraStake: 0,
      view: hiloViewOfLive(st, input.roundId),
      settled,
    };
  }, { g: input.guess });
}

export async function hiloCashOutLive(input: { roundId: string }): Promise<ActionResult> {
  return liveMove(input.roundId, (seed, stake, _params, moves, next) => {
    const source = fairFloatSource({ serverSeed: seed.serverSeed, clientSeed: seed.clientSeed, nonce: seed.nonce });
    let st = startHilo(stake, source);
    for (const m of [...moves, next]) st = "cashout" in m ? cashOutHilo(st) : guessHilo(st, String(m.g) as "higher" | "lower");
    const settled = st.status !== "active";
    return {
      outcome: { moves: [...moves, next] },
      state: settled ? "settled" : "open",
      payout: st.payout,
      multiplier: st.multiplier,
      extraStake: 0,
      view: hiloViewOfLive(st, input.roundId),
      settled,
    };
  }, { cashout: true });
}

/* ── Blackjack ─────────────────────────────────────────────────────────── */

export async function blackjackStartLive(input: { stake: number }): Promise<ActionResult> {
  const gate = await liveAuth();
  if ("error" in gate) return { ok: false, error: gate.error };
  const seed = await liveSeed(gate.userId);
  if (!seed) return { ok: false, error: "The fairness seed isn't ready — try again in a moment." };
  const { nonce, source } = liveStream(seed);
  const st = deal(input.stake, source);
  const naturalSettled = st.phase === "settled";
  const placed = await placeBet({
    userId: gate.userId,
    game: "blackjack",
    seed,
    stake: input.stake,
    params: {},
    outcome: { moves: [], dealer: [...st.dealer], hands: st.hands.map((h) => ({ cards: [...h.cards], outcome: h.outcome, stake: h.stake })) },
    state: naturalSettled ? "settled" : "open",
    payout: naturalSettled ? st.payout : 0,
    multiplier: naturalSettled && st.totalStake > 0 ? st.payout / st.totalStake : 0,
    idempotencyKey: `round:blackjack:${nonce}`,
  });
  if (!placed.ok) return { ok: false, error: liveNote(placed.error) };
  const balance = await liveWallet(gate.userId);
  const view = {
    roundId: placed.betId,
    baseStake: st.baseStake,
    totalStake: st.totalStake,
    hands: st.hands.map((h) => ({ cards: [...h.cards], stake: h.stake, doubled: h.doubled, fromSplit: h.fromSplit, done: h.done, outcome: h.outcome })),
    active: st.active,
    dealer: naturalSettled ? [...st.dealer] : st.dealer.length > 0 ? [st.dealer[0]] : [],
    phase: st.phase,
    legal: st.phase === "player" ? [...legalActions(st)] : [],
    payout: st.payout,
  };
  if (naturalSettled) {
    return {
      ok: true,
      balance,
      reminder: false,
      bet: { id: placed.betId, game: "blackjack", stake: input.stake, multiplier: st.totalStake > 0 ? st.payout / st.totalStake : 0, payout: st.payout, nonce, createdAt: new Date().toISOString(), detail: { natural: true } },
      view,
    };
  }
  return { ok: true, balance, reminder: false, view };
}

export async function blackjackMoveLive(input: { roundId: string; action: "hit" | "stand" | "double" | "split" }): Promise<ActionResult> {
  return liveMove(input.roundId, (seed, stake, _params, moves, next) => {
    const source = fairFloatSource({ serverSeed: seed.serverSeed, clientSeed: seed.clientSeed, nonce: seed.nonce });
    let st = deal(stake, source);
    let extra = 0;
    for (const m of [...moves, next]) {
      const action = String(m.a) as "hit" | "stand" | "double" | "split";
      if ((action === "double" || action === "split") && st.phase === "player" && legalActions(st).includes(action)) {
        extra += st.hands[st.active].stake;
      }
      st = applyAction(st, action);
    }
    const settled = st.phase === "settled";
    return {
      outcome: { moves: [...moves, next], dealer: [...st.dealer], hands: st.hands.map((h) => ({ cards: [...h.cards], outcome: h.outcome, stake: h.stake })) },
      state: settled ? "settled" : "open",
      payout: st.payout,
      multiplier: st.totalStake > 0 ? st.payout / st.totalStake : 0,
      extraStake: extra,
      view: {
        roundId: input.roundId,
        baseStake: st.baseStake,
        totalStake: st.totalStake,
        hands: st.hands.map((h) => ({ cards: [...h.cards], stake: h.stake, doubled: h.doubled, fromSplit: h.fromSplit, done: h.done, outcome: h.outcome })),
        active: st.active,
        dealer: settled ? [...st.dealer] : st.dealer.length > 0 ? [st.dealer[0]] : [],
        phase: st.phase,
        legal: st.phase === "player" ? [...legalActions(st)] : [],
        payout: st.payout,
      },
      settled,
    };
  }, { a: input.action });
}

/* ── Crash ───────────────────────────────────────────────────────────────
 * The crash point is decided at lift-off and stored in the outcome; the
 * curve is a replay. Cash-out compares the SERVER clock against it.
 */

interface CrashStored {
  moves: Move[];
  crashPoint: number;
  openedAt: number;
}

export async function crashStartLive(input: { stake: number; autoCashOut?: number | null }): Promise<ActionResult> {
  const gate = await liveAuth();
  if ("error" in gate) return { ok: false, error: gate.error };
  const seed = await liveSeed(gate.userId);
  if (!seed) return { ok: false, error: "The fairness seed isn't ready — try again in a moment." };
  const { nonce, source } = liveStream(seed);
  const cp = crashPoint(source);
  const openedAt = Date.now();
  const placed = await placeBet({
    userId: gate.userId,
    game: "crash",
    seed,
    stake: input.stake,
    params: { auto_cash_out: input.autoCashOut ?? null, opened_at: openedAt },
    // The crash point rides in the bet's outcome from the first frame —
    // committed before the curve can possibly be watched.
    outcome: { moves: [], crash_point: cp, opened_at: openedAt },
    state: "open",
    payout: 0,
    multiplier: 0,
    idempotencyKey: `round:crash:${nonce}`,
  });
  if (!placed.ok) return { ok: false, error: liveNote(placed.error) };
  const balance = await liveWallet(gate.userId);
  return { ok: true, balance, reminder: false, crash: { roundId: placed.betId, stake: input.stake, startedAt: openedAt, autoCashOut: input.autoCashOut ?? null } };
}

/** Settles an open crash round at the server clock: manual, auto, or bust. */
export async function crashSettleLive(input: { roundId: string; manual: boolean }): Promise<ActionResult> {
  const gate = await liveAuth();
  if ("error" in gate) return { ok: false, error: gate.error };
  const secret = await openRoundSecret(gate.userId, input.roundId);
  if ("error" in secret) return { ok: false, error: liveNote(secret.error) };
  const moves = Array.isArray(secret.outcome.moves) ? (secret.outcome.moves as Move[]) : [];
  if (moves.length > 0) return { ok: false, error: "That round already settled." };
  const crashPoint = Number(secret.outcome.crash_point ?? 0);
  const openedAt = Number(secret.params.opened_at ?? Date.now());
  const auto = (secret.params.auto_cash_out as number | null) ?? null;
  const current = crashMultiplierAt(Date.now() - openedAt);
  let cashOut: number | null = null;
  if (auto != null && auto <= current) cashOut = auto;
  else if (input.manual) cashOut = current;
  if (cashOut != null && cashOut >= crashPoint) cashOut = null;
  const win = cashOut != null;
  const payout = win ? Math.floor(secret.stake * cashOut!) : 0;
  const next: Move = win ? { cashout: cashOut } : { bust: true };
  const moved = await applyMove({
    userId: gate.userId,
    betId: input.roundId,
    movesSoFar: 0,
    outcome: { moves: [next], crash_point: crashPoint, cash_out: cashOut, win },
    extraStake: 0,
    state: "settled",
    payout,
    multiplier: win ? cashOut! : 0,
  });
  if (!moved.ok) return { ok: false, error: liveNote(moved.error) };
  const balance = await liveWallet(gate.userId);
  return {
    ok: true,
    balance,
    reminder: false,
    bet: { id: input.roundId, game: "crash", stake: secret.stake, multiplier: win ? cashOut! : 0, payout, nonce: 0, createdAt: secret.createdAt, detail: { crashPoint, cashOut, win } },
    settled: { win, crashPoint, cashOut, multiplier: win ? cashOut! : 0, payout },
  };
}

/** Sync: settles a round whose curve already broke; reports the live curve otherwise. */
export async function crashSyncLive(input: { roundId: string }): Promise<ActionResult> {
  const gate = await liveAuth();
  if ("error" in gate) return { ok: false, error: gate.error };
  const secret = await openRoundSecret(gate.userId, input.roundId);
  if ("error" in secret) return { ok: false, error: liveNote(secret.error) };
  const moves = Array.isArray(secret.outcome.moves) ? (secret.outcome.moves as Move[]) : [];
  if (moves.length > 0) return { ok: false, error: "That round already settled." };
  const crashPoint = Number(secret.outcome.crash_point ?? 0);
  const openedAt = Number(secret.params.opened_at ?? Date.now());
  const auto = (secret.params.auto_cash_out as number | null) ?? null;
  const current = crashMultiplierAt(Date.now() - openedAt);
  const autoDue = auto != null && current >= auto && auto < crashPoint;
  if (current >= crashPoint || autoDue) return crashSettleLive({ roundId: input.roundId, manual: false });
  return {
    ok: true,
    balance: await liveWallet(gate.userId),
    reminder: false,
    live: { roundId: input.roundId, elapsedMs: Date.now() - openedAt, multiplier: current, autoCashOut: auto },
  };
}

/* ── Fairness (user-callable RPCs — no service role needed) ────────────── */

export async function setClientSeedLive(input: { clientSeed: string }): Promise<{ ok: true; seed: { serverSeedHash: string; clientSeed: string; nonce: number; createdAt: string } } | { ok: false; error: string }> {
  const error = await userSetClientSeed(input.clientSeed);
  if (error) return { ok: false, error: liveNote(error) };
  const seed = await userSeedView();
  if (!seed) return { ok: false, error: "The seed view couldn't refresh." };
  return { ok: true, seed };
}

export async function rotateSeedLive(): Promise<{ ok: true; seed: { serverSeedHash: string; clientSeed: string; nonce: number; createdAt: string }; revealed: { serverSeed: string; serverSeedHash: string; clientSeed: string; nonce: number; createdAt: string; revealedAt: string } } | { ok: false; error: string }> {
  const r = await userRotateSeed();
  if ("error" in r) return { ok: false, error: liveNote(r.error) };
  return { ok: true, seed: r.seed, revealed: r.revealed };
}
