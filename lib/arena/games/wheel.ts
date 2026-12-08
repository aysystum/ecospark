/**
 * Wheel — spec §20.2.
 *
 *   n ∈ {10, 20, 50} equal segments with declared multipliers, three risk levels.
 *   Outcome: segment = floor(float · n) (one float), P(segment) = 1/n.
 *   Σ P·m = 0.97: each composition below sums to exactly 0.97·n, and the layout is run
 *   through the same normaliser as every other paytable (a no-op here).
 *
 * Layouts are fixed and evenly interleaved (see `spreadSegments`). Segment index →
 * multiplier is part of the public verification algorithm.
 */
import { type FloatSource, nextInt } from "../fair";
import { assertStake, normalisePaytable, payoutFor } from "../math";

export const WHEEL_SEGMENT_COUNTS = [10, 20, 50] as const;
export const WHEEL_RISKS = ["low", "medium", "high"] as const;
export type WheelSegments = (typeof WHEEL_SEGMENT_COUNTS)[number];
export type WheelRisk = (typeof WHEEL_RISKS)[number];

export interface WheelBet {
  segments: WheelSegments;
  risk: WheelRisk;
}

export interface WheelResult {
  segments: WheelSegments;
  risk: WheelRisk;
  segment: number;
  multiplier: number;
  payout: number;
}

type Composition = ReadonlyArray<readonly [multiplier: number, count: number]>;
type Table = Readonly<Record<WheelSegments, Readonly<Record<WheelRisk, readonly number[]>>>>;

/** [multiplier, count] groups. Each sums to Σ m = 0.97 · n. */
const COMPOSITIONS: Record<WheelSegments, Record<WheelRisk, Composition>> = {
  10: {
    low: [[1.5, 1], [1.2, 5], [1.1, 2], [0, 2]],
    medium: [[3, 1], [2, 1], [1.7, 1], [1.5, 2], [0, 5]],
    high: [[9.7, 1], [0, 9]],
  },
  20: {
    low: [[1.5, 1], [1.2, 14], [1.1, 1], [0, 4]],
    medium: [[3, 2], [2, 2], [1.7, 2], [1.5, 4], [0, 10]],
    high: [[19.4, 1], [0, 19]],
  },
  50: {
    low: [[2, 1], [1.5, 3], [1.2, 35], [0, 11]],
    medium: [[3, 5], [2, 7], [1.5, 13], [0, 25]],
    high: [[48.5, 1], [0, 49]],
  },
};

/**
 * Deterministic layout by smooth weighted round-robin: at each of the n positions every
 * group adds its count to a running score, the highest score (ties: earlier group) takes
 * the slot and pays back n. Each value appears exactly `count` times, evenly interleaved.
 */
export function spreadSegments(composition: Composition, n: number): number[] {
  const total = composition.reduce((s, [, c]) => s + c, 0);
  if (total !== n) throw new RangeError(`composition has ${total} segments, expected ${n}`);
  const score = composition.map(() => 0);
  const layout: number[] = [];
  for (let i = 0; i < n; i++) {
    let best = 0;
    for (let g = 0; g < composition.length; g++) {
      score[g] += composition[g][1];
      if (score[g] > score[best]) best = g;
    }
    score[best] -= n;
    layout.push(composition[best][0]);
  }
  return layout;
}

function buildTable(normalise: boolean): Table {
  const table = {} as Record<WheelSegments, Record<WheelRisk, readonly number[]>>;
  for (const n of WHEEL_SEGMENT_COUNTS) {
    const byRisk = {} as Record<WheelRisk, readonly number[]>;
    for (const risk of WHEEL_RISKS) {
      const layout = spreadSegments(COMPOSITIONS[n][risk], n);
      byRisk[risk] = Object.freeze(normalise ? normalisePaytable(new Array(n).fill(1 / n), layout) : layout);
    }
    table[n] = Object.freeze(byRisk);
  }
  return Object.freeze(table);
}

/** Designed layouts. */
export const WHEEL_SHAPES: Table = buildTable(false);
/** Live layouts (normalised so Σ m / n = 0.97). */
export const WHEEL_LAYOUTS: Table = buildTable(true);

function assertBet(segments: number, risk: string): asserts segments is WheelSegments {
  if (!(WHEEL_SEGMENT_COUNTS as readonly number[]).includes(segments)) {
    throw new RangeError(`wheel segments must be 10, 20 or 50 (got ${segments})`);
  }
  if (!(WHEEL_RISKS as readonly string[]).includes(risk)) throw new RangeError(`unknown wheel risk: ${risk}`);
}

export function wheelLayout(segments: WheelSegments, risk: WheelRisk): readonly number[] {
  assertBet(segments, risk);
  return WHEEL_LAYOUTS[segments][risk];
}

/** Spins once, consuming one float: segment = floor(float · n). */
export function playWheel(bet: WheelBet, source: FloatSource, stake: number): WheelResult {
  assertStake(stake);
  const layout = wheelLayout(bet.segments, bet.risk);
  const segment = nextInt(source, bet.segments);
  const multiplier = layout[segment];
  return { segments: bet.segments, risk: bet.risk, segment, multiplier, payout: payoutFor(stake, multiplier) };
}
