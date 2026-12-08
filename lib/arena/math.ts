/**
 * Shared casino maths — spec §20.2. Universal house edge 3% (RTP 97%), applied
 * exactly once to a game's (cumulative) multiplier. Spark amounts are integers and
 * payout = floor(stake × multiplier); where the multiplier is a rational number the
 * floor is computed exactly with BigInt so float rounding can never cost a Spark.
 */

export const HOUSE_EDGE = 0.03;
export const RTP = 0.97;
/** RTP as the exact fraction RTP_NUM / RTP_DEN. */
export const RTP_NUM = 97;
export const RTP_DEN = 100;

/** An exact non-negative rational, num / den. */
export interface Ratio {
  num: bigint;
  den: bigint;
}

export function assertStake(stake: number): void {
  if (!Number.isSafeInteger(stake) || stake < 0) {
    throw new RangeError(`stake must be a non-negative integer amount of Spark (got ${stake})`);
  }
}

function toBigInt(value: bigint | number, name: string): bigint {
  if (typeof value === "bigint") return value;
  if (!Number.isSafeInteger(value)) throw new RangeError(`${name} must be a safe integer (got ${value})`);
  return BigInt(value);
}

/** C(n, k), always exact. Zero outside 0 ≤ k ≤ n. */
export function binomialBig(n: number, k: number): bigint {
  if (!Number.isSafeInteger(n) || n < 0 || !Number.isSafeInteger(k)) {
    throw new RangeError(`binomial needs integers n ≥ 0 and k (got ${n}, ${k})`);
  }
  if (k < 0 || k > n) return BigInt(0);
  const r = Math.min(k, n - k);
  let result = BigInt(1);
  // result = C(n − r + i, i) after step i; each division is exact.
  for (let i = 1; i <= r; i++) result = (result * BigInt(n - r + i)) / BigInt(i);
  return result;
}

/** C(n, k) as a number; throws if it exceeds Number.MAX_SAFE_INTEGER. */
export function binomial(n: number, k: number): number {
  const value = binomialBig(n, k);
  if (value > BigInt(Number.MAX_SAFE_INTEGER)) throw new RangeError(`C(${n}, ${k}) exceeds 2^53`);
  return Number(value);
}

/** floor(stake · numerator / denominator), computed exactly. */
export function floorMulDiv(stake: number, numerator: bigint | number, denominator: bigint | number): number {
  assertStake(stake);
  const num = toBigInt(numerator, "numerator");
  const den = toBigInt(denominator, "denominator");
  if (num < BigInt(0) || den <= BigInt(0)) throw new RangeError("need numerator ≥ 0 and denominator > 0");
  return Number((BigInt(stake) * num) / den);
}

/** Exact payout for a rational multiplier. */
export function payoutForRatio(stake: number, multiplier: Ratio): number {
  return floorMulDiv(stake, multiplier.num, multiplier.den);
}

/** Paytable multipliers are fixed-point decimals with this many places. */
export const MULTIPLIER_DECIMALS = 10;
const MULTIPLIER_SCALE = 10 ** MULTIPLIER_DECIMALS;

/** Rounds a multiplier to the paytable grid (10 decimal places). */
export function roundMultiplier(multiplier: number): number {
  return Math.round(multiplier * MULTIPLIER_SCALE) / MULTIPLIER_SCALE;
}

/**
 * floor(stake × multiplier) for a paytable multiplier, computed exactly on its
 * 10-decimal grid — plain float maths gets e.g. 100 × 9.7 = 969.999… wrong.
 */
export function payoutFor(stake: number, multiplier: number): number {
  assertStake(stake);
  if (!Number.isFinite(multiplier) || multiplier < 0) {
    throw new RangeError(`multiplier must be a finite non-negative number (got ${multiplier})`);
  }
  const units = Math.round(multiplier * MULTIPLIER_SCALE);
  if (!Number.isSafeInteger(units)) throw new RangeError(`multiplier too large: ${multiplier}`);
  return floorMulDiv(stake, units, MULTIPLIER_SCALE);
}

/** Nearest double to an exact ratio. */
export function ratioToNumber(ratio: Ratio): number {
  if (ratio.den <= BigInt(0)) throw new RangeError("ratio denominator must be positive");
  // Scale to keep ~17 significant digits even when num and den are both huge.
  const scale = BigInt(10) ** BigInt(18);
  const whole = ratio.num / ratio.den;
  const frac = ((ratio.num % ratio.den) * scale) / ratio.den;
  return Number(whole) + Number(frac) / 1e18;
}

/** Converts a decimal with at most two places (e.g. a 2.37× target) to integer hundredths. */
export function toHundredths(value: number, name: string): number {
  const scaled = value * 100;
  const hundredths = Math.round(scaled);
  if (!Number.isFinite(value) || Math.abs(scaled - hundredths) > 1e-6) {
    throw new RangeError(`${name} must have at most two decimal places (got ${value})`);
  }
  return hundredths;
}

/** Σ pᵢ · mᵢ (Neumaier-compensated). */
export function expectedValue(probabilities: readonly number[], multipliers: readonly number[]): number {
  if (probabilities.length !== multipliers.length) throw new RangeError("probabilities and multipliers differ in length");
  let sum = 0;
  let compensation = 0;
  for (let i = 0; i < probabilities.length; i++) {
    const term = probabilities[i] * multipliers[i];
    const t = sum + term;
    compensation += Math.abs(sum) >= Math.abs(term) ? sum - t + term : term - t + sum;
    sum = t;
  }
  return sum + compensation;
}

/**
 * Scales a designed paytable shape so that Σ pᵢ · mᵢ = rtp (spec §20.2: "designed for
 * shape, then normalised"), rounding each multiplier to the 10-decimal grid (RTP error
 * ≤ 5·10⁻¹¹). Shapes must be non-negative with a positive expected value.
 */
export function normalisePaytable(probabilities: readonly number[], shape: readonly number[], rtp = RTP): number[] {
  if (shape.some((m) => !Number.isFinite(m) || m < 0)) throw new RangeError("paytable shape must be finite and non-negative");
  const ev = expectedValue(probabilities, shape);
  if (!(ev > 0)) throw new RangeError("paytable shape has no positive expected value");
  const scale = rtp / ev;
  return shape.map((m) => roundMultiplier(m * scale));
}
