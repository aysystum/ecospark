import { describe, expect, it } from "vitest";
import { fairFloatSource, floatSourceFrom } from "@/lib/arena/fair";
import {
  diceMultiplier,
  diceRollFromFloat,
  diceWinChance,
  diceWins,
  playDice,
  type DiceBet,
} from "@/lib/arena/games/dice";

const SEED = "000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f";
const TWO32 = BigInt(2) ** BigInt(32);
const ceilDiv = (a: bigint, b: bigint) => (a + b - BigInt(1)) / b;
const fromK = (k: bigint) => Number(k) / 2 ** 32;

describe("dice roll", () => {
  it("maps floats to hundredths in [0.00, 99.99]", () => {
    expect(diceRollFromFloat(0)).toBe(0);
    expect(diceRollFromFloat(0.5)).toBe(50);
    expect(diceRollFromFloat(0.123456)).toBe(12.34);
    expect(diceRollFromFloat(1 - 2 ** -32)).toBe(99.99);
  });

  it("reproduces a known fair roll", () => {
    // First float of the fair-test vector: 570354013 / 2^32 → 13.27.
    const result = playDice({ target: 50, direction: "under" }, fairFloatSource({ serverSeed: SEED, clientSeed: "ecospark-client", nonce: 0 }), 100);
    expect(result.roll).toBe(13.27);
    expect(result.win).toBe(true);
    expect(result.payout).toBe(194);
  });
});

describe("dice odds", () => {
  it("matches the spec example t = 50", () => {
    expect(diceWinChance({ target: 50, direction: "under" })).toBe(0.5);
    expect(diceMultiplier({ target: 50, direction: "under" })).toBe(1.94);
    expect(diceWinChance({ target: 50, direction: "over" })).toBeCloseTo(0.4999, 12);
    expect(diceMultiplier({ target: 50, direction: "over" })).toBeCloseTo(0.97 / 0.4999, 12);
  });

  it("caps at 97× and enforces 1.00 ≤ t ≤ 98.00 on a 0.01 grid", () => {
    expect(diceMultiplier({ target: 1, direction: "under" })).toBe(97);
    expect(diceMultiplier({ target: 98, direction: "over" })).toBeCloseTo(0.97 / 0.0199, 12);
    for (const target of [0.99, 98.01, 50.005, Number.NaN, Infinity]) {
      expect(() => diceMultiplier({ target, direction: "under" })).toThrow(RangeError);
    }
    expect(() => diceMultiplier({ target: 50, direction: "sideways" as DiceBet["direction"] })).toThrow(RangeError);
  });

  it("p · m = 0.97 for every legal target and direction", () => {
    for (let t = 100; t <= 9800; t++) {
      for (const direction of ["under", "over"] as const) {
        const bet = { target: t / 100, direction };
        expect(diceWinChance(bet) * diceMultiplier(bet)).toBeCloseTo(0.97, 12);
      }
    }
  });

  it("uses strict inequalities", () => {
    expect(diceWins(49.99, { target: 50, direction: "under" })).toBe(true);
    expect(diceWins(50, { target: 50, direction: "under" })).toBe(false);
    expect(diceWins(50.01, { target: 50, direction: "over" })).toBe(true);
    expect(diceWins(50, { target: 50, direction: "over" })).toBe(false);
    expect(() => diceWins(100, { target: 50, direction: "over" })).toThrow(RangeError);
    expect(() => diceWins(-0.01, { target: 50, direction: "under" })).toThrow(RangeError);
  });
});

describe("dice payouts", () => {
  it("floors stake × multiplier exactly", () => {
    const at = (bet: DiceBet, float: number, stake: number) => playDice(bet, floatSourceFrom([float]), stake);
    expect(at({ target: 50, direction: "under" }, 0.1, 100).payout).toBe(194);
    expect(at({ target: 33, direction: "under" }, 0.1, 7).payout).toBe(20); // 7 · 9700/3300 = 20.57
    expect(at({ target: 97, direction: "over" }, 0.99, 1000).payout).toBe(32_441); // 1000 · 9700/299
    expect(at({ target: 1, direction: "under" }, 0, 10).payout).toBe(970);
    const loss = at({ target: 50, direction: "under" }, 0.9, 100);
    expect(loss).toMatchObject({ win: false, multiplier: 0, payout: 0 });
    expect(() => at({ target: 50, direction: "under" }, 0.1, 1.5)).toThrow(RangeError);
  });
});

describe("dice exact RTP of the discretised roll", () => {
  // A float is k / 2^32, k uniform on [0, 2^32). Count the k that win, per target,
  // check the implementation flips at exactly that k, and bound the exact RTP.
  it("every target: boundary matches and |RTP − 0.97| < m · 2⁻³²", () => {
    let worst = 0;
    for (let t = 100; t <= 9800; t++) {
      const T = BigInt(t);
      // under: win ⇔ floor(k·10000/2^32) < t ⇔ k < ceil(t·2^32 / 10000)
      const underEdge = ceilDiv(T * TWO32, BigInt(10_000));
      // over: win ⇔ floor(k·10000/2^32) ≥ t + 1 ⇔ k ≥ ceil((t+1)·2^32 / 10000)
      const overEdge = ceilDiv((T + BigInt(1)) * TWO32, BigInt(10_000));
      const cases: Array<[DiceBet, bigint, bigint, bigint]> = [
        [{ target: t / 100, direction: "under" }, underEdge, underEdge - BigInt(1), underEdge],
        [{ target: t / 100, direction: "over" }, TWO32 - overEdge, overEdge, overEdge - BigInt(1)],
      ];
      for (const [bet, winning, winK, loseK] of cases) {
        const m = diceMultiplier(bet);
        const rtp = (m * Number(winning)) / 2 ** 32;
        const deviation = Math.abs(rtp - 0.97);
        expect(deviation).toBeLessThan(m * 2 ** -32 + 1e-15);
        worst = Math.max(worst, deviation);
        if (t % 37 === 0 || t === 100 || t === 9800) {
          expect(playDice(bet, floatSourceFrom([fromK(winK)]), 1).win).toBe(true);
          expect(playDice(bet, floatSourceFrom([fromK(loseK)]), 1).win).toBe(false);
        }
      }
    }
    expect(worst).toBeLessThan(2.3e-8);
  });
});

describe("dice Monte-Carlo (seeded, 200k rounds)", () => {
  it.each([
    [{ target: 50, direction: "under" } as DiceBet],
    [{ target: 75, direction: "over" } as DiceBet],
    [{ target: 5, direction: "under" } as DiceBet],
  ])("RTP within 4 SE of 0.97 for %o", (bet) => {
    const rounds = 200_000;
    const source = fairFloatSource({ serverSeed: SEED, clientSeed: `mc-dice-${bet.target}`, nonce: 0 });
    let total = 0;
    for (let i = 0; i < rounds; i++) total += playDice(bet, source, 1).multiplier;
    const p = diceWinChance(bet);
    const m = diceMultiplier(bet);
    const se = (m * Math.sqrt(p * (1 - p))) / Math.sqrt(rounds);
    expect(Math.abs(total / rounds - 0.97)).toBeLessThan(4 * se);
  });
});
