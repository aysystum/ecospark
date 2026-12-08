import "server-only";

import { createClient } from "@supabase/supabase-js";
import { cacheLife, cacheTag } from "next/cache";
import { env, isSupabaseConfigured } from "@/lib/env";

export interface ImpactStats {
  tasksVerified: number;
  co2Grams: number;
  activeUsers7d: number;
}

/**
 * Platform impact for the landing counter (§9.2) — a cached aggregate from
 * `public_impact_stats()`, never a fabricated number. Returns null before the
 * backend is connected, and the UI says so honestly.
 */
export async function getImpactStats(): Promise<ImpactStats | null> {
  "use cache";
  cacheLife("minutes");
  cacheTag("impact");

  if (!isSupabaseConfigured) return null;
  try {
    const anon = createClient(env.supabaseUrl, env.supabaseKey, { auth: { persistSession: false } });
    const { data, error } = await anon.rpc("public_impact_stats");
    if (error || !data) return null;
    const d = data as { tasks_verified?: number; co2_grams?: number; active_users_7d?: number };
    return {
      tasksVerified: Number(d.tasks_verified ?? 0),
      co2Grams: Number(d.co2_grams ?? 0),
      activeUsers7d: Number(d.active_users_7d ?? 0),
    };
  } catch {
    return null;
  }
}
