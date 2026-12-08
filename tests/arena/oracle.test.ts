import { describe, expect, it } from "vitest";
import { fairFloatSource, floatSourceFrom } from "@/lib/arena/fair";
import {
  CANDLE_INTERVALS,
  ORACLE_TICK_DAYS,
  aggregateCandles,
  boxMuller,
  candleStart,
  defaultOracleParams,
  lomaxJump,
  oracleStep,
  simulatePrices,
  updateCandle,
  type Candle,
  type OracleParams,
  type PriceTick,
} from "@/lib/arena/oracle";

const SEED = "000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f";
const rng = (label: string) => fairFloatSource({ serverSeed: SEED, clientSeed: `oracle-${label}`, nonce: 0 });
const minOf = (xs: number[]) => xs.reduce((m, x) => Math.min(m, x), Infinity);
const maxOf = (xs: number[]) => xs.reduce((m, x) => Math.max(m, x), -Infinity);
const quiet: OracleParams = { mu: 100, kappa: 0, sigma: 0, jumpIntensity: 0, jumpScale: 0.01, jumpTail: 3, jumpCap: 0.5, floor: 1 };
const counted = (source: () => number) => {
  const wrapped = () => {
    wrapped.calls++;
    return source();
  };
  wrapped.calls = 0;
  return wrapped;
};

describe("Box–Muller normals", () => {
  it("have mean 0, variance 1, kurtosis 3 and 95% inside ±1.96 (50k pairs)", () => {
    const u = rng("normal");
    const xs: number[] = [];
    let cross = 0;
    for (let i = 0; i < 50_000; i++) {
      const [a, b] = boxMuller(u);
      xs.push(a, b);
      cross += a * b;
    }
    const n = xs.length;
    const mean = xs.reduce((s, x) => s + x, 0) / n;
    const variance = xs.reduce((s, x) => s + (x - mean) ** 2, 0) / n;
    const kurtosis = xs.reduce((s, x) => s + (x - mean) ** 4, 0) / n / variance ** 2;
    expect(Math.abs(mean)).toBeLessThan(4 / Math.sqrt(n));
    expect(Math.abs(variance - 1)).toBeLessThan(4 * Math.sqrt(2 / n));
    expect(Math.abs(kurtosis - 3)).toBeLessThan(4 * Math.sqrt(24 / n));
    expect(Math.abs(xs.filter((x) => Math.abs(x) < 1.959964).length / n - 0.95)).toBeLessThan(4 * Math.sqrt(0.0475 / n));
    expect(Math.abs(cross / 50_000)).toBeLessThan(4 / Math.sqrt(50_000)); // the pair is uncorrelated
  });

  it("is finite even for a zero uniform", () => {
    const [a, b] = boxMuller(floatSourceFrom([0, 0.25]));
    expect(a).toBeCloseTo(0, 12); // r = 0
    expect(Number.isFinite(b)).toBe(true);
  });
});

describe("fat-tailed jumps", () => {
  it("follow P(|j| > x) = (1 + x/s)^(−α), symmetric (100k draws)", () => {
    const u = rng("lomax");
    const n = 100_000;
    const draws = Array.from({ length: n }, () => lomaxJump(u, 0.01, 3));
    for (const x of [0.01, 0.05, 0.2]) {
      const p = (1 + x / 0.01) ** -3;
      const observed = draws.filter((j) => Math.abs(j) > x).length / n;
      expect(Math.abs(observed - p)).toBeLessThan(4 * Math.sqrt((p * (1 - p)) / n));
    }
    expect(Math.abs(draws.filter((j) => j < 0).length / n - 0.5)).toBeLessThan(4 * Math.sqrt(0.25 / n));
    // Far fatter than a normal with the same scale: a 20-scale move is ~1e-4, not ~1e-88.
    expect(draws.some((j) => Math.abs(j) > 0.2)).toBe(true);
  });
});

describe("oracle step", () => {
  it("consumes 3 uniforms without a jump and 5 with one, deterministically", () => {
    const noJump = counted(floatSourceFrom([0.3, 0.6, 0.9]));
    oracleStep(100, { ...quiet, jumpIntensity: 1 }, 0.01, noJump);
    expect(noJump.calls).toBe(3);
    const withJump = counted(floatSourceFrom([0.3, 0.6, 0.001, 0.7, 0.5]));
    const jumped = oracleStep(100, { ...quiet, jumpIntensity: 1 }, 0.01, withJump);
    expect(withJump.calls).toBe(5);
    expect(jumped).toBeCloseTo(100 * (1 + 0.01 * (0.5 ** (-1 / 3) - 1)), 10); // up-jump, no drift or noise
    expect(simulatePrices(100, defaultOracleParams(100), ORACLE_TICK_DAYS, 500, rng("det"))).toEqual(
      simulatePrices(100, defaultOracleParams(100), ORACLE_TICK_DAYS, 500, rng("det")),
    );
  });

  it("mean-reverts exactly as κ(μ − P)dt without noise", () => {
    const params = { ...quiet, kappa: 2, mu: 120 };
    expect(oracleStep(100, params, 0.01, rng("mr"))).toBeCloseTo(100 + 2 * 20 * 0.01, 12);
    const path = simulatePrices(100, params, 0.01, 300, rng("mr2"));
    expect(path.at(-1)! - 120).toBeCloseTo(-20 * (1 - 0.02) ** 300, 9);
  });

  it("has diffusion with per-step std σ·√dt (20k steps)", () => {
    const params = { ...quiet, sigma: 0.05 };
    const dt = 1 / 96;
    const u = rng("diffusion");
    const returns = Array.from({ length: 20_000 }, () => oracleStep(100, params, dt, u) / 100 - 1);
    const mean = returns.reduce((s, r) => s + r, 0) / returns.length;
    const sd = Math.sqrt(returns.reduce((s, r) => s + (r - mean) ** 2, 0) / returns.length);
    expect(Math.abs(sd / (0.05 * Math.sqrt(dt)) - 1)).toBeLessThan(4 / Math.sqrt(2 * returns.length));
  });

  it("jumps at rate 1 − e^(−λ·dt), capped (50k steps)", () => {
    const params = { ...quiet, jumpIntensity: 5, jumpScale: 0.05, jumpTail: 2, jumpCap: 0.1 };
    const u = rng("jumps");
    const moves = Array.from({ length: 50_000 }, () => oracleStep(100, params, 0.01, u) - 100);
    const p = 1 - Math.exp(-0.05);
    const jumps = moves.filter((m) => m !== 0).length;
    expect(Math.abs(jumps - 50_000 * p)).toBeLessThan(4 * Math.sqrt(50_000 * p * (1 - p)));
    expect(maxOf(moves.map(Math.abs))).toBeLessThanOrEqual(10 + 1e-9);
  });

  it("never goes below the floor", () => {
    const wild = { ...quiet, sigma: 5, jumpIntensity: 50, jumpScale: 0.5, jumpCap: 0.99, floor: 50 };
    expect(minOf(simulatePrices(100, wild, 0.01, 5_000, rng("floor")))).toBeGreaterThanOrEqual(50);
  });

  it("default parameters give a live but sane day of 250 ms ticks", () => {
    const params = defaultOracleParams(100);
    const day = simulatePrices(100, params, ORACLE_TICK_DAYS, 345_600, rng("day"));
    expect(minOf(day)).toBeGreaterThan(params.floor);
    expect(maxOf(day) / minOf(day)).toBeLessThan(3);
    expect(new Set(day.slice(0, 100)).size).toBe(100); // it moves every tick
  });

  it("validates inputs", () => {
    expect(() => oracleStep(0, quiet, 0.01, rng("v"))).toThrow(RangeError);
    expect(() => oracleStep(100, quiet, 0, rng("v"))).toThrow(RangeError);
    expect(() => oracleStep(100, { ...quiet, floor: 0 }, 0.01, rng("v"))).toThrow(RangeError);
    expect(() => oracleStep(100, { ...quiet, sigma: -1 }, 0.01, rng("v"))).toThrow(RangeError);
    expect(() => oracleStep(100, quiet, 0.01, () => 1)).toThrow(RangeError);
  });
});

describe("candles", () => {
  const ticks: PriceTick[] = [
    { ts: 60_000, price: 10, volume: 1 },
    { ts: 75_000, price: 12, volume: 2 },
    { ts: 90_000, price: 9 },
    { ts: 119_999, price: 11, volume: 1 },
    { ts: 120_000, price: 11.5, volume: 4 },
    { ts: 300_250, price: 13 },
  ];

  it("aggregates OHLCV per bucket", () => {
    expect(aggregateCandles(ticks, CANDLE_INTERVALS["1m"])).toEqual<Candle[]>([
      { ts: 60_000, o: 10, h: 12, l: 9, c: 11, v: 4 },
      { ts: 120_000, o: 11.5, h: 11.5, l: 11.5, c: 11.5, v: 4 },
      { ts: 300_000, o: 13, h: 13, l: 13, c: 13, v: 0 },
    ]);
    expect(aggregateCandles(ticks, CANDLE_INTERVALS["5m"])).toEqual<Candle[]>([
      { ts: 0, o: 10, h: 12, l: 9, c: 11.5, v: 8 },
      { ts: 300_000, o: 13, h: 13, l: 13, c: 13, v: 0 },
    ]);
    expect(aggregateCandles([...ticks].reverse(), 60_000)).toEqual(aggregateCandles(ticks, 60_000));
    expect(aggregateCandles([], 60_000)).toEqual([]);
  });

  it("incremental updates match the batch aggregate and reject stale ticks", () => {
    let current: Candle | null = null;
    const closed: Candle[] = [];
    for (const tick of ticks) {
      const step = updateCandle(current, tick, 60_000);
      if (step.closed) closed.push(step.closed);
      current = step.current;
    }
    expect([...closed, current]).toEqual(aggregateCandles(ticks, 60_000));
    expect(() => updateCandle(current, { ts: 0, price: 1 }, 60_000)).toThrow(RangeError);
    expect(candleStart(3_599_999, CANDLE_INTERVALS["1h"])).toBe(0);
    expect(() => candleStart(1, 0)).toThrow(RangeError);
    expect(() => aggregateCandles([{ ts: 1, price: -1 }], 60_000)).toThrow(RangeError);
  });
});
