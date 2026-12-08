"use client";

import { useMemo, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { ArrowRight, BookOpen, Check, CheckCircle2, Circle, Trophy } from "lucide-react";
import { completeLessonAction, submitQuizAction, type LearnActionResult } from "@/app/(app)/learn/actions";
import type { CourseCoverSpec } from "@/lib/data/types";
import type { LessonFigure } from "@/lib/learn/catalogue";
import { CourseCover } from "@/components/learn/CourseCover";
import { useViewerStore } from "@/components/shell/viewerStore";
import { Button } from "@/components/ui/Button";
import { SparkIcon } from "@/components/ui/SparkIcon";
import { formatSpark } from "@/lib/economy/format";
import { cn } from "@/lib/cn";

/**
 * The course player (§12): lessons resume anywhere, inline knowledge checks
 * aren't graded, and the end-of-course quiz is graded on the server against
 * keys the client bundle never sees. A pass pays the course reward once; a
 * perfect score adds 25%.
 */

export interface PlayerLesson {
  index: number;
  title: string;
  body: string;
  minutes: number;
  figure: LessonFigure | null;
  check: { q: string; options: string[]; answer: number; why: string } | null;
}

export interface PlayerCourse {
  slug: string;
  title: string;
  summary: string;
  cover: CourseCoverSpec;
  minutes: number;
  reward: number;
  level: string;
  lessons: PlayerLesson[];
  quiz: { q: string; options: string[] }[];
  passPct: number;
}

export function CoursePlayer({ course, initialLessonsDone, initialBestScore, completed }: { course: PlayerCourse; initialLessonsDone: number[]; initialBestScore: number | null; completed: boolean }) {
  const [lessonsDone, setLessonsDone] = useState<number[]>(initialLessonsDone);
  const [bestScore, setBestScore] = useState<number | null>(initialBestScore);
  const [paid, setPaid] = useState<boolean>(completed);
  const [view, setView] = useState<"lesson" | "quiz">("lesson");
  const [current, setCurrent] = useState(() => {
    // Resume exactly where they left off: first un-done lesson, else the last.
    const next = course.lessons.find((l) => !initialLessonsDone.includes(l.index));
    return next?.index ?? course.lessons[course.lessons.length - 1].index;
  });
  const applyWallet = useViewerStore((s) => s.applyWallet);

  const lesson = course.lessons.find((l) => l.index === current)!;
  const allRead = course.lessons.every((l) => lessonsDone.includes(l.index));
  const passed = bestScore != null && bestScore >= course.passPct;

  async function markRead() {
    setLessonsDone((d) => (d.includes(lesson.index) ? d : [...d, lesson.index]));
    const r = await completeLessonAction({ slug: course.slug, lesson: lesson.index });
    if (r.ok && r.balance) applyWallet(r.balance);
  }

  return (
    <div className="mt-4">
      {/* Header */}
      <div className="glass grain relative overflow-hidden rounded-3xl p-6">
        <div aria-hidden className="absolute -right-20 -top-20 size-64 rounded-full bg-accent/10 blur-3xl" />
        <div className="relative flex flex-wrap items-center gap-4">
          <CourseCover cover={course.cover} className="size-20 shrink-0 rounded-2xl" />
          <div className="min-w-0 flex-1">
            <p className="text-[0.5625rem] font-bold uppercase tracking-[0.18em] text-accent">{course.level}</p>
            <h1 className="mt-0.5 font-display text-2xl font-semibold tracking-tight">{course.title}</h1>
            <p className="tabular mt-1 text-xs text-text-3">
              {course.lessons.length} lessons · {course.minutes} min total · reward{" "}
              <span className="font-semibold text-[var(--spark)]">
                {formatSpark(paid && bestScore === 100 ? Math.floor(course.reward * 1.25) : course.reward)}
              </span>
              {bestScore != null && ` · best quiz ${bestScore}%`}
            </p>
          </div>
          {passed && (
            <span className="flex items-center gap-1.5 rounded-full bg-accent/15 px-3 py-1.5 text-xs font-bold text-accent">
              <Trophy className="size-3.5" aria-hidden /> {paid ? "reward paid" : "passed"}
            </span>
          )}
        </div>
      </div>

      <div className="mt-5 grid gap-5 lg:grid-cols-[240px_1fr]">
        {/* Lesson rail */}
        <nav aria-label="Lessons" className="space-y-1.5">
          {course.lessons.map((l) => {
            const done = lessonsDone.includes(l.index);
            const active = view === "lesson" && current === l.index;
            return (
              <button
                key={l.index}
                type="button"
                onClick={() => { setView("lesson"); setCurrent(l.index); }}
                className={cn(
                  "flex w-full items-center gap-2.5 rounded-2xl border px-3 py-2.5 text-left text-xs transition-colors",
                  active ? "border-accent/50 bg-accent/10 text-text-1" : "border-line bg-ink-2/50 text-text-2 hover:text-text-1",
                )}
                aria-current={active}
              >
                {done ? <CheckCircle2 className="size-4 shrink-0 text-accent" aria-hidden /> : <Circle className="size-4 shrink-0 text-text-3" aria-hidden />}
                <span className="min-w-0 flex-1 truncate font-medium">
                  {l.index}. {l.title}
                </span>
                <span className="tabular shrink-0 text-[0.5625rem] text-text-3">{l.minutes}m</span>
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => setView("quiz")}
            className={cn(
              "flex w-full items-center gap-2.5 rounded-2xl border px-3 py-2.5 text-left text-xs font-semibold transition-colors",
              view === "quiz" ? "border-accent/50 bg-accent/10 text-accent" : allRead ? "border-[var(--spark)]/40 bg-[var(--spark)]/10 text-[var(--spark)]" : "border-line bg-ink-2/50 text-text-3",
            )}
          >
            <Trophy className="size-4 shrink-0" aria-hidden /> Final quiz · 5 questions
          </button>
        </nav>

        {/* Content */}
        <div className="glass grain min-h-[480px] rounded-3xl p-6 md:p-8">
          <AnimatePresence mode="wait">
            {view === "lesson" ? (
              <motion.article key={lesson.index} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>
                <p className="text-[0.5625rem] font-bold uppercase tracking-[0.18em] text-accent">
                  Lesson {lesson.index} of {course.lessons.length} · {lesson.minutes} min
                </p>
                <h2 className="mt-1 font-display text-2xl font-semibold tracking-tight text-text-1">{lesson.title}</h2>
                <MarkdownLite body={lesson.body} />
                {lesson.check && <InlineCheck check={lesson.check} />}
                <div className="mt-8 flex items-center justify-between border-t border-line pt-5">
                  <Button variant="secondary" onClick={markRead} disabled={lessonsDone.includes(lesson.index)} className="text-sm">
                    {lessonsDone.includes(lesson.index) ? (
                      <>
                        <Check className="size-4 text-accent" aria-hidden /> Read
                      </>
                    ) : (
                      "Mark as read"
                    )}
                  </Button>
                  {lesson.index < course.lessons.length ? (
                    <Button onClick={() => setCurrent(lesson.index + 1)} className="text-sm font-semibold">
                      Next lesson <ArrowRight className="size-4" aria-hidden />
                    </Button>
                  ) : (
                    <Button onClick={() => setView("quiz")} disabled={!allRead} className="text-sm font-semibold">
                      {allRead ? "Take the quiz" : "Finish all lessons first"}
                    </Button>
                  )}
                </div>
              </motion.article>
            ) : (
              <Quiz key="quiz" course={course} passed={passed} paid={paid} onResult={(r) => { setBestScore(r.score); if (r.paid > 0) setPaid(true); }} />
            )}
          </AnimatePresence>
        </div>
      </div>
    </div>
  );
}

/* ── Markdown-lite (§12: paragraphs, bold, italic, bullets) ───────────── */

function MarkdownLite({ body }: { body: string }) {
  const blocks = useMemo(() => body.split(/\n{2,}/).map((b) => b.trim()).filter(Boolean), [body]);
  return (
    <div className="mt-5 space-y-4 text-[0.9375rem] leading-relaxed text-text-2">
      {blocks.map((block, i) => {
        if (block.startsWith("- ")) {
          return (
            <ul key={i} className="space-y-1.5 pl-1">
              {block.split("\n").map((line, j) => (
                <li key={j} className="flex gap-2.5">
                  <span className="mt-[0.5em] size-1.5 shrink-0 rounded-full bg-accent" aria-hidden />
                  <span>{inline(line.slice(2))}</span>
                </li>
              ))}
            </ul>
          );
        }
        return <p key={i}>{inline(block)}</p>;
      })}
    </div>
  );
}

function inline(text: string): React.ReactNode[] {
  // **bold** and *italic* — the only inline marks the catalogue uses.
  const parts = text.split(/(\*\*[^*]+\*\*|\*[^*]+\*)/g);
  return parts.map((part, i) => {
    if (part.startsWith("**")) return <strong key={i} className="font-semibold text-text-1">{part.slice(2, -2)}</strong>;
    if (part.startsWith("*")) return <em key={i}>{part.slice(1, -1)}</em>;
    return part;
  });
}

/* ── Inline knowledge check (not graded) ───────────────────────────────── */

function InlineCheck({ check }: { check: NonNullable<PlayerLesson["check"]> }) {
  const [picked, setPicked] = useState<number | null>(null);
  const right = picked === check.answer;
  return (
    <div className="mt-7 rounded-2xl border border-line-strong bg-ink-1 p-5">
      <p className="flex items-center gap-1.5 text-[0.5625rem] font-bold uppercase tracking-[0.18em] text-accent">
        <BookOpen className="size-3" aria-hidden /> Knowledge check
      </p>
      <p className="mt-2 text-sm font-semibold text-text-1">{check.q}</p>
      <div className="mt-3 space-y-1.5">
        {check.options.map((opt, i) => {
          const chosen = picked === i;
          const reveal = picked != null;
          return (
            <button
              key={i}
              type="button"
              disabled={reveal}
              onClick={() => setPicked(i)}
              className={cn(
                "flex w-full items-center gap-2.5 rounded-xl border px-3 py-2 text-left text-sm transition-colors",
                reveal && i === check.answer && "border-accent/60 bg-accent/10 text-accent",
                reveal && chosen && i !== check.answer && "border-danger/50 bg-danger/10 text-danger",
                (!reveal || (i !== check.answer && !chosen)) && "border-line bg-ink-2/50 text-text-2 hover:border-accent/30",
              )}
            >
              {reveal && i === check.answer ? <Check className="size-4 shrink-0 text-accent" aria-hidden /> : null}
              {opt}
            </button>
          );
        })}
      </div>
      <AnimatePresence>
        {picked != null && (
          <motion.p initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} className={cn("mt-3 text-xs leading-relaxed", right ? "text-accent" : "text-text-2")}>
            {right ? "Exactly — " : "Not quite — "}
            {check.why}
          </motion.p>
        )}
      </AnimatePresence>
    </div>
  );
}

/* ── The graded quiz ───────────────────────────────────────────────────── */

function Quiz({ course, passed, paid, onResult }: { course: PlayerCourse; passed: boolean; paid: boolean; onResult: (r: { score: number; passed: boolean; paid: number; perfect: boolean }) => void }) {
  const [answers, setAnswers] = useState<number[]>(() => course.quiz.map(() => -1));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<(LearnActionResult["quiz"] & { paidSpark: number }) | null>(null);
  const applyWallet = useViewerStore((s) => s.applyWallet);

  const complete = answers.every((a) => a >= 0);

  async function submit() {    setBusy(true);
    setError(null);
    const r = await submitQuizAction({ slug: course.slug, answers });
    setBusy(false);
    if (!r.ok) return setError(r.error ?? "The quiz couldn't be graded.");
    if (r.quiz && r.balance) {
      applyWallet(r.balance);
      setResult({ ...r.quiz, paidSpark: r.quiz.paid });
      onResult({ score: r.quiz.score, passed: r.quiz.passed, paid: r.quiz.paid, perfect: r.quiz.perfect });
    }
  }

  return (
    <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }}>
      <p className="text-[0.5625rem] font-bold uppercase tracking-[0.18em] text-[var(--spark)]">Final quiz · pass at {course.passPct}%</p>
      <h2 className="mt-1 font-display text-2xl font-semibold tracking-tight text-text-1">Prove it stuck</h2>
      <p className="mt-1 text-xs text-text-3">
        Five questions. A pass pays {formatSpark(course.reward)} once; all five correct adds 25%.
        {passed && paid && " You've already been paid for this course — retakes are just for glory."}
      </p>

      <ol className="mt-6 space-y-6">
        {course.quiz.map((q, qi) => {
          const mark = result?.marks[qi];
          return (
            <li key={qi}>
              <p className="text-sm font-semibold text-text-1">
                {qi + 1}. {q.q}
              </p>
              <div className="mt-2.5 grid gap-1.5 sm:grid-cols-2">
                {q.options.map((opt, oi) => {
                  const chosen = answers[qi] === oi;
                  const reveal = result != null;
                  return (
                    <button
                      key={oi}
                      type="button"
                      disabled={busy || reveal}
                      onClick={() => setAnswers((a) => a.map((v, i) => (i === qi ? oi : v)))}
                      className={cn(
                        "flex items-center gap-2.5 rounded-xl border px-3 py-2 text-left text-sm transition-colors",
                        reveal && mark && "border-accent/60 bg-accent/10 text-accent",
                        reveal && chosen && !mark && "border-danger/50 bg-danger/10 text-danger",
                        !reveal && chosen && "border-accent/50 bg-accent/10 text-text-1",
                        !reveal && !chosen && "border-line bg-ink-2/50 text-text-2 hover:border-accent/30",
                      )}
                    >
                      {reveal && mark && <Check className="size-3.5 shrink-0 text-accent" aria-hidden />}
                      {opt}
                    </button>
                  );
                })}
              </div>
            </li>
          );
        })}
      </ol>

      <div className="mt-8 flex flex-wrap items-center gap-3 border-t border-line pt-5">
        {!result && (
          <Button onClick={submit} disabled={busy || !complete} className="py-2.5 font-semibold">
            {busy ? "Grading…" : complete ? "Submit answers" : "Answer every question"}
          </Button>
        )}
        {result && (
          <Button variant="secondary" onClick={() => { setResult(null); setAnswers(course.quiz.map(() => -1)); }} className="py-2.5 text-sm font-semibold">
            Retake
          </Button>
        )}
        <AnimatePresence>
          {result && (
            <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} className={cn("flex items-center gap-3 text-sm font-semibold", result.passed ? "text-accent" : "text-danger")}>
              {result.score}% — {result.passed ? "passed" : "not passed"}
              {result.paidSpark > 0 && (
                <span className="tabular flex items-center gap-1 rounded-full bg-[var(--spark)]/15 px-2.5 py-1 text-xs font-bold text-[var(--spark)]">
                  <SparkIcon className="size-3" aria-hidden /> +{formatSpark(result.paidSpark)}
                </span>
              )}
              {result.passed && !result.paidSpark && <span className="text-xs font-normal text-text-3">(already paid)</span>}
            </motion.div>
          )}
          {error && <motion.p initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="text-xs text-danger">{error}</motion.p>}
        </AnimatePresence>
      </div>

      {result?.passed && result.perfect && (
        <p className="mt-3 text-xs text-accent">Perfect score — the +25% bonus is in the payment above.</p>
      )}
      {result && !result.passed && (
        <p className="mt-3 text-xs leading-relaxed text-text-3">
          Wrong answers are marked above. Skim the lessons again — the reward waits for a pass, and nothing decays.
        </p>
      )}
    </motion.div>
  );
}
