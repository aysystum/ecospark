"use server";

import { z } from "zod";
import { mutateDemoSession, walletView } from "@/lib/demo/session";
import { isDemoMode } from "@/lib/env";
import { completeLesson, submitQuiz, type QuizOutcome } from "@/lib/learn/demo-run";
import { resolveCourseId, resolveLessonId } from "@/lib/learn/live";
import { getServerSupabase } from "@/lib/supabase/server";

export interface LearnActionResult {
  ok: boolean;
  error?: string;
  /** Quiz submit: the graded result. */
  quiz?: Omit<QuizOutcome, "marks"> & { marks: boolean[] };
  balance?: { balance: number; locked: number };
}

const LIVE_NOT_READY = "Learn activates once the Supabase project is connected.";

export async function completeLessonAction(input: { slug: string; lesson: number }): Promise<LearnActionResult> {
  const parsed = z.object({ slug: z.string().min(1).max(64), lesson: z.number().int().min(1).max(40) }).safeParse(input);
  if (!parsed.success) return { ok: false, error: "That lesson doesn't exist." };

  if (!isDemoMode) {
    const supabase = await getServerSupabase();
    if (!supabase) return { ok: false, error: LIVE_NOT_READY };
    const lessonId = await resolveLessonId(parsed.data.slug, parsed.data.lesson);
    if (!lessonId) return { ok: false, error: "That lesson couldn't be found." };
    const { error } = await supabase.rpc("complete_lesson", { p_lesson: lessonId });
    if (error) return { ok: false, error: error.message === "lessons_incomplete" ? "Read the earlier lessons first." : "That lesson couldn't be marked." };
    const { data: wallet } = await supabase.from("wallets").select("balance, locked").maybeSingle();
    const w = (wallet ?? { balance: 0, locked: 0 }) as { balance: number; locked: number };
    return { ok: true, balance: { balance: Number(w.balance), locked: Number(w.locked) } };
  }

  return mutateDemoSession((s): LearnActionResult => {
    try {
      completeLesson(s, parsed.data.slug, parsed.data.lesson);
    } catch {
      return { ok: false, error: "That lesson couldn't be marked." };
    }
    const w = walletView(s);
    return { ok: true, balance: { balance: w.balance, locked: w.locked } };
  });
}

export async function submitQuizAction(input: { slug: string; answers: number[] }): Promise<LearnActionResult> {
  const parsed = z.object({ slug: z.string().min(1).max(64), answers: z.array(z.number().int().min(0).max(9)).min(1).max(10) }).safeParse(input);
  if (!parsed.success) return { ok: false, error: "Answer every question first." };

  if (!isDemoMode) {
    const supabase = await getServerSupabase();
    if (!supabase) return { ok: false, error: LIVE_NOT_READY };
    const courseId = await resolveCourseId(parsed.data.slug);
    if (!courseId) return { ok: false, error: "That course couldn't be found." };
    const { data, error } = await supabase.rpc("submit_course_quiz", { p_course: courseId, p_answers: parsed.data.answers });
    if (error) {
      const msg = error.message === "lessons_incomplete" ? "Finish every lesson before the quiz." : error.message === "answer_every_question" ? "Answer every question first." : "That quiz couldn't be graded.";
      return { ok: false, error: msg };
    }
    const r = (data ?? {}) as { score?: number; passed?: boolean; perfect?: boolean; marks?: boolean[]; paid?: number; correct?: number; total?: number };
    const { data: wallet } = await supabase.from("wallets").select("balance, locked").maybeSingle();
    const w = (wallet ?? { balance: 0, locked: 0 }) as { balance: number; locked: number };
    return {
      ok: true,
      quiz: {
        correct: r.correct ?? (r.marks?.filter(Boolean).length ?? 0),
        total: r.total ?? parsed.data.answers.length,
        score: r.score ?? 0,
        passed: !!r.passed,
        perfect: !!r.perfect,
        marks: r.marks ?? [],
        paid: r.paid ?? 0,
        alreadyCompleted: r.passed === true && (r.paid ?? 0) === 0,
      },
      balance: { balance: Number(w.balance), locked: Number(w.locked) },
    };
  }

  return mutateDemoSession((s): LearnActionResult => {
    let quiz: QuizOutcome;
    try {
      quiz = submitQuiz(s, parsed.data.slug, parsed.data.answers);
    } catch {
      return { ok: false, error: "That quiz couldn't be graded." };
    }
    const w = walletView(s);
    return { ok: true, quiz, balance: { balance: w.balance, locked: w.locked } };
  });
}
