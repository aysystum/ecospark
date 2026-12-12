/**
 * Duplicate detection for the task pool (§11).
 *
 * Pure functions, no server imports: the admin's duplicate report, the insert
 * guard in generation and the unit tests all use exactly this logic, so a task
 * that would be flagged after the fact is also refused before it is written.
 */

export interface PoolTemplateRow {
  id: string;
  slug: string;
  title: string;
  description: string;
  category: string;
  difficulty: number;
  base_points: number;
  co2_grams: number;
  proof_type: string;
  proof_hint: string | null;
  proof_config?: Record<string, unknown> | null;
  cooldown_hours: number;
  origin: string;
  status: string;
  pool_seq: number;
  times_assigned: number;
  times_completed: number;
  created_at: string;
  duplicate_of: string | null;
}

export interface DuplicateGroup {
  keep: { id: string; title: string; category: string; created_at: string };
  duplicates: { id: string; title: string; category: string; score: number; times_assigned: number }[];
}

/** Above this title similarity two tasks are the same task. */
export const DUPLICATE_AT = 0.7;

const STOP = new Set([
  "a", "an", "the", "for", "of", "to", "your", "my", "one", "and", "with", "in", "on", "at", "by",
  "it", "is", "this", "that", "all", "day", "up", "off", "out", "do", "use", "some", "any",
]);

export function normalizeTitle(title: string): string {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export function titleTokens(title: string): Set<string> {
  return new Set(normalizeTitle(title).split(" ").filter((w) => w.length > 1 && !STOP.has(w)));
}

/** Word overlap of two titles, 0–1: Jaccard, with containment for longer variants. */
export function titleSimilarity(a: string, b: string): number {
  const na = normalizeTitle(a);
  const nb = normalizeTitle(b);
  if (!na || !nb) return 0;
  if (na === nb) return 1;
  const ta = titleTokens(a);
  const tb = titleTokens(b);
  if (ta.size === 0 || tb.size === 0) return 0;
  let shared = 0;
  for (const t of ta) if (tb.has(t)) shared += 1;
  const union = ta.size + tb.size - shared;
  const jaccard = union === 0 ? 0 : shared / union;
  // "Cycle to work" vs "Cycle to work for a week": one contains the other.
  const containment = shared / Math.min(ta.size, tb.size);
  return Math.max(jaccard, containment * 0.95);
}

const STOP_CONTENT = new Set([
  ...STOP,
  "photo", "photograph", "picture", "screenshot", "upload", "show", "shows", "show", "take", "takes", "instead",
  "using", "use", "used", "home", "today", "tonight", "whole", "entire", "full", "load", "any", "something",
  "counts", "must", "include", "including", "before", "after", "then", "when", "while", "until", "with",
]);

function contentTokens(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, " ")
      .split(" ")
      .filter((w) => w.length > 2 && !STOP_CONTENT.has(w)),
  );
}

/** How much two descriptions say the same thing, 0–1 (containment of the shorter). */
export function descriptionSimilarity(a: string, b: string): number {
  const ta = contentTokens(a);
  const tb = contentTokens(b);
  if (ta.size < 4 || tb.size < 4) return 0;
  let shared = 0;
  for (const t of ta) if (tb.has(t)) shared += 1;
  return shared / Math.min(ta.size, tb.size);
}

/**
 * Two tasks are the same when their titles overlap strongly, or when they
 * describe the same act at length — models reword far more often than they
 * repeat verbatim.
 */
export function pairSimilarity(a: { title: string; description?: string }, b: { title: string; description?: string }): number {
  const title = titleSimilarity(a.title, b.title);
  const desc = descriptionSimilarity(a.description ?? "", b.description ?? "");
  return title >= 0.25 && desc >= 0.75 ? Math.max(title, desc * 0.9) : title;
}

/** Groups near-identical templates. The oldest keeps its place; the rest are reported. */
export function findDuplicateGroups(rows: PoolTemplateRow[]): DuplicateGroup[] {
  const ordered = rows.filter((r) => r.status === "active" || r.status === "draft").sort((a, b) => a.pool_seq - b.pool_seq);
  const kept: PoolTemplateRow[] = [];
  const groups = new Map<string, DuplicateGroup>();

  for (const row of ordered) {
    let best: { keep: PoolTemplateRow; score: number } | null = null;
    for (const candidate of kept) {
      const score = pairSimilarity(row, candidate);
      if (score >= DUPLICATE_AT && (!best || score > best.score)) best = { keep: candidate, score };
    }
    if (!best) {
      kept.push(row);
      continue;
    }
    const group = groups.get(best.keep.id) ?? {
      keep: { id: best.keep.id, title: best.keep.title, category: best.keep.category, created_at: best.keep.created_at },
      duplicates: [],
    };
    group.duplicates.push({
      id: row.id,
      title: row.title,
      category: row.category,
      score: Number(best.score.toFixed(2)),
      times_assigned: row.times_assigned,
    });
    groups.set(best.keep.id, group);
  }
  return [...groups.values()];
}

/** Lowercased, punctuation-free, unique slug for a title. */
export function slugFor(title: string): string {
  const base = normalizeTitle(title).replace(/\s+/g, "-").slice(0, 60).replace(/^-+|-+$/g, "");
  return base.length < 3 ? `${base || "task"}-task` : base;
}
