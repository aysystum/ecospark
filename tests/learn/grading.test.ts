import { describe, expect, it } from "vitest";
import { courseReward, gradeQuiz, isUnlocked } from "@/lib/learn/grading";

describe("gradeQuiz", () => {
  const key = [1, 2, 0, 1, 0];

  it("scores, passes and marks each answer", () => {
    const r = gradeQuiz([1, 2, 0, 1, 1], key);
    expect(r).toMatchObject({ correct: 4, total: 5, score: 80, passed: true, perfect: false });
    expect(r.marks).toEqual([true, true, true, true, false]);
  });

  it("needs four of five to pass at 70%", () => {
    expect(gradeQuiz([1, 2, 0, 0, 1], key).score).toBe(60);
    expect(gradeQuiz([1, 2, 0, 0, 1], key).passed).toBe(false);
    expect(gradeQuiz([1, 2, 0, 1, 1], key).passed).toBe(true);
  });

  it("flags a perfect score", () => {
    expect(gradeQuiz(key, key)).toMatchObject({ score: 100, perfect: true, passed: true });
  });

  it("rounds like Postgres round() for thirds", () => {
    expect(gradeQuiz([1, 0, 0], [1, 1, 1]).score).toBe(33);
    expect(gradeQuiz([1, 1, 0], [1, 1, 1]).score).toBe(67);
  });

  it("refuses partial answers and empty quizzes", () => {
    expect(() => gradeQuiz([1, 2], key)).toThrow(/answer every question/);
    expect(() => gradeQuiz([], [])).toThrow(/no questions/);
  });

  it("honours a custom pass mark", () => {
    expect(gradeQuiz([1, 2, 0, 0, 1], key, 60).passed).toBe(true);
  });
});

describe("courseReward", () => {
  const pass = gradeQuiz([1, 1, 1, 1, 0], [1, 1, 1, 1, 1]);
  const perfect = gradeQuiz([1, 1, 1, 1, 1], [1, 1, 1, 1, 1]);
  const fail = gradeQuiz([1, 0, 0, 0, 0], [1, 1, 1, 1, 1]);

  it("pays the base on a pass and adds 25% (floored) on a perfect", () => {
    expect(courseReward({ baseReward: 150, result: pass, alreadyCompleted: false })).toEqual({ base: 150, bonus: 0, total: 150 });
    expect(courseReward({ baseReward: 150, result: perfect, alreadyCompleted: false })).toEqual({ base: 150, bonus: 37, total: 187 });
    expect(courseReward({ baseReward: 450, result: perfect, alreadyCompleted: false })).toEqual({ base: 450, bonus: 112, total: 562 });
  });

  it("pays nothing on a fail or a retake", () => {
    expect(courseReward({ baseReward: 300, result: fail, alreadyCompleted: false }).total).toBe(0);
    expect(courseReward({ baseReward: 300, result: perfect, alreadyCompleted: true }).total).toBe(0);
  });
});

describe("isUnlocked", () => {
  it("needs every prerequisite completed", () => {
    expect(isUnlocked([], new Set())).toBe(true);
    expect(isUnlocked(["a"], new Set(["a"]))).toBe(true);
    expect(isUnlocked(["a", "b"], new Set(["a"]))).toBe(false);
  });
});
