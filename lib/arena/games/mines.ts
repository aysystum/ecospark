/**
 * Mines — spec §20.2.
 *
 *   5×5 grid, tiles 0…24 row-major (row = ⌊i/5⌋, col = i mod 5), M mines, 1 ≤ M ≤ 24.
 *   Layout: Fisher–Yates shuffle of [0 … 24] (24 floats); the first M entries are mines.
 *   P(k safe reveals) = C(25−M, k) / C(25, k)
 *   m_k = 0.97 · C(25, k) / C(25−M, k)          ← edge applied once, to the cumulative multiplier
 *
 * Cash-out needs k ≥ 1; revealing the last safe tile cashes out automatically.
 * Rounds are immutable values: every transition returns a new state.
 */
import { type FloatSource, fisherYates } from "../fair";
import { RTP_DEN, RTP_NUM, type Ratio, assertStake, binomialBig, payoutForRatio, ratioToNumber } from "../math";

export const MINES_GRID_SIZE = 5;
export const MINES_TILES = 25;
export const MINES_MIN = 1;
export const MINES_MAX = 24;

export type MinesStatus = "active" | "busted" | "cashed_out";

export interface MinesState {
  mineCount: number;
  stake: number;
  /** Mine tiles, ascending. Secret until the round ends. */
  mines: readonly number[];
  /** Safe tiles revealed so far, in reveal order. */
  revealed: readonly number[];
  status: MinesStatus;
  /** The mine that ended the round, if any. */
  hitMine: number | null;
  /** Realised multiplier: m_k once cashed out, otherwise 0. */
  multiplier: number;
  payout: number;
}

export interface MinesTableRow {
  safeReveals: number;
  survivalChance: number;
  multiplier: number;
}

function assertMineCount(mineCount: number): void {
  if (!Number.isInteger(mineCount) || mineCount < MINES_MIN || mineCount > MINES_MAX) {
    throw new RangeError(`mine count must be an integer in ${MINES_MIN}–${MINES_MAX} (got ${mineCount})`);
  }
}

function assertSafeReveals(mineCount: number, safeReveals: number): void {
  assertMineCount(mineCount);
  if (!Number.isInteger(safeReveals) || safeReveals < 0 || safeReveals > MINES_TILES - mineCount) {
    throw new RangeError(`safe reveals must be in 0–${MINES_TILES - mineCount} (got ${safeReveals})`);
  }
}

/** P(the first k reveals are all safe) = C(25−M, k) / C(25, k). */
export function minesSurvivalChance(mineCount: number, safeReveals: number): number {
  assertSafeReveals(mineCount, safeReveals);
  return ratioToNumber({
    num: binomialBig(MINES_TILES - mineCount, safeReveals),
    den: binomialBig(MINES_TILES, safeReveals),
  });
}

/** m_k as an exact ratio: 97 · C(25, k) / (100 · C(25−M, k)). */
export function minesMultiplierRatio(mineCount: number, safeReveals: number): Ratio {
  assertSafeReveals(mineCount, safeReveals);
  return {
    num: BigInt(RTP_NUM) * binomialBig(MINES_TILES, safeReveals),
    den: BigInt(RTP_DEN) * binomialBig(MINES_TILES - mineCount, safeReveals),
  };
}

/** m_k = 0.97 · C(25, k) / C(25−M, k). */
export function minesMultiplier(mineCount: number, safeReveals: number): number {
  return ratioToNumber(minesMultiplierRatio(mineCount, safeReveals));
}

/** Every cash-out point for a mine count: k = 1 … 25 − M. */
export function minesTable(mineCount: number): MinesTableRow[] {
  assertMineCount(mineCount);
  return Array.from({ length: MINES_TILES - mineCount }, (_, i) => ({
    safeReveals: i + 1,
    survivalChance: minesSurvivalChance(mineCount, i + 1),
    multiplier: minesMultiplier(mineCount, i + 1),
  }));
}

/** Mine tiles (ascending) — the first M entries of a Fisher–Yates shuffle of 0…24. */
export function minesLayout(mineCount: number, source: FloatSource): number[] {
  assertMineCount(mineCount);
  return fisherYates(MINES_TILES, source)
    .slice(0, mineCount)
    .sort((a, b) => a - b);
}

/** Opens a round: the layout is fixed now, before any tile is revealed. */
export function startMines(mineCount: number, stake: number, source: FloatSource): MinesState {
  assertStake(stake);
  return {
    mineCount,
    stake,
    mines: minesLayout(mineCount, source),
    revealed: [],
    status: "active",
    hitMine: null,
    multiplier: 0,
    payout: 0,
  };
}

function settle(state: MinesState, revealed: readonly number[]): MinesState {
  const ratio = minesMultiplierRatio(state.mineCount, revealed.length);
  return {
    ...state,
    revealed,
    status: "cashed_out",
    multiplier: ratioToNumber(ratio),
    payout: payoutForRatio(state.stake, ratio),
  };
}

/** Reveals a tile: a mine busts the round; the last safe tile cashes out automatically. */
export function revealMinesTile(state: MinesState, tile: number): MinesState {
  if (state.status !== "active") throw new Error("round is not active");
  if (!Number.isInteger(tile) || tile < 0 || tile >= MINES_TILES) throw new RangeError(`tile must be 0–24 (got ${tile})`);
  if (state.revealed.includes(tile)) throw new Error(`tile ${tile} is already revealed`);
  if (state.mines.includes(tile)) {
    return { ...state, status: "busted", hitMine: tile, multiplier: 0, payout: 0 };
  }
  const revealed = [...state.revealed, tile];
  if (revealed.length === MINES_TILES - state.mineCount) return settle(state, revealed);
  return { ...state, revealed };
}

/** Cashes out at m_k for the k safe tiles revealed so far (k ≥ 1). */
export function cashOutMines(state: MinesState): MinesState {
  if (state.status !== "active") throw new Error("round is not active");
  if (state.revealed.length === 0) throw new Error("reveal at least one tile before cashing out");
  return settle(state, state.revealed);
}

/**
 * What the gems already revealed are worth right now — the number the table
 * shows as "cash out now". 1× before the first reveal, settled value after.
 */
export function minesCurrentMultiplier(state: MinesState): number {
  if (state.status !== "active") return state.multiplier;
  return state.revealed.length === 0 ? 1 : minesMultiplier(state.mineCount, state.revealed.length);
}

/** Multiplier the next safe reveal would lock in, or null when no safe tile remains. */
export function minesNextMultiplier(state: MinesState): number | null {
  const k = state.revealed.length + 1;
  return k > MINES_TILES - state.mineCount ? null : minesMultiplier(state.mineCount, k);
}
