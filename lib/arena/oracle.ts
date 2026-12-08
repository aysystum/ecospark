/**
 * Price oracle — spec §20.5. Mean-reverting jump-diffusion dP = κ(μ − P)dt + σP·dW + J,
 * advanced by an Euler step:
 *
 *   P' = max(floor, P + κ(μ − P)·dt + σ·P·√dt·Z + P·j)
 *   Z ~ N(0, 1) by Box–Muller
 *   a jump happens with probability 1 − e^(−λ·dt); then j = ±s·((1 − U)^(−1/α) − 1), |j| ≤ cap
 *   (symmetric Lomax / Pareto-II: P(|j| > x) = (1 + x/s)^(−α) — power-law fat tails)
 *
 * Units: time in days (κ and λ per day, σ per √day). Randomness is injected as a uniform
 * source; per step it consumes 2 uniforms (Z), 1 (jump?) and, only on a jump, 2 more (sign,
 * size). Also: OHLC candle aggregation matching `market_candles` (o, h, l, c, v).
 */

export type Uniform = () => number;

export interface OracleParams {
  /** Anchor μ, in price units (driven partly by platform activity upstream). */
  mu: number;
  /** Mean-reversion speed κ, per day. */
  kappa: number;
  /** Volatility σ, per √day. */
  sigma: number;
  /** Expected jumps per day, λ. */
  jumpIntensity: number;
  /** Lomax scale s: typical jump size as a fraction of price. */
  jumpScale: number;
  /** Lomax tail index α (smaller = fatter tails; > 2 keeps the variance finite). */
  jumpTail: number;
  /** Largest jump as a fraction of price. */
  jumpCap: number;
  /** Price floor, > 0. */
  floor: number;
}

export const ORACLE_TICK_MS = 250;
export const MS_PER_DAY = 86_400_000;
/** One 250 ms tick, in days. */
export const ORACLE_TICK_DAYS = ORACLE_TICK_MS / MS_PER_DAY;

/** Sensible starting parameters for a new index anchored at `mu`. */
export function defaultOracleParams(mu: number): OracleParams {
  return { mu, kappa: 0.5, sigma: 0.05, jumpIntensity: 2, jumpScale: 0.01, jumpTail: 3, jumpCap: 0.15, floor: mu * 0.05 };
}

function draw(uniform: Uniform): number {
  const u = uniform();
  if (!(u >= 0 && u < 1)) throw new RangeError(`uniform source returned ${u}, outside [0, 1)`);
  return u;
}

function assertParams(p: OracleParams): void {
  const positive = { mu: p.mu, floor: p.floor, jumpTail: p.jumpTail };
  const nonNegative = { kappa: p.kappa, sigma: p.sigma, jumpIntensity: p.jumpIntensity, jumpScale: p.jumpScale, jumpCap: p.jumpCap };
  for (const [k, v] of Object.entries(positive)) if (!(Number.isFinite(v) && v > 0)) throw new RangeError(`${k} must be > 0`);
  for (const [k, v] of Object.entries(nonNegative)) if (!(Number.isFinite(v) && v >= 0)) throw new RangeError(`${k} must be ≥ 0`);
}

/** Two independent standard normals from two uniforms (u₁ → 1 − u₁ keeps the log finite). */
export function boxMuller(uniform: Uniform): [number, number] {
  const r = Math.sqrt(-2 * Math.log(1 - draw(uniform)));
  const theta = 2 * Math.PI * draw(uniform);
  return [r * Math.cos(theta), r * Math.sin(theta)];
}

/** One standard normal (consumes two uniforms). */
export function standardNormal(uniform: Uniform): number {
  return boxMuller(uniform)[0];
}

/** Symmetric Lomax draw: sign from the first uniform, magnitude s·((1 − U)^(−1/α) − 1) from the second. */
export function lomaxJump(uniform: Uniform, scale: number, tail: number): number {
  const sign = draw(uniform) < 0.5 ? -1 : 1;
  return sign * scale * ((1 - draw(uniform)) ** (-1 / tail) - 1);
}

/** Advances one price by `dtDays`. */
export function oracleStep(price: number, params: OracleParams, dtDays: number, uniform: Uniform): number {
  assertParams(params);
  if (!(Number.isFinite(price) && price > 0)) throw new RangeError(`price must be positive (got ${price})`);
  if (!(Number.isFinite(dtDays) && dtDays > 0)) throw new RangeError(`dt must be positive (got ${dtDays})`);
  const z = standardNormal(uniform);
  let jump = 0;
  if (draw(uniform) < 1 - Math.exp(-params.jumpIntensity * dtDays)) {
    const j = lomaxJump(uniform, params.jumpScale, params.jumpTail);
    jump = Math.max(-params.jumpCap, Math.min(params.jumpCap, j));
  }
  const next =
    price + params.kappa * (params.mu - price) * dtDays + params.sigma * price * Math.sqrt(dtDays) * z + price * jump;
  return Math.max(params.floor, next);
}

/** The prices after each of `steps` steps from `start`. */
export function simulatePrices(start: number, params: OracleParams, dtDays: number, steps: number, uniform: Uniform): number[] {
  if (!Number.isInteger(steps) || steps < 0) throw new RangeError(`steps must be a non-negative integer (got ${steps})`);
  const out: number[] = [];
  let price = start;
  for (let i = 0; i < steps; i++) out.push((price = oracleStep(price, params, dtDays, uniform)));
  return out;
}

export const CANDLE_INTERVALS = {
  "1m": 60_000,
  "5m": 300_000,
  "15m": 900_000,
  "1h": 3_600_000,
  "4h": 14_400_000,
  "1d": 86_400_000,
} as const;
export type CandleInterval = keyof typeof CANDLE_INTERVALS;

export interface PriceTick {
  /** Milliseconds since the epoch. */
  ts: number;
  price: number;
  volume?: number;
}

export interface Candle {
  /** Bucket start, ms since the epoch. */
  ts: number;
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
}

function assertInterval(intervalMs: number): void {
  if (!Number.isSafeInteger(intervalMs) || intervalMs <= 0) throw new RangeError(`interval must be a positive integer ms (got ${intervalMs})`);
}

function assertTick(tick: PriceTick): void {
  if (!Number.isFinite(tick.ts)) throw new RangeError(`tick timestamp must be finite (got ${tick.ts})`);
  if (!(Number.isFinite(tick.price) && tick.price > 0)) throw new RangeError(`tick price must be positive (got ${tick.price})`);
  if (tick.volume !== undefined && !(Number.isFinite(tick.volume) && tick.volume >= 0)) throw new RangeError("tick volume must be ≥ 0");
}

/** Start of the bucket containing `ts`. */
export function candleStart(ts: number, intervalMs: number): number {
  assertInterval(intervalMs);
  return Math.floor(ts / intervalMs) * intervalMs;
}

/** Folds one tick into the live candle; returns the candle it closed, if the tick opened a new bucket. */
export function updateCandle(current: Candle | null, tick: PriceTick, intervalMs: number): { current: Candle; closed: Candle | null } {
  assertTick(tick);
  const ts = candleStart(tick.ts, intervalMs);
  const v = tick.volume ?? 0;
  const fresh: Candle = { ts, o: tick.price, h: tick.price, l: tick.price, c: tick.price, v };
  if (current === null) return { current: fresh, closed: null };
  if (ts < current.ts) throw new RangeError("tick is older than the current candle");
  if (ts > current.ts) return { current: fresh, closed: current };
  return {
    current: { ...current, h: Math.max(current.h, tick.price), l: Math.min(current.l, tick.price), c: tick.price, v: current.v + v },
    closed: null,
  };
}

/** OHLCV candles for the buckets that contain ticks (ticks are sorted by time first). */
export function aggregateCandles(ticks: readonly PriceTick[], intervalMs: number): Candle[] {
  assertInterval(intervalMs);
  const sorted = [...ticks].sort((a, b) => a.ts - b.ts);
  const candles: Candle[] = [];
  let current: Candle | null = null;
  for (const tick of sorted) {
    const step = updateCandle(current, tick, intervalMs);
    if (step.closed) candles.push(step.closed);
    current = step.current;
  }
  if (current) candles.push(current);
  return candles;
}
