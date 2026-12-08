import { describe, expect, it } from "vitest";
import { fairFloatSource, floatSourceFrom } from "@/lib/arena/fair";
import {
  LIMBO_MAX_TARGET,
  limboHundredthsFromFloat,
  limboResultFromFloat,
  limboWinChance,
  playLimbo,
} from "@/lib/arena/games/limbo";

const SEED = "000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f";
const TWO32 = BigInt(2) ** BigInt(32);
const fromK = (k: bigint) => Number(k) / 2 ** 32;
/** Number of j ∈ [1, 2^32] with U = j/2^32 ≤ 97/M, i.e. winning floats for target M hundredths. */
const winningCount = (M: number) => (BigInt(97) * TWO32) / BigInt(M);

describe("limbo result", () => {
  it("implements X = max(1, floor(100·0.97/U)/100) with U = 1 − float", () => {
    expect(limboResultFromFloat(0)).toBe(1); // U = 1 → 0.97 → 1.00
    expect(limboResultFromFloat(0.5)).toBe(1.94);
    expect(limboResultFromFloat(0.75)).toBe(3.88);
    expect(limboResultFromFloat(0.99)).toBeCloseTo(96.99, 10); // 97 / 0.01 = 9699.99… → 96.99
    expect(limboResultFromFloat(1 - 2 ** -32)).toBe(LIMBO_MAX_TARGET); // capped
    expect(() => limboResultFromFloat(1)).toThrow(RangeError);
  });

  it("returns 1.00 exactly when U > 97/101 (≈3.96%, of which U > 0.97 is 3%)", () => {
    const J = winningCount(101); // U ≤ 97/101 ⇔ j ≤ J ⇔ X ≥ 1.01
    const k = TWO32 - J; // smallest float index with X ≥ 1.01
    expect(limboHundredthsFromFloat(fromK(k))).toBe(101);
    expect(limboHundredthsFromFloat(fromK(k - BigInt(1)))).toBe(100);
    const pOne = 1 - Number(J) / 2 ** 32;
    expect(pOne).toBeCloseTo(1 - 0.97 / 1.01, 9);
    expect(pOne).toBeGreaterThan(0.0396);
  });
});

describe("limbo odds and payouts", () => {
  it("P(win) = 0.97 / target", () => {
    expect(limboWinChance(2)).toBe(0.485);
    expect(limboWinChance(1.01)).toBeCloseTo(0.97 / 1.01, 15);
    expect(limboWinChance(1_000_000)).toBeCloseTo(9.7e-7, 18);
  });

  it("validates targets", () => {
    for (const target of [1, 1.005, 0.5, 1_000_000.01, Number.NaN]) {
      expect(() => limboWinChance(target)).toThrow(RangeError);
    }
  });

  it("wins iff X ≥ target and pays floor(stake × target)", () => {
    // float 0.5 → X = 1.94
    expect(playLimbo({ target: 1.94 }, floatSourceFrom([0.5]), 333)).toMatchObject({ result: 1.94, win: true, payout: 646 });
    expect(playLimbo({ target: 1.95 }, floatSourceFrom([0.5]), 333)).toMatchObject({ win: false, multiplier: 0, payout: 0 });
    expect(playLimbo({ target: 2.37 }, floatSourceFrom([0.9]), 333).payout).toBe(789); // 333 · 2.37 = 789.21
  });
});

describe("limbo exact RTP of the discretised formula", () => {
  // Floats are k/2^32, so U = j/2^32 with j uniform on [1, 2^32]. For a target of M
  // hundredths: win ⇔ floor(97/U) ≥ M ⇔ j ≤ J = floor(97·2^32 / M), P = J / 2^32.
  const targets: number[] = [];
  for (let M = 101; M <= 20_000; M++) targets.push(M);
  for (let e = 4.4; e <= 8; e += 0.05) targets.push(Math.round(10 ** e));
  targets.push(100_000_000);

  it("0.97 − m·2⁻³² < RTP ≤ 0.97 for every sampled target", () => {
    for (const M of targets) {
      const J = winningCount(M);
      const rtp = Number(BigInt(M) * J) / (100 * 2 ** 32);
      expect(rtp).toBeLessThanOrEqual(0.97 + 1e-15);
      expect(rtp).toBeGreaterThan(0.97 - M / 100 / 2 ** 32 - 1e-15);
    }
  });

  it("the implementation flips from loss to win at exactly k = 2³² − J", () => {
    for (const M of targets.filter((_, i) => i % 23 === 0)) {
      const k = TWO32 - winningCount(M);
      expect(playLimbo({ target: M / 100 }, floatSourceFrom([fromK(k)]), 1).win).toBe(true);
      expect(playLimbo({ target: M / 100 }, floatSourceFrom([fromK(k - BigInt(1))]), 1).win).toBe(false);
    }
  });
});

describe("limbo Monte-Carlo (seeded, 200k rounds)", () => {
  it.each([[1.01], [2], [10], [100]])("RTP within 4 SE of 0.97 at target %f×", (target) => {
    const rounds = 200_000;
    const source = fairFloatSource({ serverSeed: SEED, clientSeed: `mc-limbo-${target}`, nonce: 0 });
    let total = 0;
    for (let i = 0; i < rounds; i++) total += playLimbo({ target }, source, 1).multiplier;
    const p = 0.97 / target;
    const se = (target * Math.sqrt(p * (1 - p))) / Math.sqrt(rounds);
    expect(Math.abs(total / rounds - 0.97)).toBeLessThan(4 * se);
  });
});
