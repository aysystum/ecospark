// Generates supabase/migrations/20261202001650_learn_content.sql from the
// TypeScript catalogue, so live Learn content can never drift from demo mode.
//
//   node --no-warnings --import ./scripts/ts-resolve.mjs scripts/build-learn-seed.mts
//
// Node ≥ 23 runs this TypeScript directly (type stripping). The migration is
// idempotent: it upserts courses, lessons, quizzes and answer keys by slug,
// and replaces quiz questions/keys so edits to the catalogue propagate. It
// also writes Learn's earned reward items (course titles, path frames and
// titles) and the advanced task templates that courses unlock.
import { writeFileSync } from "node:fs";
import path from "node:path";
import { COURSES } from "../lib/learn/catalogue.ts";
import { QUIZ_KEYS } from "../lib/learn/answer-keys.ts";
import { ADVANCED_TASKS, learnRewardItems } from "../lib/learn/unlocks.ts";

/** Same table as lib/economy (difficulty 1..5 → base points). Kept literal so this script has no @/ imports. */
const POINTS = [10, 30, 60, 120, 250] as const;

const q = (s: string) => `'${s.replaceAll("'", "''")}'`;
const j = (v: unknown) => `${q(JSON.stringify(v))}::jsonb`;

const lines: string[] = [];
lines.push(
  "-- ════════════════════════════════════════════════════════════════════════",
  "-- EcoSpark v2 · 1650 · Learn content (spec §12) — GENERATED, do not edit.",
  "--",
  "-- Source of truth: lib/learn/catalogue.ts and lib/learn/answer-keys.ts.",
  "-- Regenerate with: node scripts/build-learn-seed.mts",
  "--",
  "-- Upserts every course, lesson, end-of-course quiz and answer key by slug,",
  "-- so re-running it after a catalogue edit updates live content in place.",
  "-- Progress rows reference lesson ids, which are preserved on update.",
  "-- ════════════════════════════════════════════════════════════════════════",
  "",
  "-- Courses.",
  "insert into public.courses (slug, path, title, summary, cover, category, level, duration_min, points_reward, order_index) values",
);
lines.push(
  COURSES.map(
    (c, i) =>
      `  (${q(c.slug)}, ${q(c.path)}, ${q(c.title)}, ${q(c.summary)}, ${j(c.cover)}, ${q(c.category)}, ${q(c.level)}, ${c.minutes}, ${c.reward}, ${i + 1})`,
  ).join(",\n") +
    "\non conflict (slug) do update set path = excluded.path, title = excluded.title, summary = excluded.summary, cover = excluded.cover,\n" +
    "  category = excluded.category, level = excluded.level, duration_min = excluded.duration_min,\n" +
    "  points_reward = excluded.points_reward, order_index = excluded.order_index;",
  "",
  "-- Prerequisite chains, resolved from slugs to ids.",
);
for (const c of COURSES) {
  const pre = c.prerequisites.length
    ? `array(select id from public.courses where slug in (${c.prerequisites.map(q).join(", ")}))`
    : "'{}'::uuid[]";
  lines.push(`update public.courses set prerequisites = ${pre} where slug = ${q(c.slug)};`);
}

lines.push("", "-- Lessons (bodies are lightweight markdown; figures render client-side).");
lines.push("insert into public.lessons (course_id, order_index, title, body_mdx, media, duration_min)");
lines.push("select c.id, l.ord, l.title, l.body, l.media, l.dur from public.courses c");
lines.push("join (values");
const lessonRows: string[] = [];
for (const c of COURSES)
  for (const l of c.lessons) {
    const media = l.figure || l.check ? [{ ...(l.figure ? { figure: l.figure } : {}), ...(l.check ? { check: l.check } : {}) }] : [];
    lessonRows.push(`  (${q(c.slug)}, ${l.index}, ${q(l.title)}, ${q(l.body)}, ${j(media)}, ${l.minutes})`);
  }
lines.push(lessonRows.join(",\n"));
lines.push(") as l(slug, ord, title, body, media, dur) on l.slug = c.slug");
lines.push("on conflict (course_id, order_index) do update set title = excluded.title, body_mdx = excluded.body_mdx,");
lines.push("  media = excluded.media, duration_min = excluded.duration_min;");

lines.push("", "-- Lessons dropped from the catalogue disappear from live content too.");
lines.push("delete from public.lessons l using public.courses c where c.id = l.course_id and (c.slug, l.order_index) not in (");
lines.push(COURSES.flatMap((c) => c.lessons.map((l) => `  (${q(c.slug)}, ${l.index})`)).join(",\n"));
lines.push(");");

lines.push("", "-- One end-of-course quiz per course (questions public, answers private).");
for (const c of COURSES) {
  lines.push(
    `insert into public.quizzes (course_id, questions, pass_pct) select id, ${j(c.quiz.questions)}, ${c.quiz.passPct} from public.courses where slug = ${q(c.slug)}`,
    `  and not exists (select 1 from public.quizzes z where z.course_id = public.courses.id);`,
    `update public.quizzes z set questions = ${j(c.quiz.questions)}, pass_pct = ${c.quiz.passPct} from public.courses c where c.id = z.course_id and c.slug = ${q(c.slug)};`,
  );
}

lines.push("", "insert into public.quiz_keys (quiz_id, answers)");
lines.push("select z.id, k.answers from public.quizzes z join public.courses c on c.id = z.course_id");
lines.push("join (values");
lines.push(
  COURSES.map((c) => {
    const key = QUIZ_KEYS[c.slug];
    if (!key || key.length !== c.quiz.questions.length) throw new Error(`answer key for ${c.slug} doesn't match its quiz`);
    return `  (${q(c.slug)}, array[${key.join(",")}]::smallint[])`;
  }).join(",\n"),
);
lines.push(") as k(slug, answers) on k.slug = c.slug");
lines.push("on conflict (quiz_id) do update set answers = excluded.answers;");

lines.push("", "-- Earned Learn cosmetics: never sold (purchasable false, no price).");
lines.push("insert into public.reward_items (slug, name, description, type, rarity, price, data, purchasable) values");
lines.push(
  learnRewardItems()
    .map((r) => `  (${q(r.slug)}, ${q(r.name)}, ${q(r.description)}, ${q(r.type)}, ${q(r.rarity)}, null, ${j(r.data)}, false)`)
    .join(",\n"),
);
lines.push("on conflict (slug) do update set name = excluded.name, description = excluded.description, rarity = excluded.rarity, data = excluded.data;");

lines.push("", "-- Advanced task templates that a course opens in the user's pool (§12).");
lines.push("insert into public.task_templates (slug, title, description, category, difficulty, base_points, co2_grams, proof_type, proof_hint, origin) values");
lines.push(
  ADVANCED_TASKS.map(
    (t) =>
      `  (${q(t.slug)}, ${q(t.title)}, ${q(t.description)}, ${q(t.category)}, ${t.difficulty}, ${POINTS[t.difficulty - 1]}, ${t.co2Grams}, ${q(t.proof)}, ${q(t.proofHint)}, 'curated')`,
  ).join(",\n"),
);
lines.push("on conflict (slug) do update set title = excluded.title, description = excluded.description, difficulty = excluded.difficulty,");
lines.push("  base_points = excluded.base_points, co2_grams = excluded.co2_grams, proof_type = excluded.proof_type, proof_hint = excluded.proof_hint;");
lines.push("update public.task_templates t set requires_course = c.id from public.courses c, (values");
lines.push(ADVANCED_TASKS.map((t) => `  (${q(t.slug)}, ${q(t.course)})`).join(",\n"));
lines.push(") as m(task, course) where t.slug = m.task and c.slug = m.course;");
lines.push("");

const out = path.join(import.meta.dirname, "..", "supabase", "migrations", "20261202001650_learn_content.sql");
writeFileSync(out, lines.join("\n"));
console.log(`wrote ${path.relative(process.cwd(), out)}: ${COURSES.length} courses, ${COURSES.reduce((n, c) => n + c.lessons.length, 0)} lessons`);
