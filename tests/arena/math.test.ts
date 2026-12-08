import { describe, expect, it } from "vitest";
import {
  binomial,
  binomialBig,
  floorMulDiv,
  normalisePaytable,
  payoutFor,
  payoutForRatio,
  ratioToNumber,
  roundMultiplier,
  toHundredths,
} from "@/lib/arena/math";

describe("binomials", () => {
  it("matches Pascal's triangle", () => {
    for (let n = 1; n <= 60; n++) {
      for (let k = 1; k < n; k++) {
        expect(binomialBig(n, k)).toBe(binomialBig(n - 1, k - 1) + binomialBig(n - 1, k));
      }
    }
  });

  it("handles known values and edges", () => {
    expect(binomial(25, 3)).toBe(2_300);
    expect(binomial(40, 10)).toBe(847_660_528);
    expect(binomial(52, 5)).toBe(2_598_960);
    expect(binomial(5, 0)).toBe(1);
    expect(binomial(5, 6)).toBe(0);
    expect(binomial(5, -1)).toBe(0);
    expect(binomialBig(312, 156) > BigInt(Number.MAX_SAFE_INTEGER)).toBe(true);
    expect(() => binomial(312, 156)).toThrow(RangeError);
    expect(() => binomial(-1, 0)).toThrow(RangeError);
  });
});

describe("exact payouts", () => {
  it("floors stake × num / den without float error", () => {
    expect(floorMulDiv(100, 194, 100)).toBe(194);
    expect(floorMulDiv(3, 1, 3)).toBe(1);
    expect(floorMulDiv(100_000, 9700, 3)).toBe(323_333_333);
    // 0.1 + 0.2 style traps: 29 × 1.15 = 33.35 → 33, while float gives 33.349999…
    expect(floorMulDiv(29, 115, 100)).toBe(33);
    expect(floorMulDiv(10, BigInt(10) ** BigInt(30), BigInt(10) ** BigInt(30))).toBe(10);
    expect(payoutForRatio(7, { num: BigInt(97), den: BigInt(33) })).toBe(20);
  });

  it("validates inputs", () => {
    expect(() => floorMulDiv(1.5, 1, 1)).toThrow(RangeError);
    expect(() => floorMulDiv(-1, 1, 1)).toThrow(RangeError);
    expect(() => floorMulDiv(1, 1, 0)).toThrow(RangeError);
    expect(() => floorMulDiv(1, 0.5, 1)).toThrow(RangeError);
    expect(() => payoutFor(10, -0.1)).toThrow(RangeError);
    expect(() => payoutFor(10, Infinity)).toThrow(RangeError);
  });

  it("payoutFor floors exactly on the 10-decimal multiplier grid", () => {
    expect(payoutFor(100, 0.3)).toBe(30);
    expect(payoutFor(10, 1.999)).toBe(19);
    expect(payoutFor(0, 110)).toBe(0);
    // Plain floats get these wrong: 100 × 9.7 = 969.999…, 100 × 0.29 = 28.999…
    expect(Math.floor(100 * 9.7)).toBe(969);
    expect(payoutFor(100, 9.7)).toBe(970);
    expect(payoutFor(100, 0.29)).toBe(29);
    expect(payoutFor(100_000, 48.5)).toBe(4_850_000);
    expect(payoutFor(7, 1 / 3)).toBe(2);
    expect(() => payoutFor(1, 1e6)).toThrow(RangeError);
  });

  it("normalisePaytable scales to the target RTP on the 10-decimal grid", () => {
    const p = [0.5, 0.25, 0.25];
    const table = normalisePaytable(p, [0, 2, 6]);
    expect(table).toEqual([0, 0.97, 2.91]);
    expect(normalisePaytable([0.1, 0.9], [9.7, 0])).toEqual([9.7, 0]);
    expect(roundMultiplier(1.23456789012345)).toBe(1.2345678901);
    expect(() => normalisePaytable(p, [0, 0, 0])).toThrow(RangeError);
    expect(() => normalisePaytable(p, [1, -1, 1])).toThrow(RangeError);
    expect(() => normalisePaytable(p, [1, 1])).toThrow(RangeError);
  });
});

describe("conversions", () => {
  it("ratioToNumber is accurate for huge ratios", () => {
    expect(ratioToNumber({ num: BigInt(97), den: BigInt(100) })).toBe(0.97);
    const big = BigInt(51) ** BigInt(40);
    expect(ratioToNumber({ num: big * BigInt(3), den: big })).toBe(3);
    expect(ratioToNumber({ num: BigInt(1), den: BigInt(3) })).toBeCloseTo(1 / 3, 15);
  });

  it("toHundredths accepts two decimals only", () => {
    expect(toHundredths(2.37, "x")).toBe(237);
    expect(toHundredths(0.29, "x")).toBe(29);
    expect(toHundredths(1_000_000, "x")).toBe(100_000_000);
    expect(() => toHundredths(1.005, "x")).toThrow(RangeError);
    expect(() => toHundredths(Number.NaN, "x")).toThrow(RangeError);
  });
});
