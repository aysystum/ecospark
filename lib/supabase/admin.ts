import "server-only";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { env } from "@/lib/env";

/**
 * Service-role client. Bypasses RLS — use only in route handlers and server
 * actions for operations the spec reserves for the server (§4.3): crediting
 * Spark, verifying tasks, marking users verified. Never import from a client
 * component; `server-only` turns that mistake into a build error.
 */
let adminClient: SupabaseClient | null = null;

export function getAdminSupabase(): SupabaseClient | null {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY ?? process.env.SUPABASE_SECRET_KEY;
  if (!env.supabaseUrl || !key) return null;
  adminClient ??= createClient(env.supabaseUrl, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return adminClient;
}
