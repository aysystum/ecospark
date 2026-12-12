import { describe, expect, it } from "vitest";
import { findDuplicateGroups, normalizeTitle, slugFor, titleSimilarity, type PoolTemplateRow } from "@/lib/tasks/dedupe";

function row(partial: Partial<PoolTemplateRow> & { id: string; title: string; pool_seq: number }): PoolTemplateRow {
  return {
    slug: partial.id,
    description: "d",
    category: "energy",
    difficulty: 2,
    base_points: 30,
    co2_grams: 100,
    proof_type: "photo",
    proof_hint: "hint",
    cooldown_hours: 24,
    origin: "ai",
    status: "active",
    times_assigned: 0,
    times_completed: 0,
    created_at: "2026-12-01T00:00:00Z",
    duplicate_of: null,
    ...partial,
  };
}

describe("task pool dedupe", () => {
  it("normalises punctuation and case", () => {
    expect(normalizeTitle("Swap ONE car-trip, for a bike!")).toBe("swap one car trip for a bike");
  });

  it("scores identical titles as the same task", () => {
    expect(titleSimilarity("Cycle for 30 minutes", "cycle for 30 minutes")).toBe(1);
  });

  it("scores paraphrases highly", () => {
    expect(titleSimilarity("Cycle to work today", "Cycle to work")).toBeGreaterThanOrEqual(0.7);
    expect(titleSimilarity("Cycle to work today", "Fix a running toilet")).toBeLessThan(0.3);
  });

  it("keeps the oldest of a duplicate pair and reports the rest", () => {
    const groups = findDuplicateGroups([
      row({ id: "a", title: "Line-dry a full load of laundry", pool_seq: 1 }),
      row({ id: "b", title: "Line dry a load of laundry", pool_seq: 2 }),
      row({ id: "c", title: "Plant three native flowers", pool_seq: 3 }),
    ]);
    expect(groups).toHaveLength(1);
    expect(groups[0].keep.id).toBe("a");
    expect(groups[0].duplicates.map((d) => d.id)).toEqual(["b"]);
    expect(groups[0].duplicates[0].score).toBeGreaterThanOrEqual(0.7);
  });

  it("ignores retired rows", () => {
    const groups = findDuplicateGroups([
      row({ id: "a", title: "Cold wash a load", pool_seq: 1 }),
      row({ id: "b", title: "Cold wash a load", pool_seq: 2, status: "retired" }),
    ]);
    expect(groups).toHaveLength(0);
  });

  it("makes safe unique slugs", () => {
    expect(slugFor("Read a 20-minute article on the circular economy")).toBe("read-a-20-minute-article-on-the-circular-economy");
    expect(slugFor("ok")).toBe("ok-task");
  });
});
