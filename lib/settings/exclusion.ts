import type { ExclusionPeriod } from "./schema";

/**
 * Arena self-exclusion (§20.2: "takes effect immediately, and cannot be
 * reversed for 24 hours"). EcoSpark goes further: an exclusion can be
 * extended but never shortened or lifted early. Postgres is the authority
 * (set_self_exclusion); these helpers drive the UI and mirror its rules.
 *
 * A permanent exclusion is stored as timestamptz 'infinity', which PostgREST
 * returns as the string "infinity".
 */

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

export const EXCLUSION_OPTIONS: readonly { id: ExclusionPeriod; label: string; detail: string; ms: number | null }[] = [
  { id: "24h", label: "24 hours", detail: "A cooling-off break until this time tomorrow.", ms: DAY },
  { id: "7d", label: "7 days", detail: "A full week away from every Arena game and market.", ms: 7 * DAY },
  { id: "30d", label: "30 days", detail: "A month to reset habits. Tasks and rewards are unaffected.", ms: 30 * DAY },
  { id: "permanent", label: "Permanently", detail: "The Arena stays closed on this account for good.", ms: null },
];

export type ExclusionState =
  | { state: "none" }
  | { state: "active"; until: number }
  | { state: "permanent" };

/** Interpret a stored `self_excluded_until` value at a moment in time. */
export function parseExclusion(raw: string | null | undefined, now: number): ExclusionState {
  if (!raw) return { state: "none" };
  if (raw === "infinity") return { state: "permanent" };
  const until = Date.parse(raw);
  if (!Number.isFinite(until) || until <= now) return { state: "none" };
  return { state: "active", until };
}

/** When a newly chosen period would end. `Infinity` for permanent. */
export function exclusionEnd(period: ExclusionPeriod, now: number): number {
  const opt = EXCLUSION_OPTIONS.find((o) => o.id === period);
  return opt?.ms == null ? Number.POSITIVE_INFINITY : now + opt.ms;
}

/** Would choosing `period` now end before the current exclusion? Those choices are refused. */
export function wouldShorten(current: ExclusionState, period: ExclusionPeriod, now: number): boolean {
  if (current.state === "none") return false;
  if (current.state === "permanent") return true; // nothing outlasts permanent; re-choosing it changes nothing
  return exclusionEnd(period, now) < current.until;
}

/** Serialise an end time the way Postgres stores it. */
export function exclusionToStored(end: number): string {
  return Number.isFinite(end) ? new Date(end).toISOString() : "infinity";
}
