import "server-only";

import { Pool, type PoolClient } from "pg";
import { env } from "@/lib/env";

/**
 * Direct Postgres fallback (§4.3 companion). The service-role key is optional
 * by design — a fresh deployment may not have it yet — but a handful of
 * system operations must run with elevated privileges regardless: the Arena's
 * seed provisioning, the oracle's tick keeper and the staff panel's direct
 * rows. This pool runs the *same* SECURITY DEFINER RPCs those paths already
 * use, over the migration connection, server-side only. `server-only` keeps
 * it out of any client bundle.
 */

const pool = env.supabaseDbUrl ? new Pool({ connectionString: env.supabaseDbUrl, max: 4 }) : null;

/** Runs one fn with a pooled client. Null when no direct URL is configured. */
export async function withPg<T>(fn: (db: PoolClient) => Promise<T>): Promise<T | null> {
  if (!pool) return null;
  const client = await pool.connect();
  try {
    return await fn(client);
  } finally {
    client.release();
  }
}

/** Calls a single RPC and returns its first row, or null when unavailable. */
export async function callRpcRow<T>(name: string, params: unknown[]): Promise<T | null> {
  const idents = params.map((_, i) => `$${i + 1}`).join(", ");
  return withPg(async (db) => {
    const r = await db.query(`select public.${name}(${idents}) as out`, params);
    return (r.rows[0]?.out ?? null) as T | null;
  });
}
