import { describe, expect, it } from "vitest";
import { DEFAULT_STRATEGY, MIN_STAKE, normaliseConfig, nextStake, startRun } from "@/lib/arena/strategy";

const flat = { ...DEFAULT_STRATEGY };

describe("bet strategies", () => {
  it("keeps a flat stake at the anchor through any outcome", () => {
    let run = startRun(flat, 100);
    run = nextStake(flat, run, "loss", 10_000);
    expect(run.stake).toBe(100);
    run = nextStake(flat, run, "win", 10_000);
    expect(run.stake).toBe(100);
  });

  it("doubles after each loss and resets after a win (Martingale)", () => {
    const cfg = { ...flat, id: "martingale" as const, factor: 2, maxSteps: 6 };
    let run = startRun(cfg, 100);
    run = nextStake(cfg, run, "loss", 100_000);
    expect(run.stake).toBe(200);
    run = nextStake(cfg, run, "loss", 100_000);
    expect(run.stake).toBe(400);
    run = nextStake(cfg, run, "win", 100_000);
    expect(run.stake).toBe(100);
    expect(run.step).toBe(0);
  });

  it("cuts the ladder at maxSteps so a losing run cannot run away", () => {
    const cfg = { ...flat, id: "martingale" as const, factor: 2, maxSteps: 3 };
    let run = startRun(cfg, 100);
    const stakes: number[] = [];
    for (let i = 0; i < 5; i++) {
      run = nextStake(cfg, run, "loss", 100_000);
      stakes.push(run.stake);
    }
    expect(stakes.slice(0, 3)).toEqual([200, 400, 800]);
    expect(Math.max(...stakes)).toBeLessThanOrEqual(800);
  });

  it("multiplies after wins and banks on a loss (Paroli)", () => {
    const cfg = { ...flat, id: "paroli" as const, factor: 2, maxSteps: 4 };
    let run = startRun(cfg, 100);
    run = nextStake(cfg, run, "win", 100_000);
    expect(run.stake).toBe(200);
    run = nextStake(cfg, run, "win", 100_000);
    expect(run.stake).toBe(400);
    run = nextStake(cfg, run, "loss", 100_000);
    expect(run.stake).toBe(100);
  });

  it("always respects the table cap", () => {
    const cfg = { ...flat, id: "martingale" as const, factor: 3, maxSteps: 10 };
    let run = startRun(cfg, 500);
    for (let i = 0; i < 6; i++) {
      run = nextStake(cfg, run, "loss", 1_000);
      expect(run.stake).toBeLessThanOrEqual(1_000);
      expect(run.stake).toBeGreaterThanOrEqual(MIN_STAKE);
    }
  });

  it("never returns a stake below the table minimum or above the anchor cap", () => {
    const cfg = { ...flat, id: "dalembert" as const };
    let run = startRun(cfg, MIN_STAKE);
    for (let i = 0; i < 4; i++) run = nextStake(cfg, run, "win", 1_000);
    expect(run.stake).toBe(MIN_STAKE);
  });

  it("walks down two Fibonacci steps after a win", () => {
    const cfg = { ...flat, id: "fibonacci" as const };
    let run = startRun(cfg, 100);
    expect(run.stake).toBe(100); // 1 unit
    run = nextStake(cfg, run, "loss", 100_000); // → 1 unit
    expect(run.stake).toBe(100);
    run = nextStake(cfg, run, "loss", 100_000); // → 2 units
    expect(run.stake).toBe(200);
    run = nextStake(cfg, run, "loss", 100_000); // → 3 units
    expect(run.stake).toBe(300);
    run = nextStake(cfg, run, "win", 100_000); // two steps back → 1 unit
    expect(run.stake).toBe(100);
  });

  it("compounds and shrinks by the configured percentage", () => {
    const cfg = { ...flat, id: "percent" as const, percent: 50 };
    let run = startRun(cfg, 100);
    run = nextStake(cfg, run, "win", 100_000);
    expect(run.stake).toBe(150);
    run = nextStake(cfg, run, "loss", 100_000);
    expect(run.stake).toBe(75);
  });

  it("sanitises hostile config values", () => {
    const cfg = normaliseConfig({ id: "martingale", factor: Number.NaN, maxSteps: -4, percent: 99_999 });
    expect(cfg.factor).toBe(2);
    expect(cfg.maxSteps).toBe(1);
    expect(cfg.percent).toBe(500);
  });

  it("restarts the Martingale ladder from base once the cap flattens a rung", () => {
    // 100 → 200 → 400, but the table only takes 300: the third loss cannot be
    // recovered by doubling, so the ladder must not sit on the capped 300.
    const cfg = { ...flat, id: "martingale" as const, factor: 2, maxSteps: 6 };
    let run = startRun(cfg, 100);
    run = nextStake(cfg, run, "loss", 300);
    expect(run.stake).toBe(200);
    run = nextStake(cfg, run, "loss", 300);
    expect(run.stake).toBe(300);
    expect(run.step).toBe(0);
    // The round after that is back at the anchor, ready for a clean run.
    run = nextStake(cfg, run, "loss", 300);
    expect(run.stake).toBe(200);
  });

  it("never posts a Martingale stake above the table cap, even on the top rung", () => {
    const cfg = { ...flat, id: "martingale" as const, factor: 2, maxSteps: 20 };
    let run = startRun(cfg, 1_000);
    for (let i = 0; i < 25; i++) {
      run = nextStake(cfg, run, "loss", 5_000);
      expect(run.stake).toBeLessThanOrEqual(5_000);
      expect(run.stake).toBeGreaterThanOrEqual(MIN_STAKE);
    }
  });

  it("can walk Fibonacci past the old eleven-rung table without stalling", () => {
    const cfg = { ...flat, id: "fibonacci" as const };
    let run = startRun(cfg, 10);
    for (let i = 0; i < 12; i++) run = nextStake(cfg, run, "loss", 100_000);
    // 10 × FIB[12] = 2_330 — a ladder that stopped at 89 would be stuck at 890.
    expect(run.stake).toBe(2_330);
  });

  it("keeps D'Alembert walking both directions within [min, cap]", () => {
    const cfg = { ...flat, id: "dalembert" as const };
    let run = startRun(cfg, 100);
    run = nextStake(cfg, run, "loss", 10_000);
    expect(run.stake).toBe(200);
    run = nextStake(cfg, run, "loss", 10_000);
    expect(run.stake).toBe(300);
    run = nextStake(cfg, run, "win", 10_000);
    expect(run.stake).toBe(200);
    run = nextStake(cfg, run, "win", 10_000);
    expect(run.stake).toBe(100);
    run = nextStake(cfg, run, "win", 10_000);
    expect(run.stake).toBe(MIN_STAKE);
  });

  it("holds every ladder still on a push", () => {
    const cfg = { ...flat, id: "martingale" as const, factor: 2, maxSteps: 6 };
    let run = startRun(cfg, 100);
    run = nextStake(cfg, run, "loss", 100_000);
    expect(run.stake).toBe(200);
    // A break-even round must not double the ladder.
    run = nextStake(cfg, run, "push", 100_000);
    expect(run.stake).toBe(200);
    expect(run.step).toBe(1);
    run = nextStake(cfg, run, "loss", 100_000);
    expect(run.stake).toBe(400);

    const dal = { ...flat, id: "dalembert" as const };
    let d = startRun(dal, 100);
    d = nextStake(dal, d, "loss", 100_000);
    expect(d.stake).toBe(200);
    d = nextStake(dal, d, "push", 100_000);
    expect(d.stake).toBe(200);
  });
});
