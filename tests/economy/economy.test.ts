import { describe, expect, it } from "vitest";
import {
  applyDailyTaper,
  dailyLoginReward,
  daysUntilAffordable,
  leaderboardPrize,
  nextStreakMilestone,
  prestigeMultiplier,
  taskBasePoints,
  taskValue,
  tierForPoints,
  tierProgress,
  TIERS,
} from "@/lib/economy";

describe("tiers (§7.3, Appendix A)", () => {
  it.each([
    [0, 0], [999, 0], [1_000, 1], [4_999, 1], [5_000, 2], [14_999, 2],
    [15_000, 3], [49_999, 3], [50_000, 4], [149_999, 4], [150_000, 5], [10_000_000, 5],
  ])("lifetime %i → tier %i", (points, tier) => {
    expect(tierForPoints(points)).toBe(tier);
  });

  it("treats negative and non-finite input as Seedling", () => {
    expect(tierForPoints(-5)).toBe(0);
    expect(tierForPoints(Number.NaN)).toBe(0);
  });

  it("thresholds are strictly increasing", () => {
    for (let i = 1; i < TIERS.length; i++) expect(TIERS[i].threshold).toBeGreaterThan(TIERS[i - 1].threshold);
  });

  it("reports progress to the next tier", () => {
    const p = tierProgress(3_000);
    expect(p.tier.name).toBe("Sapling");
    expect(p.next?.name).toBe("Grove");
    expect(p.pct).toBeCloseTo(0.5);
    expect(p.toNext).toBe(2_000);
    expect(tierProgress(200_000)).toMatchObject({ pct: 1, toNext: 0, next: null });
  });
});

describe("prestige (§23.7)", () => {
  it("adds 2% per level, capped at 20%", () => {
    expect(prestigeMultiplier(0)).toBe(1);
    expect(prestigeMultiplier(3)).toBeCloseTo(1.06);
    expect(prestigeMultiplier(10)).toBeCloseTo(1.2);
    expect(prestigeMultiplier(25)).toBeCloseTo(1.2);
  });
});

describe("daily soft taper (§7.4)", () => {
  it("pays in full below 1,200", () => {
    expect(applyDailyTaper(0, 500)).toEqual({ paid: 500, tapered: false });
    expect(applyDailyTaper(700, 500)).toEqual({ paid: 500, tapered: false });
  });

  it("pays 50% inside the 1,200–2,000 band", () => {
    expect(applyDailyTaper(1_200, 100).paid).toBe(50);
  });

  it("splits an award that straddles the first boundary", () => {
    // 100 raw at 100% reaches 1,200, the remaining 100 raw pays 50.
    expect(applyDailyTaper(1_100, 200)).toEqual({ paid: 150, tapered: true });
  });

  it("pays 25% past 2,000 paid", () => {
    expect(applyDailyTaper(2_000, 400).paid).toBe(100);
  });

  it("walks all three bands in one award", () => {
    // 0→1,200 costs 1,200 raw; 1,200→2,000 costs 1,600 raw; 200 raw left at 25% = 50.
    expect(applyDailyTaper(0, 3_000).paid).toBe(1_200 + 800 + 50);
  });

  it("never pays more than raw, never negative", () => {
    for (let earned = 0; earned < 3_000; earned += 137) {
      for (const raw of [0, 1, 10, 99, 250, 1_000]) {
        const { paid } = applyDailyTaper(earned, raw);
        expect(paid).toBeGreaterThanOrEqual(0);
        expect(paid).toBeLessThanOrEqual(raw);
      }
    }
  });

  it("is path-independent: one award equals the same Spark split into pieces (±1 rounding per piece)", () => {
    const whole = applyDailyTaper(900, 2_000).paid;
    let earned = 900;
    let pieces = 0;
    for (let i = 0; i < 4; i++) {
      const { paid } = applyDailyTaper(earned, 500);
      earned += paid;
      pieces += paid;
    }
    expect(Math.abs(whole - pieces)).toBeLessThanOrEqual(4);
  });
});

describe("task values (§7.1)", () => {
  it("maps difficulty 1–5 to 10–250 and clamps", () => {
    expect([1, 2, 3, 4, 5].map(taskBasePoints)).toEqual([10, 30, 60, 120, 250]);
    expect(taskBasePoints(0)).toBe(10);
    expect(taskBasePoints(9)).toBe(250);
  });

  it("applies daily bonus 1.5× and multipliers, floored", () => {
    expect(taskValue({ basePoints: 60 })).toBe(60);
    expect(taskValue({ basePoints: 60, isDailyBonus: true })).toBe(90);
    expect(taskValue({ basePoints: 25, isDailyBonus: true, multiplier: 1.1 })).toBe(41);
    expect(taskValue({ basePoints: 100, prestige: 2 })).toBe(104);
  });
});

describe("login calendar, streaks, prizes", () => {
  it("escalates 5 → 50 over seven days then wraps", () => {
    expect([1, 2, 3, 4, 5, 6, 7, 8].map(dailyLoginReward)).toEqual([5, 10, 15, 20, 30, 40, 50, 5]);
  });

  it("finds the next streak milestone", () => {
    expect(nextStreakMilestone(0)?.days).toBe(7);
    expect(nextStreakMilestone(7)?.days).toBe(30);
    expect(nextStreakMilestone(1_000)).toBeNull();
  });

  it("pays the weekly prize table with a taper to the top 100", () => {
    expect([1, 2, 3, 4, 5].map(leaderboardPrize)).toEqual([5_000, 3_000, 2_000, 1_000, 500]);
    expect(leaderboardPrize(10)).toBe(300);
    expect(leaderboardPrize(100)).toBe(40);
    expect(leaderboardPrize(101)).toBe(0);
    expect(leaderboardPrize(0)).toBe(0);
  });

  it("projects days until a wishlist item is affordable", () => {
    expect(daysUntilAffordable(8_340, 12_000, 520)).toBe(8);
    expect(daysUntilAffordable(12_000, 12_000, 0)).toBe(0);
    expect(daysUntilAffordable(0, 100, 0)).toBeNull();
  });
});
