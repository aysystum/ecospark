/**
 * Plinko — spec §20.2.
 *
 *   n ∈ {8, 12, 16} rows. Row r consumes float r: the ball goes right iff floor(float · 2) = 1.
 *   The path (n left/right steps) is what the animation replays; the bucket is the number of
 *   rights, i ∈ [0, n], so P(i) = C(n, i) / 2ⁿ exactly.
 *   Paytables are designed for shape (below) and normalised at load so Σ P(i)·m_i = 0.97.
 */
import { type FloatSource, nextFloat } from "../fair";
import { assertStake, binomial, normalisePaytable, payoutFor } from "../math";

export const PLINKO_ROWS = [8, 12, 16] as const;
export const PLINKO_RISKS = ["low", "medium", "high"] as const;
export type PlinkoRows = (typeof PLINKO_ROWS)[number];
export type PlinkoRisk = (typeof PLINKO_RISKS)[number];
/** 0 = left, 1 = right. */
export type PlinkoStep = 0 | 1;

export interface PlinkoBet {
  rows: PlinkoRows;
  risk: PlinkoRisk;
}

export interface PlinkoResult {
  rows: PlinkoRows;
  risk: PlinkoRisk;
  path: PlinkoStep[];
  bucket: number;
  multiplier: number;
  payout: number;
}

type Table = Readonly<Record<PlinkoRows, Readonly<Record<PlinkoRisk, readonly number[]>>>>;

/** Designed shapes, edge → centre; mirrored to n + 1 buckets. Pre-normalisation RTP ≈ 96.6–97.1%. */
const HALF_SHAPES: Record<PlinkoRows, Record<PlinkoRisk, number[]>> = {
  8: {
    low: [5.6, 2.1, 1.1, 0.95, 0.5],
    medium: [13, 3, 1.3, 0.65, 0.4],
    high: [29, 4, 1.4, 0.3, 0.2],
  },
  12: {
    low: [10, 3, 1.6, 1.4, 1.1, 0.95, 0.5],
    medium: [33, 11, 4, 2, 1.1, 0.55, 0.3],
    high: [170, 24, 8.1, 1.8, 0.7, 0.2, 0.2],
  },
  16: {
    low: [16, 9, 2, 1.4, 1.4, 1.2, 1, 1, 0.5],
    medium: [110, 41, 10, 5, 3, 1.4, 1, 0.48, 0.3],
    high: [1000, 130, 26, 9, 4, 1.85, 0.2, 0.2, 0.2],
  },
};

function mirror(half: readonly number[]): number[] {
  return [...half, ...half.slice(0, -1).reverse()];
}

function buildTable(transform: (rows: PlinkoRows, shape: number[]) => number[]): Table {
  const table = {} as Record<PlinkoRows, Record<PlinkoRisk, readonly number[]>>;
  for (const rows of PLINKO_ROWS) {
    const byRisk = {} as Record<PlinkoRisk, readonly number[]>;
    for (const risk of PLINKO_RISKS) byRisk[risk] = Object.freeze(transform(rows, mirror(HALF_SHAPES[rows][risk])));
    table[rows] = Object.freeze(byRisk);
  }
  return Object.freeze(table);
}

function assertRows(rows: number): asserts rows is PlinkoRows {
  if (!(PLINKO_ROWS as readonly number[]).includes(rows)) throw new RangeError(`plinko rows must be 8, 12 or 16 (got ${rows})`);
}

function assertRisk(risk: string): asserts risk is PlinkoRisk {
  if (!(PLINKO_RISKS as readonly string[]).includes(risk)) throw new RangeError(`unknown plinko risk: ${risk}`);
}

/** P(i) = C(n, i) / 2ⁿ for buckets i = 0 … n (exact in binary floating point). */
export function plinkoProbabilities(rows: PlinkoRows): number[] {
  assertRows(rows);
  return Array.from({ length: rows + 1 }, (_, i) => binomial(rows, i) / 2 ** rows);
}

/** The designed (un-normalised) shapes. */
export const PLINKO_SHAPES: Table = buildTable((_, shape) => shape);

/** The live paytables: shapes scaled so Σ P(i)·m_i = 0.97. */
export const PLINKO_PAYTABLES: Table = buildTable((rows, shape) => normalisePaytable(plinkoProbabilities(rows), shape));

export function plinkoPaytable(rows: PlinkoRows, risk: PlinkoRisk): readonly number[] {
  assertRows(rows);
  assertRisk(risk);
  return PLINKO_PAYTABLES[rows][risk];
}

/** The ball's path: one float per row, right iff floor(float · 2) = 1. */
export function plinkoPath(rows: PlinkoRows, source: FloatSource): PlinkoStep[] {
  assertRows(rows);
  return Array.from({ length: rows }, () => (Math.floor(nextFloat(source) * 2) === 1 ? 1 : 0));
}

/** Bucket index = number of right steps. */
export function plinkoBucket(path: readonly PlinkoStep[]): number {
  return path.reduce<number>((sum, step) => sum + step, 0);
}

/** Drops one ball, consuming exactly `rows` floats. */
export function playPlinko(bet: PlinkoBet, source: FloatSource, stake: number): PlinkoResult {
  assertStake(stake);
  const paytable = plinkoPaytable(bet.rows, bet.risk);
  const path = plinkoPath(bet.rows, source);
  const bucket = plinkoBucket(path);
  const multiplier = paytable[bucket];
  return { rows: bet.rows, risk: bet.risk, path, bucket, multiplier, payout: payoutFor(stake, multiplier) };
}
