import { Suspense } from "react";
import { connection } from "next/server";
import type { Metadata } from "next";
import Link from "next/link";
import { readDemoSession } from "@/lib/demo/session";
import { isDemoMode } from "@/lib/env";
import { getViewer } from "@/lib/data/viewer";
import { COURSES } from "@/lib/learn/catalogue";
import { readLearnState } from "@/lib/learn/demo-progress";
import { liveProgressMap } from "@/lib/learn/live";
import { CourseCover } from "@/components/learn/CourseCover";
import { Skeleton } from "@/components/ui/Skeleton";
import { PageViewTracker } from "@/components/shell/PageViewTracker";
import { recommendCourses, type CourseRecommendation } from "@/lib/learn/recommend";
import { CheckCircle2, Clock, Lock, Sparkles } from "lucide-react";
import { cn } from "@/lib/cn";

/** Per-request route: render on demand rather than blocking the prerender. */
export const instant = false;

export const metadata: Metadata = {
  title: "Learn",
  description: "Eight learning paths from Climate Foundations to Green Finance, with lessons, inline checks and quizzes.",
};

/**
 * The catalogue (§12): paths with prerequisite chains, per-lesson progress
 * from the shared demo session, and the reward each course pays once.
 */
export default function LearnPage() {
  return (
    <Suspense fallback={<LearnSkeleton />}>
      <Catalogue />
    </Suspense>
  );
}

async function Catalogue() {
  await connection();
  // Live mode reads progress under the caller's JWT; demo from the session.
  const progress: Record<string, { lessonsDone: number[]; completedAt: string | null }> = isDemoMode
    ? Object.fromEntries(Object.entries(readLearnState(await readDemoSession())).map(([slug, st]) => [slug, { lessonsDone: st.lessonsDone, completedAt: st.completedAt }]))
    : (await liveProgressMap()) ?? {};
  const safe = (slug: string) => progress[slug] ?? { lessonsDone: [], completedAt: null };

  // Prerequisite chains: a course is locked until every prerequisite is completed.
  const done = (slug: string) => progress[slug]?.completedAt != null;
  const lessonsDone = (slug: string) => progress[slug]?.lessonsDone.length ?? 0;

  const paths = [...new Set(COURSES.map((c) => c.path))];
  const viewer = await getViewer();
  const recs: CourseRecommendation[] = await recommendCourses(progress, { viewerId: viewer.id });

  return (
    <div className="mx-auto max-w-5xl px-4 pb-16 pt-6">
      <div className="glass grain relative overflow-hidden rounded-3xl p-6">
        <div aria-hidden className="absolute -right-24 -top-24 size-72 rounded-full bg-accent/10 blur-3xl" />
        <div className="relative">
          <h1 className="font-display text-2xl font-semibold tracking-tight">Learn</h1>
          <p className="mt-1 text-xs text-text-3">
            Lessons with inline knowledge checks; every course ends in a five-question quiz. Pass it and the reward lands — a perfect score adds 25%.
          </p>
        </div>
      </div>

      {recs.length > 0 && (
        <section aria-label="Recommended next" className="mt-5">
          <h2 className="flex items-center gap-2 text-sm font-semibold text-text-2">
            <Sparkles className="size-4 text-accent" aria-hidden /> Next for you
          </h2>
          <div className="mt-3 grid gap-3 sm:grid-cols-3">
            {recs.map((r) => (
              <Link
                key={r.slug}
                href={`/learn/${r.slug}`}
                className="group relative overflow-hidden rounded-3xl border border-accent/25 bg-accent/[0.05] p-4 transition-colors hover:border-accent/50"
              >
                <p className="text-sm font-semibold text-text-1">{r.title}</p>
                <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-text-2">{r.reason}</p>
                <p className="tabular mt-2 text-[0.5625rem] text-text-3">
                  {r.minutes} min · <span className="text-[var(--spark)]">{r.reward} Spark</span>
                </p>
              </Link>
            ))}
          </div>
        </section>
      )}

      {paths.map((path) => {
        const courses = COURSES.filter((c) => c.path === path);
        const pathDone = courses.every((c) => done(c.slug));
        return (
          <section key={path} className="mt-6">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-text-2">
              {path}
              {pathDone && (
                <span className="flex items-center gap-1 rounded-full bg-accent/15 px-2 py-0.5 text-[0.5625rem] font-bold uppercase tracking-wider text-accent">
                  <CheckCircle2 className="size-3" aria-hidden /> path complete
                </span>
              )}
            </h2>
            <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {courses.map((c) => {
                const locked = c.prerequisites.some((p) => !done(p));
                const started = lessonsDone(c.slug) > 0;
                const complete = done(c.slug);
                const total = c.lessons.length;
                const pct = Math.round((lessonsDone(c.slug) / total) * 100);
                return (
                  <Link
                    key={c.slug}
                    href={locked ? "#" : `/learn/${c.slug}`}
                    aria-disabled={locked}
                    className={cn(
                      "group relative overflow-hidden rounded-3xl border border-line bg-ink-2/50 p-4 transition-colors",
                      locked ? "opacity-55" : "hover:border-accent/40",
                    )}
                  >
                    <div className="flex items-start gap-3">
                      <CourseCover cover={c.cover} className="size-16 shrink-0 rounded-2xl" />
                      <div className="min-w-0 flex-1">
                        <p className="flex items-center gap-1.5 truncate text-sm font-semibold text-text-1">
                          {locked && <Lock className="size-3 shrink-0 text-text-3" aria-hidden />}
                          {c.title}
                        </p>
                        <p className="tabular mt-0.5 text-[0.5625rem] text-text-3">
                          {total} lessons · {c.minutes} min · <span className="text-[var(--spark)]">{c.reward} Spark</span>
                        </p>
                      </div>
                    </div>
                    <p className="mt-3 line-clamp-2 min-h-8 text-xs leading-relaxed text-text-3">{c.summary}</p>
                    <div className="mt-3 flex items-center justify-between">
                      <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-ink-3">
                        <div className="h-full rounded-full bg-accent transition-all" style={{ width: `${complete ? 100 : pct}%` }} />
                      </div>
                      <span className="tabular ml-3 text-[0.625rem] text-text-3">
                        {complete ? <span className="font-semibold text-accent">completed</span> : started ? `${lessonsDone(c.slug)}/${total}` : c.level}
                      </span>
                    </div>
                  </Link>
                );
              })}
            </div>
          </section>
        );
      })}

      <p className="mt-8 flex items-center justify-center gap-1.5 text-center text-[0.625rem] text-text-3">
        <Clock className="size-3" aria-hidden /> Your agent watches which categories you complete and which you avoid — its recommendations say why.
      </p>
    </div>
  );
}

function LearnSkeleton() {
  return (
    <div className="mx-auto max-w-5xl px-4 pb-16 pt-6" aria-busy="true" aria-label="Loading the catalogue">
      <Skeleton className="h-28 w-full rounded-3xl" />
      <div className="mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {Array.from({ length: 6 }, (_, i) => (
          <Skeleton key={i} className="h-44 rounded-3xl" />
        ))}
      </div>
    </div>
  );
}
