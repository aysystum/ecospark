import "server-only";

import { creditDemo, type DemoSession } from "@/lib/demo/session";
import { COURSES } from "@/lib/learn/catalogue";
import { QUIZ_KEYS } from "@/lib/learn/answer-keys";
import { gradeQuiz } from "@/lib/learn/grading";
import { learnStateFor } from "@/lib/learn/demo-progress";

/**
 * Learn progress mutations (§12) — the demo stand-in for the learn RPCs in
 * 20261202001600_learn_rpc.sql. Lessons mark themselves read; the end-of-
 * course quiz is graded against server-only answer keys and pays the course
 * reward exactly once, with the +25% perfect bonus (§7.1).
 */

export interface LessonOutcome {
  lessonsDone: number[];
}

export interface QuizOutcome {
  correct: number;
  total: number;
  score: number;
  passed: boolean;
  perfect: boolean;
  marks: boolean[];
  /** Spark paid this submit (0 on a fail or an already-paid course). */
  paid: number;
  alreadyCompleted: boolean;
}

const course = (slug: string) => COURSES.find((c) => c.slug === slug);

/** Marks one lesson complete. Idempotent — re-reading a lesson never repays. */
export function completeLesson(s: DemoSession, slug: string, lessonIndex: number): LessonOutcome {
  const c = course(slug);
  if (!c) throw new Error("unknown_course");
  if (!Number.isInteger(lessonIndex) || lessonIndex < 1 || lessonIndex > c.lessons.length) throw new Error("unknown_lesson");
  const state = learnStateFor(s);
  const entry = state[slug] ?? { lessonsDone: [], bestScore: null, completedAt: null, attempts: 0, touchedAt: new Date().toISOString() };
  if (!entry.lessonsDone.includes(lessonIndex)) entry.lessonsDone.push(lessonIndex);
  entry.touchedAt = new Date().toISOString();
  state[slug] = entry;
  return { lessonsDone: [...entry.lessonsDone] };
}

export function submitQuiz(s: DemoSession, slug: string, answers: readonly number[]): QuizOutcome {
  const c = course(slug);
  if (!c) throw new Error("unknown_course");
  const key = QUIZ_KEYS[slug];
  if (!key || key.length !== c.quiz.questions.length) throw new Error("quiz_unavailable");

  const state = learnStateFor(s);
  const entry = state[slug] ?? { lessonsDone: [], bestScore: null, completedAt: null, attempts: 0, touchedAt: new Date().toISOString() };
  entry.attempts += 1;
  entry.touchedAt = new Date().toISOString();

  const result = gradeQuiz(answers, key, c.quiz.passPct);
  if (result.passed && (entry.bestScore == null || result.score > entry.bestScore)) entry.bestScore = result.score;

  // The reward pays once per course (§12): first passing submit only.
  let paid = 0;
  const already = entry.completedAt != null;
  if (result.passed && !already) {
    entry.completedAt = new Date().toISOString();
    paid = Math.floor(c.reward * (result.perfect ? 1.25 : 1));
    creditDemo(s, {
      amount: paid,
      reason: "learn_completed",
      memo: `${c.title} — quiz ${result.score}%${result.perfect ? " (perfect +25%)" : ""}`,
      refType: "course",
      refHref: `/learn/${slug}`,
    });
  }
  state[slug] = entry;
  return { ...result, paid, alreadyCompleted: already };
}
