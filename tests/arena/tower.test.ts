import { describe, expect, it } from "vitest";
import { fairFloats, fairFloatSource, fisherYates, floatSourceFrom } from "@/lib/arena/fair";
import {
  TOWER_DIFFICULTIES,
  cashOutTower,
  pickTowerTile,
  startTower,
  towerLayout,
  towerMultiplier,
  towerMultiplierRatio,
  towerSurvivalChance,
  towerTable,
  type TowerDifficulty,
  type TowerState,
} from "@/lib/arena/games/tower";

const SEED = "000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f";
const DIFFICULTIES = Object.keys(TOWER_DIFFICULTIES) as TowerDifficulty[];

describe("tower multipliers", () => {
  it("matches the spec example: 8 rows of 3 with 2 safe → 24.86×", () => {
    expect(towerMultiplier("medium", 8).toFixed(2)).toBe("24.86");
    expect(towerMultiplier("medium", 8)).toBeCloseTo(0.97 * 1.5 ** 8, 12);
  });

  it("has the configured presets", () => {
    expect(TOWER_DIFFICULTIES).toEqual({
      easy: { tiles: 4, safe: 3 },
      medium: { tiles: 3, safe: 2 },
      hard: { tiles: 2, safe: 1 },
      expert: { tiles: 3, safe: 1 },
    });
    expect(towerMultiplier("hard", 8)).toBeCloseTo(248.32, 10);
    expect(towerMultiplier("expert", 8)).toBeCloseTo(0.97 * 3 ** 8, 9);
    expect(towerMultiplier("easy", 1)).toBeCloseTo(0.97 * (4 / 3), 12);
  });

  it("RTP is exactly 97% at every row for every preset (edge applied once)", () => {
    for (const d of DIFFICULTIES) {
      const { tiles, safe } = TOWER_DIFFICULTIES[d];
      for (let k = 1; k <= 8; k++) {
        const m = towerMultiplierRatio(d, k);
        // m · (s/n)^k = 97/100 ⇔ 100 · m.num · s^k = 97 · m.den · n^k
        expect(BigInt(100) * m.num * BigInt(safe) ** BigInt(k)).toBe(BigInt(97) * m.den * BigInt(tiles) ** BigInt(k));
        expect(towerMultiplier(d, k) * towerSurvivalChance(d, k)).toBeCloseTo(0.97, 12);
      }
      expect(towerTable(d)).toHaveLength(8);
    }
    // A per-step edge would compound: 0.97^8 · 1.5^8 ≈ 20.09× (a 21.6% edge) instead of 24.86×.
    expect(0.97 ** 8 * 1.5 ** 8).toBeCloseTo(20.09, 2);
    expect(towerMultiplier("medium", 8) - 0.97 ** 8 * 1.5 ** 8).toBeGreaterThan(4.7);
  });

  it("validates arguments", () => {
    expect(() => towerMultiplier("medium", 9)).toThrow(RangeError);
    expect(() => towerMultiplier("nightmare" as TowerDifficulty, 1)).toThrow(RangeError);
  });
});

describe("tower layout", () => {
  it("draws each row as a Fisher–Yates shuffle, traps first, rows in order", () => {
    const floats = fairFloats({ serverSeed: SEED, clientSeed: "tower", nonce: 0 }, 24);
    const layout = towerLayout("easy", floatSourceFrom(floats));
    for (let r = 0; r < 8; r++) {
      const row = fisherYates(4, floatSourceFrom(floats.slice(3 * r, 3 * r + 3)));
      expect(layout[r]).toEqual(row.slice(0, 1));
    }
    for (const d of DIFFICULTIES) {
      const { tiles, safe } = TOWER_DIFFICULTIES[d];
      const rows = towerLayout(d, fairFloatSource({ serverSeed: SEED, clientSeed: d, nonce: 1 }));
      expect(rows).toHaveLength(8);
      for (const traps of rows) {
        expect(traps).toHaveLength(tiles - safe);
        expect(new Set(traps).size).toBe(traps.length);
      }
    }
  });

  it("places the expert safe tile uniformly (chi-square over 10k towers × 8 rows)", () => {
    const counts = [0, 0, 0];
    for (let nonce = 0; nonce < 10_000; nonce++) {
      for (const traps of towerLayout("expert", fairFloatSource({ serverSeed: SEED, clientSeed: "u", nonce }))) {
        counts[[0, 1, 2].find((t) => !traps.includes(t))!]++;
      }
    }
    const expected = 80_000 / 3;
    expect(counts.reduce((s, o) => s + (o - expected) ** 2 / expected, 0)).toBeLessThan(13.816); // df 2, α 0.001
  });
});

describe("tower round", () => {
  const open = (d: TowerDifficulty, stake = 100): TowerState =>
    startTower(d, stake, fairFloatSource({ serverSeed: SEED, clientSeed: "round", nonce: 7 }));
  const safeTile = (s: TowerState) => [0, 1, 2, 3].find((t) => t < TOWER_DIFFICULTIES[s.difficulty].tiles && !s.traps[s.picks.length].includes(t))!;

  it("climbs, cashes out at floor(stake × M_k) and auto-settles at the top", () => {
    let state = open("medium", 1_000);
    for (let i = 0; i < 3; i++) state = pickTowerTile(state, safeTile(state));
    expect(cashOutTower(state)).toMatchObject({ status: "cashed_out", payout: 3_273 }); // 1000 · 0.97 · 3.375
    for (let i = 3; i < 8; i++) state = pickTowerTile(state, safeTile(state));
    expect(state).toMatchObject({ status: "cashed_out", payout: 24_860 }); // 1000 · 0.97 · 1.5^8 = 24860.04
  });

  it("busts on a trap and blocks invalid moves", () => {
    const state = open("hard");
    expect(() => cashOutTower(state)).toThrow();
    expect(() => pickTowerTile(state, 2)).toThrow(RangeError);
    const busted = pickTowerTile(state, state.traps[0][0]);
    expect(busted).toMatchObject({ status: "busted", payout: 0, multiplier: 0 });
    expect(() => pickTowerTile(busted, 0)).toThrow();
  });
});

describe("tower Monte-Carlo (seeded, 50k rounds)", () => {
  it("medium, always tile 0, cash out after 3 rows → ≈ 97%", () => {
    const rounds = 50_000;
    let total = 0;
    for (let nonce = 0; nonce < rounds; nonce++) {
      let state = startTower("medium", 1_000_000, fairFloatSource({ serverSeed: SEED, clientSeed: "mc-tower", nonce }));
      while (state.status === "active" && state.picks.length < 3) state = pickTowerTile(state, 0);
      if (state.status === "active") state = cashOutTower(state);
      total += state.payout / 1_000_000;
    }
    const p = towerSurvivalChance("medium", 3);
    const se = (towerMultiplier("medium", 3) * Math.sqrt(p * (1 - p))) / Math.sqrt(rounds);
    expect(Math.abs(total / rounds - 0.97)).toBeLessThan(4 * se);
  });
});
