// Executes every migration + seed against real Postgres (PGlite, WASM) with
// Supabase-shaped shims, then runs functional and security assertions.
//
//   node scripts/validate-db.mjs
//
// Migrations marked `-- requires: vector` are skipped (no pgvector in PGlite).
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { citext } from "@electric-sql/pglite/contrib/citext";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";

const root = path.resolve(import.meta.dirname, "..", "supabase");
const db = new PGlite({ extensions: { citext, pgcrypto } });

const SHIMS = `
create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;
create role supabase_auth_admin nologin;
create schema auth;
create schema storage;
create table auth.users (
  id uuid primary key default gen_random_uuid(),
  email text,
  raw_user_meta_data jsonb default '{}',
  raw_app_meta_data jsonb default '{}',
  email_confirmed_at timestamptz,
  created_at timestamptz default now()
);
create function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
create function auth.jwt() returns jsonb language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb, '{}'::jsonb) $$;
grant usage on schema auth to anon, authenticated, service_role;
grant execute on all functions in schema auth to anon, authenticated, service_role;
create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text, owner uuid);
alter table storage.objects enable row level security;
create function storage.foldername(name text) returns text[] language sql immutable as $$
  select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1] $$;
grant usage on schema storage to anon, authenticated;
-- Mirror Supabase's default privileges on the public schema.
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
`;

let failures = 0;
let passes = 0;
function ok(cond, label, extra = "") {
  if (cond) {
    passes++;
    console.log(`  ✓ ${label}`);
  } else {
    failures++;
    console.log(`  ✗ ${label} ${extra}`);
  }
}

async function expectError(fn, pattern, label) {
  try {
    await fn();
    ok(false, label, "(no error raised)");
  } catch (e) {
    ok(pattern.test(e.message), label, `(got: ${e.message})`);
  }
}

async function as(userId, claims = {}) {
  await db.query("reset role");
  if (userId) {
    await db.query("select set_config('request.jwt.claim.sub', $1, false), set_config('request.jwt.claims', $2, false)", [
      userId,
      JSON.stringify({ sub: userId, role: "authenticated", ...claims }),
    ]);
    await db.query("set role authenticated");
  } else {
    await db.query("select set_config('request.jwt.claim.sub', '', false), set_config('request.jwt.claims', '', false)");
    await db.query("set role anon");
  }
}

async function asSuper() {
  await db.query("reset role");
  await db.query("select set_config('request.jwt.claim.sub', '', false), set_config('request.jwt.claims', '', false)");
}

const one = async (sql, params) => (await db.query(sql, params)).rows[0];

// ── Apply schema ────────────────────────────────────────────────────────
console.log("Applying shims, migrations and seed…");
await db.exec(SHIMS);
const files = readdirSync(path.join(root, "migrations")).filter((f) => f.endsWith(".sql")).sort();
for (const f of files) {
  const sql = readFileSync(path.join(root, "migrations", f), "utf8");
  if (/^--\s*requires:\s*vector/m.test(sql)) {
    console.log(`  · ${f} (skipped: needs pgvector)`);
    continue;
  }
  try {
    await db.exec(sql);
    console.log(`  · ${f}`);
  } catch (e) {
    console.error(`\n✗ ${f} failed: ${e.message}\n${e.where ?? ""}`);
    process.exit(1);
  }
}
try {
  await db.exec(readFileSync(path.join(root, "seed.sql"), "utf8"));
  console.log("  · seed.sql");
} catch (e) {
  console.error(`\n✗ seed.sql failed: ${e.message}\n${e.where ?? ""}`);
  process.exit(1);
}

// ── Seed sanity ─────────────────────────────────────────────────────────
console.log("\nSeed");
ok((await one("select count(*)::int n from public.task_templates")).n >= 40, "≥ 40 task templates");
ok((await one("select count(*)::int n from public.task_templates where base_points <> (array[10,30,60,120,250])[difficulty]")).n === 0, "every template follows the difficulty → points table");
ok((await one("select count(distinct path)::int n from public.courses")).n === 8, "eight learning paths (§12)");
ok((await one("select count(*)::int n from public.courses c where not exists (select 1 from public.quiz_keys k join public.quizzes z on z.id = k.quiz_id where z.course_id = c.id and array_length(k.answers, 1) = jsonb_array_length(z.questions))")).n === 0, "every course has a quiz whose key matches its questions");
ok((await one("select count(*)::int n from public.casino_games")).n === 10, "ten casino games");
const ev = await db.query(`
  select b.slug, b.price, sum((e->>'weight')::numeric * r.price) / sum((e->>'weight')::numeric) as ev
    from public.loot_box_tables t
    join public.reward_items b on b.id = t.box_item_id
    cross join lateral jsonb_array_elements(t.entries) e
    join public.reward_items r on r.id = (e->>'item_id')::uuid
   group by b.slug, b.price`);
for (const row of ev.rows) {
  const ratio = Number(row.ev) / row.price;
  ok(ratio > 0.8 && ratio < 0.9, `${row.slug} EV ${(ratio * 100).toFixed(1)}% of price (target ~85%)`);
}

// ── Taper parity with lib/economy ───────────────────────────────────────
console.log("\nDaily taper parity (SQL vs. lib/economy tests)");
for (const [earned, raw, expected] of [[0, 500, 500], [1200, 100, 50], [1100, 200, 150], [2000, 400, 100], [0, 3000, 2050]]) {
  const r = await one("select public.apply_daily_taper($1, $2)::int v", [earned, raw]);
  ok(r.v === expected, `taper(${earned}, ${raw}) = ${expected}`, `(got ${r.v})`);
}
ok((await one("select public.tier_for_points(14999)::int t")).t === 2 && (await one("select public.tier_for_points(15000)::int t")).t === 3, "tier boundaries match Appendix A");

// ── Signup trigger (§10.3) ──────────────────────────────────────────────
console.log("\nSignup");
const A = (await one(`insert into auth.users (email, raw_user_meta_data, email_confirmed_at)
  values ('asha@example.com', '{"username":"asha_roots","age_confirmed":true,"terms_accepted":true,"timezone":"Asia/Kolkata"}', now())
  returning id`)).id;
const pa = await one("select * from public.profiles where id = $1", [A]);
ok(pa && pa.username === "asha_roots", "profile created with the claimed username");
ok(/^[0-9A-HJKMNP-TV-Z]{8}$/.test(pa.referral_code), `referral code is Crockford base32 (${pa.referral_code})`);
ok(pa.timezone === "Asia/Kolkata" && pa.verified_at && pa.age_confirmed_at, "timezone, verification and consent recorded");
ok((await one("select balance::int b from public.wallets where user_id = $1", [A])).b === 0, "wallet created at zero");
const seed = await one("select s.server_seed_hash, k.server_seed from public.fairness_seeds s join public.fairness_seed_secrets k on k.seed_id = s.id where s.user_id = $1", [A]);
ok(seed && seed.server_seed_hash === (await one("select encode(extensions.digest($1, 'sha256'), 'hex') h", [seed.server_seed])).h, "fairness seed committed: hash = SHA256(server_seed)");

const B = (await one(`insert into auth.users (email, raw_user_meta_data)
  values ('ben@example.com', jsonb_build_object('username','ben_grows','referral_code', lower($1::text),'age_confirmed',true,'terms_accepted',true))
  returning id`, [pa.referral_code])).id;
ok((await one("select referrer_id from public.pending_referrals where referee_id = $1", [B]))?.referrer_id === A, "referral recorded (case-insensitive code), not paid");
ok(!(await one("select verified_at from public.profiles where id = $1", [B])).verified_at, "unverified until email is confirmed");
await db.query("update auth.users set email_confirmed_at = now() where id = $1", [B]);
ok(!!(await one("select verified_at from public.profiles where id = $1", [B])).verified_at, "verification trigger marks the profile verified");

await expectError(() => db.query(`insert into auth.users (email, raw_user_meta_data) values ('c@example.com', '{"username":"Asha_Roots"}')`), /username_invalid|username_taken/, "uppercase or duplicate username refused");
await expectError(() => db.query(`insert into auth.users (email, raw_user_meta_data) values ('d@example.com', '{"username":"asha_roots"}')`), /username_taken/, "lost username race → username_taken");
await expectError(() => db.query(`insert into auth.users (email, raw_user_meta_data) values ('e@example.com', '{"username":"admin"}')`), /username_reserved/, "reserved username refused");

await as(null);
ok((await one("select public.check_username_available('asha_roots') r")).r.reason === "taken", "anon: username check reports taken");
ok((await one("select public.check_username_available('free_name') r")).r.available === true, "anon: username check reports available");
ok((await one("select count(*)::int n from public.resolve_referral_code($1)", [pa.referral_code.toLowerCase()])).n === 1, "anon: referral code resolves");
await expectError(() => db.query("select public.credit_user($1, 1000, 'admin_grant', null, null, null, '{}')", [A]), /permission denied/, "anon cannot call credit_user");

// ── Onboarding, assignment, verification (§10.5, §11) ───────────────────
console.log("\nCore loop");
await as(B);
const onb = await one("select public.complete_onboarding(array['water','energy'], 3::smallint, 'rill') r");
ok(onb.r.balance === 200, "onboarding grants 200 Spark");
const again = await one("select public.complete_onboarding(array['water'], 3::smallint, 'rill') r");
ok(again.r.balance === 200, "welcome grant is idempotent");
const assigned = (await one("select count(*)::int n, count(*) filter (where is_daily_bonus)::int b from public.user_tasks where user_id = $1", [B]));
ok(assigned.n === 6 && assigned.b === 1, `six tasks assigned, one daily bonus (got ${assigned.n}/${assigned.b})`);
ok((await one("select public.ensure_today_tasks() n")).n === 0, "ensure_today_tasks is idempotent");

await expectError(() => db.query("update public.user_tasks set state = 'verified' where user_id = $1", [B]), /permission denied/, "client cannot update user_tasks directly");
await expectError(() => db.query("update public.wallets set balance = 999999 where user_id = $1", [B]), /permission denied/, "client cannot write wallets");
await expectError(() => db.query("insert into public.ledger_entries (user_id, amount, balance_after, locked_after, reason) values ($1, 5, 5, 0, 'admin_grant')", [B]), /permission denied/, "client cannot write the ledger");
await expectError(() => db.query("select * from public.fairness_seed_secrets"), /permission denied/, "server seed secrets unreadable");
await expectError(() => db.query("select timezone from public.profiles where id = $1", [A]), /permission denied/, "private profile columns are not readable");
ok((await one("select (public.get_my_profile()).timezone tz")).tz === "UTC", "owner reads private columns via get_my_profile()");
ok((await one("select count(*)::int n from public.wallets")).n === 1, "RLS: only your own wallet is visible");
ok((await one("select count(*)::int n from public.ledger_entries where user_id = $1", [A])).n === 0, "RLS: other users' ledger invisible");

// Self-declared proof → verified, streak, referral payout.
await asSuper();
// Pick deterministically, and never the template the photo-required assertion
// below reuses: the fixture line has several checkbox tasks, so an unordered
// `limit 1` could otherwise consume "standby-off" and leave that check with a
// verified row (task_not_active instead of photo_required).
const cb = await one(`select u.id from public.user_tasks u join public.task_templates t on t.id = u.template_id
                      where u.user_id = $1 and t.proof_type in ('checkbox','none')
                        and u.state = 'active' and t.slug <> 'standby-off'
                      order by u.id limit 1`, [B]);
let cbId = cb?.id;
if (!cbId) {
  cbId = (await one(`insert into public.user_tasks (user_id, template_id, assigned_on, expires_at)
    select $1, id, public.local_today($1), now() + interval '6 hours' from public.task_templates
     where slug = 'cold-wash' returning id`, [B])).id;
}
await as(B);
// Photo proofs are mandatory for every completion now — even self-declared
// ones carry the evidence on file. The RPC only checks the path's folder.
const ver = await one("select public.submit_task_proof($1, $2) r", [cbId, JSON.stringify({ proof_url: `${B}/standby-off.jpg` })]);
ok(ver.r.outcome === "verified" && ver.r.streak === 1, `self-declared proof verifies, streak → 1 (+${ver.r.spark})`);
await expectError(() => db.query("select public.submit_task_proof($1, '{}')", [cbId]), /task_not_active/, "a verified task cannot be resubmitted");
await asSuper();
ok((await one("select balance::int b from public.wallets where user_id = $1", [A])).b === 250, "referrer paid 250 on the referee's first verified task");
ok(!!(await one("select paid_at from public.pending_referrals where referee_id = $1", [B])).paid_at, "referral marked paid exactly once");
const bBal = (await one("select balance::int b from public.wallets where user_id = $1", [B])).b;
ok(bBal === 200 + ver.r.spark + 100, `referee balance = welcome + task + referral (${bBal})`);
// Checkmark-only completion is gone: a checkbox task without a photo refuses.
const cb2 = await (async () => { await asSuper(); return taskFor(B, "standby-off"); })();
await as(B);
await expectError(() => db.query("select public.submit_task_proof($1, '{}')", [cb2]), /photo_required/, "checkbox without a photo refuses");
await asSuper();

// Timer, quiz and photo proofs.
// Reuse the row if the template was already among today's assignments.
async function taskFor(user, slug) {
  const r = await one(`with ins as (
      insert into public.user_tasks (user_id, template_id, assigned_on, expires_at)
      select $1, id, public.local_today($1), now() + interval '6 hours' from public.task_templates where slug = $2
      on conflict do nothing returning id)
    select id from ins
    union all
    select u.id from public.user_tasks u join public.task_templates t on t.id = u.template_id
     where u.user_id = $1 and t.slug = $2 and u.assigned_on = public.local_today($1)
    limit 1`, [user, slug]);
  return r?.id;
}
const timerT = await taskFor(B, "walk-errand");
const quizT = await taskFor(B, "quiz-grid-basics");
const photoT = await taskFor(B, "plant-something");
await as(B);
ok(!!timerT && !!quizT && !!photoT, "timer, quiz and photo fixtures exist");
if (timerT) {
  await expectError(() => db.query("select public.submit_task_proof($1, '{}')", [timerT]), /timer_not_started/, "timer: refuses before the server timer starts");
  await db.query("select public.start_task_timer($1)", [timerT]);
  const tr = await one("select public.submit_task_proof($1, '{}') r", [timerT]);
  ok(tr.r.outcome === "rejected" && /server counted/.test(tr.r.reason), "timer: server clock rejects an early finish");
}
if (quizT) {
  const bad = await one("select public.submit_task_proof($1, '{\"answers\":[2,2,2]}') r", [quizT]);
  ok(bad.r.outcome === "rejected", "quiz: wrong answers rejected");
  const good = await one("select public.submit_task_proof($1, '{\"answers\":[0,1,1]}') r", [quizT]);
  ok(good.r.outcome === "verified", "quiz: correct answers verified (answer key is server-only)");
}
if (photoT) {
  await expectError(() => db.query("select public.submit_task_proof($1, $2)", [photoT, JSON.stringify({ proof_url: `${A}/x.jpg` })]), /invalid_proof_path/, "photo: another user's storage path refused");
  const pr = await one("select public.submit_task_proof($1, $2) r", [photoT, JSON.stringify({ proof_url: `${B}/proof.jpg` })]);
  ok(pr.r.outcome === "review", "photo: own path → submitted for review");
}

// Pool self-assignment and the daily login.
const poolT = (await one("select id from public.task_templates where slug = 'refill-bottle'")).id;
await db.query("select public.self_assign_task($1)", [poolT]).catch(() => {});
await expectError(() => db.query("select public.self_assign_task($1)", [poolT]), /already_assigned|cooldown/, "pool: the same template can't be self-assigned twice a day");
const l1 = await one("select public.claim_daily_login() r");
const l2 = await one("select public.claim_daily_login() r");
ok(l1.r.claimed === true && l1.r.amount === 5 && l2.r.claimed === false, "daily login pays day 1 (5) once per local day");
await expectError(() => db.query("select public.change_username('ben_new')"), /insufficient_funds/, "sinks refuse to overdraw (username change costs 2,500)");
await expectError(() => db.query("select public.admin_adjust_spark($1, 1000, 'testing grant', 'GRANT 1000')", [B]), /forbidden/, "non-admins cannot grant Spark");

// Admin (owner) via app_metadata in the JWT.
await as(A, { app_metadata: { app_role: "owner" } });
await expectError(() => db.query("select public.admin_adjust_spark($1, 1000, 'testing grant', 'GRANT 999')", [B]), /confirmation_mismatch/, "admin grant requires the typed confirmation");
const g = await one("select (public.admin_adjust_spark($1, 1000, 'testing grant', 'GRANT 1000')).amount::int a", [B]);
ok(g.a === 1000, "owner grant lands on the ledger as admin_grant");
ok((await one("select count(*)::int n from public.admin_audit_log where action = 'spark.adjust'")).n === 1, "admin action audited");

// Leaderboard + integrity.
await asSuper();
await db.query("select public.refresh_weekly_scores()");
await as(B);
const board = await db.query("select * from public.get_weekly_leaderboard(10, 0)");
ok(board.rows.length >= 1 && board.rows.some((r) => r.is_viewer), "weekly leaderboard ranks the viewer");
await expectError(() => db.query("select * from public.weekly_scores"), /permission denied/, "raw weekly_scores view is not client-readable");
await asSuper();
await expectError(() => db.query("update public.ledger_entries set amount = 0"), /append-only/, "ledger is append-only, even for the owner role");
const bad = await one("select count(*)::int n from public.reconcile_ledger()");
ok(bad.n === 0, "ledger invariant holds for every account (Σ amount = balance + locked)");

// ── Feature suites ──────────────────────────────────────────────────────
// Each feature's assertions live in scripts/db-tests/<migration>-<name>.mjs
// (default export: async (harness) => void) and run in filename order, so
// features can be developed in parallel without editing this file.
{
  const { pathToFileURL } = await import("node:url");
  const dir = path.join(import.meta.dirname, "db-tests");
  const suites = readdirSync(dir).filter((f) => /^\d{4}-[a-z0-9-]+\.mjs$/.test(f)).sort();
  for (const f of suites) {
    console.log(`\n${f.replace(/\.mjs$/, "")}`);
    const mod = await import(pathToFileURL(path.join(dir, f)).href);
    try {
      await mod.default({ db, ok, expectError, as, asSuper, one });
    } catch (e) {
      ok(false, `${f} threw`, `(${e.message})`);
    }
    await asSuper();
  }
}

console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
