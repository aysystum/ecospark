import { describe, expect, it } from "vitest";
import { fairFloats, fairFloatSource, floatSourceFrom } from "@/lib/arena/fair";
import { binomial, expectedValue } from "@/lib/arena/math";
import {
  PLINKO_PAYTABLES,
  PLINKO_RISKS,
  PLINKO_ROWS,
  PLINKO_SHAPES,
  playPlinko,
  plinkoBucket,
  plinkoPath,
  plinkoPaytable,
  plinkoProbabilities,
  type PlinkoRisk,
  type PlinkoRows,
} from "@/lib/arena/games/plinko";

const SEED = "000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f";
const CONFIGS = PLINKO_ROWS.flatMap((rows) => PLINKO_RISKS.map((risk) => [rows, risk] as [PlinkoRows, PlinkoRisk]));

describe("plinko probabilities", () => {
  it.each(PLINKO_ROWS)("P(i) = C(%i, i) / 2ⁿ, summing to 1", (rows) => {
    const p = plinkoProbabilities(rows);
    expect(p).toHaveLength(rows + 1);
    p.forEach((pi, i) => expect(pi * 2 ** rows).toBe(binomial(rows, i)));
    expect(p.reduce((a, b) => a + b, 0)).toBe(1);
  });
});

describe("plinko paytables (build-time normalisation assertion)", () => {
  it.each(CONFIGS)("%i rows / %s: Σ P(i)·m_i = 0.97 to 1e-9", (rows, risk) => {
    const table = plinkoPaytable(rows, risk);
    const rtp = expectedValue(plinkoProbabilities(rows), table);
    expect(Math.abs(rtp - 0.97)).toBeLessThan(1e-9);
    // Also with naive summation, independent of expectedValue's compensation.
    const naive = table.reduce((s, m, i) => s + (binomial(rows, i) / 2 ** rows) * m, 0);
    expect(Math.abs(naive - 0.97)).toBeLessThan(1e-9);
  });

  it.each(CONFIGS)("%i rows / %s: symmetric, non-negative, shape preserved", (rows, risk) => {
    const table = PLINKO_PAYTABLES[rows][risk];
    const shape = PLINKO_SHAPES[rows][risk];
    expect(table).toHaveLength(rows + 1);
    table.forEach((m, i) => {
      expect(m).toBeGreaterThan(0);
      expect(m).toBe(table[rows - i]);
      expect(Math.abs(m / shape[i] / (table[0] / shape[0]) - 1)).toBeLessThan(1e-9); // 10-dp grid
    });
    // Normalisation is a small correction to the designed shape.
    expect(Math.abs(table[0] / shape[0] - 1)).toBeLessThan(0.01);
  });

  it("16 rows / medium: edges ≈ 110×, centre ≈ 0.3× (spec example)", () => {
    const table = plinkoPaytable(16, "medium");
    expect(table[0]).toBeCloseTo(110, 0);
    expect(table[16]).toBeCloseTo(110, 0);
    expect(table[8]).toBeCloseTo(0.3, 3);
  });

  it("higher risk means bigger edges and a smaller centre", () => {
    for (const rows of PLINKO_ROWS) {
      const [low, medium, high] = PLINKO_RISKS.map((risk) => plinkoPaytable(rows, risk));
      expect(low[0]).toBeLessThan(medium[0]);
      expect(medium[0]).toBeLessThan(high[0]);
      expect(high[rows / 2]).toBeLessThan(low[rows / 2]);
    }
  });

  it("tables are frozen and arguments validated", () => {
    expect(Object.isFrozen(PLINKO_PAYTABLES[16].high)).toBe(true);
    expect(() => plinkoPaytable(10 as PlinkoRows, "low")).toThrow(RangeError);
    expect(() => plinkoPaytable(8, "extreme" as PlinkoRisk)).toThrow(RangeError);
  });
});

describe("plinko path", () => {
  it("goes right iff floor(float · 2) = 1, one float per row", () => {
    expect(plinkoPath(8, floatSourceFrom([0, 0.5, 0.5 - 2 ** -32, 0.99, 0.25, 0.75, 0.1, 0.6]))).toEqual([0, 1, 0, 1, 0, 1, 0, 1]);
    expect(plinkoBucket([1, 1, 0, 1])).toBe(3);
  });

  it("is a deterministic replay of the fair byte stream", () => {
    const input = { serverSeed: SEED, clientSeed: "plinko", nonce: 4 };
    const live = playPlinko({ rows: 16, risk: "high" }, fairFloatSource(input), 100);
    const replayed = plinkoPath(16, floatSourceFrom(fairFloats(input, 16)));
    expect(live.path).toEqual(replayed);
    expect(live.bucket).toBe(plinkoBucket(replayed));
    expect(live.multiplier).toBe(plinkoPaytable(16, "high")[live.bucket]);
    expect(live.payout).toBe(Math.floor(100 * live.multiplier));
  });

  it("pays floor(stake × m_i)", () => {
    const allLeft = playPlinko({ rows: 16, risk: "medium" }, floatSourceFrom(new Array(16).fill(0)), 1_000);
    expect(allLeft.bucket).toBe(0);
    expect(allLeft.payout).toBe(Math.floor(1_000 * plinkoPaytable(16, "medium")[0]));
    expect(allLeft.payout).toBeGreaterThanOrEqual(110_000);
  });

  it("lands in buckets with the binomial distribution (chi-square, 40k drops, 8 rows)", () => {
    const drops = 40_000;
    const counts = new Array<number>(9).fill(0);
    const source = fairFloatSource({ serverSeed: SEED, clientSeed: "plinko-dist", nonce: 0 });
    for (let i = 0; i < drops; i++) counts[plinkoBucket(plinkoPath(8, source))]++;
    const chi2 = counts.reduce((s, o, i) => {
      const e = (drops * binomial(8, i)) / 256;
      return s + (o - e) ** 2 / e;
    }, 0);
    expect(chi2).toBeLessThan(26.124); // df 8, α 0.001
  });

  it("Monte-Carlo RTP (50k drops, 12 rows / medium) within 4 SE of 0.97", () => {
    const drops = 50_000;
    const source = fairFloatSource({ serverSeed: SEED, clientSeed: "plinko-mc", nonce: 0 });
    const results = Array.from({ length: drops }, () => playPlinko({ rows: 12, risk: "medium" }, source, 1).multiplier);
    const mean = results.reduce((a, b) => a + b, 0) / drops;
    const variance = results.reduce((a, b) => a + (b - mean) ** 2, 0) / (drops - 1);
    expect(Math.abs(mean - 0.97)).toBeLessThan(4 * Math.sqrt(variance / drops));
  });
});
