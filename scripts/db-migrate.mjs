// Applies supabase/migrations/* (in order) and optionally seed.sql to the
// Supabase database in SUPABASE_DB_URL. Each migration runs in its own
// transaction and is recorded, so re-running only applies what's new.
//
//   node scripts/db-migrate.mjs            # migrations only
//   node scripts/db-migrate.mjs --seed     # migrations + seed
//   node scripts/db-migrate.mjs --status   # list applied migrations
//
// Tip: the direct db.<ref>.supabase.co host is IPv6-only. On IPv4 networks
// use the Session pooler string from Project Settings → Database.
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { connect } from "./db.mjs";

const root = path.resolve(import.meta.dirname, "..", "supabase");
const args = new Set(process.argv.slice(2));
const client = await connect();

await client.query(`create schema if not exists es_meta;
  create table if not exists es_meta.migrations (name text primary key, applied_at timestamptz not null default now())`);
const applied = new Set((await client.query("select name from es_meta.migrations")).rows.map((r) => r.name));

if (args.has("--status")) {
  for (const n of [...applied].sort()) console.log("applied ", n);
  await client.end();
  process.exit(0);
}

const files = readdirSync(path.join(root, "migrations")).filter((f) => f.endsWith(".sql")).sort();
for (const f of files) {
  if (applied.has(f)) continue;
  const sql = readFileSync(path.join(root, "migrations", f), "utf8");
  process.stdout.write(`applying ${f} … `);
  try {
    await client.query("begin");
    await client.query(sql);
    await client.query("insert into es_meta.migrations (name) values ($1)", [f]);
    await client.query("commit");
    console.log("ok");
  } catch (e) {
    await client.query("rollback");
    console.log("FAILED");
    console.error(e.message, e.where ?? "");
    await client.end();
    process.exit(1);
  }
}

if (args.has("--seed")) {
  process.stdout.write("applying seed.sql … ");
  await client.query(readFileSync(path.join(root, "seed.sql"), "utf8"));
  console.log("ok");
}

await client.end();
console.log("database is up to date");
