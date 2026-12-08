import { describe, expect, it } from "vitest";
import { computeAchievements, pinnedAchievements, type AchievementStats } from "@/lib/achievements/engine";

const base: AchievementStats = { tasksCompleted: 0, streakCurrent: 0, lifetimeSpark: 0, co2Kg: 0, followers: 0, lessonsCompleted: 0 };

describe("computeAchievements", () => {
  it("returns fourteen badges with nothing unlocked at zero", () => {
    const all = computeAchievements(base);
    expect(all).toHaveLength(14);
    for (const a of all) {
      expect(a.unlocked).toBe(false);
      expect(a.progress).toBe(0);
    }
  });

  it("unlocks thresholds exactly at the goal", () => {
    const all = computeAchievements({ ...base, tasksCompleted: 10 });
    expect(all.find((a) => a.id === "first-task")?.unlocked).toBe(true);
    expect(all.find((a) => a.id === "tasks-10")?.unlocked).toBe(true);
    expect(all.find((a) => a.id === "tasks-50")?.unlocked).toBe(false);
    expect(all.find((a) => a.id === "tasks-10")?.progress).toBe(1);
  });

  it("clamps progress at 1 when a goal is overshot", () => {
    const all = computeAchievements({ ...base, streakCurrent: 90 });
    expect(all.find((a) => a.id === "streak-30")?.progress).toBe(1);
  });

  it("treats NaN and negative stats as zero", () => {
    const all = computeAchievements({ ...base, tasksCompleted: Number.NaN, streakCurrent: -5 });
    for (const a of all) expect(a.value).toBe(0);
  });
});

describe("pinnedAchievements", () => {
  it("pins unlocked badges ranked by overshoot, then the closest locked one", () => {
    const pinned = pinnedAchievements({ ...base, tasksCompleted: 55, streakCurrent: 4, lessonsCompleted: 2 });
    // Overshoot ratios: first-task 55×, tasks-10 5.5×, streak-3 1.33×, tasks-50 1.1×.
    expect(pinned.map((p) => p.id)).toEqual(["first-task", "tasks-10", "streak-3"]);
  });

  it("falls back to the closest locked badges when nothing is unlocked", () => {
    const pinned = pinnedAchievements(base);
    expect(pinned.every((p) => !p.unlocked)).toBe(true);
    expect(pinned[0].id).toBe("first-task"); // goal 1 is the closest
  });

  it("respects the cap", () => {
    expect(pinnedAchievements({ ...base, tasksCompleted: 60, streakCurrent: 40, lifetimeSpark: 30_000, co2Kg: 12, followers: 30, lessonsCompleted: 12 }, 3)).toHaveLength(3);
  });
});
