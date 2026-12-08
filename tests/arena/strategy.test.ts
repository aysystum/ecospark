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
});
