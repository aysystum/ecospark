/**
 * Autoplay stake strategies — pure maths, no I/O.
 *
 * Every table that can play hands-free shares these ladders. A strategy only
 * decides *how much* the next round stakes; it never touches an outcome, which
 * is always the server's. Each step is clamped into [MIN_STAKE, cap], where the
 * cap is the user's tier bet ceiling (or their balance, whichever is lower), so
 * a long losing run can never post a bet the table would reject.
 */

export type StrategyId = "flat" | "martingale" | "paroli" | "dalembert" | "fibonacci" | "percent";

export const MIN_STAKE = 10;

export interface StrategyConfig {
  id: StrategyId;
  /** Multiplier per step (Martingale/Paroli). */
  factor: number;
  /** Ladder cut-off: reset to base after this many steps. */
  maxSteps: number;
  /** Percent step for the percentage ladder. */
  percent: number;
}

export const STRATEGIES: { id: StrategyId; label: string; blurb: string }[] = [
  { id: "flat", label: "Flat", blurb: "The same stake every round." },
  {
    id: "martingale",
    label: "Martingale",
    blurb: "Double the stake after a loss so one win recovers the run; back to base after a win.",
  },
  { id: "paroli", label: "Paroli", blurb: "Multiply after a win, bank the run on a loss." },
  { id: "dalembert", label: "D'Alembert", blurb: "One unit up on a loss, one unit down on a win." },
  { id: "fibonacci", label: "Fibonacci", blurb: "Walk the ladder down two steps after a win." },
  { id: "percent", label: "Percentage", blurb: "Compound the stake by a fixed percentage." },
];

export const DEFAULT_STRATEGY: StrategyConfig = { id: "flat", factor: 2, maxSteps: 6, percent: 25 };

const FIB = [1, 1, 2, 3, 5, 8, 13, 21, 34, 55, 89, 144, 233];

export interface StrategyRun {
  /** The stake the user typed — the anchor every ladder returns to. */
  base: number;
  /** Stake for the next round. */
  stake: number;
  /** Consecutive steps walked (losses for Martingale, wins for Paroli). */
  step: number;
}

export function startRun(config: StrategyConfig, base: number): StrategyRun {
  return { base: clamp(base, base), stake: clamp(base, base), step: 0 };
}

function clamp(v: number, cap: number): number {
  const ceil = Math.max(MIN_STAKE, Math.floor(cap));
  return Math.max(MIN_STAKE, Math.min(ceil, Math.round(v)));
}

/** Sanitises user input for `config` before it reaches a ladder. */
export function normaliseConfig(partial: Partial<StrategyConfig>): StrategyConfig {
  const factor = Math.min(10, Math.max(1.1, Number(partial.factor) || 2));
  const maxSteps = Math.min(20, Math.max(1, Math.floor(Number(partial.maxSteps) || 6)));
  const percent = Math.min(500, Math.max(1, Number(partial.percent) || 25));
  const id = STRATEGIES.some((s) => s.id === partial.id) ? (partial.id as StrategyId) : "flat";
  return { id, factor, maxSteps, percent };
}

/**
 * The stake for the round after `outcome`, and the step counter it implies.
 * `cap` is the most the table will accept; every result respects it.
 *
 * `push` (payout exactly equal to the stake) holds the ladder where it is —
 * a break-even hand neither doubles a Martingale nor steps a D'Alembert down.
 *
 * Martingale: `base · factor^losses`, reset to base on a win. `step` is the
 * rung the NEXT stake sits on. Once the ladder has walked `maxSteps` rungs —
 * or the table cap has flattened it, where doubling again cannot recover the
 * run — it restarts from the first rung instead of stalling on the cap.
 */
export function nextStake(config: StrategyConfig, run: StrategyRun, outcome: "win" | "loss" | "push", cap: number): StrategyRun {
  const base = run.base > 0 ? run.base : MIN_STAKE;
  const cfg = normaliseConfig(config);
  const ceiling = Math.min(cap, ladderCeiling(cfg, base));
  // A push keeps the exact stake and step — no ladder moves on a wash.
  if (outcome === "push") return { base, stake: clamp(run.stake, ceiling), step: run.step };

  switch (cfg.id) {
    case "martingale": {
      if (outcome === "win") return { base, stake: clamp(base, ceiling), step: 0 };
      const step = Math.min(cfg.maxSteps, run.step + 1);
      const stake = clamp(base * Math.pow(cfg.factor, step), ceiling);
      // A rung the cap has flattened no longer recovers the run: reset instead
      // of posting the same capped stake over and over.
      const exhausted = step >= cfg.maxSteps || stake >= ceiling;
      return { base, stake, step: exhausted ? 0 : step };
    }
    case "paroli": {
      if (outcome === "loss") return { base, stake: clamp(base, ceiling), step: 0 };
      const step = Math.min(cfg.maxSteps, run.step + 1);
      return { base, stake: clamp(base * Math.pow(cfg.factor, step), ceiling), step: step === cfg.maxSteps ? 0 : step };
    }
    case "dalembert": {
      const stake = outcome === "loss" ? run.stake + base : run.stake - base;
      // A run that walked off the top of the cap starts again at base.
      const next = clamp(stake, ceiling);
      return { base, stake: next, step: outcome === "loss" ? run.step + 1 : Math.max(0, run.step - 1) };
    }
    case "fibonacci": {
      const step = outcome === "loss" ? Math.min(FIB.length - 1, run.step + 1) : Math.max(0, run.step - 2);
      return { base, stake: clamp(base * FIB[step], ceiling), step };
    }
    case "percent": {
      // Percentage walks off the previous stake (Stake's own Percentage
      // strategy): up X% on a win, down X% on a loss, floored at the minimum.
      const factor = 1 + (outcome === "win" ? cfg.percent : -cfg.percent) / 100;
      return { base, stake: clamp(run.stake * factor, ceiling), step: outcome === "win" ? run.step + 1 : 0 };
    }
    case "flat":
    default:
      return { base, stake: clamp(base, ceiling), step: 0 };
  }
}

/**
 * The highest rung each ladder can ever reach on its own — Martingale tops out
 * at `factor^maxSteps`, Fibonacci at its longest rung, Percentage at
 * `(1+p)^maxSteps`. Only then is the table cap applied. Using Martingale's
 * bound for every ladder (as this once did) silently flattened Fibonacci and
 * D'Alembert runs whenever the multiplier was small.
 */
function ladderCeiling(cfg: StrategyConfig, base: number): number {
  switch (cfg.id) {
    case "martingale":
    case "paroli":
      return base * Math.pow(cfg.factor, cfg.maxSteps);
    case "fibonacci":
      return base * FIB[FIB.length - 1];
    case "percent":
      return base * Math.pow(1 + cfg.percent / 100, cfg.maxSteps);
    case "dalembert":
    case "flat":
    default:
      return Number.POSITIVE_INFINITY;
  }
}

/** A short, honest description of where a ladder currently stands. */
export function describeRun(config: StrategyConfig, run: StrategyRun): string {
  const label = STRATEGIES.find((s) => s.id === normaliseConfig(config).id)?.label ?? "Flat";
  return `${label} · stake ${Math.round(run.stake)}`;
}
