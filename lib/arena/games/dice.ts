/**
 * Dice — spec §20.2.
 *
 *   R = floor(float · 10000) / 100            ∈ {0.00, 0.01, …, 99.99}   (one float)
 *   under t: win if R < t,  p = t / 100
 *   over  t: win if R > t,  p = (99.99 − t) / 100
 *   m = 0.97 / p,  1.00 ≤ t ≤ 98.00 (two decimals)
 *
 * Internally everything is in integer hundredths T = 100·t, so m = 9700 / T (under)
 * or 9700 / (9999 − T) (over) and payouts are exact integer floors.
 */
import { type FloatSource, nextFloat } from "../fair";
import { RTP_DEN, RTP_NUM, assertStake, floorMulDiv, toHundredths } from "../math";

export const DICE_MIN_TARGET = 1;
export const DICE_MAX_TARGET = 98;
/** Number of equally likely rolls (0.00 … 99.99). */
export const DICE_OUTCOMES = 10_000;

export type DiceDirection = "under" | "over";

export interface DiceBet {
  target: number;
  direction: DiceDirection;
}

export interface DiceResult {
  roll: number;
  target: number;
  direction: DiceDirection;
  /** Probability of winning this bet. */
  winChance: number;
  /** Multiplier paid on a win, 0.97 / p. */
  winMultiplier: number;
  win: boolean;
  /** Realised multiplier: winMultiplier on a win, else 0. */
  multiplier: number;
  payout: number;
}

const EDGE_SCALED = (RTP_NUM * DICE_OUTCOMES) / RTP_DEN; // 9700

function targetHundredths(target: number): number {
  const t = toHundredths(target, "dice target");
  if (t < DICE_MIN_TARGET * 100 || t > DICE_MAX_TARGET * 100) {
    throw new RangeError(`dice target must be within ${DICE_MIN_TARGET}.00–${DICE_MAX_TARGET}.00 (got ${target})`);
  }
  return t;
}

function assertDirection(direction: DiceDirection): void {
  if (direction !== "under" && direction !== "over") throw new RangeError(`unknown dice direction: ${direction}`);
}

/** Winning roll count out of 10 000 for a bet. */
function winningRolls(bet: DiceBet): number {
  assertDirection(bet.direction);
  const t = targetHundredths(bet.target);
  return bet.direction === "under" ? t : DICE_OUTCOMES - 1 - t;
}

/** Roll in integer hundredths, floor(float · 10000) ∈ [0, 9999]. */
export function diceRollHundredths(float: number): number {
  return Math.floor(float * DICE_OUTCOMES);
}

/** R = floor(float · 10000) / 100. */
export function diceRollFromFloat(float: number): number {
  return diceRollHundredths(float) / 100;
}

/** p: t/100 for under, (99.99 − t)/100 for over. */
export function diceWinChance(bet: DiceBet): number {
  return winningRolls(bet) / DICE_OUTCOMES;
}

/** m = 0.97 / p. */
export function diceMultiplier(bet: DiceBet): number {
  return EDGE_SCALED / winningRolls(bet);
}

/** Whether a roll (in whole units, e.g. 49.99) wins the bet. */
export function diceWins(roll: number, bet: DiceBet): boolean {
  const r = toHundredths(roll, "dice roll");
  if (r < 0 || r >= DICE_OUTCOMES) throw new RangeError(`dice roll must be within 0.00–99.99 (got ${roll})`);
  const t = targetHundredths(bet.target);
  assertDirection(bet.direction);
  return bet.direction === "under" ? r < t : r > t;
}

/** Plays one round, consuming exactly one float. */
export function playDice(bet: DiceBet, source: FloatSource, stake: number): DiceResult {
  assertStake(stake);
  const wins = winningRolls(bet);
  const t = targetHundredths(bet.target);
  const r = diceRollHundredths(nextFloat(source));
  const win = bet.direction === "under" ? r < t : r > t;
  const winMultiplier = EDGE_SCALED / wins;
  return {
    roll: r / 100,
    target: t / 100,
    direction: bet.direction,
    winChance: wins / DICE_OUTCOMES,
    winMultiplier,
    win,
    multiplier: win ? winMultiplier : 0,
    payout: win ? floorMulDiv(stake, EDGE_SCALED, wins) : 0,
  };
}
