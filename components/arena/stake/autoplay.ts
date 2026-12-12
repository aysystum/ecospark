"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { MIN_STAKE, nextStake, normaliseConfig, startRun, type StrategyConfig, type StrategyRun } from "@/lib/arena/strategy";

/**
 * Autoplay for the tables.
 *
 * It is deliberately thin: it calls the game's own `step`, which is the exact
 * same server action the manual button fires, one round at a time, and stops on
 * the count, on a profit target, on a loss limit, when the stake would exceed
 * the table cap, or when the step itself says stop (insufficient balance, a
 * server rejection, a busted round).
 *
 * The optional stake ladder comes from `lib/arena/strategy` — it only chooses
 * the size of the next bet. Nothing here decides an outcome.
 */

export interface StepResult {
  /** Spark returned by the round (0 when the bet lost). */
  payout: number;
  /** Spark staked by the round. */
  stake: number;
}

export interface AutoState {
  running: boolean;
  total: number;
  left: number;
  /** Cumulative net for this autoplay run. */
  net: number;
  /** The stake the next round will use. */
  stake: number;
  stopped: string | null;
}

export interface AutoplayPlan {
  rounds: number;
  stopProfit: number | null;
  stopLoss: number | null;
  strategy: StrategyConfig;
  /** The stake typed into the rail — the ladder's anchor. */
  base: number;
  /** Highest stake the table will accept (tier cap, balance). */
  cap: number;
}

const IDLE: AutoState = { running: false, total: 0, left: 0, net: 0, stake: 0, stopped: null };

export function useAutoplay() {
  const [state, setState] = useState<AutoState>(IDLE);
  const stopRef = useRef(false);
  const runningRef = useRef(false);
  const aliveRef = useRef(true);
  /** Bumped on every start/stop/reset so a stale in-flight step cannot write. */
  const runRef = useRef(0);
  /** The between-rounds timer, cleared on stop so no ghost round fires. */
  const timerRef = useRef(0);
  /** Resolves the race-timer the moment a run is stopped, so the loop ends. */
  const wakeRef = useRef<(() => void) | null>(null);

  /** Ends the current run's pause at once (a cleared timeout would hang the loop). */
  const wake = useCallback(() => {
    window.clearTimeout(timerRef.current);
    wakeRef.current?.();
    wakeRef.current = null;
  }, []);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
      stopRef.current = true;
      wake();
    };
  }, [wake]);

  const stop = useCallback((reason: string | null = "Stopped") => {
    stopRef.current = true;
    runningRef.current = false;
    runRef.current += 1;
    wake();
    setState((s) => (s.running ? { ...s, running: false, stopped: reason } : s));
  }, [wake]);

  const reset = useCallback(() => {
    runningRef.current = false;
    stopRef.current = true;
    runRef.current += 1;
    wake();
    setState(IDLE);
  }, [wake]);

  const start = useCallback(
    async (plan: AutoplayPlan, step: (stake: number) => Promise<StepResult | null>) => {
      if (runningRef.current) return;
      runningRef.current = true;
      stopRef.current = false;
      wake();
      const runId = ++runRef.current;
      /** A step that belongs to a run the user has since stopped or replaced. */
      const stale = () => !aliveRef.current || stopRef.current || runRef.current !== runId;

      const config = normaliseConfig(plan.strategy);
      const cap = Math.max(MIN_STAKE, Math.min(plan.cap > 0 ? plan.cap : plan.base, plan.base * Math.pow(config.factor || 2, 12)));
      // The anchor is clamped into the table cap too: a stake typed above the
      // tier ceiling must not make the very first round get refused.
      let run: StrategyRun = startRun(config, Math.max(MIN_STAKE, Math.min(plan.base, cap)));
      const total = Math.max(1, Math.min(500, Math.floor(plan.rounds) || 1));
      let net = 0;
      setState({ running: true, total, left: total, net: 0, stake: run.stake, stopped: null });

      const finish = (reason: string, s?: Partial<AutoState>) => {
        if (stale()) return;
        runRef.current += 1;
        if (aliveRef.current) setState((p) => ({ ...p, running: false, stopped: reason, ...s }));
        runningRef.current = false;
      };

      for (let i = 0; i < total; i++) {
        if (stale()) return;
        const stake = run.stake;
        if (stake > cap + 0.5) {
          finish(`Stopped — the next stake (${Math.round(stake)}) is over the table cap`);
          return;
        }

        let res: StepResult | null = null;
        try {
          res = await step(stake);
        } catch {
          res = null;
        }
        // The user stopped (or restarted) while that round was in flight: keep
        // their state, never re-arm `running` or wipe the stop reason.
        if (stale()) return;
        if (!res) {
          finish("Stopped — the table refused the bet");
          return;
        }

        const delta = res.payout - res.stake;
        net += delta;
        // A break-even round is a push, not a loss: doubling after a wash
        // would climb a Martingale ladder the run never actually fell down.
        const outcome = delta > 0 ? "win" : delta < 0 ? "loss" : "push";
        run = nextStake(config, run, outcome, cap);
        const left = total - i - 1;
        setState({ running: left > 0, total, left, net, stake: run.stake, stopped: null });

        if (plan.stopProfit != null && net >= plan.stopProfit) {
          finish(`Profit target hit (+${Math.round(net)})`);
          return;
        }
        if (plan.stopLoss != null && net <= -Math.abs(plan.stopLoss)) {
          finish(`Loss limit hit (${Math.round(net)})`);
          return;
        }
        if (left <= 0) {
          finish("All bets placed");
          return;
        }
        // A beat between rounds so the UI can paint. Stop wakes this at once.
        await new Promise<void>((resolve) => {
          let done = false;
          const settle = () => {
            if (done) return;
            done = true;
            wakeRef.current = null;
            resolve();
          };
          wakeRef.current = settle;
          timerRef.current = window.setTimeout(settle, 140);
        });
      }
      runningRef.current = false;
    },
    [],
  );

  return { ...state, start, stop, reset, state };
}
