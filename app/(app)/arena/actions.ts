"use server";

import { z } from "zod";
import { clientIp, rateLimit } from "@/lib/auth/guards";
import { isDemoMode } from "@/lib/env";
import {
  DemoLedgerError,
  creditDemo,
  demoLedgerMessage,
  lockDemoFunds,
  mutateDemoSession,
  postDemoLedger,
  releaseDemoFunds,
  walletView,
  type DemoSession,
} from "@/lib/demo/session";
import {
  CASINO_MIN_BET,
  arenaGate,
  arenaSlice,
  casinoMaxBet,
  nextStream,
  openRound,
  recordBet,
  recordRound,
  rotateSeed,
  seedView,
  sessionReminderDue,
  setClientSeed,
  settleRoundIn,
  validateClientSeed,
  type DemoArenaRound,
  type DemoArenaSlice,
} from "@/lib/arena/demo";
import type { ArenaBetView, ArenaSeedPublic, ArenaSeedRevealed, ArenaWallet } from "@/lib/arena/views";
import { CRASH_MAX_CASHOUT, CRASH_MIN_CASHOUT, crashMultiplierAt, crashPoint, settleCrash } from "@/lib/arena/games/crash";
import { playDice } from "@/lib/arena/games/dice";
import { LIMBO_MAX_TARGET, LIMBO_MIN_TARGET, playLimbo } from "@/lib/arena/games/limbo";
import { PLINKO_ROWS, plinkoPaytable, playPlinko } from "@/lib/arena/games/plinko";
import { KENO_MAX_PICKS, KENO_MIN_PICKS, KENO_POOL, playKeno } from "@/lib/arena/games/keno";
import { WHEEL_SEGMENT_COUNTS, playWheel, wheelLayout } from "@/lib/arena/games/wheel";
import { MINES_MAX, MINES_MIN, cashOutMines, revealMinesTile, startMines, type MinesState } from "@/lib/arena/games/mines";
import { cashOutTower, pickTowerTile, startTower, type TowerDifficulty, type TowerState } from "@/lib/arena/games/tower";
import { cashOutHilo, guessHilo, hiloOdds, startHilo, type HiloState } from "@/lib/arena/games/hilo";
import { applyAction, deal, legalActions, type BlackjackState } from "@/lib/arena/games/blackjack";
import { blackjackViewOf, hiloViewOf, minesViewOf, towerViewOf } from "@/lib/arena/round-views";
import { liveSeed, liveStream, liveWallet, placeBet, openRoundSecret, applyMove, userSeedView, userSetClientSeed, userRotateSeed, type LiveSeed } from "@/lib/arena/live";
import { ratioToNumber } from "@/lib/arena/math";
import { fairFloatSource, type FloatSource } from "@/lib/arena/fair";
import { getServerSupabase } from "@/lib/supabase/server";
import type { RoundView } from "@/lib/arena/live";

/* ── Shared result plumbing ──────────────────────────────────────────────
 *
 * Every action returns a discriminated result: refusals explain themselves,
 * successes carry the wallet, the recorded bet (for the feed and the
 * verification page) and whether the §20.2 session reminder is due. Money
 * only moves through postDemoLedger / lockDemoFunds / releaseDemoFunds —
 * the same paths the Postgres RPCs use in live mode — so the ledger
 * invariant (Σ entries = balance + locked) holds.
 */

export interface Refusal {
  ok: false;
  error: string;
}

export interface OkResult {
  ok: true;
  balance: ArenaWallet;
  reminder: boolean;
  /** Settled instant bets and stateful rounds. */
  bet?: ArenaBetView;
  /** Settled stateful rounds: the sanitized final state. */
  view?: Record<string, unknown>;
  /** Crash settle: the outcome. */
  settled?: Record<string, unknown>;
  /** Crash sync while still open: the live curve at the server clock. */
  live?: Record<string, unknown>;
  /** Crash start: the round to animate. */
  crash?: Record<string, unknown>;
}

export type ActionResult = OkResult | Refusal;

const LIVE_NOT_READY = "The live Arena activates once the Supabase project is connected. Demo mode is live and fully playable.";

function fail(error: string): Refusal {
  return { ok: false, error };
}

/** Runs a bet inside the visitor's session: gate, ledger and record. */
async function withArena(fn: (slice: DemoArenaSlice, session: DemoSession) => ActionResult): Promise<ActionResult> {
  if (!isDemoMode) return fail(LIVE_NOT_READY);
  const ip = await clientIp();
  if (!rateLimit(`arena:${ip}`, 240, 60_000).ok) return fail("That's a lot of action in one minute — give it a few seconds.");
  return mutateDemoSession((s) => {
    const gate = arenaGate(s);
    if (!gate.ok) {
      return gate.reason === "tier"
        ? fail("The Arena opens at Sapling tier — earn your first 1,000 lifetime Spark.")
        : fail("You've paused the Arena on this account. It stays closed until the break ends.");
    }
    try {
      return fn(arenaSlice(s), s);
    } catch (e) {
      if (e instanceof DemoLedgerError) return fail(demoLedgerMessage(e) ?? "The ledger refused that.");
      if (e instanceof RangeError) return fail(e.message);
      return fail("Something went wrong settling that round.");
    }
  });
}

function walletOf(s: DemoSession): ArenaWallet {
  const w = walletView(s);
  return { balance: w.balance, locked: w.locked };
}

/** Asserts the stake against the tier's table (§20.2). */
function assertStakeWithin(stake: number, s: DemoSession): number | null {
  if (!Number.isSafeInteger(stake) || stake < CASINO_MIN_BET) return null;
  const cap = casinoMaxBet(walletView(s).tier);
  return stake > cap ? null : stake;
}

const memoFor = (game: string, note: string) => `${game} — ${note}`;

function oneOf(values: readonly number[]) {
  return z.number().int().refine((n) => values.includes(n), { message: "unsupported value" });
}

function isRefusal(x: DemoArenaRound | ActionResult): x is Refusal {
  return typeof x === "object" && x !== null && (x as Refusal).ok === false;
}

/** The open round with this id, or a refusal if it belongs to another game or already settled. */
function lockedRound(slice: DemoArenaSlice, roundId: string, game: DemoArenaRound["game"]): DemoArenaRound | Refusal {
  const round = openRound(slice, roundId);
  if (!round || round.game !== game) return fail("That round is no longer open.");
  return round;
}

/* ── Instant games ───────────────────────────────────────────────────────
 * One bet, one nonce, one result. The full outcome is decided before the
 * client animation starts — the animation replays `detail`.
 */

export async function diceAction(input: { target: number; direction: "under" | "over"; stake: number }): Promise<ActionResult> {
  const parsed = z
    .object({ target: z.number().min(1).max(98), direction: z.enum(["under", "over"]), stake: z.number().int() })
    .safeParse(input);
  if (!parsed.success) return fail("Pick a target between 1.00 and 98.00.");
  if (!isDemoMode) {
    const { diceLive } = await import("./live-actions");
    return diceLive(parsed.data);
  }
  return withArena((slice, s) => {
    const stake = assertStakeWithin(parsed.data.stake, s);
    if (stake == null) return fail("Stake must be between 10 Spark and your tier's maximum.");
    postDemoLedger(s, { amount: -stake, reason: "bet_stake", memo: memoFor("Dice", `staked ${stake} on roll ${parsed.data.direction} ${parsed.data.target}`) });
    const { nonce, source } = nextStream(slice);
    const r = playDice({ target: parsed.data.target, direction: parsed.data.direction }, source, stake);
    if (r.payout > 0) {
      creditDemo(s, { amount: r.payout, reason: "bet_payout", memo: memoFor("Dice", `rolled ${r.roll.toFixed(2)} — ${r.multiplier.toFixed(4)}×`), idempotencyKey: `bet:pay:dice:${nonce}` });
    }
    const bet = recordBet(slice, {
      game: "dice",
      stake,
      multiplier: r.multiplier,
      payout: r.payout,
      nonce,
      detail: { roll: r.roll, target: r.target, direction: r.direction, winChance: r.winChance, winMultiplier: r.winMultiplier, win: r.win },
    });
    return { ok: true, balance: walletOf(s), reminder: sessionReminderDue(slice), bet };
  });
}

export async function limboAction(input: { target: number; stake: number }): Promise<ActionResult> {
  const parsed = z
    .object({ target: z.number().min(LIMBO_MIN_TARGET).max(LIMBO_MAX_TARGET), stake: z.number().int() })
    .safeParse(input);
  if (!parsed.success) return fail("Limbo targets run from 1.01× to 1,000,000×.");
  if (!isDemoMode) {
    const { limboLive } = await import("./live-actions");
    return limboLive(parsed.data);
  }
  return withArena((slice, s) => {
    const stake = assertStakeWithin(parsed.data.stake, s);
    if (stake == null) return fail("Stake must be between 10 Spark and your tier's maximum.");
    postDemoLedger(s, { amount: -stake, reason: "bet_stake", memo: memoFor("Limbo", `staked ${stake} on ${parsed.data.target}×`) });
    const { nonce, source } = nextStream(slice);
    const r = playLimbo({ target: parsed.data.target }, source, stake);
    if (r.payout > 0) {
      creditDemo(s, { amount: r.payout, reason: "bet_payout", memo: memoFor("Limbo", `${r.result.toFixed(2)}× — cleared ${r.target}×`), idempotencyKey: `bet:pay:limbo:${nonce}` });
    }
    const bet = recordBet(slice, {
      game: "limbo",
      stake,
      multiplier: r.multiplier,
      payout: r.payout,
      nonce,
      detail: { result: r.result, target: r.target, winChance: r.winChance, win: r.win },
    });
    return { ok: true, balance: walletOf(s), reminder: sessionReminderDue(slice), bet };
  });
}

export async function plinkoAction(input: { rows: number; risk: "low" | "medium" | "high"; stake: number }): Promise<ActionResult> {
  const parsed = z
    .object({ rows: oneOf(PLINKO_ROWS), risk: z.enum(["low", "medium", "high"]), stake: z.number().int() })
    .safeParse(input);
  if (!parsed.success) return fail("Plinko needs 8, 12 or 16 rows and a risk level.");
  if (!isDemoMode) {
    const { plinkoLive } = await import("./live-actions");
    return plinkoLive(parsed.data as { rows: (typeof PLINKO_ROWS)[number]; risk: "low" | "medium" | "high"; stake: number });
  }
  return withArena((slice, s) => {
    const stake = assertStakeWithin(parsed.data.stake, s);
    if (stake == null) return fail("Stake must be between 10 Spark and your tier's maximum.");
    const { rows, risk } = parsed.data as { rows: (typeof PLINKO_ROWS)[number]; risk: "low" | "medium" | "high" };
    const table = plinkoPaytable(rows, risk);
    postDemoLedger(s, { amount: -stake, reason: "bet_stake", memo: memoFor("Plinko", `staked ${stake} on ${rows}-row ${risk}`) });
    const { nonce, source } = nextStream(slice);
    const r = playPlinko({ rows, risk }, source, stake);
    if (r.payout > 0) {
      creditDemo(s, { amount: r.payout, reason: "bet_payout", memo: memoFor("Plinko", `bucket ${r.bucket} — ${r.multiplier}×`), idempotencyKey: `bet:pay:plinko:${nonce}` });
    }
    const bet = recordBet(slice, {
      game: "plinko",
      stake,
      multiplier: r.multiplier,
      payout: r.payout,
      nonce,
      detail: { rows, risk, path: [...r.path], bucket: r.bucket, landingMultiplier: table[r.bucket] },
    });
    return { ok: true, balance: walletOf(s), reminder: sessionReminderDue(slice), bet };
  });
}

export async function kenoAction(input: { picks: number[]; stake: number }): Promise<ActionResult> {
  const parsed = z
    .object({ picks: z.array(z.number().int().min(1).max(KENO_POOL)).min(KENO_MIN_PICKS).max(KENO_MAX_PICKS), stake: z.number().int() })
    .safeParse(input);
  if (!parsed.success || new Set(parsed.data.picks).size !== parsed.data.picks.length) {
    return fail(`Pick between ${KENO_MIN_PICKS} and ${KENO_MAX_PICKS} distinct numbers from 1 to ${KENO_POOL}.`);
  }
  if (!isDemoMode) {
    const { kenoLive } = await import("./live-actions");
    return kenoLive({ picks: parsed.data.picks, stake: parsed.data.stake });
  }
  return withArena((slice, s) => {
    const stake = assertStakeWithin(parsed.data.stake, s);
    if (stake == null) return fail("Stake must be between 10 Spark and your tier's maximum.");
    postDemoLedger(s, { amount: -stake, reason: "bet_stake", memo: memoFor("Keno", `staked ${stake} on ${parsed.data.picks.length} spots`) });
    const { nonce, source } = nextStream(slice);
    const r = playKeno({ picks: parsed.data.picks }, source, stake);
    if (r.payout > 0) {
      creditDemo(s, { amount: r.payout, reason: "bet_payout", memo: memoFor("Keno", `${r.hitCount} of ${r.picks.length} — ${r.multiplier}×`), idempotencyKey: `bet:pay:keno:${nonce}` });
    }
    const bet = recordBet(slice, {
      game: "keno",
      stake,
      multiplier: r.multiplier,
      payout: r.payout,
      nonce,
      detail: { picks: [...r.picks], drawn: [...r.drawn], hits: [...r.hits], hitCount: r.hitCount },
    });
    return { ok: true, balance: walletOf(s), reminder: sessionReminderDue(slice), bet };
  });
}

export async function wheelAction(input: { segments: number; risk: "low" | "medium" | "high"; stake: number }): Promise<ActionResult> {
  const parsed = z
    .object({ segments: oneOf(WHEEL_SEGMENT_COUNTS), risk: z.enum(["low", "medium", "high"]), stake: z.number().int() })
    .safeParse(input);
  if (!parsed.success) return fail("Wheels come in 10, 20 or 50 segments.");
  if (!isDemoMode) {
    const { wheelLive } = await import("./live-actions");
    return wheelLive(parsed.data as { segments: (typeof WHEEL_SEGMENT_COUNTS)[number]; risk: "low" | "medium" | "high"; stake: number });
  }
  return withArena((slice, s) => {
    const stake = assertStakeWithin(parsed.data.stake, s);
    if (stake == null) return fail("Stake must be between 10 Spark and your tier's maximum.");
    const { segments, risk } = parsed.data as { segments: (typeof WHEEL_SEGMENT_COUNTS)[number]; risk: "low" | "medium" | "high" };
    postDemoLedger(s, { amount: -stake, reason: "bet_stake", memo: memoFor("Wheel", `staked ${stake} on ${segments}-segment ${risk}`) });
    const { nonce, source } = nextStream(slice);
    const r = playWheel({ segments, risk }, source, stake);
    if (r.payout > 0) {
      creditDemo(s, { amount: r.payout, reason: "bet_payout", memo: memoFor("Wheel", `segment ${r.segment} — ${r.multiplier}×`), idempotencyKey: `bet:pay:wheel:${nonce}` });
    }
    const bet = recordBet(slice, {
      game: "wheel",
      stake,
      multiplier: r.multiplier,
      payout: r.payout,
      nonce,
      detail: { segments, risk, segment: r.segment, landingMultiplier: wheelLayout(segments, risk)[r.segment] },
    });
    return { ok: true, balance: walletOf(s), reminder: sessionReminderDue(slice), bet };
  });
}

/* ── Crash (§20.2) ────────────────────────────────────────────────────────
 * The crash point is computed and stored the instant the round opens; the
 * client curve is a replay. Cash-out compares the server clock against the
 * stored point — never the client's own elapsed time.
 */

interface CrashState {
  crashPoint: number;
  autoCashOut: number | null;
}

/**
 * Whether the round's curve has already passed its crash point (or its auto
 * target), i.e. it would settle on its own if anyone asked. Used to reap a
 * round an abandoned tab left open, so it can never wedge the table.
 */
function crashRoundOver(round: DemoArenaRound): boolean {
  const state = round.state as CrashState;
  const elapsed = Date.now() - round.startedAt;
  const current = crashMultiplierAt(elapsed);
  return current >= state.crashPoint || (state.autoCashOut != null && current >= state.autoCashOut && state.autoCashOut < state.crashPoint);
}

export async function crashStartAction(input: { stake: number; autoCashOut?: number | null }): Promise<ActionResult> {
  const parsed = z
    .object({ stake: z.number().int(), autoCashOut: z.number().min(CRASH_MIN_CASHOUT).max(CRASH_MAX_CASHOUT).nullable().optional() })
    .safeParse({ stake: input.stake, autoCashOut: input.autoCashOut ?? null });
  if (!parsed.success) return fail("Auto cash-out must sit between 1.01× and 1,000,000×.");
  if (!isDemoMode) {
    const { crashStartLive } = await import("./live-actions");
    return crashStartLive(parsed.data);
  }
  return withArena((slice, s) => {
    const stake = assertStakeWithin(parsed.data.stake, s);
    if (stake == null) return fail("Stake must be between 10 Spark and your tier's maximum.");
    // A round whose curve has already broken is settled by its own rules before
    // the next bet: an abandoned tab must never wedge the table.
    const held = slice.rounds.find((r) => r.game === "crash" && r.status === "open");
    if (held && !crashRoundOver(held)) return fail("A crash round is already running — cash out or let it settle first.");
    if (held) crashSettle(slice, s, held, false);
    postDemoLedger(s, { amount: -stake, reason: "bet_stake", memo: memoFor("Crash", `lifted off with ${stake}`) });
    const { nonce, source } = nextStream(slice);
    const state: CrashState = { crashPoint: crashPoint(source), autoCashOut: parsed.data.autoCashOut ?? null };
    const round = recordRound(slice, { game: "crash", stake, nonce, state });
    return {
      ok: true,
      balance: walletOf(s),
      reminder: false,
      crash: { roundId: round.id, stake, startedAt: round.startedAt, autoCashOut: state.autoCashOut },
    };
  });
}

/** Settles an open crash round at the server clock: manual or auto cash-out. */
function crashSettle(slice: DemoArenaSlice, s: DemoSession, round: DemoArenaRound, manual: boolean): OkResult {
  const state = round.state as CrashState;
  const elapsed = Date.now() - round.startedAt;
  const current = crashMultiplierAt(elapsed);
  // The exit: the earlier of the auto target (if reached) or the click — but
  // never past the crash point; a click after the crash settles as a loss.
  let cashOut: number | null = null;
  if (state.autoCashOut != null && state.autoCashOut <= current) cashOut = state.autoCashOut;
  else if (manual) cashOut = current;
  if (cashOut != null && cashOut >= state.crashPoint) cashOut = null;
  const r = settleCrash(state.crashPoint, cashOut, round.stake);
  if (r.payout > 0) {
    creditDemo(s, {
      amount: r.payout,
      reason: "bet_payout",
      memo: memoFor("Crash", r.win ? `bailed at ${r.cashOut!.toFixed(2)}×` : "rode it into the ground"),
      idempotencyKey: `bet:pay:crash:${round.nonce}`,
    });
  }
  settleRoundIn(slice, round.id);
  const bet = recordBet(slice, {
    game: "crash",
    stake: round.stake,
    multiplier: r.multiplier,
    payout: r.payout,
    nonce: round.nonce,
    detail: { crashPoint: r.crashPoint, cashOut: r.cashOut, win: r.win, autoCashOut: state.autoCashOut },
  });
  return {
    ok: true,
    balance: walletOf(s),
    reminder: sessionReminderDue(slice),
    bet,
    settled: { win: r.win, crashPoint: r.crashPoint, cashOut: r.cashOut, multiplier: r.multiplier, payout: r.payout },
  };
}

export async function crashCashOutAction(input: { roundId: string }): Promise<ActionResult> {
  const parsed = z.object({ roundId: z.string().min(1) }).safeParse(input);
  if (!parsed.success) return fail("That round isn't yours.");
  if (!isDemoMode) {
    const { crashSettleLive } = await import("./live-actions");
    return crashSettleLive({ roundId: parsed.data.roundId, manual: true });
  }
  return withArena((slice, s) => {
    const guard = lockedRound(slice, parsed.data.roundId, "crash");
    if (isRefusal(guard)) return guard;
    return crashSettle(slice, s, guard, true);
  });
}

/**
 * Called on mount and while a round is open: settles a round whose curve has
 * already broken (an abandoned tab can't leave a phantom running) and
 * otherwise reports the live multiplier the client should be showing.
 */
export async function crashSyncAction(input: { roundId: string }): Promise<ActionResult> {
  const parsed = z.object({ roundId: z.string().min(1) }).safeParse(input);
  if (!parsed.success) return fail("That round isn't yours.");
  if (!isDemoMode) {
    const { crashSyncLive } = await import("./live-actions");
    return crashSyncLive(parsed.data);
  }
  return withArena((slice, s) => {
    const guard = lockedRound(slice, parsed.data.roundId, "crash");
    if (isRefusal(guard)) return guard;
    const state = guard.state as CrashState;
    const elapsed = Date.now() - guard.startedAt;
    const current = crashMultiplierAt(elapsed);
    const autoDue = state.autoCashOut != null && current >= state.autoCashOut && state.autoCashOut < state.crashPoint;
    if (current >= state.crashPoint || autoDue) return crashSettle(slice, s, guard, false);
    return { ok: true, balance: walletOf(s), reminder: false, live: { roundId: guard.id, elapsedMs: elapsed, multiplier: current, autoCashOut: state.autoCashOut } };
  });
}

/* ── Stateful rounds (mines · tower · hi-lo · blackjack) ──────────────────
 * The stake locks into wallets.locked at the start and releases on settle,
 * exactly as the live lock_funds()/release_funds() pair does. The full game
 * state is a server secret until the round ends; actions export the
 * sanitized views built by lib/arena/round-views.ts.
 */

/* Mines */

export async function minesStartAction(input: { mines: number; stake: number }): Promise<ActionResult> {
  const parsed = z.object({ mines: z.number().int().min(MINES_MIN).max(MINES_MAX), stake: z.number().int() }).safeParse(input);
  if (!parsed.success) return fail("Choose 1 to 24 mines.");
  if (!isDemoMode) {
    const { minesStartLive } = await import("./live-actions");
    return minesStartLive(parsed.data);
  }
  return withArena((slice, s) => {
    const stake = assertStakeWithin(parsed.data.stake, s);
    if (stake == null) return fail("Stake must be between 10 Spark and your tier's maximum.");
    if (slice.rounds.some((r) => r.game === "mines" && r.status === "open")) return fail("Finish or cash out your open mines grid first.");
    lockDemoFunds(s, stake, { reason: "bet_stake", memo: memoFor("Mines", "stake locked"), refType: "arena", refHref: "/arena" });
    const { nonce, source } = nextStream(slice);
    const state = startMines(parsed.data.mines, stake, source);
    const round = recordRound(slice, { game: "mines", stake, nonce, state });
    return { ok: true, balance: walletOf(s), reminder: false, view: minesViewOf(round) };
  });
}

function settleMines(slice: DemoArenaSlice, s: DemoSession, round: DemoArenaRound, final: MinesState): OkResult {
  settleRoundIn(slice, round.id);
  releaseDemoFunds(s, round.stake, final.payout, {
    reason: final.payout > 0 ? "bet_payout" : "bet_stake",
    memo: memoFor("Mines", final.payout > 0 ? `${final.revealed.length} gems — ${final.multiplier.toFixed(4)}×` : `hit a mine after ${final.revealed.length} gems`),
    idempotencyKey: `bet:settle:mines:${round.nonce}`,
  });
  const bet = recordBet(slice, {
    game: "mines",
    stake: round.stake,
    multiplier: final.multiplier,
    payout: final.payout,
    nonce: round.nonce,
    detail: { mineCount: final.mineCount, revealed: [...final.revealed], mines: [...final.mines], hitMine: final.hitMine, cashedOut: final.payout > 0 },
  });
  return { ok: true, balance: walletOf(s), reminder: sessionReminderDue(slice), bet, view: minesViewOf(round) };
}

export async function minesRevealAction(input: { roundId: string; tile: number }): Promise<ActionResult> {
  const parsed = z.object({ roundId: z.string().min(1), tile: z.number().int().min(0).max(24) }).safeParse(input);
  if (!parsed.success) return fail("That tile isn't on the grid.");
  if (!isDemoMode) {
    const { minesRevealLive } = await import("./live-actions");
    return minesRevealLive(parsed.data);
  }
  return withArena((slice, s) => {
    const guard = lockedRound(slice, parsed.data.roundId, "mines");
    if (isRefusal(guard)) return guard;
    const next = revealMinesTile(guard.state as MinesState, parsed.data.tile);
    guard.state = next;
    if (next.status === "busted") return settleMines(slice, s, guard, next);
    return { ok: true, balance: walletOf(s), reminder: false, view: minesViewOf(guard) };
  });
}

export async function minesCashOutAction(input: { roundId: string }): Promise<ActionResult> {
  const parsed = z.object({ roundId: z.string().min(1) }).safeParse(input);
  if (!parsed.success) return fail("That grid is no longer open.");
  if (!isDemoMode) {
    const { minesCashOutLive } = await import("./live-actions");
    return minesCashOutLive(parsed.data);
  }
  return withArena((slice, s) => {
    const guard = lockedRound(slice, parsed.data.roundId, "mines");
    if (isRefusal(guard)) return guard;
    const st = guard.state as MinesState;
    if (st.revealed.length === 0) return fail("Reveal at least one gem before cashing out.");
    const next = cashOutMines(st);
    guard.state = next;
    return settleMines(slice, s, guard, next);
  });
}

/* Tower */

export async function towerStartAction(input: { difficulty: TowerDifficulty; stake: number }): Promise<ActionResult> {
  const parsed = z.object({ difficulty: z.enum(["easy", "medium", "hard", "expert"] as const), stake: z.number().int() }).safeParse(input);
  if (!parsed.success) return fail("Pick a difficulty for the climb.");
  if (!isDemoMode) {
    const { towerStartLive } = await import("./live-actions");
    return towerStartLive(parsed.data);
  }
  return withArena((slice, s) => {
    const stake = assertStakeWithin(parsed.data.stake, s);
    if (stake == null) return fail("Stake must be between 10 Spark and your tier's maximum.");
    if (slice.rounds.some((r) => r.game === "tower" && r.status === "open")) return fail("Finish the tower you're on first.");
    lockDemoFunds(s, stake, { reason: "bet_stake", memo: memoFor("Tower", "stake locked"), refType: "arena", refHref: "/arena" });
    const { nonce, source } = nextStream(slice);
    const state = startTower(parsed.data.difficulty, stake, source);
    const round = recordRound(slice, { game: "tower", stake, nonce, state });
    return { ok: true, balance: walletOf(s), reminder: false, view: towerViewOf(round) };
  });
}

function settleTower(slice: DemoArenaSlice, s: DemoSession, round: DemoArenaRound, final: TowerState): OkResult {
  settleRoundIn(slice, round.id);
  releaseDemoFunds(s, round.stake, final.payout, {
    reason: final.payout > 0 ? "bet_payout" : "bet_stake",
    memo: memoFor("Tower", final.payout > 0 ? `climbed ${final.picks.length} rows — ${final.multiplier.toFixed(4)}×` : `fell on row ${final.picks.length}`),
    idempotencyKey: `bet:settle:tower:${round.nonce}`,
  });
  const bet = recordBet(slice, {
    game: "tower",
    stake: round.stake,
    multiplier: final.multiplier,
    payout: final.payout,
    nonce: round.nonce,
    detail: { difficulty: final.difficulty, picks: [...final.picks], traps: final.traps.map((row) => [...row]), cashedOut: final.payout > 0 },
  });
  return { ok: true, balance: walletOf(s), reminder: sessionReminderDue(slice), bet, view: towerViewOf(round) };
}

export async function towerPickAction(input: { roundId: string; tile: number }): Promise<ActionResult> {
  const parsed = z.object({ roundId: z.string().min(1), tile: z.number().int().min(0).max(2) }).safeParse(input);
  if (!parsed.success) return fail("Pick a tile on the next row.");
  if (!isDemoMode) {
    const { towerPickLive } = await import("./live-actions");
    return towerPickLive(parsed.data);
  }
  return withArena((slice, s) => {
    const guard = lockedRound(slice, parsed.data.roundId, "tower");
    if (isRefusal(guard)) return guard;
    const next = pickTowerTile(guard.state as TowerState, parsed.data.tile);
    guard.state = next;
    if (next.status === "busted") return settleTower(slice, s, guard, next);
    return { ok: true, balance: walletOf(s), reminder: false, view: towerViewOf(guard) };
  });
}

export async function towerCashOutAction(input: { roundId: string }): Promise<ActionResult> {
  const parsed = z.object({ roundId: z.string().min(1) }).safeParse(input);
  if (!parsed.success) return fail("That climb is no longer open.");
  if (!isDemoMode) {
    const { towerCashOutLive } = await import("./live-actions");
    return towerCashOutLive(parsed.data);
  }
  return withArena((slice, s) => {
    const guard = lockedRound(slice, parsed.data.roundId, "tower");
    if (isRefusal(guard)) return guard;
    const st = guard.state as TowerState;
    if (st.picks.length === 0) return fail("Climb at least one row before cashing out.");
    const next = cashOutTower(st);
    guard.state = next;
    return settleTower(slice, s, guard, next);
  });
}

/* Hi-Lo */

export async function hiloStartAction(input: { stake: number }): Promise<ActionResult> {
  const parsed = z.object({ stake: z.number().int() }).safeParse(input);
  if (!parsed.success) return fail("Choose a stake first.");
  if (!isDemoMode) {
    const { hiloStartLive } = await import("./live-actions");
    return hiloStartLive(parsed.data);
  }
  return withArena((slice, s) => {
    const stake = assertStakeWithin(parsed.data.stake, s);
    if (stake == null) return fail("Stake must be between 10 Spark and your tier's maximum.");
    if (slice.rounds.some((r) => r.game === "hilo" && r.status === "open")) return fail("Finish the run you're on first.");
    lockDemoFunds(s, stake, { reason: "bet_stake", memo: memoFor("Hi-Lo", "stake locked"), refType: "arena", refHref: "/arena" });
    const { nonce, source } = nextStream(slice);
    const state = startHilo(stake, source);
    const round = recordRound(slice, { game: "hilo", stake, nonce, state });
    return { ok: true, balance: walletOf(s), reminder: false, view: hiloViewOf(round) };
  });
}

function settleHilo(slice: DemoArenaSlice, s: DemoSession, round: DemoArenaRound, final: HiloState): OkResult {
  settleRoundIn(slice, round.id);
  releaseDemoFunds(s, round.stake, final.payout, {
    reason: final.payout > 0 ? "bet_payout" : "bet_stake",
    memo: memoFor("Hi-Lo", final.payout > 0 ? `cashed out at ${final.multiplier.toFixed(4)}×` : "called it wrong"),
    idempotencyKey: `bet:settle:hilo:${round.nonce}`,
  });
  const bet = recordBet(slice, {
    game: "hilo",
    stake: round.stake,
    multiplier: final.multiplier,
    payout: final.payout,
    nonce: round.nonce,
    detail: { history: final.history.map((h) => ({ guess: h.guess, card: h.card, outcome: h.outcome })), cashedOut: final.payout > 0 },
  });
  return { ok: true, balance: walletOf(s), reminder: sessionReminderDue(slice), bet, view: hiloViewOf(round) };
}

export async function hiloGuessAction(input: { roundId: string; guess: "higher" | "lower" }): Promise<ActionResult> {
  const parsed = z.object({ roundId: z.string().min(1), guess: z.enum(["higher", "lower"]) }).safeParse(input);
  if (!parsed.success) return fail("Call it higher or lower.");
  if (!isDemoMode) {
    const { hiloGuessLive } = await import("./live-actions");
    return hiloGuessLive(parsed.data);
  }
  return withArena((slice, s) => {
    const guard = lockedRound(slice, parsed.data.roundId, "hilo");
    if (isRefusal(guard)) return guard;
    const st = guard.state as HiloState;
    const odds = hiloOdds(st);
    if (!odds[parsed.data.guess].legal) return fail("That call isn't legal — the last card is at an edge.");
    const next = guessHilo(st, parsed.data.guess);
    guard.state = next;
    if (next.status === "busted") return settleHilo(slice, s, guard, next);
    return { ok: true, balance: walletOf(s), reminder: false, view: hiloViewOf(guard) };
  });
}

export async function hiloCashOutAction(input: { roundId: string }): Promise<ActionResult> {
  const parsed = z.object({ roundId: z.string().min(1) }).safeParse(input);
  if (!parsed.success) return fail("That run is no longer open.");
  if (!isDemoMode) {
    const { hiloCashOutLive } = await import("./live-actions");
    return hiloCashOutLive(parsed.data);
  }
  return withArena((slice, s) => {
    const guard = lockedRound(slice, parsed.data.roundId, "hilo");
    if (isRefusal(guard)) return guard;
    const st = guard.state as HiloState;
    if (st.wins === 0) return fail("Win at least one call before cashing out.");
    const next = cashOutHilo(st);
    guard.state = next;
    return settleHilo(slice, s, guard, next);
  });
}

/* Blackjack */

export async function blackjackStartAction(input: { stake: number }): Promise<ActionResult> {
  const parsed = z.object({ stake: z.number().int() }).safeParse(input);
  if (!parsed.success) return fail("Choose a stake first.");
  if (!isDemoMode) {
    const { blackjackStartLive } = await import("./live-actions");
    return blackjackStartLive(parsed.data);
  }
  return withArena((slice, s) => {
    const stake = assertStakeWithin(parsed.data.stake, s);
    if (stake == null) return fail("Stake must be between 10 Spark and your tier's maximum.");
    if (slice.rounds.some((r) => r.game === "blackjack" && r.status === "open")) return fail("Finish the hand you're on first.");
    lockDemoFunds(s, stake, { reason: "bet_stake", memo: memoFor("Blackjack", "stake locked"), refType: "arena", refHref: "/arena" });
    const { nonce, source } = nextStream(slice);
    const state = deal(stake, source);
    const round = recordRound(slice, { game: "blackjack", stake, nonce, state });
    // A natural (player or dealer) settles the hand the moment it's dealt.
    if (state.phase === "settled") return settleBlackjack(slice, s, round, state);
    return { ok: true, balance: walletOf(s), reminder: false, view: blackjackViewOf(round) };
  });
}

function settleBlackjack(slice: DemoArenaSlice, s: DemoSession, round: DemoArenaRound, final: BlackjackState): OkResult {
  settleRoundIn(slice, round.id);
  releaseDemoFunds(s, final.totalStake, final.payout, {
    reason: final.payout > 0 ? "bet_payout" : "bet_stake",
    memo: memoFor("Blackjack", final.payout > 0 ? `took ${final.payout} off the table` : "the house held"),
    idempotencyKey: `bet:settle:blackjack:${round.nonce}`,
  });
  const bet = recordBet(slice, {
    game: "blackjack",
    stake: final.totalStake,
    multiplier: final.totalStake > 0 ? final.payout / final.totalStake : 0,
    payout: final.payout,
    nonce: round.nonce,
    detail: {
      hands: final.hands.map((h) => ({ cards: [...h.cards], outcome: h.outcome, stake: h.stake })),
      dealer: [...final.dealer],
      split: final.hands.length > 1,
    },
  });
  return { ok: true, balance: walletOf(s), reminder: sessionReminderDue(slice), bet, view: blackjackViewOf(round) };
}

export async function blackjackMoveAction(input: { roundId: string; action: "hit" | "stand" | "double" | "split" }): Promise<ActionResult> {
  const parsed = z.object({ roundId: z.string().min(1), action: z.enum(["hit", "stand", "double", "split"]) }).safeParse(input);
  if (!parsed.success) return fail("That isn't a blackjack move.");
  if (!isDemoMode) {
    const { blackjackMoveLive } = await import("./live-actions");
    return blackjackMoveLive(parsed.data);
  }
  return withArena((slice, s) => {
    const guard = lockedRound(slice, parsed.data.roundId, "blackjack");
    if (isRefusal(guard)) return guard;
    const st = guard.state as BlackjackState;
    if (st.phase !== "player" || !legalActions(st).includes(parsed.data.action)) return fail("That move isn't available on this hand.");
    // A double or split stakes another wager: lock it before the cards move.
    if (parsed.data.action === "double" || parsed.data.action === "split") {
      lockDemoFunds(s, st.hands[st.active].stake, { reason: "bet_stake", memo: memoFor("Blackjack", `${parsed.data.action} — extra stake locked`), refType: "arena", refHref: "/arena" });
    }
    const next = applyAction(st, parsed.data.action);
    guard.state = next;
    if (next.phase === "settled") return settleBlackjack(slice, s, guard, next);
    return { ok: true, balance: walletOf(s), reminder: false, view: blackjackViewOf(guard) };
  });
}

/* ── Fairness (§20.1) ───────────────────────────────────────────────────── */

export interface SeedActionResult {
  ok: true;
  seed: ArenaSeedPublic;
  revealed?: ArenaSeedRevealed;
}

export async function setClientSeedAction(input: { clientSeed: string }): Promise<SeedActionResult | Refusal> {
  const parsed = z.object({ clientSeed: z.string().min(1).max(64) }).safeParse(input);
  if (!parsed.success || !validateClientSeed(parsed.data.clientSeed)) return fail("Client seeds are 1–64 characters of letters, digits, dot, dash or underscore.");
  if (!isDemoMode) {
    const { setClientSeedLive } = await import("./live-actions");
    const r = await setClientSeedLive(parsed.data);
    if (!r.ok) return fail(r.error);
    return { ok: true, seed: r.seed } as SeedActionResult;
  }
  return mutateDemoSession((s): SeedActionResult | Refusal => {
    const slice = arenaSlice(s);
    setClientSeed(slice, parsed.data.clientSeed);
    return { ok: true, seed: seedView(slice.seed) };
  });
}

export async function rotateSeedAction(): Promise<SeedActionResult | Refusal> {
  if (!isDemoMode) {
    const { rotateSeedLive } = await import("./live-actions");
    const r = await rotateSeedLive();
    if (!r.ok) return fail(r.error);
    return { ok: true, seed: r.seed, revealed: r.revealed } as SeedActionResult;
  }
  return mutateDemoSession((s): SeedActionResult | Refusal => {
    const slice = arenaSlice(s);
    // An open stateful round still depends on the active seed; rotating under
    // it would desync the replay. Refuse while one is open — the same guard
    // arena_rotate() applies in live mode.
    if (slice.rounds.some((r) => r.status === "open")) return fail("Finish or cash out any open round before rotating the seed.");
    const { revealed, next } = rotateSeed(slice);
    return { ok: true, seed: next, revealed: { ...revealed } };
  });
}

