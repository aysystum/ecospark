import "server-only";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { env, isSupabaseConfigured } from "@/lib/env";

let anonClient: SupabaseClient | null = null;

/** Cookie-less anon client for public RPCs (username check, referral lookup, impact). */
export function getAnonSupabase(): SupabaseClient | null {
  if (!isSupabaseConfigured) return null;
  anonClient ??= createClient(env.supabaseUrl, env.supabaseKey, { auth: { persistSession: false, autoRefreshToken: false } });
  return anonClient;
}
