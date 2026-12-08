// Temporary deep check. Deleted after the run.
import { readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";

const env = {};
for (const line of readFileSync(".env.local", "utf8").split(/\r?\n/)) {
  const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
  if (m) env[m[1]] = m[2];
}
const BASE = "https://ecospark-red.vercel.app";

// 1. price latency, twice (cold + warm)
for (const label of ["cold", "warm"]) {
  const t0 = Date.now();
  const r = await fetch(`${BASE}/api/arena/price`);
  const j = await r.json();
  console.log(`price ${label}: ${r.status} ${Date.now() - t0}ms symbols=${Object.keys(j.prices ?? {}).length} sources=${Object.keys(j.sources ?? {}).length} mode=${j.mode}`);
}

// 2. secrets must never reach the browser
const home = await (await fetch(BASE)).text();
const scripts = [...home.matchAll(/src="([^"]+\.js)"/g)].map((m) => m[1]).slice(0, 12);
let leaked = 0;
const patterns = [/gsk_[A-Za-z0-9]{10}/, /sk_[A-Za-z0-9]{12}/, /up_[A-Za-z0-9]{12}/, /tvly-/, /lsv2_pt_/, /SUPABASE_SERVICE_ROLE_KEY/, /2fwzPLvDbqpsHuax/];
for (const src of scripts) {
  const body = await (await fetch(BASE + src)).text();
  for (const p of patterns) if (p.test(body)) { leaked++; console.log("LEAK in", src, p.source); }
}
console.log(`bundle scan: ${scripts.length} chunks, ${leaked} leaks`);

// 3. did the live price route write oracle ticks to the database?
const supabase = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY);
const { data: ticks, error } = await supabase
  .from("arena_oracle_ticks")
  .select("symbol, price, created_at")
  .order("created_at", { ascending: false })
  .limit(3);
console.log("latest ticks:", error ? `error ${error.message}` : ticks.map((t) => `${t.symbol}@${t.created_at}`).join(", "));

// 4. AI pool state as the deployed app sees it
const stats = await supabase.rpc("task_pool_stats").then((r) => r.data ?? r.error?.message);
console.log("pool stats:", JSON.stringify(stats));
