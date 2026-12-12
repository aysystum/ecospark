import { Suspense } from "react";
import { connection } from "next/server";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { isDemoMode } from "@/lib/env";
import { COURSES } from "@/lib/learn/catalogue";
import { readDemoSession } from "@/lib/demo/session";
import { readLearnState } from "@/lib/learn/demo-progress";
import { liveProgressMap } from "@/lib/learn/live";
import { CoursePlayer } from "@/components/learn/CoursePlayer";
import { Skeleton } from "@/components/ui/Skeleton";
import { PageViewTracker } from "@/components/shell/PageViewTracker";

/** Per-request route: render on demand rather than blocking the prerender. */
export const instant = false;

/**
 * The course player shell (§12). The full catalogue — including quiz
 * questions — is public data; only the answer key stays server-side, and
 * grading happens in a server action against it. Static params let the
 * shell prerender per course; the session-dependent parts stream inside.
 */
export function generateStaticParams() {
  return COURSES.map((c) => ({ slug: c.slug }));
}
export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const course = COURSES.find((c) => c.slug === slug);
  return { title: course ? `${course.title} · Learn` : "Learn" };
}

export default function CoursePage({ params }: { params: Promise<{ slug: string }> }) {
  return (
    <Suspense fallback={<CourseSkeleton />}>
      <Course params={params} />
    </Suspense>
  );
}

async function Course({ params }: { params: Promise<{ slug: string }> }) {
  await connection();
  const { slug } = await params;
  const course = COURSES.find((c) => c.slug === slug);
  if (!course) notFound();
  const live = isDemoMode ? null : await liveProgressMap();
  const progress = live
    ? live[slug] ?? { lessonsDone: [], bestScore: null, completedAt: null, attempts: 0, touchedAt: new Date().toISOString() }
    : readLearnState(await readDemoSession())[slug] ?? { lessonsDone: [], bestScore: null, completedAt: null, attempts: 0, touchedAt: new Date().toISOString() };

  return (
    <div className="mx-auto max-w-4xl px-4 pb-16 pt-6">
      <Link href="/learn" className="inline-flex items-center gap-1.5 text-sm text-text-3 transition-colors hover:text-text-1">
        <ArrowLeft className="size-4" aria-hidden /> All paths
      </Link>
      <CoursePlayer
        course={{
          slug: course.slug,
          title: course.title,
          summary: course.summary,
          cover: course.cover,
          minutes: course.minutes,
          reward: course.reward,
          level: course.level,
          lessons: course.lessons.map((l) => ({ index: l.index, title: l.title, body: l.body, minutes: l.minutes, figure: l.figure ?? null, check: l.check ?? null })),
          quiz: course.quiz.questions,
          passPct: course.quiz.passPct,
        }}
        initialLessonsDone={progress.lessonsDone}
        initialBestScore={progress.bestScore}
        completed={progress.completedAt != null}
      />
    </div>
  );
}

function CourseSkeleton() {
  return (
    <div className="mx-auto max-w-4xl px-4 pb-16 pt-6" aria-busy="true" aria-label="Loading the course">
      <Skeleton className="h-32 w-full rounded-3xl" />
      <div className="mt-5 grid gap-5 lg:grid-cols-[240px_1fr]">
        <div className="space-y-1.5">
          {Array.from({ length: 5 }, (_, i) => (
            <Skeleton key={i} className="h-12 rounded-2xl" />
          ))}
        </div>
        <Skeleton className="h-[480px] rounded-3xl" />
      </div>
    </div>
  );
}
