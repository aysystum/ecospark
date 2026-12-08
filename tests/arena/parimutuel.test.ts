import { describe, expect, it } from "vitest";
import { fairFloatSource, nextInt } from "@/lib/arena/fair";
import {
  parimutuelImpliedPayout,
  parimutuelOdds,
  parimutuelPools,
  parimutuelQuote,
  settleMarket,
  type ParimutuelSettlement,
  type ParimutuelStake,
} from "@/lib/arena/parimutuel";

const SEED = "000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f";
const STAKES: ParimutuelStake[] = [
  { id: "a", outcome: "yes", amount: 100 },
  { id: "b", outcome: "yes", amount: 500 },
  { id: "c", outcome: "no", amount: 400 },
];
const conserved = (s: ParimutuelSettlement) => s.payouts.reduce((sum, p) => sum + p.payout, 0) + s.rake + s.dust;

describe("pools, odds and live payouts", () => {
  it("sums pools and quotes odds T·(1 − r)/pool", () => {
    const pools = parimutuelPools(STAKES);
    expect(pools).toEqual({ yes: 600, no: 400 });
    const odds = parimutuelOdds({ ...pools, maybe: 0 });
    expect(odds.yes).toBeCloseTo(970 / 600, 12);
    expect(odds.no).toBeCloseTo(970 / 400, 12);
    expect(odds.maybe).toBeNull();
    expect(parimutuelOdds(pools, 0).no).toBe(2.5);
  });

  it("shows the current implied payout and quotes a new stake", () => {
    expect(parimutuelImpliedPayout({ yes: 600, no: 400 }, "yes", 100)).toBeCloseTo((100 / 600) * 1000 * 0.97, 10);
    expect(parimutuelQuote({ yes: 600, no: 400 }, "no", 100)).toBeCloseTo((100 / 500) * 1100 * 0.97, 10);
    // Early stakers see their odds fall as the pool fills (spec design note).
    expect(parimutuelImpliedPayout({ yes: 100, no: 900 }, "yes", 100)).toBeGreaterThan(
      parimutuelImpliedPayout({ yes: 1_000, no: 900 }, "yes", 100),
    );
    expect(() => parimutuelImpliedPayout({ yes: 50, no: 10 }, "yes", 100)).toThrow(RangeError);
  });
});

describe("settlement", () => {
  it("pays (a/W)·T·(1 − r) floored, takes floor(T·r) and reports dust", () => {
    const s = settleMarket(STAKES, { winner: "yes" });
    expect(s).toMatchObject({ status: "paid", reason: "resolved", total: 1_000, winningPool: 600, rake: 30, dust: 1 });
    expect(s.payouts.map((p) => p.payout)).toEqual([161, 808, 0]); // 161.67, 808.33
    expect(conserved(s)).toBe(1_000);
  });

  it("refunds everyone with no rake when nobody backed the winner (W = 0)", () => {
    const s = settleMarket(STAKES, { winner: "maybe" });
    expect(s).toMatchObject({ status: "refunded", reason: "no_winner", rake: 0, dust: 0 });
    expect(s.payouts.map((p) => p.payout)).toEqual([100, 500, 400]);
  });

  it("voids a single-sided market with a full refund", () => {
    const oneSided = STAKES.filter((x) => x.outcome === "yes");
    for (const winner of ["yes", "no"]) {
      const s = settleMarket(oneSided, { winner });
      expect(s).toMatchObject({ status: "refunded", reason: "single_sided", total: 600, rake: 0, dust: 0 });
      expect(s.payouts.map((p) => p.payout)).toEqual([100, 500]);
    }
    expect(settleMarket([], { winner: "yes" })).toMatchObject({ reason: "single_sided", total: 0, payouts: [] });
  });

  it("refunds a voided or unresolvable market", () => {
    const s = settleMarket(STAKES, { void: true });
    expect(s).toMatchObject({ status: "refunded", reason: "void", rake: 0, dust: 0 });
    expect(conserved(s)).toBe(1_000);
  });

  it("supports a custom rake with at most four decimals", () => {
    const free = settleMarket(STAKES, { winner: "no" }, 0);
    expect(free.payouts.map((p) => p.payout)).toEqual([0, 0, 1_000]);
    expect(free.rake + free.dust).toBe(0);
    expect(settleMarket(STAKES, { winner: "no" }, 0.0125).rake).toBe(12);
    for (const rake of [-0.01, 0.25, 0.00005, Number.NaN]) {
      expect(() => settleMarket(STAKES, { winner: "no" }, rake)).toThrow(RangeError);
    }
  });

  it("validates stakes", () => {
    expect(() => settleMarket([{ id: "x", outcome: "yes", amount: 0 }], { winner: "yes" })).toThrow(RangeError);
    expect(() => settleMarket([{ id: "x", outcome: "yes", amount: 1.5 }], { winner: "yes" })).toThrow(RangeError);
    expect(() => settleMarket([{ id: "x", outcome: "", amount: 5 }], { winner: "yes" })).toThrow(RangeError);
    expect(() => settleMarket(STAKES, { winner: "" })).toThrow(RangeError);
  });

  it("Σ payouts + rake + dust = T, and every payout is the exact floor (300 random markets)", () => {
    const rng = fairFloatSource({ serverSeed: SEED, clientSeed: "parimutuel", nonce: 0 });
    const reasons = new Set<string>();
    for (let m = 0; m < 300; m++) {
      const outcomes = ["a", "b", "c", "d", "e"].slice(0, 2 + nextInt(rng, 4));
      const stakes: ParimutuelStake[] = Array.from({ length: 1 + nextInt(rng, 25) }, (_, i) => ({
        id: `s${i}`,
        outcome: outcomes[nextInt(rng, outcomes.length)],
        amount: 1 + nextInt(rng, nextInt(rng, 2) ? 100 : 1_000_000),
      }));
      const rake = [0.03, 0, 0.0125, 0.2][nextInt(rng, 4)];
      const winner = outcomes[nextInt(rng, outcomes.length)];
      const s = settleMarket(stakes, { winner }, rake);
      reasons.add(s.reason);
      const T = stakes.reduce((sum, x) => sum + x.amount, 0);
      expect(s.total).toBe(T);
      expect(conserved(s)).toBe(T);
      expect(s.dust).toBeGreaterThanOrEqual(0);
      if (s.status === "refunded") {
        expect(s.rake + s.dust).toBe(0);
        continue;
      }
      const winners = s.payouts.filter((p) => p.outcome === winner);
      expect(s.payouts.filter((p) => p.outcome !== winner).every((p) => p.payout === 0)).toBe(true);
      expect(s.dust).toBeLessThan(winners.length + 1); // each floor loses < 1, plus the rake floor
      const bps = BigInt(Math.round(rake * 10_000));
      for (const p of winners) {
        const exactNum = BigInt(p.amount) * BigInt(T) * (BigInt(10_000) - bps);
        const den = BigInt(s.winningPool) * BigInt(10_000);
        expect(BigInt(p.payout) * den <= exactNum && exactNum < BigInt(p.payout + 1) * den).toBe(true);
      }
    }
    expect(reasons.has("resolved")).toBe(true);
    expect(reasons.has("no_winner") || reasons.has("single_sided")).toBe(true);
  });
});
