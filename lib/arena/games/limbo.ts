/**
 * Limbo — spec §20.2.
 *
 *   U = 1 − float                                   ∈ (0, 1]           (one float)
 *   X = max(1.00, floor(100 · 0.97 / U) / 100)      capped at 1,000,000.00
 *   win iff X ≥ target,  P(X ≥ m) = 0.97 / m,  1.01 ≤ target ≤ 1,000,000 (two decimals)
 *
 * The cap cannot change any outcome: every legal target is ≤ the cap. Note that
 * X = 1.00 whenever U > 97/101, i.e. with probability 1 − 0.97/1.01 ≈ 3.96%
 * (U > 0.97 is the 3% part of that). Crash uses the identical distribution.
 */
import { type FloatSource, nextFloat } from "../fair";
import { RTP_NUM, assertStake, floorMulDiv, toHundredths } from "../math";

export const LIMBO_MIN_TARGET = 1.01;
export const LIMBO_MAX_TARGET = 1_000_000;
/** Largest representable outcome, in hundredths. */
export const LIMBO_MAX_HUNDREDTHS = LIMBO_MAX_TARGET * 100;

export interface LimboBet {
  target: number;
}

export interface LimboResult {
  /** The generated multiplier X. */
  result: number;
  target: number;
  winChance: number;
  win: boolean;
  /** Realised multiplier: the target on a win, else 0. */
  multiplier: number;
  payout: number;
}

/** X in integer hundredths: min(cap, max(100, floor(97 / (1 − float)))). */
export function limboHundredthsFromFloat(float: number): number {
  if (!(float >= 0 && float < 1)) throw new RangeError(`float must lie in [0, 1) (got ${float})`);
  // 100 · 0.97 = 97 exactly. For fair floats (k / 2^32) the division and floor are exact.
  const raw = Math.floor(RTP_NUM / (1 - float));
  return Math.min(LIMBO_MAX_HUNDREDTHS, Math.max(100, raw));
}

/** X = max(1.00, floor(100 · 0.97 / U) / 100). */
export function limboResultFromFloat(float: number): number {
  return limboHundredthsFromFloat(float) / 100;
}

/** Validates a cash-out style multiplier target and returns it in hundredths. */
export function multiplierTargetHundredths(target: number, name = "target"): number {
  const h = toHundredths(target, name);
  if (h < LIMBO_MIN_TARGET * 100 || h > LIMBO_MAX_HUNDREDTHS) {
    throw new RangeError(`${name} must be within ${LIMBO_MIN_TARGET}–${LIMBO_MAX_TARGET} (got ${target})`);
  }
  return h;
}

/** P(X ≥ target) = 0.97 / target. */
export function limboWinChance(target: number): number {
  return RTP_NUM / multiplierTargetHundredths(target); // 97 / (100·m) = 0.97 / m
}

/** Plays one round, consuming exactly one float. */
export function playLimbo(bet: LimboBet, source: FloatSource, stake: number): LimboResult {
  assertStake(stake);
  const targetH = multiplierTargetHundredths(bet.target);
  const resultH = limboHundredthsFromFloat(nextFloat(source));
  const win = resultH >= targetH;
  return {
    result: resultH / 100,
    target: targetH / 100,
    winChance: RTP_NUM / targetH,
    win,
    multiplier: win ? targetH / 100 : 0,
    payout: win ? floorMulDiv(stake, targetH, 100) : 0,
  };
}
