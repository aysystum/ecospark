/**
 * Crash — spec §20.2. Identical distribution to Limbo:
 *
 *   C = max(1.00, floor(100 · 0.97 / U) / 100),  U = 1 − float     (one float)
 *   cash out at c (1.01 ≤ c ≤ 1,000,000): win stake × c iff C ≥ c;  P(C ≥ c) = 0.97 / c
 *
 * The crash point is computed when the round opens; the curve below is only the
 * shared, deterministic mapping from server-measured elapsed time to the displayed
 * multiplier, m(t) = floor(100 · e^(g·t)) / 100 with t in milliseconds.
 */
import { type FloatSource, nextFloat } from "../fair";
import { RTP_NUM, assertStake, floorMulDiv, toHundredths } from "../math";
import { LIMBO_MAX_HUNDREDTHS, limboHundredthsFromFloat, multiplierTargetHundredths } from "./limbo";

export const CRASH_MIN_CASHOUT = 1.01;
export const CRASH_MAX_CASHOUT = 1_000_000;
/** Curve growth per millisecond: 2× after ≈11.6 s, 10× after ≈38.4 s. */
export const CRASH_GROWTH_PER_MS = 0.00006;

export interface CrashResult {
  crashPoint: number;
  /** The multiplier the player exited at, or null if they never cashed out. */
  cashOut: number | null;
  win: boolean;
  /** Realised multiplier: the cash-out on a win, else 0. */
  multiplier: number;
  payout: number;
}

/** C from one float (identical to the Limbo result). */
export function crashPointFromFloat(float: number): number {
  return limboHundredthsFromFloat(float) / 100;
}

/** Draws the round's crash point, consuming exactly one float. */
export function crashPoint(source: FloatSource): number {
  return crashPointFromFloat(nextFloat(source));
}

/** P(C ≥ c) = 0.97 / c. */
export function crashWinChance(cashOut: number): number {
  return RTP_NUM / multiplierTargetHundredths(cashOut, "cash-out");
}

/** Settles a bet against a stored crash point. `cashOut` null means the player rode it to the crash. */
export function settleCrash(crashPointValue: number, cashOut: number | null, stake: number): CrashResult {
  assertStake(stake);
  const crashH = toHundredths(crashPointValue, "crash point");
  if (crashH < 100 || crashH > LIMBO_MAX_HUNDREDTHS) throw new RangeError(`invalid crash point ${crashPointValue}`);
  if (cashOut === null) {
    return { crashPoint: crashH / 100, cashOut: null, win: false, multiplier: 0, payout: 0 };
  }
  const cashH = multiplierTargetHundredths(cashOut, "cash-out");
  const win = crashH >= cashH;
  return {
    crashPoint: crashH / 100,
    cashOut: cashH / 100,
    win,
    multiplier: win ? cashH / 100 : 0,
    payout: win ? floorMulDiv(stake, cashH, 100) : 0,
  };
}

/** Plays a round with an automatic cash-out target (same odds as Limbo), consuming one float. */
export function playCrash(bet: { autoCashOut: number }, source: FloatSource, stake: number): CrashResult {
  multiplierTargetHundredths(bet.autoCashOut, "auto cash-out");
  return settleCrash(crashPoint(source), bet.autoCashOut, stake);
}

function assertGrowth(growthPerMs: number): void {
  if (!Number.isFinite(growthPerMs) || growthPerMs <= 0) throw new RangeError("growth rate must be positive");
}

function curveHundredths(elapsedMs: number, growthPerMs: number): number {
  const h = Math.floor(100 * Math.exp(growthPerMs * elapsedMs));
  return Math.min(LIMBO_MAX_HUNDREDTHS, Math.max(100, h));
}

/** Displayed curve multiplier after `elapsedMs`: floor(100 · e^(g·t)) / 100, never below 1.00. */
export function crashMultiplierAt(elapsedMs: number, growthPerMs = CRASH_GROWTH_PER_MS): number {
  if (!Number.isFinite(elapsedMs) || elapsedMs < 0) throw new RangeError(`elapsed must be ≥ 0 ms (got ${elapsedMs})`);
  assertGrowth(growthPerMs);
  return curveHundredths(elapsedMs, growthPerMs) / 100;
}

/** The first whole millisecond at which the curve shows at least `multiplier`. */
export function crashElapsedFor(multiplier: number, growthPerMs = CRASH_GROWTH_PER_MS): number {
  assertGrowth(growthPerMs);
  const target = toHundredths(multiplier, "multiplier");
  if (target < 100 || target > LIMBO_MAX_HUNDREDTHS) throw new RangeError(`multiplier out of range: ${multiplier}`);
  let t = Math.max(0, Math.floor(Math.log(target / 100) / growthPerMs));
  while (t > 0 && curveHundredths(t, growthPerMs) >= target) t--;
  while (curveHundredths(t, growthPerMs) < target) t++;
  return t;
}
