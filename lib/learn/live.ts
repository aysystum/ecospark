import "server-only";

import { getServerSupabase } from "@/lib/supabase/server";

/**
 * Live Learn data access (§12) — reads under the caller's own JWT with the
 * same RPCs the SQL grants to `authenticated`. Progress shape matches
 * lib/learn/demo-progress so the pages never branch on mode.
 */

export interface LiveCourseProgress {
  lessonsDone: number[];
  bestScore: number | null;
  completedAt: string | null;
  attempts: number;
  touchedAt: string;
}

export type LiveProgressMap = Record<string, LiveCourseProgress>;

/** Every course's progress for the signed-in user, keyed by slug. */
export async function liveProgressMap(): Promise<LiveProgressMap | null> {
  const supabase = await getServerSupabase();
  if (!supabase) return null;
  const [{ data: progress, error }, { data: courses }] = await Promise.all([
    supabase
      .from("user_course_progress")
      .select("score, state, completed_at, updated_at, courses!inner(slug), lessons(order_index)")
      .order("updated_at", { ascending: false }),
    supabase.from("courses").select("id, slug"),
  ]);
  if (error || !courses) return null;
  const slugById = new Map((courses as { id: string; slug: string }[]).map((c) => [c.id, c.slug]));
  const map: LiveProgressMap = {};
  for (const row of ((progress ?? []) as unknown) as { score: number | null; state: string; completed_at: string | null; updated_at: string; courses: { slug: string }; lessons: { order_index: number } | null }[]) {
    const slug = row.courses?.slug;
    if (!slug || !slugById.has(slug)) continue;
    const entry = (map[slug] ??= { lessonsDone: [], bestScore: null, completedAt: null, attempts: 0, touchedAt: row.updated_at });
    entry.attempts += 1;
    if (row.updated_at > entry.touchedAt) entry.touchedAt = row.updated_at;
    if (row.state === "completed" && !row.lessons) {
      // The course-level row (lesson_id null): quiz result.
      entry.completedAt = row.completed_at;
      if (row.score != null && (entry.bestScore == null || row.score > entry.bestScore)) entry.bestScore = row.score;
    } else if (row.lessons && row.state === "completed") {
      entry.lessonsDone.push(row.lessons.order_index);
    }
  }
  return map;
}

export async function resolveCourseId(slug: string): Promise<string | null> {
  const supabase = await getServerSupabase();
  if (!supabase) return null;
  const { data } = await supabase.from("courses").select("id").eq("slug", slug).maybeSingle();
  return (data as { id: string } | null)?.id ?? null;
}

export async function resolveLessonId(slug: string, orderIndex: number): Promise<string | null> {
  const supabase = await getServerSupabase();
  if (!supabase) return null;
  const courseId = await resolveCourseId(slug);
  if (!courseId) return null;
  const { data } = await supabase.from("lessons").select("id").eq("course_id", courseId).eq("order_index", orderIndex).maybeSingle();
  return (data as { id: string } | null)?.id ?? null;
}
