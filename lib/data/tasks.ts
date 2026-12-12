import "server-only";

import { connection } from "next/server";
import { peekDemoSlice, readDemoSession } from "@/lib/demo/session";
import { isDemoMode } from "@/lib/env";
import { DEMO_TASKS } from "@/lib/demo/fixtures";
import { demoCompleted, type CompletedTask } from "@/lib/demo/tasks";
import { getServerSupabase } from "@/lib/supabase/server";
import type { TodayTask, Viewer } from "./types";
import { getDashboard, getViewer } from "./viewer";

export interface TasksPageData {
  viewer: Viewer;
  active: TodayTask[];
  completed: CompletedTask[];
}

export async function getTasksPage(): Promise<TasksPageData> {
  if (isDemoMode) {
    await connection();
    const [viewer, s] = await Promise.all([getViewer(), readDemoSession()]);
    // Overlay what this visitor verified in the demo session.
    const verified = peekDemoSlice(s, "tasks", () => ({ verified: {} as Record<string, { spark: number; at: string; confidence: number | null }> })).verified;
    const active = DEMO_TASKS.map((t) => (verified[t.id] ? { ...t, state: "verified" as const } : t));
    const fresh: CompletedTask[] = DEMO_TASKS.filter((t) => verified[t.id]).map((t) => ({
      id: `${t.id}-done`,
      title: t.title,
      category: t.category,
      spark: verified[t.id].spark,
      co2Grams: t.co2Grams,
      proof: t.proof,
      verifiedAt: verified[t.id].at,
      confidence: verified[t.id].confidence,
    }));
    return { viewer, active, completed: [...fresh, ...demoCompleted()] };
  }

  const [dash, supabase] = await Promise.all([getDashboard(), getServerSupabase()]);
  const viewer = dash.viewer;
  // The 30-day window is per request, never prerendered.
  await connection();
  const since = new Date(Date.now() - 30 * 864e5).toISOString();

  // No pool read: the shared line is staff-only now. Members meet tasks
  // through daily assignment and the refill, so the browser never sees which
  // templates exist beyond what they were dealt.
  const { data: done } = await supabase!
    .from("user_tasks")
    .select("id, points_awarded, resolved_at, ai_verdict, task_templates(title, category, co2_grams, proof_type)")
    .eq("user_id", viewer.id)
    .eq("state", "verified")
    .gte("resolved_at", since)
    .order("resolved_at", { ascending: false })
    .limit(200);

  return {
    viewer,
    active: dash.tasks,
    completed: (done ?? []).map((t) => {
      const tpl = (Array.isArray(t.task_templates) ? t.task_templates[0] : t.task_templates) as {
        title: string;
        category: CompletedTask["category"];
        co2_grams: number | null;
        proof_type: CompletedTask["proof"];
      };
      const verdict = t.ai_verdict as { confidence?: number } | null;
      return {
        id: t.id,
        title: tpl.title,
        category: tpl.category,
        spark: t.points_awarded ?? 0,
        co2Grams: tpl.co2_grams ?? 0,
        proof: tpl.proof_type,
        verifiedAt: t.resolved_at,
        confidence: verdict?.confidence ?? null,
      };
    }),
  };
}
