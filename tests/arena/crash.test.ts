import { describe, expect, it } from "vitest";
import { fairFloats, fairFloatSource, floatSourceFrom } from "@/lib/arena/fair";
import {
  crashElapsedFor,
  crashMultiplierAt,
  crashPoint,
  crashPointFromFloat,
  crashWinChance,
  playCrash,
  settleCrash,
} from "@/lib/arena/games/crash";
import { limboResultFromFloat } from "@/lib/arena/games/limbo";

const SEED = "000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f";
const TWO32 = BigInt(2) ** BigInt(32);

describe("crash point", () => {
  it("has the identical distribution to limbo", () => {
    for (const f of fairFloats({ serverSeed: SEED, clientSeed: "crash", nonce: 3 }, 500)) {
      expect(crashPointFromFloat(f)).toBe(limboResultFromFloat(f));
    }
    expect(crashPoint(floatSourceFrom([0.5]))).toBe(1.94);
    expect(crashPoint(floatSourceFrom([0]))).toBe(1);
  });

  it("P(C ≥ c) = 0.97 / c", () => {
    expect(crashWinChance(2)).toBe(0.485);
    expect(() => crashWinChance(1)).toThrow(RangeError);
  });

  it("exact discrete win probability at a cash-out is floor(97·2³²/M)/2³² ≤ 0.97/c", () => {
    for (const M of [101, 150, 200, 1_000, 12_345, 1_000_000, 100_000_000]) {
      const J = (BigInt(97) * TWO32) / BigInt(M);
      const k = TWO32 - J;
      expect(crashPointFromFloat(Number(k) / 2 ** 32) * 100).toBeGreaterThanOrEqual(M);
      expect(crashPointFromFloat(Number(k - BigInt(1)) / 2 ** 32) * 100).toBeLessThan(M);
      const rtp = Number(BigInt(M) * J) / (100 * 2 ** 32);
      expect(rtp).toBeLessThanOrEqual(0.97 + 1e-15);
      expect(rtp).toBeGreaterThan(0.97 - M / 100 / 2 ** 32 - 1e-15);
    }
  });
});

describe("crash settlement", () => {
  it("wins stake × c iff C ≥ c", () => {
    expect(settleCrash(2.5, 2.5, 100)).toMatchObject({ win: true, multiplier: 2.5, payout: 250 });
    expect(settleCrash(2.5, 2.51, 100)).toMatchObject({ win: false, multiplier: 0, payout: 0 });
    expect(settleCrash(2.5, null, 100)).toMatchObject({ win: false, cashOut: null, payout: 0 });
    expect(settleCrash(1, 1.01, 100).win).toBe(false); // instant crash beats every cash-out
    expect(settleCrash(3.33, 1.07, 7).payout).toBe(7); // floor(7.49)
  });

  it("rejects invalid inputs", () => {
    expect(() => settleCrash(2, 1, 100)).toThrow(RangeError);
    expect(() => settleCrash(0.99, 1.5, 100)).toThrow(RangeError);
    expect(() => settleCrash(2, 1.5, -1)).toThrow(RangeError);
  });

  it("playCrash auto cash-out matches settleCrash on the drawn point", () => {
    const floats = fairFloats({ serverSeed: SEED, clientSeed: "auto", nonce: 0 }, 50);
    for (const f of floats) {
      expect(playCrash({ autoCashOut: 1.8 }, floatSourceFrom([f]), 50)).toEqual(settleCrash(crashPointFromFloat(f), 1.8, 50));
    }
  });
});

describe("crash curve", () => {
  it("starts at 1.00 and never decreases", () => {
    expect(crashMultiplierAt(0)).toBe(1);
    let previous = 1;
    for (let t = 0; t <= 120_000; t += 37) {
      const m = crashMultiplierAt(t);
      expect(m).toBeGreaterThanOrEqual(previous);
      previous = m;
    }
    expect(() => crashMultiplierAt(-1)).toThrow(RangeError);
  });

  it("crashElapsedFor returns the first millisecond showing the multiplier", () => {
    for (const m of [1, 1.01, 1.5, 2, 10, 100, 1_000]) {
      const t = crashElapsedFor(m);
      expect(crashMultiplierAt(t)).toBeGreaterThanOrEqual(m);
      if (t > 0) expect(crashMultiplierAt(t - 1)).toBeLessThan(m);
    }
    expect(crashElapsedFor(2)).toBe(Math.ceil(Math.log(2) / 0.00006));
  });
});

describe("crash Monte-Carlo (seeded, 200k rounds)", () => {
  it.each([[1.5], [2], [20]])("RTP within 4 SE of 0.97 at auto cash-out %f×", (c) => {
    const rounds = 200_000;
    const source = fairFloatSource({ serverSeed: SEED, clientSeed: `mc-crash-${c}`, nonce: 0 });
    let total = 0;
    for (let i = 0; i < rounds; i++) total += playCrash({ autoCashOut: c }, source, 1).multiplier;
    const p = 0.97 / c;
    const se = (c * Math.sqrt(p * (1 - p))) / Math.sqrt(rounds);
    expect(Math.abs(total / rounds - 0.97)).toBeLessThan(4 * se);
  });
});
