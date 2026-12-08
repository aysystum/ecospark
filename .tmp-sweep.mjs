// Temporary live sweep. Deleted after the run.
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";

const env = {};
for (const line of readFileSync(".env.local", "utf8").split(/\r?\n/)) {
  const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
  if (m) env[m[1]] = m[2];
}
const BASE = "https://ecospark-red.vercel.app";

function walk(dir, out = []) {
  for (const e of readdirSync(dir)) {
    const p = path.join(dir, e);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (e === "page.tsx") out.push(p);
  }
  return out;
}

const routes = walk("app")
  .map((f) => f.split(path.sep).join("/").replace(/^app/, "").replace(/\/page\.tsx$/, ""))
  .map((r) => r.replace(/\/\([^)]+\)/g, "") || "/")
  .map((r) => r.replace(/\[username\]/g, "testgrow").replace(/\[[^\]]+\]/g, ""))
  .sort();

const login = await fetch(`${env.NEXT_PUBLIC_SUPABASE_URL}/auth/v1/token?grant_type=password`, {
  method: "POST",
  headers: { apikey: env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, "content-type": "application/json" },
  body: JSON.stringify({ email: "staff@ecospark.game", password: "EcoSpark-Staff-2026!" }),
});
const s = await login.json();
const ref = new URL(env.NEXT_PUBLIC_SUPABASE_URL).hostname.split(".")[0];
const cookie = `sb-${ref}-auth-token=base64-${Buffer.from(JSON.stringify(s)).toString("base64url")}`;

const bad = [];
for (const r of routes) {
  const t0 = Date.now();
  let status = 0;
  let size = 0;
  let marker = false;
  let loc = "";
  try {
    const res = await fetch(BASE + r, { redirect: "manual", headers: { cookie } });
    status = res.status;
    loc = res.headers.get("location") ?? "";
    const text = status === 200 ? await res.text() : "";
    size = text.length;
    marker = /Application error|Internal Server Error|Unhandled Runtime|This page could not be found/i.test(text);
  } catch {
    status = -1;
  }
  if (status !== 200 || marker) bad.push({ r, status, loc, marker });
  console.log(`${String(status).padEnd(4)} ${r.padEnd(28)} ${String(size).padStart(7)}b ${Date.now() - t0}ms ${marker ? "MARKER" : ""} ${loc ? "-> " + loc : ""}`);
}
console.log(`\n${routes.length} routes, ${bad.length} not 200`);

console.log("\n=== APIs ===");
for (const api of ["/api/news", "/api/news?topic=climate", "/api/arena/price", "/api/arena/market?all=1"]) {
  const t0 = Date.now();
  const res = await fetch(BASE + api, { headers: { cookie } });
  const j = await res.json().catch(() => ({}));
  const what = api.includes("news")
    ? `articles=${(j.articles ?? []).length} degraded=${j.degraded ?? false}${j.message ? " " + j.message.slice(0, 40) : ""}`
    : api.includes("price")
      ? `prices=${Object.keys(j.prices ?? {}).length}`
      : `quotes=${Object.keys(j.quotes ?? {}).length}`;
  console.log(`${res.status} ${Date.now() - t0}ms ${api.padEnd(30)} ${what}`);
}

const chat = await fetch(`${BASE}/api/agent/chat`, {
  method: "POST",
  headers: { cookie, "content-type": "application/json" },
  body: JSON.stringify({ message: "One thing I can do in five minutes?" }),
});
const t = await chat.text();
console.log(`chat ${chat.status} provider=${chat.headers.get("x-agent-provider")} :: ${t.slice(0, 110).replace(/\s+/g, " ")}`);
