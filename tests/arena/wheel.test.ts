import { describe, expect, it } from "vitest";
import { fairFloatSource, floatSourceFrom } from "@/lib/arena/fair";
import { expectedValue } from "@/lib/arena/math";
import {
  WHEEL_LAYOUTS,
  WHEEL_RISKS,
  WHEEL_SEGMENT_COUNTS,
  WHEEL_SHAPES,
  playWheel,
  spreadSegments,
  wheelLayout,
  type WheelRisk,
  type WheelSegments,
} from "@/lib/arena/games/wheel";

const SEED = "000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f";
const CONFIGS = WHEEL_SEGMENT_COUNTS.flatMap((n) => WHEEL_RISKS.map((risk) => [n, risk] as [WheelSegments, WheelRisk]));
const TWO32 = BigInt(2) ** BigInt(32);
const ceilDiv = (a: bigint, b: bigint) => (a + b - BigInt(1)) / b;

/** Pinned layouts: segment index → multiplier is part of the public verification algorithm. */
const PINNED: Record<WheelSegments, Record<WheelRisk, string>> = {
  10: {
    low: "1.2,1.1,0,1.2,1.5,1.2,1.2,1.1,0,1.2",
    medium: "0,1.5,0,3,2,0,1.7,0,1.5,0",
    high: "0,0,0,0,9.7,0,0,0,0,0",
  },
  20: {
    low: "1.2,1.2,0,1.2,1.2,1.5,1.2,1.2,0,1.2,1.2,1.1,1.2,1.2,0,1.2,1.2,1.2,0,1.2",
    medium: "0,1.5,0,3,2,0,1.7,0,1.5,0,0,1.5,0,3,2,0,1.7,0,1.5,0",
    high: "0,0,0,0,0,0,0,0,0,19.4,0,0,0,0,0,0,0,0,0,0",
  },
  50: {
    low: "1.2,0,1.2,1.2,1.2,1.5,1.2,0,1.2,1.2,1.2,0,1.2,1.2,1.2,0,1.2,1.2,2,1.2,1.2,0,1.2,1.2,1.5,1.2,0,1.2,1.2,1.2,0,1.2,1.2,1.2,0,1.2,1.2,1.2,0,1.2,1.2,1.5,1.2,1.2,0,1.2,1.2,1.2,0,1.2",
    medium: "0,1.5,0,2,3,0,1.5,0,0,1.5,2,0,0,1.5,3,0,0,1.5,2,0,0,1.5,0,3,2,0,1.5,0,1.5,0,0,2,1.5,0,3,0,1.5,0,0,2,1.5,0,0,1.5,3,0,2,0,1.5,0",
    high: `${"0,".repeat(24)}48.5${",0".repeat(25)}`,
  },
};

describe("wheel layouts (build-time normalisation assertion)", () => {
  it.each(CONFIGS)("%i segments / %s: Σ P·m = 0.97 to 1e-9", (n, risk) => {
    const layout = wheelLayout(n, risk);
    expect(layout).toHaveLength(n);
    expect(Math.abs(expectedValue(new Array(n).fill(1 / n), layout) - 0.97)).toBeLessThan(1e-9);
    expect(Math.abs(layout.reduce((a, b) => a + b, 0) / n - 0.97)).toBeLessThan(1e-9);
  });

  it.each(CONFIGS)("%i segments / %s: matches the pinned layout, unchanged by normalisation", (n, risk) => {
    expect(WHEEL_LAYOUTS[n][risk].join(",")).toBe(PINNED[n][risk]);
    expect(WHEEL_LAYOUTS[n][risk]).toEqual(WHEEL_SHAPES[n][risk]);
  });

  it("risk raises the top multiplier and the share of 0× segments", () => {
    for (const n of WHEEL_SEGMENT_COUNTS) {
      const [low, medium, high] = WHEEL_RISKS.map((r) => wheelLayout(n, r));
      const zeros = (l: readonly number[]) => l.filter((m) => m === 0).length;
      expect(Math.max(...low)).toBeLessThan(Math.max(...medium));
      expect(Math.max(...medium)).toBeLessThan(Math.max(...high));
      expect(zeros(low)).toBeLessThan(zeros(medium));
      expect(zeros(medium)).toBeLessThan(zeros(high));
      expect(Math.max(...high)).toBeCloseTo(0.97 * n, 12); // one segment pays 0.97·n
    }
  });

  it("validates arguments and freezes tables", () => {
    expect(Object.isFrozen(WHEEL_LAYOUTS[50].medium)).toBe(true);
    expect(() => wheelLayout(30 as WheelSegments, "low")).toThrow(RangeError);
    expect(() => wheelLayout(10, "wild" as WheelRisk)).toThrow(RangeError);
    expect(() => spreadSegments([[1, 3]], 4)).toThrow(RangeError);
  });
});

describe("wheel spin", () => {
  it("segment = floor(float · n) and pays exactly floor(stake × m)", () => {
    expect(playWheel({ segments: 10, risk: "high" }, floatSourceFrom([0.45]), 100)).toEqual({
      segments: 10,
      risk: "high",
      segment: 4,
      multiplier: 9.7,
      payout: 970, // plain float maths would give floor(969.999…) = 969
    });
    expect(playWheel({ segments: 50, risk: "low" }, floatSourceFrom([0]), 333)).toMatchObject({ segment: 0, payout: 399 });
    expect(playWheel({ segments: 20, risk: "medium" }, floatSourceFrom([1 - 2 ** -32]), 10).segment).toBe(19);
  });

  it.each(CONFIGS)("%i / %s: exact discrete RTP over all 2³² floats is within 1e-7 of 0.97", (n, risk) => {
    // Segment s receives the floats k/2^32 with s ≤ k·n/2^32 < s+1.
    const layout = wheelLayout(n, risk);
    let rtp = 0;
    for (let s = 0; s < n; s++) {
      const count = ceilDiv(BigInt(s + 1) * TWO32, BigInt(n)) - ceilDiv(BigInt(s) * TWO32, BigInt(n));
      rtp += (Number(count) / 2 ** 32) * layout[s];
    }
    expect(Math.abs(rtp - 0.97)).toBeLessThan(1e-7);
  });

  it("lands uniformly on 50 segments (chi-square, 100k spins)", () => {
    const spins = 100_000;
    const counts = new Array<number>(50).fill(0);
    const source = fairFloatSource({ serverSeed: SEED, clientSeed: "wheel-u", nonce: 0 });
    for (let i = 0; i < spins; i++) counts[playWheel({ segments: 50, risk: "medium" }, source, 1).segment]++;
    const e = spins / 50;
    expect(counts.reduce((s, o) => s + (o - e) ** 2 / e, 0)).toBeLessThan(85.351); // df 49, α 0.001
  });

  it.each([[20, "medium"], [50, "low"]] as Array<[WheelSegments, WheelRisk]>)(
    "Monte-Carlo RTP %i / %s (200k spins) within 4 SE of 0.97",
    (segments, risk) => {
      const spins = 200_000;
      const source = fairFloatSource({ serverSeed: SEED, clientSeed: `wheel-mc-${segments}-${risk}`, nonce: 0 });
      const layout = wheelLayout(segments, risk);
      let total = 0;
      for (let i = 0; i < spins; i++) total += playWheel({ segments, risk }, source, 1).multiplier;
      const variance = layout.reduce((s, m) => s + (m - 0.97) ** 2, 0) / segments;
      expect(Math.abs(total / spins - 0.97)).toBeLessThan(4 * Math.sqrt(variance / spins));
    },
  );
});
