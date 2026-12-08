import { describe, expect, it } from "vitest";
import { fairFloats, fairFloatSource, fisherYates, floatSourceFrom } from "@/lib/arena/fair";
import { binomialBig, expectedValue } from "@/lib/arena/math";
import {
  KENO_PAYTABLES,
  KENO_SHAPES,
  kenoDraw,
  kenoHitProbabilities,
  kenoPaytable,
  playKeno,
} from "@/lib/arena/games/keno";

const SEED = "000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f";
const PICK_COUNTS = Array.from({ length: 10 }, (_, i) => i + 1);

describe("keno hit probabilities", () => {
  it.each(PICK_COUNTS)("k = %i: hypergeometric C(10,j)·C(30,k−j)/C(40,k), summing to 1", (k) => {
    const p = kenoHitProbabilities(k);
    expect(p).toHaveLength(k + 1);
    let total = BigInt(0);
    p.forEach((pj, j) => {
      const ways = binomialBig(10, j) * binomialBig(30, k - j);
      total += ways;
      expect(pj).toBeCloseTo(Number(ways) / Number(binomialBig(40, k)), 15);
    });
    expect(total).toBe(binomialBig(40, k)); // Vandermonde: the cases are exhaustive
    expect(p.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 14);
  });

  it("matches hand-computed values", () => {
    expect(kenoHitProbabilities(1)).toEqual([0.75, 0.25]);
    expect(kenoHitProbabilities(2)[2]).toBeCloseTo(45 / 780, 15);
    expect(kenoHitProbabilities(10)[10]).toBeCloseTo(1 / 847_660_528, 20);
    expect(() => kenoHitProbabilities(0)).toThrow(RangeError);
    expect(() => kenoHitProbabilities(11)).toThrow(RangeError);
  });
});

describe("keno paytables (build-time normalisation assertion)", () => {
  it.each(PICK_COUNTS)("k = %i: Σ P(j)·m_j = 0.97 to 1e-9", (k) => {
    const p = kenoHitProbabilities(k);
    const table = kenoPaytable(k);
    expect(Math.abs(expectedValue(p, table) - 0.97)).toBeLessThan(1e-9);
    expect(Math.abs(table.reduce((s, m, j) => s + p[j] * m, 0) - 0.97)).toBeLessThan(1e-9);
  });

  it.each(PICK_COUNTS)("k = %i: one entry per hit count, monotone, shape preserved", (k) => {
    const table = KENO_PAYTABLES[k];
    const shape = KENO_SHAPES[k];
    expect(table).toHaveLength(k + 1);
    expect(table[0]).toBe(0);
    for (let j = 1; j <= k; j++) expect(table[j]).toBeGreaterThanOrEqual(table[j - 1]);
    const scale = table[k] / shape[k];
    table.forEach((m, j) => expect(m).toBeCloseTo(shape[j] * scale, 9)); // 10-dp grid
    expect(Math.abs(scale - 1)).toBeLessThan(0.01);
  });

  it("k = 1 pays 0.97 / 0.25 = 3.88× for the hit", () => {
    expect(kenoPaytable(1)[1]).toBeCloseTo(3.88, 12);
  });
});

describe("keno draw", () => {
  it("is the first 10 entries of a Fisher–Yates shuffle of 1…40", () => {
    const floats = fairFloats({ serverSeed: SEED, clientSeed: "keno", nonce: 0 }, 39);
    const drawn = kenoDraw(floatSourceFrom(floats));
    expect(drawn).toEqual(fisherYates(40, floatSourceFrom(floats)).slice(0, 10).map((i) => i + 1));
    expect(new Set(drawn).size).toBe(10);
    expect(drawn.every((n) => n >= 1 && n <= 40)).toBe(true);
  });

  it("draws every number with probability 1/4 and hit counts are hypergeometric (10k draws)", () => {
    const draws = 10_000;
    const perNumber = new Array<number>(41).fill(0);
    const hitBins = [0, 0, 0, 0, 0]; // k = 5 picks {1…5}: bins 0, 1, 2, 3, ≥4
    for (let nonce = 0; nonce < draws; nonce++) {
      const drawn = kenoDraw(fairFloatSource({ serverSeed: SEED, clientSeed: "keno-u", nonce }));
      drawn.forEach((n) => perNumber[n]++);
      hitBins[Math.min(4, drawn.filter((n) => n <= 5).length)]++;
    }
    const e = draws / 4;
    const chiNumbers = perNumber.slice(1).reduce((s, o) => s + (o - e) ** 2 / e, 0);
    expect(chiNumbers).toBeLessThan(72.055); // df 39, α 0.001
    const p = kenoHitProbabilities(5);
    const expected = [p[0], p[1], p[2], p[3], p[4] + p[5]].map((x) => x * draws);
    const chiHits = hitBins.reduce((s, o, i) => s + (o - expected[i]) ** 2 / expected[i], 0);
    expect(chiHits).toBeLessThan(18.467); // df 4, α 0.001
  });
});

describe("keno play", () => {
  it("counts hits and pays floor(stake × m_j)", () => {
    const floats = fairFloats({ serverSeed: SEED, clientSeed: "keno-play", nonce: 1 }, 39);
    const drawn = kenoDraw(floatSourceFrom(floats));
    const picks = [drawn[0], drawn[5], ...[1, 2, 3, 4, 5, 6, 7, 8].filter((n) => !drawn.includes(n)).slice(0, 2)];
    const result = playKeno({ picks }, floatSourceFrom(floats), 1_000);
    expect(result.drawn).toEqual(drawn);
    expect(result.hits).toEqual([drawn[0], drawn[5]].sort((a, b) => a - b));
    expect(result.hitCount).toBe(2);
    expect(result.multiplier).toBe(kenoPaytable(4)[2]);
    expect(result.payout).toBe(Math.floor(1_000 * kenoPaytable(4)[2]));
  });

  it("validates picks", () => {
    const source = () => fairFloatSource({ serverSeed: SEED, clientSeed: "v", nonce: 0 });
    expect(() => playKeno({ picks: [] }, source(), 10)).toThrow(RangeError);
    expect(() => playKeno({ picks: Array.from({ length: 11 }, (_, i) => i + 1) }, source(), 10)).toThrow(RangeError);
    expect(() => playKeno({ picks: [1, 1] }, source(), 10)).toThrow(RangeError);
    expect(() => playKeno({ picks: [0] }, source(), 10)).toThrow(RangeError);
    expect(() => playKeno({ picks: [41] }, source(), 10)).toThrow(RangeError);
    expect(() => playKeno({ picks: [2.5] }, source(), 10)).toThrow(RangeError);
  });

  it.each([[4], [10]])("Monte-Carlo RTP with %i picks (20k draws) within 4 SE of 0.97", (k) => {
    const draws = 20_000;
    const picks = Array.from({ length: k }, (_, i) => 3 * i + 2);
    const results: number[] = [];
    for (let nonce = 0; nonce < draws; nonce++) {
      results.push(playKeno({ picks }, fairFloatSource({ serverSeed: SEED, clientSeed: `keno-mc-${k}`, nonce }), 1).multiplier);
    }
    const mean = results.reduce((a, b) => a + b, 0) / draws;
    const variance = results.reduce((a, b) => a + (b - mean) ** 2, 0) / (draws - 1);
    expect(Math.abs(mean - 0.97)).toBeLessThan(4 * Math.sqrt(variance / draws));
  });
});
