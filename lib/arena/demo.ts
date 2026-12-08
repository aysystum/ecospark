import "server-only";

import { demoSlice, peekDemoSlice, walletView, type DemoSession } from "@/lib/demo/session";
import { parseExclusion } from "@/lib/settings/exclusion";
import { tierForPoints, type TierId } from "@/lib/economy/tiers";
import { createSeedPair, fairFloatSource, type FloatSource, type SeedPair } from "@/lib/arena/fair";
import type { ArenaGameId } from "@/lib/arena/views";

/**
 * Demo-mode Arena engine — the in-session stand-in for the Arena RPCs in
 * 20261202001300_arena_rpc.sql. The contract is identical: the server seed is
 * generated and committed before any bet, outcomes are computed inside the
 * server action from (server_seed, client_seed, nonce), the nonce only ever
 * rises, and the plaintext seed is returned exactly once, on rotation.
 *
 * Everything in the slice stays server-side; actions export only the public
 * views (hash, client seed, nonce, settled outcomes and their replay data).
 */

export type { ArenaGameId } from "@/lib/arena/views";

export const CASINO_MIN_BET = 10;

/** §20.2, the same table as arena_max_bet(). */
export function casinoMaxBet(tier: TierId): number {
  return [0, 1_000, 5_000, 15_000, 50_000, 100_000][tier] ?? 0;
}

/* ── Slice ─────────────────────────────────────────────────────────────── */

export interface DemoArenaBet {
  id: string;
  game: ArenaGameId;
  stake: number;
  multiplier: number;
  /** Total returned to the wallet (0 on a loss; stake on a push). */
  payout: number;
  nonce: number;
  createdAt: string;
  /** Game-specific public outcome — enough to replay and verify the bet. */
  detail: Record<string, unknown>;
}

export interface DemoArenaRound {
  id: string;
  game: Extract<ArenaGameId, "crash" | "mines" | "tower" | "hilo" | "blackjack">;
  stake: number;
  nonce: number;
  startedAt: number;
  /** Full game state — a server secret until the round settles. */
  state: unknown;
  status: "open" | "settled";
}

export interface DemoArenaSeed {
  /** Plaintext server seed — never leaves the server until rotation. */
  serverSeed: string;
  serverSeedHash: string;
  clientSeed: string;
  nonce: number;
  createdAt: string;
}

export interface DemoArenaRevealed extends DemoArenaSeed {
  revealedAt: string;
}

export interface DemoArenaSlice {
  seed: DemoArenaSeed;
  /** Newest first. */
  bets: DemoArenaBet[];
  /** Open + recently settled stateful rounds, newest first. */
  rounds: DemoArenaRound[];
  /** Seeds rotated out, with plaintext revealed. */
  revealed: DemoArenaRevealed[];
  /** This-session counters. */
  stats: { wagered: number; won: number; plays: number };
}

const MAX_BETS = 60;
const MAX_SETTLED_ROUNDS = 20;
const MAX_REVEALED = 12;
const SLICE = "arena";

let seq = 0;
function arenaId(prefix: string): string {
  seq = (seq + 1) % 1_000_000;
  return `${prefix}${Date.now().toString(36)}${seq.toString(36)}`;
}

function randomBytes(n: number): Uint8Array {
  return crypto.getRandomValues(new Uint8Array(n));
}

export function initialArenaSlice(): DemoArenaSlice {
  const pair: SeedPair = createSeedPair(randomBytes);
  return {
    seed: { ...pair, createdAt: new Date().toISOString() },
    bets: [],
    rounds: [],
    revealed: [],
    stats: { wagered: 0, won: 0, plays: 0 },
  };
}

/** The caller's Arena slice, created on first use. */
export function arenaSlice(s: DemoSession): DemoArenaSlice {
  return demoSlice(s, SLICE, initialArenaSlice);
}

/* ── Eligibility (§20 shared rules) ────────────────────────────────────── */

export type ArenaGate = { ok: true } | { ok: false; reason: "tier" | "excluded" };

export function arenaGate(s: DemoSession): ArenaGate {
  if (walletView(s).tier < 1) return { ok: false, reason: "tier" };
  const acct = peekDemoSlice<{ selfExcludedUntil: string | null } | null>(s, "account", () => null);
  if (acct && parseExclusion(acct.selfExcludedUntil, Date.now()).state !== "none") return { ok: false, reason: "excluded" };
  return { ok: true };
}

/* ── Seeds (§20.1) ─────────────────────────────────────────────────────── */

export interface ArenaSeedView {
  serverSeedHash: string;
  clientSeed: string;
  nonce: number;
  createdAt: string;
}

export function seedView(seed: DemoArenaSeed): ArenaSeedView {
  return { serverSeedHash: seed.serverSeedHash, clientSeed: seed.clientSeed, nonce: seed.nonce, createdAt: seed.createdAt };
}

/** arena_valid_client_seed(): what users type and verifiers paste stays plain. */
export function validateClientSeed(seed: string): boolean {
  return /^[A-Za-z0-9_.-]{1,64}$/.test(seed);
}

/** arena_set_client_seed(): the one part of a live pair the user owns. */
export function setClientSeed(slice: DemoArenaSlice, clientSeed: string): void {
  if (!validateClientSeed(clientSeed)) throw new Error("bad_client_seed");
  slice.seed.clientSeed = clientSeed;
}

/**
 * arena_rotate_seed(): reveals the active pair's plaintext and commits a new
 * one. Every past bet can then be recomputed end to end.
 */
export function rotateSeed(slice: DemoArenaSlice): { revealed: DemoArenaRevealed; next: ArenaSeedView } {
  const revealed: DemoArenaRevealed = { ...slice.seed, revealedAt: new Date().toISOString() };
  slice.revealed.unshift(revealed);
  slice.revealed.length = Math.min(slice.revealed.length, MAX_REVEALED);
  const pair: SeedPair = createSeedPair(randomBytes);
  slice.seed = { ...pair, createdAt: new Date().toISOString() };
  return { revealed, next: seedView(slice.seed) };
}

/* ── The nonce pump ───────────────────────────────────────────────────── */

/**
 * Reserves the next nonce and returns the float stream committed to it. The
 * stream binds the seed values at reservation time, so a client-seed change
 * cannot alter an in-flight bet, and the nonce rises exactly once.
 */
export function nextStream(slice: DemoArenaSlice): { nonce: number; source: FloatSource } {
  const nonce = slice.seed.nonce;
  slice.seed.nonce = nonce + 1;
  const serverSeed = slice.seed.serverSeed;
  const clientSeed = slice.seed.clientSeed;
  return { nonce, source: fairFloatSource({ serverSeed, clientSeed, nonce }) };
}

/* ── Bet records ──────────────────────────────────────────────────────── */

export function recordBet(slice: DemoArenaSlice, bet: Omit<DemoArenaBet, "id" | "createdAt">): DemoArenaBet {
  const full: DemoArenaBet = { ...bet, id: arenaId("b"), createdAt: new Date().toISOString() };
  slice.bets.unshift(full);
  slice.bets.length = Math.min(slice.bets.length, MAX_BETS);
  slice.stats.wagered += full.stake;
  slice.stats.won += full.payout;
  slice.stats.plays += 1;
  return full;
}

export function recordRound(slice: DemoArenaSlice, round: Omit<DemoArenaRound, "id" | "startedAt" | "status">): DemoArenaRound {
  const full: DemoArenaRound = { ...round, id: arenaId("r"), startedAt: Date.now(), status: "open" };
  slice.rounds.unshift(full);
  trimRounds(slice);
  return full;
}

/** Keeps every open round (its stake is locked in the wallet) and trims settled history. */
function trimRounds(slice: DemoArenaSlice): void {
  const open = slice.rounds.filter((r) => r.status === "open");
  const settled = slice.rounds.filter((r) => r.status !== "open").slice(0, MAX_SETTLED_ROUNDS);
  slice.rounds = [...open, ...settled];
}

export function openRound(slice: DemoArenaSlice, id: string): DemoArenaRound | null {
  return slice.rounds.find((r) => r.id === id && r.status === "open") ?? null;
}

/** Marks a round settled (its state becomes public history). Returns the round. */
export function settleRoundIn(slice: DemoArenaSlice, id: string): DemoArenaRound | null {
  const round = slice.rounds.find((r) => r.id === id);
  if (!round || round.status !== "open") return null;
  round.status = "settled";
  trimRounds(slice);
  return round;
}

/* ── Views ─────────────────────────────────────────────────────────────── */

export interface ArenaStatsView {
  wagered: number;
  won: number;
  plays: number;
  net: number;
  bestWin: number;
  worstLoss: number;
  /** Share of stakes returned this session, % — the user-facing RTP. */
  sessionRtp: number | null;
}

export function statsView(slice: DemoArenaSlice): ArenaStatsView {
  let bestWin = 0;
  let worstLoss = 0;
  for (const b of slice.bets) {
    const net = b.payout - b.stake;
    if (net > bestWin) bestWin = net;
    if (net < worstLoss) worstLoss = net;
  }
  const { wagered, won, plays } = slice.stats;
  return { wagered, won, plays, net: won - wagered, bestWin, worstLoss, sessionRtp: wagered > 0 ? (won / wagered) * 100 : null };
}

/** §20.2: a session-length reminder appears after an hour of play. */
export function sessionReminderDue(slice: DemoArenaSlice): boolean {
  return slice.stats.plays >= 40 && slice.stats.plays % 40 === 0;
}

export function viewerMaxBet(s: DemoSession): number {
  return casinoMaxBet(walletView(s).tier);
}

export { tierForPoints };
