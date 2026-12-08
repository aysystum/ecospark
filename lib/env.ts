/**
 * Environment access. Public values are inlined at build time by Next; the
 * service-role key and the direct database URL are only ever read on the
 * server (see lib/supabase/admin.ts and lib/supabase/dbpg.ts).
 *
 * Supabase renamed the public key from "anon" to "publishable" in 2025; both
 * names are accepted so either dashboard generation works.
 */
export const env = {
  siteUrl: process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000",
  supabaseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL ?? "",
  supabaseKey: process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "",
  /** Session-pooler connection string. Server-only: powers the direct-Postgres
   * fallback for system operations when no service-role key is configured. */
  supabaseDbUrl: process.env.SUPABASE_DB_URL ?? process.env.DIRECT_URL ?? "",
} as const;

/**
 * Demo mode: when Supabase is not configured the app still renders, backed by
 * a fixture user, so the product can be reviewed before credentials exist.
 * Demo mode is impossible once a real project is configured.
 */
// NEXT_PUBLIC_FORCE_DEMO=1 keeps demo mode on even with credentials present —
// useful while a project is provisioning or unreachable.
export const isSupabaseConfigured = Boolean(env.supabaseUrl && env.supabaseKey) && process.env.NEXT_PUBLIC_FORCE_DEMO !== "1";
export const isDemoMode = !isSupabaseConfigured;
