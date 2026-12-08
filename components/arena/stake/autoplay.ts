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

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
      stopRef.current = true;
    };
  }, []);

  const stop = useCallback((reason: string | null = "Stopped") => {
    stopRef.current = true;
    runningRef.current = false;
    setState((s) => (s.running ? { ...s, running: false, stopped: reason } : s));
  }, []);

  const reset = useCallback(() => {
    runningRef.current = false;
    stopRef.current = true;
    setState(IDLE);
  }, []);

  const start = useCallback(
    async (plan: AutoplayPlan, step: (stake: number) => Promise<StepResult | null>) => {
      if (runningRef.current) return;
      runningRef.current = true;
      stopRef.current = false;

      const config = normaliseConfig(plan.strategy);
      const cap = Math.max(MIN_STAKE, Math.min(plan.cap > 0 ? plan.cap : plan.base, plan.base * Math.pow(config.factor || 2, 12)));
      let run: StrategyRun = startRun(config, Math.max(MIN_STAKE, plan.base));
      const total = Math.max(1, Math.min(500, Math.floor(plan.rounds) || 1));
      let net = 0;
      setState({ running: true, total, left: total, net: 0, stake: run.stake, stopped: null });

      const finish = (reason: string, s?: Partial<AutoState>) => {
        if (aliveRef.current) setState((p) => ({ ...p, running: false, stopped: reason, ...s }));
        runningRef.current = false;
      };

      for (let i = 0; i < total; i++) {
        if (stopRef.current || !aliveRef.current) return;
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
        if (!aliveRef.current) return;
        if (!res) {
          finish("Stopped — the table refused the bet");
          return;
        }

        const delta = res.payout - res.stake;
        net += delta;
        run = nextStake(config, run, delta > 0 ? "win" : "loss", cap);
        const left = total - i - 1;
        if (aliveRef.current) setState({ running: left > 0, total, left, net, stake: run.stake, stopped: null });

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
        // A beat between rounds so the UI can paint.
        await new Promise((r) => window.setTimeout(r, 140));
      }
      runningRef.current = false;
    },
    [],
  );

  return { ...state, start, stop, reset, state };
}
