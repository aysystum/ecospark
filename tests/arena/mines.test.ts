import { describe, expect, it } from "vitest";
import { fairFloats, fairFloatSource, fisherYates, floatSourceFrom } from "@/lib/arena/fair";
import {
  cashOutMines,
  minesLayout,
  minesMultiplier,
  minesMultiplierRatio,
  minesNextMultiplier,
  minesSurvivalChance,
  minesTable,
  revealMinesTile,
  startMines,
  type MinesState,
} from "@/lib/arena/games/mines";

const SEED = "000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f";
const big = (n: number) => BigInt(n);

describe("mines multipliers (spec §20.2, M = 3)", () => {
  it("reproduces the spec table rows that agree with the spec formula", () => {
    expect(minesSurvivalChance(3, 1)).toBeCloseTo(0.88, 12);
    expect(minesSurvivalChance(3, 2)).toBeCloseTo(0.77, 12);
    expect(minesMultiplier(3, 1).toFixed(4)).toBe("1.1023");
    expect(minesMultiplier(3, 2).toFixed(4)).toBe("1.2597");
  });

  it("follows m_k = 0.97·C(25,k)/C(25−M,k) where the spec table is arithmetically wrong", () => {
    // Spec prints P = 0.6704 / 0.4962 / 0.1478 and m = 1.4469 / 1.9549 / 6.5629 for k = 3 / 5 / 10.
    // The spec's own formula gives P = 1540/2300, 26334/53130, 646646/3268760:
    expect(minesSurvivalChance(3, 3).toFixed(4)).toBe("0.6696");
    expect(minesSurvivalChance(3, 5).toFixed(4)).toBe("0.4957");
    expect(minesSurvivalChance(3, 10).toFixed(4)).toBe("0.1978");
    expect(minesMultiplier(3, 3).toFixed(4)).toBe("1.4487");
    expect(minesMultiplier(3, 5).toFixed(4)).toBe("1.9570");
    expect(minesMultiplier(3, 10).toFixed(4)).toBe("4.9033");
    // Paying the printed 6.5629× at k = 10 would return ≈ 129.8% — a player edge, not 97%.
    expect(6.5629 * minesSurvivalChance(3, 10)).toBeGreaterThan(1.29);
  });

  it("RTP is exactly 97% at every cash-out point for every mine count", () => {
    for (let M = 1; M <= 24; M++) {
      let survNum = big(1);
      let survDen = big(1);
      for (let k = 1; k <= 25 - M; k++) {
        // Reveal-by-reveal survival: Π (25 − M − i) / (25 − i), independent of the C(·,·) form.
        survNum *= big(25 - M - (k - 1));
        survDen *= big(25 - (k - 1));
        const m = minesMultiplierRatio(M, k);
        // m · P = 97/100 exactly ⇔ 100 · m.num · survNum = 97 · m.den · survDen
        expect(big(100) * m.num * survNum).toBe(big(97) * m.den * survDen);
      }
    }
  });

  it("tables cover k = 1…25−M and validate arguments", () => {
    expect(minesTable(3)).toHaveLength(22);
    expect(minesTable(24)).toEqual([{ safeReveals: 1, survivalChance: 0.04, multiplier: 24.25 }]);
    expect(minesMultiplier(1, 24)).toBeCloseTo(24.25, 12);
    expect(() => minesMultiplier(0, 1)).toThrow(RangeError);
    expect(() => minesMultiplier(25, 1)).toThrow(RangeError);
    expect(() => minesMultiplier(3, 23)).toThrow(RangeError);
  });
});

describe("mines layout", () => {
  it("is the first M entries of a Fisher–Yates shuffle of 0…24", () => {
    const floats = fairFloats({ serverSeed: SEED, clientSeed: "mines", nonce: 1 }, 24);
    const expected = fisherYates(25, floatSourceFrom(floats)).slice(0, 5).sort((a, b) => a - b);
    expect(minesLayout(5, floatSourceFrom(floats))).toEqual(expected);
    const layout = minesLayout(24, fairFloatSource({ serverSeed: SEED, clientSeed: "mines", nonce: 2 }));
    expect(new Set(layout).size).toBe(24);
    expect(layout.every((t) => t >= 0 && t < 25)).toBe(true);
  });

  it("places mines uniformly across tiles (chi-square, 20k layouts, M = 3)", () => {
    const trials = 20_000;
    const counts = new Array<number>(25).fill(0);
    for (let nonce = 0; nonce < trials; nonce++) {
      for (const tile of minesLayout(3, fairFloatSource({ serverSeed: SEED, clientSeed: "uniform", nonce }))) counts[tile]++;
    }
    const expected = (trials * 3) / 25;
    const chi2 = counts.reduce((s, o) => s + (o - expected) ** 2 / expected, 0);
    expect(chi2).toBeLessThan(51.179); // df = 24, α = 0.001
  });
});

describe("mines round", () => {
  // Deterministic layout for state tests: shuffle floats chosen so mines are known.
  const round = (mineCount: number, stake = 100): MinesState =>
    startMines(mineCount, stake, fairFloatSource({ serverSeed: SEED, clientSeed: "round", nonce: mineCount }));
  const safeTiles = (s: MinesState) => Array.from({ length: 25 }, (_, i) => i).filter((t) => !s.mines.includes(t));

  it("pays floor(stake × m_k) on cash-out", () => {
    let state = round(3, 137);
    for (const tile of safeTiles(state).slice(0, 5)) state = revealMinesTile(state, tile);
    expect(minesNextMultiplier(state)).toBeCloseTo(minesMultiplier(3, 6), 12);
    const done = cashOutMines(state);
    expect(done.status).toBe("cashed_out");
    expect(done.multiplier).toBeCloseTo(minesMultiplier(3, 5), 12);
    expect(done.payout).toBe(Math.floor((137 * 97 * 53_130) / (100 * 26_334))); // 268
  });

  it("busts on a mine and refuses further moves", () => {
    const state = round(3);
    const busted = revealMinesTile(state, state.mines[0]);
    expect(busted).toMatchObject({ status: "busted", hitMine: state.mines[0], payout: 0, multiplier: 0 });
    expect(() => revealMinesTile(busted, safeTiles(state)[0])).toThrow();
    expect(() => cashOutMines(busted)).toThrow();
  });

  it("auto cashes out after the last safe tile", () => {
    const state = round(24, 100);
    const done = revealMinesTile(state, safeTiles(state)[0]);
    expect(done).toMatchObject({ status: "cashed_out", payout: 2_425 });
  });

  it("rejects invalid moves without mutating state", () => {
    const state = round(5);
    expect(() => cashOutMines(state)).toThrow();
    expect(() => revealMinesTile(state, 25)).toThrow(RangeError);
    const once = revealMinesTile(state, safeTiles(state)[0]);
    expect(() => revealMinesTile(once, safeTiles(state)[0])).toThrow();
    expect(state.revealed).toEqual([]);
  });
});

describe("mines Monte-Carlo (seeded, 50k rounds)", () => {
  it("cashing out after 5 safe reveals with M = 3 returns ≈ 97%", () => {
    const rounds = 50_000;
    let total = 0;
    for (let nonce = 0; nonce < rounds; nonce++) {
      let state = startMines(3, 1_000_000, fairFloatSource({ serverSeed: SEED, clientSeed: "mc-mines", nonce }));
      for (let tile = 0; tile < 25 && state.status === "active" && state.revealed.length < 5; tile++) {
        state = revealMinesTile(state, tile);
      }
      if (state.status === "active") state = cashOutMines(state);
      total += state.payout / 1_000_000;
    }
    const p = minesSurvivalChance(3, 5);
    const se = (minesMultiplier(3, 5) * Math.sqrt(p * (1 - p))) / Math.sqrt(rounds);
    expect(Math.abs(total / rounds - 0.97)).toBeLessThan(4 * se);
  });
});
