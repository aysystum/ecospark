// Tiny Postgres helper for local scripts. Reads SUPABASE_DB_URL from
// .env.local (never bundled into the app).
import { readFileSync } from "node:fs";
import path from "node:path";
import pg from "pg";

export function loadEnv() {
  const file = path.resolve(import.meta.dirname, "..", ".env.local");
  const env = {};
  for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m) env[m[1]] = m[2];
  }
  return env;
}

export async function connect() {
  const env = loadEnv();
  const url = process.env.SUPABASE_DB_URL ?? env.SUPABASE_DB_URL;
  if (!url) throw new Error("SUPABASE_DB_URL missing from .env.local");
  const client = new pg.Client({ connectionString: url, ssl: { rejectUnauthorized: false }, connectionTimeoutMillis: 15000 });
  await client.connect();
  return client;
}
