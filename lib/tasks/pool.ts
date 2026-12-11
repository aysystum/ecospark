import "server-only";

import { z } from "zod";
import { completeJson } from "@/lib/agent/providers/registry";
import { env, isDemoMode } from "@/lib/env";
import { callRpcRow, withPg } from "@/lib/supabase/dbpg";
import { DUPLICATE_AT, pairSimilarity, slugFor, type PoolTemplateRow } from "@/lib/tasks/dedupe";

export type { DuplicateGroup, PoolTemplateRow } from "@/lib/tasks/dedupe";

/**
 * The task pool (§11) is generated, curated and de-duplicated here.
 *
 * Every new task arrives through the model registry, which walks an ordered
 * fallback chain (Groq → Radium → Upstage by priority) with a circuit breaker
 * per provider — a provider outage costs a retry, not a task.
 *
 * Nothing the model returns is trusted: the shape is validated, points and CO₂
 * are bounded here, slugs are made unique, plan-style drafts are refused, and
 * every draft is compared against the whole existing pool before it may enter
 * the line. Repeats are reported, never silently inserted twice.
 */

export const TASK_CATEGORIES = ["energy", "water", "waste", "transport", "food", "nature", "community", "learning"] as const;
export type TaskCategory = (typeof TASK_CATEGORIES)[number];

const PROOF_TYPES = ["checkbox", "photo", "timer", "receipt"] as const;

/** Points come from difficulty, exactly as the curated seed does. */
const POINTS_FOR_DIFFICULTY: Record<number, number> = { 1: 10, 2: 30, 3: 60, 4: 120, 5: 250 };

/** Below this the pool cannot carry the world for long. */
export const POOL_FLOOR = 30;
/** Per recently active grower, how much line to keep ahead of them. */
const TASKS_PER_GROWER = 12;
const POOL_CEILING = 400;
/** A verification count divisible by this triggers a top-up check. */
const GROW_EVERY = 5;
/** Don't hammer the model when many people verify at once. */
const GROW_COOLDOWN_MS = 5 * 60_000;

export interface PoolStats {
  total: number;
  active: number;
  ai: number;
  drafts: number;
  flagged: number;
  photo: number;
  assigned: number;
  completed: number;
  waiting: number;
  last_ai_at: string | null;
}

export interface GenerateResult {
  ok: boolean;
  added: number;
  skipped: number;
  provider: string | null;
  model: string | null;
  message?: string;
  tasks: { id: string; title: string; category: string; difficulty: number }[];
}

/* ── Reads ────────────────────────────────────────────────────────────── */

const TEMPLATE_COLUMNS =
  "id, slug, title, description, category, difficulty, base_points, co2_grams, proof_type, proof_hint, proof_config, cooldown_hours, origin, status, pool_seq, times_assigned, times_completed, created_at, duplicate_of";

/** Reads run over the direct connection: the pool is server-only state. */
export async function listPoolTemplates(limit = 400): Promise<PoolTemplateRow[]> {
  const rows = await withPg(async (db) => {
    const r = await db.query(`select ${TEMPLATE_COLUMNS} from public.task_templates order by pool_seq limit $1`, [limit]);
    return r.rows as PoolTemplateRow[];
  });
  return rows ?? [];
}

export async function poolStats(): Promise<PoolStats | null> {
  return callRpcRow<PoolStats>("task_pool_stats", []);
}

/* ── Generation ───────────────────────────────────────────────────────── */

const DraftSchema = z.object({
  title: z.string().min(8).max(90),
  description: z.string().min(30).max(420),
  category: z.enum(TASK_CATEGORIES),
  difficulty: z.number().int().min(1).max(5),
  proof_type: z.enum(PROOF_TYPES),
  proof_hint: z.string().min(4).max(140),
  proof_seconds: z.number().int().min(0).max(3600),
  co2_grams: z.number().int().min(0).max(20000),
  impact_source: z.string().max(180),
  cooldown_hours: z.number().int().min(0).max(720),
});

const BatchSchema = z.object({
  tasks: z.array(DraftSchema).min(1).max(12),
});

const SYSTEM = {
  stable: [
    "You are the task designer for EcoSpark, a sustainability app where people earn Spark for real-world actions.",
    "Each task is something a person physically does today, at home, at work or on their street, and can prove with one photo, one receipt, a server-timed duration or an honest tick.",
    "Every task must be concrete and different from everything already in the pool.",
    "Rules:",
    "- title: an imperative action, 8-90 characters, plain English, no trailing period, no emoji, ASCII only.",
    "- description: 30-420 characters in second person: exactly what to do, and what counts. No policy claims, no statistics.",
    "- category: one of energy, water, waste, transport, food, nature, community, learning.",
    "- difficulty: 1 (anyone, today) to 5 (a real project).",
    "- proof_type: checkbox self-declared, photo visual proof, receipt a purchase or ticket, timer a duration.",
    "- proof_hint: what the photo or receipt must show; 'Self-declared' for checkbox; 'N-minute timer, server-verified' for timer.",
    "- proof_seconds: the timer length for proof_type timer (600-3600), otherwise 0.",
    "- co2_grams: realistic avoided emissions for this action, 0 when there is no carbon claim.",
    "- impact_source: a short citation or method note, at most 180 characters.",
    "- cooldown_hours: how long before the same person sees it again, 24 to 720.",
    "Never write plans, intentions, pledges, reading lists, research or quizzes: the person must be able to finish it and photograph the finished result.",
    "Never write a task about geo check-ins or a quiz. Never repeat or paraphrase a task already in the pool.",
  ].join("\n"),
  context: "The result is machine-checked, and a human sees every photo you fail to make specific. Return only the JSON object the schema asks for.",
};

/** Model prose often arrives with typographic dashes and quotes; the app is ASCII. */
function tidy(text: string): string {
  return text
    .replace(/[\u2010-\u2015\u2212]/g, "-")
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\u2026/g, "...")
    .replace(/\u00a0/g, " ")
    .replace(/[^\x20-\x7E]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

const PLAN_STYLE = /^(plan|planning|consider|think about|think of|research|read about|learn about|pledge|commit to|decide|look into|start planning)\b/i;
const PROSE_RISK = /\b(screenshot|download|sign up for a newsletter|follow an account)\b/i;
/** Passive consumption and posting are not verifiable real-world action. */
const NOT_AN_ACTION = /\b(quiz|documentary|movie|film|podcast|ebook|article|blog post|post about|thank-you note|newsletter|subscribe|follow|watch|read|listen)\b/i;

/** A draft must be a finished action with provable evidence. */
function acceptableDraft(d: { title: string; description: string; proof_hint: string; proof_type: string }): string | null {
  if (PLAN_STYLE.test(d.title)) return "plan-style task";
  if (NOT_AN_ACTION.test(d.title)) return "consumption or posting";
  if (PROSE_RISK.test(d.description)) return "unprovable evidence";
  if (d.proof_type === "timer" && !/timer/i.test(d.proof_hint)) return "timer without a timer hint";
  return null;
}

export async function generatePoolTasks(opts: { count?: number; actorId?: string | null } = {}): Promise<GenerateResult> {
  const count = Math.max(1, Math.min(12, opts.count ?? 8));
  const empty = { added: 0, skipped: 0, provider: null, model: null, tasks: [] as GenerateResult["tasks"] };
  if (isDemoMode) return { ok: false, ...empty, message: "Task generation needs the live backend." };
  if (!env.supabaseDbUrl) return { ok: false, ...empty, message: "The database connection is not configured." };

  const existing = await listPoolTemplates(400);
  const existingSlugs = new Set(existing.map((e) => e.slug));
  const known = existing.filter((e) => e.status !== "retired").map((e) => ({ title: e.title, description: e.description }));
  const existingTitles = known.map((k) => k.title);

  const categoryCounts = new Map<string, number>();
  for (const e of existing.filter((x) => x.status === "active")) categoryCounts.set(e.category, (categoryCounts.get(e.category) ?? 0) + 1);
  const thinnest = [...TASK_CATEGORIES].sort((a, b) => (categoryCounts.get(a) ?? 0) - (categoryCounts.get(b) ?? 0));

  const userPrompt = [
    `Write ${count} new tasks.`,
    `The pool is thinnest in: ${thinnest.slice(0, 4).join(", ")}. Weight the batch toward those categories.`,
    "Spread difficulty across 1-4, and make at least half of them proof_type photo or checkbox.",
    "Each one must be finishable in one sitting and photographable as a finished result.",
    existingTitles.length > 0 ? `Already in the pool (never duplicate or paraphrase):\n- ${existingTitles.slice(-120).join("\n- ")}` : "",
  ]
    .filter(Boolean)
    .join("\n\n");

  const completion = await completeJson("generate_tasks", BatchSchema, {
    system: SYSTEM,
    messages: [{ role: "user", content: userPrompt }],
  });
  if (!completion) {
    return { ok: false, ...empty, message: "Every AI provider was unavailable. Try again in a minute." };
  }

  const accepted: { row: Record<string, unknown> }[] = [];
  const seen = [...known];
  let skipped = 0;

  for (const raw of completion.value.tasks) {
    const draft = {
      ...raw,
      title: tidy(raw.title),
      description: tidy(raw.description),
      proof_hint: tidy(raw.proof_hint),
      impact_source: tidy(raw.impact_source),
    };
    if (draft.title.length < 8 || draft.description.length < 30) {
      skipped += 1;
      continue;
    }
    if (acceptableDraft(draft)) {
      skipped += 1;
      continue;
    }
    const nearest = seen.reduce((max, t) => Math.max(max, pairSimilarity(draft, t)), 0);
    if (nearest >= DUPLICATE_AT) {
      skipped += 1;
      continue;
    }

    const slug = uniqueSlug(draft.title, existingSlugs);
    existingSlugs.add(slug);
    seen.push({ title: draft.title, description: draft.description });
    const timer = draft.proof_type === "timer";

    accepted.push({
      row: {
        slug,
        title: draft.title,
        description: draft.description,
        category: draft.category,
        difficulty: draft.difficulty,
        base_points: POINTS_FOR_DIFFICULTY[draft.difficulty] ?? 30,
        co2_grams: draft.co2_grams,
        impact_source: draft.impact_source || null,
        proof_type: draft.proof_type,
        proof_hint: draft.proof_hint,
        proof_config: timer ? { min_seconds: Math.max(600, draft.proof_seconds) } : {},
        cooldown_hours: draft.cooldown_hours,
        origin: "ai",
        status: "active",
        generated_by: opts.actorId ?? null,
      },
    });
  }

  if (accepted.length === 0) {
    return {
      ok: true,
      added: 0,
      skipped,
      provider: completion.provider.label,
      model: completion.model,
      message: `The model returned ${completion.value.tasks.length} drafts and none of them were both new and provable.`,
      tasks: [],
    };
  }

  const inserted = await withPg(async (db) => {
    const out: GenerateResult["tasks"] = [];
    for (const { row } of accepted) {
      const r = await db.query(
        `insert into public.task_templates
           (slug, title, description, category, difficulty, base_points, co2_grams, impact_source,
            proof_type, proof_hint, proof_config, cooldown_hours, origin, status, generated_by)
         values ($1, $2, $3, $4::public.task_category, $5, $6, $7, $8,
                 $9::public.proof_type, $10, $11::jsonb, $12, $13, $14, $15)
         returning id, title, category, difficulty`,
        [
          row.slug,
          row.title,
          row.description,
          row.category,
          row.difficulty,
          row.base_points,
          row.co2_grams,
          row.impact_source,
          row.proof_type,
          row.proof_hint,
          JSON.stringify(row.proof_config),
          row.cooldown_hours,
          row.origin,
          row.status,
          row.generated_by,
        ],
      );
      out.push(r.rows[0] as GenerateResult["tasks"][number]);
    }
    return out;
  });

  if (!inserted) {
    return { ok: false, ...empty, skipped, provider: completion.provider.label, model: completion.model, message: "Could not reach the database to save the tasks." };
  }

  return {
    ok: true,
    added: inserted.length,
    skipped,
    provider: completion.provider.label,
    model: completion.model,
    tasks: inserted,
  };
}

function uniqueSlug(title: string, taken: Set<string>): string {
  const safe = slugFor(title);
  if (!taken.has(safe)) return safe;
  for (let i = 2; i < 100; i += 1) {
    const candidate = `${safe.slice(0, 74)}-${i}`;
    if (!taken.has(candidate)) return candidate;
  }
  return `${safe.slice(0, 60)}-${Date.now().toString(36)}`;
}

/* ── Maintenance ──────────────────────────────────────────────────────── */

export interface RemoveResult {
  removed: number;
  flagged: number;
  message?: string;
}

/**
 * Takes duplicates out of the line. A template nobody has been assigned is
 * deleted outright; one with history is flagged instead, so past submissions
 * keep their foreign key.
 */
export async function removeDuplicatePairs(pairs: { templateId: string; keepId: string }[]): Promise<RemoveResult> {
  if (!env.supabaseDbUrl) return { removed: 0, flagged: 0, message: "The database connection is not configured." };
  const result = await withPg(async (db) => {
    let removed = 0;
    let flagged = 0;
    for (const pair of pairs.slice(0, 200)) {
      if (!pair.templateId || !pair.keepId || pair.templateId === pair.keepId) continue;
      const refs = await db.query("select count(*)::int as n from public.user_tasks where template_id = $1", [pair.templateId]);
      if ((refs.rows[0]?.n ?? 0) === 0) {
        const d = await db.query("delete from public.task_templates where id = $1 and status <> 'retired'", [pair.templateId]);
        removed += d.rowCount ?? 0;
        continue;
      }
      const u = await db.query(
        "update public.task_templates set status = 'flagged_duplicate', duplicate_of = $2 where id = $1 and status <> 'retired'",
        [pair.templateId, pair.keepId],
      );
      flagged += u.rowCount ?? 0;
    }
    return { removed, flagged };
  });
  return result ?? { removed: 0, flagged: 0, message: "Could not reach the database." };
}

let lastGrowAttempt = 0;

/** How much line to keep ahead of the people actually working through it. */
async function poolFloor(): Promise<number> {
  const demand = await withPg(async (db) => {
    const r = await db.query(
      "select count(distinct user_id)::int as n from public.user_tasks where state = 'verified' and resolved_at > now() - interval '7 days'",
    );
    return (r.rows[0]?.n ?? 0) as number;
  });
  return Math.min(POOL_CEILING, Math.max(POOL_FLOOR, TASKS_PER_GROWER * (demand ?? 0)));
}

/**
 * Called after a proof is verified. Every fifth verified task checks whether
 * the line can still carry the people walking it, and tops it up if not — the
 * floor grows with the number of active growers, so the pool never ends
 * abruptly for the person behind you.
 */
export async function maybeGrowPool(verifiedCount: number): Promise<void> {
  if (isDemoMode) return;
  if (verifiedCount <= 0 || verifiedCount % GROW_EVERY !== 0) return;
  if (Date.now() - lastGrowAttempt < GROW_COOLDOWN_MS) return;
  lastGrowAttempt = Date.now();

  const [stats, floor] = await Promise.all([poolStats(), poolFloor()]);
  if (!stats || stats.active >= floor) return;
  const batch = Math.max(4, Math.min(12, floor - stats.active));
  const result = await generatePoolTasks({ count: batch });
  if (result.ok && result.added > 0) {
    console.info(`[tasks] pool topped up with ${result.added} tasks via ${result.provider}/${result.model}`);
  }
}
