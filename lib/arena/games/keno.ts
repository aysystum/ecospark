/**
 * Keno — spec §20.2.
 *
 *   Pool 1…40. The draw is the first 10 entries of a Fisher–Yates shuffle of [1 … 40]
 *   (39 floats), kept in draw order for the animation. The player picks k ∈ [1, 10]
 *   distinct numbers; hits j are hypergeometric:
 *     P(j) = C(10, j) · C(30, k−j) / C(40, k)
 *   One paytable per k, designed for shape and normalised so Σ P(j)·m_j = 0.97.
 */
import { type FloatSource, fisherYates } from "../fair";
import { assertStake, binomial, normalisePaytable, payoutFor } from "../math";

export const KENO_POOL = 40;
export const KENO_DRAWN = 10;
export const KENO_MIN_PICKS = 1;
export const KENO_MAX_PICKS = 10;

export interface KenoBet {
  /** Distinct numbers in 1…40, between 1 and 10 of them. */
  picks: readonly number[];
}

export interface KenoResult {
  picks: number[];
  /** The 10 drawn numbers, in draw order. */
  drawn: number[];
  /** Picked numbers that were drawn, ascending. */
  hits: number[];
  hitCount: number;
  multiplier: number;
  payout: number;
}

/** Designed shapes indexed by picks k, each listing m_j for j = 0 … k hits. */
const SHAPES: readonly (readonly number[])[] = [
  [],
  [0, 3.88],
  [0, 1.8, 4.8],
  [0, 1, 3, 10],
  [0, 0.75, 1.8, 5, 22],
  [0, 0.25, 1.4, 4, 15, 36],
  [0, 0, 1, 3.5, 7, 16, 40],
  [0, 0, 0.4, 3, 4.5, 14, 30, 60],
  [0, 0, 0, 2.1, 4, 13, 22, 55, 70],
  [0, 0, 0, 1.5, 2.9, 8, 15, 44, 60, 85],
  [0, 0, 0, 1.35, 2.2, 4.5, 8, 17, 50, 80, 100],
];

function assertPickCount(picks: number): void {
  if (!Number.isInteger(picks) || picks < KENO_MIN_PICKS || picks > KENO_MAX_PICKS) {
    throw new RangeError(`keno picks must be ${KENO_MIN_PICKS}–${KENO_MAX_PICKS} (got ${picks})`);
  }
}

/** P(j hits) for j = 0 … k: C(10, j) · C(30, k−j) / C(40, k). */
export function kenoHitProbabilities(picks: number): number[] {
  assertPickCount(picks);
  const total = binomial(KENO_POOL, picks);
  return Array.from(
    { length: picks + 1 },
    (_, j) => (binomial(KENO_DRAWN, j) * binomial(KENO_POOL - KENO_DRAWN, picks - j)) / total,
  );
}

/** The designed (un-normalised) shapes, indexed by picks. Index 0 is empty. */
export const KENO_SHAPES: readonly (readonly number[])[] = Object.freeze(SHAPES.map((s) => Object.freeze([...s])));

/** Live paytables indexed by picks: shapes scaled so Σ P(j)·m_j = 0.97. Index 0 is empty. */
export const KENO_PAYTABLES: readonly (readonly number[])[] = Object.freeze(
  SHAPES.map((shape, k) => Object.freeze(k === 0 ? [] : normalisePaytable(kenoHitProbabilities(k), shape))),
);

export function kenoPaytable(picks: number): readonly number[] {
  assertPickCount(picks);
  return KENO_PAYTABLES[picks];
}

/** The 10 drawn numbers (1…40) in draw order: first 10 of a Fisher–Yates shuffle. */
export function kenoDraw(source: FloatSource): number[] {
  return fisherYates(KENO_POOL, source)
    .slice(0, KENO_DRAWN)
    .map((i) => i + 1);
}

function validatePicks(picks: readonly number[]): number[] {
  assertPickCount(picks.length);
  for (const n of picks) {
    if (!Number.isInteger(n) || n < 1 || n > KENO_POOL) throw new RangeError(`keno numbers must be 1–${KENO_POOL} (got ${n})`);
  }
  if (new Set(picks).size !== picks.length) throw new RangeError("keno picks must be distinct");
  return [...picks];
}

/** Plays one draw, consuming 39 floats. */
export function playKeno(bet: KenoBet, source: FloatSource, stake: number): KenoResult {
  assertStake(stake);
  const picks = validatePicks(bet.picks);
  const drawn = kenoDraw(source);
  const drawnSet = new Set(drawn);
  const hits = picks.filter((n) => drawnSet.has(n)).sort((a, b) => a - b);
  const multiplier = KENO_PAYTABLES[picks.length][hits.length];
  return { picks, drawn, hits, hitCount: hits.length, multiplier, payout: payoutFor(stake, multiplier) };
}
