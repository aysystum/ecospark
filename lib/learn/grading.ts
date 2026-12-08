/**
 * Course quiz grading and rewards (spec §12, Appendix A). Pure, so the same
 * rules are unit-tested here and mirrored by the SQL in
 * 20261202001600_learn_rpc.sql:
 *
 *   score   = round(100 · correct / total)
 *   passed  = score ≥ pass_pct (70 by default)
 *   reward  = passed ? course reward × (perfect ? 1.25 : 1) : 0, floored
 *
 * The reward is paid once per course; retakes after a pass never pay again.
 */
import { QUIZ_PERFECT_BONUS } from "@/lib/economy/constants";

export interface QuizResult {
  correct: number;
  total: number;
  score: number;
  passed: boolean;
  perfect: boolean;
  /** Per-question correctness, in order — shown after submit. */
  marks: boolean[];
}

export function gradeQuiz(answers: readonly number[], key: readonly number[], passPct = 70): QuizResult {
  if (key.length === 0) throw new Error("quiz has no questions");
  if (answers.length !== key.length) throw new Error("answer every question");
  const marks = key.map((k, i) => answers[i] === k);
  const correct = marks.filter(Boolean).length;
  const score = Math.round((100 * correct) / key.length);
  return { correct, total: key.length, score, passed: score >= passPct, perfect: correct === key.length, marks };
}

export interface CourseRewardInput {
  baseReward: number;
  result: QuizResult;
  alreadyCompleted: boolean;
}

export interface CourseReward {
  base: number;
  bonus: number;
  total: number;
}

export function courseReward({ baseReward, result, alreadyCompleted }: CourseRewardInput): CourseReward {
  if (!result.passed || alreadyCompleted) return { base: 0, bonus: 0, total: 0 };
  const bonus = result.perfect ? Math.floor(baseReward * QUIZ_PERFECT_BONUS) : 0;
  return { base: baseReward, bonus, total: baseReward + bonus };
}

/** A course is open once every prerequisite course is completed. */
export function isUnlocked(prerequisites: readonly string[], completed: ReadonlySet<string>): boolean {
  return prerequisites.every((p) => completed.has(p));
}
