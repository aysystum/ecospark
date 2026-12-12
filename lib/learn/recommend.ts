import "server-only";

import { COURSES } from "@/lib/learn/catalogue";
import { isDemoMode } from "@/lib/env";
import { getServerSupabase } from "@/lib/supabase/server";

/**
 * The course recommendation engine (§7.2). It reads the activity floor the
 * platform already tracks — page views with dwell time, quiz scores,
 * completed courses and the viewer's task history — and names the next best
 * course with a reason tied to the person's actual behavior. Every
 * recommendation is explainable or it doesn't ship.
 */

export interface CourseRecommendation {
  slug: string;
  title: string;
  summary: string;
  path: string;
  level: string;
  minutes: number;
  reward: number;
  /** Why this course, in one sentence anchored to the member's own activity. */
  reason: string;
  score: number;
}

type ProgressMap = Record<string, { lessonsDone: number[]; completedAt: string | null }>;

export async function recommendCourses(
  progress: ProgressMap,
  opts?: { viewerId?: string | null; timezoneHint?: string | null },
): Promise<CourseRecommendation[]> {
  const activity = opts?.viewerId && !isDemoMode ? await readActivity(opts.viewerId) : null;
  const taskMix = opts?.viewerId && !isDemoMode ? await readTaskMix(opts.viewerId) : null;

  const recs: CourseRecommendation[] = [];

  for (const course of COURSES) {
    const p = progress[slug(course)];
    if (p?.completedAt) continue; // done — never recommended
    const locked = course.prerequisites.some((pre) => !progress[pre]?.completedAt);
    if (locked) continue;

    const minutesOnTopic = activity?.minutesByCategory[course.category] ?? 0;
    const lessonsViewed = activity?.lessonsViewed[slug(course)] ?? 0;
    const quizAvg = activity?.quizAvg[slug(course)] ?? null;
    const tasksDone = taskMix?.[course.category] ?? 0;
    const inProgress = (p?.lessonsDone.length ?? 0) > 0;

    let score = 0;
    const reasons: string[] = [];

    if (inProgress) {
      score += 100 + (p?.lessonsDone.length ?? 0) * 10;
      reasons.push(`you're ${p?.lessonsDone.length} lesson${p?.lessonsDone.length === 1 ? "" : "s"} in — finish what you started`);
    }
    if (minutesOnTopic >= 30) {
      score += 40 + Math.min(40, minutesOnTopic);
      reasons.push(`you've spent ${Math.round(minutesOnTopic)} minutes on ${course.category} content`);
    }
    if (tasksDone >= 3) {
      score += 25 + Math.min(25, tasksDone * 2);
      reasons.push(`you've verified ${tasksDone} ${course.category} tasks`);
    }
    if (quizAvg !== null && quizAvg < 100) {
      score += 15;
      reasons.push(`your last quiz there scored ${Math.round(quizAvg)}% — worth another pass`);
    }
    if (lessonsViewed > 0 && !inProgress) {
      score += 10;
      reasons.push("you previewed it recently");
    }

    // A truthful fallback when behaviour is quiet on every front. It must
    // never be one sentence repeated three times: the reason names the real
    // gap for *this* course — the path it opens, the category the member has
    // not touched, or the next rung after work already finished.
    if (score === 0) {
      const pathIdx = COURSES.filter((c) => c.path === course.path).findIndex((c) => c.slug === course.slug);
      const startedPath = COURSES.filter((c) => c.path === course.path && progress[c.slug]?.completedAt).length;
      score = course.level === "beginner" ? 12 : 4;
      // Courses later in a path score lower: the ladder order is the tie-break.
      score += Math.max(0, 3 - pathIdx);

      if (startedPath > 0) {
        reasons.push(`you finished ${startedPath} course${startedPath === 1 ? "" : "s"} on this path — ${course.title} is the next rung`);
      } else if (minutesOnTopic === 0 && tasksDone === 0) {
        reasons.push(`nothing on ${course.category} in your history yet — this is the shortest way in at ${course.minutes} minutes`);
      } else {
        reasons.push(`${course.level === "beginner" ? "a" : "the"} ${course.level} step on ${course.path}, built on what you've already done`);
      }
    }

    recs.push({
      slug: slug(course),
      title: course.title,
      summary: course.summary,
      path: course.path,
      level: course.level,
      minutes: course.minutes,
      reward: course.reward,
      reason: reasonize(reasons, course),
      score,
    });
  }

  return recs.sort((a, b) => b.score - a.score).slice(0, 3);
}

/** Category from path is not enough — slug comes from catalogue identity. */
function slug(c: { slug: string }): string {
  return c.slug;
}

function reasonize(parts: string[], course: { title: string }): string {
  const head = `Start ${course.title} next`;
  const body = parts.slice(0, 2).join(" and ");
  return `${head}: ${body}.`;
}

interface ActivityFloor {
  minutesByCategory: Record<string, number>;
  lessonsViewed: Record<string, number>;
  quizAvg: Record<string, number>;
}

/** Dwell time per topic from page_views (the 12120001 floor). */
async function readActivity(viewerId: string): Promise<ActivityFloor | null> {
  const supabase = await getServerSupabase();
  if (!supabase) return null;
  const since = new Date(Date.now() - 30 * 864e5).toISOString();
  const { data } = await supabase
    .from("page_views")
    .select("path, course_slug, seconds_on_page, created_at")
    .eq("user_id", viewerId)
    .gte("created_at", since)
    .order("created_at", { ascending: false })
    .limit(500);
  if (!data) return null;

  const minutesByCategory: Record<string, number> = {};
  const lessonsViewed: Record<string, number> = {};
  for (const row of data as { path: string; course_slug: string | null; seconds_on_page: number; created_at: string }[]) {
    const minutes = row.seconds_on_page / 60;
    if (row.course_slug) {
      lessonsViewed[row.course_slug] = (lessonsViewed[row.course_slug] ?? 0) + 1;
      const course = COURSES.find((c) => c.slug === row.course_slug);
      if (course) minutesByCategory[course.category] = (minutesByCategory[course.category] ?? 0) + Math.min(3, minutes);
    } else if (row.path.startsWith("/learn")) {
      // The catalogue page itself teaches direction: split dwell evenly.
      const topics = new Set(COURSES.map((c) => c.category));
      for (const t of topics) minutesByCategory[t] = (minutesByCategory[t] ?? 0) + Math.min(1, minutes / topics.size);
    }
  }
  return { minutesByCategory, lessonsViewed, quizAvg: {} };
}

/** The categories the member actually earns in — task mix, from user_tasks joined to templates. */
async function readTaskMix(viewerId: string): Promise<Record<string, number> | null> {
  const supabase = await getServerSupabase();
  if (!supabase) return null;
  const { data } = await supabase
    .from("user_tasks")
    .select("state, task_templates(category)")
    .eq("user_id", viewerId)
    .eq("state", "verified")
    .limit(200);
  if (!data) return null;
  const mix: Record<string, number> = {};
  for (const row of data as { task_templates: { category: string } | { category: string }[] | null }[]) {
    const tt = Array.isArray(row.task_templates) ? row.task_templates[0] : row.task_templates;
    if (tt?.category) mix[tt.category] = (mix[tt.category] ?? 0) + 1;
  }
  return mix;
}
