/**
 * Tower — spec §20.2.
 *
 *   8 rows of n tiles, s safe per row (presets below).
 *   Row r (0 = bottom … 7 = top) is a Fisher–Yates shuffle of [0 … n−1] consuming
 *   n − 1 floats, rows drawn in order; the first n − s entries are traps.
 *   P(survive a row) = s / n
 *   M_k = 0.97 · (n/s)^k                        ← edge applied once
 *
 * Cash-out needs k ≥ 1 cleared rows; clearing the top row cashes out automatically.
 */
import { type FloatSource, fisherYates } from "../fair";
import { RTP_DEN, RTP_NUM, type Ratio, assertStake, payoutForRatio, ratioToNumber } from "../math";

export const TOWER_ROWS = 8;

export const TOWER_DIFFICULTIES = {
  easy: { tiles: 4, safe: 3 },
  medium: { tiles: 3, safe: 2 },
  hard: { tiles: 2, safe: 1 },
  expert: { tiles: 3, safe: 1 },
} as const satisfies Record<string, { tiles: number; safe: number }>;

export type TowerDifficulty = keyof typeof TOWER_DIFFICULTIES;
export type TowerStatus = "active" | "busted" | "cashed_out";

export interface TowerState {
  difficulty: TowerDifficulty;
  stake: number;
  /** traps[r] = trap tiles of row r, ascending. Secret until the round ends. */
  traps: readonly (readonly number[])[];
  /** Tile chosen on each row climbed so far (the last one is a trap if busted). */
  picks: readonly number[];
  status: TowerStatus;
  /** Realised multiplier: M_k once cashed out, otherwise 0. */
  multiplier: number;
  payout: number;
}

export interface TowerTableRow {
  rowsCleared: number;
  survivalChance: number;
  multiplier: number;
}

function preset(difficulty: TowerDifficulty): { tiles: number; safe: number } {
  const config = TOWER_DIFFICULTIES[difficulty];
  if (!config) throw new RangeError(`unknown tower difficulty: ${String(difficulty)}`);
  return config;
}

function assertRows(rowsCleared: number): void {
  if (!Number.isInteger(rowsCleared) || rowsCleared < 0 || rowsCleared > TOWER_ROWS) {
    throw new RangeError(`rows cleared must be in 0–${TOWER_ROWS} (got ${rowsCleared})`);
  }
}

/** M_k as an exact ratio: 97 · n^k / (100 · s^k). */
export function towerMultiplierRatio(difficulty: TowerDifficulty, rowsCleared: number): Ratio {
  const { tiles, safe } = preset(difficulty);
  assertRows(rowsCleared);
  return {
    num: BigInt(RTP_NUM) * BigInt(tiles) ** BigInt(rowsCleared),
    den: BigInt(RTP_DEN) * BigInt(safe) ** BigInt(rowsCleared),
  };
}

/** M_k = 0.97 · (n/s)^k. */
export function towerMultiplier(difficulty: TowerDifficulty, rowsCleared: number): number {
  return ratioToNumber(towerMultiplierRatio(difficulty, rowsCleared));
}

/** P(clearing k rows) = (s/n)^k. */
export function towerSurvivalChance(difficulty: TowerDifficulty, rowsCleared: number): number {
  const { tiles, safe } = preset(difficulty);
  assertRows(rowsCleared);
  return (safe / tiles) ** rowsCleared;
}

/** Every cash-out point k = 1 … 8. */
export function towerTable(difficulty: TowerDifficulty): TowerTableRow[] {
  return Array.from({ length: TOWER_ROWS }, (_, i) => ({
    rowsCleared: i + 1,
    survivalChance: towerSurvivalChance(difficulty, i + 1),
    multiplier: towerMultiplier(difficulty, i + 1),
  }));
}

/** Trap tiles per row (ascending), rows 0 … 7 drawn in order from the float stream. */
export function towerLayout(difficulty: TowerDifficulty, source: FloatSource): number[][] {
  const { tiles, safe } = preset(difficulty);
  return Array.from({ length: TOWER_ROWS }, () =>
    fisherYates(tiles, source)
      .slice(0, tiles - safe)
      .sort((a, b) => a - b),
  );
}

/** Opens a round; the whole tower is fixed now. */
export function startTower(difficulty: TowerDifficulty, stake: number, source: FloatSource): TowerState {
  assertStake(stake);
  return { difficulty, stake, traps: towerLayout(difficulty, source), picks: [], status: "active", multiplier: 0, payout: 0 };
}

function settle(state: TowerState, picks: readonly number[]): TowerState {
  const ratio = towerMultiplierRatio(state.difficulty, picks.length);
  return { ...state, picks, status: "cashed_out", multiplier: ratioToNumber(ratio), payout: payoutForRatio(state.stake, ratio) };
}

/** Picks a tile on the next row: a trap busts; clearing the top row cashes out automatically. */
export function pickTowerTile(state: TowerState, tile: number): TowerState {
  if (state.status !== "active") throw new Error("round is not active");
  const { tiles } = preset(state.difficulty);
  if (!Number.isInteger(tile) || tile < 0 || tile >= tiles) throw new RangeError(`tile must be 0–${tiles - 1} (got ${tile})`);
  const row = state.picks.length;
  const picks = [...state.picks, tile];
  if (state.traps[row].includes(tile)) return { ...state, picks, status: "busted", multiplier: 0, payout: 0 };
  return picks.length === TOWER_ROWS ? settle(state, picks) : { ...state, picks };
}

/** Cashes out at M_k for k cleared rows (k ≥ 1). */
export function cashOutTower(state: TowerState): TowerState {
  if (state.status !== "active") throw new Error("round is not active");
  if (state.picks.length === 0) throw new Error("clear at least one row before cashing out");
  return settle(state, state.picks);
}
