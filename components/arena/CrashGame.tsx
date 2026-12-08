"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { crashCashOutAction, crashStartAction, crashSyncAction } from "@/app/(app)/arena/actions";
import { crashMultiplierAt } from "@/lib/arena/games/crash";
import type { OkResult } from "@/app/(app)/arena/actions";
import { reportArenaError, useArenaStore } from "./arenaStore";
import { blip, OutcomeStrip, StakeInput } from "./bits";
import { Button } from "@/components/ui/Button";
import type { CrashOpenView } from "@/lib/arena/views";
import { formatSpark } from "@/lib/economy/format";
import { cn } from "@/lib/cn";

/**
 * Crash — the curve is a replay of a crash point the server computed the
 * moment the round opened. The client interpolates with the same growth
 * formula between syncs; every cash-out is settled at the server clock, so
 * stretching or delaying the tab changes nothing.
 */

interface PhaseState {
  round: CrashOpenView | null;
  settled: { win: boolean; crashPoint: number; cashOut: number | null; multiplier: number; payout: number } | null;
}

export function CrashGame() {
  const [stake, setStake] = useState(100);
  const [autoCashOut, setAutoCashOut] = useState<string>("");
  const [pending, setPending] = useState(false);
  const [display, setDisplay] = useState(1);
  const [history, setHistory] = useState<number[]>([]);
  const storeCrash = useArenaStore((s) => s.open.crash);
  // A round the server still has open is adopted at mount (page refresh, tab
  // return); from then on phase changes only through action responses.
  const [phase, setPhase] = useState<PhaseState>(() => ({ round: storeCrash, settled: null }));
  const raf = useRef(0);
  const setCrash = useArenaStore((s) => s.setCrash);
  const apply = useArenaStore((s) => s.applyResult);

  function finish(r: Extract<OkResult, { settled?: unknown }>) {
    cancelAnimationFrame(raf.current);
    const settled = r.settled as PhaseState["settled"];
    if (!settled) return;
    setDisplay(settled.win ? (settled.cashOut ?? settled.crashPoint) : settled.crashPoint);
    setPhase({ round: null, settled });
    setCrash(null);
    setHistory((h) => [settled.crashPoint, ...h].slice(0, 14));
    blip(settled.win ? (settled.multiplier >= 10 ? "big" : "win") : "lose");
  }

  // If a round was resumed at mount, reconcile it with the server clock: it
  // either settles (the curve already broke) or the live tick rebases here.
  useEffect(() => {
    const open = phase.round;
    if (!open) return;
    void crashSyncAction({ roundId: open.roundId }).then((r: OkResult | { ok: false; error: string }) => {
      if (!r.ok) return;
      apply(r);
      if (r.settled) return finish(r);
      if (r.live) {
        const startedAt = open.startedAt;
        cancelAnimationFrame(raf.current);
        const tick = () => {
          setDisplay(crashMultiplierAt(Date.now() - startedAt));
          raf.current = requestAnimationFrame(tick);
        };
        tick();
      }
    });
    return () => cancelAnimationFrame(raf.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase.round?.roundId]);

  const start = useCallback(
    async function start() {
      setPending(true);
      try {
        const auto = autoCashOut.trim() === "" ? null : Number(autoCashOut);
        const r = await crashStartAction({ stake, autoCashOut: auto });
        if (!r.ok) return reportArenaError(r.error);
        apply(r);
        if (r.crash) {
          const open = r.crash as unknown as CrashOpenView;
          setPhase({ round: open, settled: null });
          setCrash(open);
          cancelAnimationFrame(raf.current);
          const tick = () => {
            setDisplay(crashMultiplierAt(Date.now() - open.startedAt));
            raf.current = requestAnimationFrame(tick);
          };
          tick();
        }
      } finally {
        setPending(false);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [stake, autoCashOut],
  );

  const bail = useCallback(
    async function bail() {
      const round = phase.round;
      if (!round) return;
      setPending(true);
      try {
        const r = await crashCashOutAction({ roundId: round.roundId });
        if (!r.ok) return reportArenaError(r.error);
        apply(r);
        if (r.settled) finish(r);
      } finally {
        setPending(false);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [phase.round?.roundId],
  );

  useEffect(() => () => cancelAnimationFrame(raf.current), []);

  const running = phase.round != null;
  const auto = autoCashOut.trim() === "" ? null : Number(autoCashOut);
  const brokeAt = phase.settled && !phase.settled.win ? phase.settled.crashPoint : null;

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_320px]">
      <div className="glass grain relative min-h-[420px] overflow-hidden rounded-3xl">
        <div className="absolute left-6 top-5 z-10 flex w-full items-start justify-between pr-24">
          <OutcomeStrip values={history} format={(v) => `${Number(v).toFixed(2)}×`} />
        </div>
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 h-full w-full">
          <defs>
            <linearGradient id="crash-fill" x1="0" y1="1" x2="0" y2="0">
              <stop offset="0%" stopColor="var(--accent)" stopOpacity="0" />
              <stop offset="100%" stopColor="var(--accent)" stopOpacity="0.22" />
            </linearGradient>
          </defs>
          {running && (
            <motion.path
              d={curvePath(display)}
              fill="none"
              stroke="var(--accent)"
              strokeWidth="0.7"
              strokeLinecap="round"
              vectorEffect="non-scaling-stroke"
              style={{ filter: "drop-shadow(0 0 6px var(--accent-glow))" }}
            />
          )}
          {running && <path d={`${curvePath(display)} L ${xAt(display)} 100 L 0 100 Z`} fill="url(#crash-fill)" />}
          {brokeAt != null && <path d={curvePath(brokeAt)} fill="none" stroke="var(--danger)" strokeWidth="0.7" vectorEffect="non-scaling-stroke" />}
        </svg>

        <div className="absolute inset-0 grid place-items-center">
          <AnimatePresence mode="wait">
            {running ? (
              <motion.div key="live" initial={{ opacity: 0, scale: 0.9 }} animate={{ opacity: 1, scale: 1 }} className="text-center">
                <p className="tabular font-display text-7xl font-bold tracking-tight text-accent md:text-8xl" style={{ textShadow: "0 0 40px var(--accent-glow)" }}>
                  {display.toFixed(2)}
                  <span className="text-4xl">×</span>
                </p>
                {auto != null && <p className="tabular mt-1 text-xs text-text-3">auto cash-out at {auto.toFixed(2)}×</p>}
              </motion.div>
            ) : phase.settled ? (
              <motion.div key="settled" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} className="text-center">
                <p className={cn("tabular font-display text-7xl font-bold tracking-tight md:text-8xl", phase.settled.win ? "text-accent" : "text-danger")}>
                  {phase.settled.crashPoint.toFixed(2)}
                  <span className="text-4xl">×</span>
                </p>
                <p className="mt-2 text-sm text-text-2">
                  {phase.settled.win
                    ? `Bailed at ${phase.settled.cashOut?.toFixed(2)}× — ${formatSpark(phase.settled.payout)} back`
                    : `The curve broke. ${formatSpark(phase.settled.payout - Math.floor(0))} — the stake rides with it.`}
                </p>
              </motion.div>
            ) : (
              <motion.p key="idle" initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="tabular font-display text-6xl font-semibold text-text-1/40 md:text-7xl">
                1.00×
              </motion.p>
            )}
          </AnimatePresence>
        </div>
      </div>

      <div className="glass grain space-y-5 self-start rounded-3xl p-6">
        <StakeInput stake={stake} onChange={setStake} disabled={running || pending} />
        <div className="space-y-2">
          <label htmlFor="crash-auto" className="flex items-center justify-between text-xs font-medium uppercase tracking-[0.14em] text-text-3">
            Auto cash-out
            <span className="normal-case tracking-normal text-text-3">optional</span>
          </label>
          <input
            id="crash-auto"
            type="number"
            min={1.01}
            step={0.01}
            placeholder="e.g. 2.00"
            disabled={running || pending}
            value={autoCashOut}
            onChange={(e) => setAutoCashOut(e.target.value)}
            className="tabular w-full rounded-xl border border-line-strong bg-ink-1 px-4 py-2.5 font-display text-lg font-semibold text-text-1 outline-none placeholder:font-sans placeholder:text-sm placeholder:font-normal placeholder:text-text-3 focus:border-accent/50 disabled:opacity-50"
          />
        </div>
        {running ? (
          <Button onClick={bail} disabled={pending} className="w-full bg-[var(--danger)] py-4 font-display text-lg font-bold text-white shadow-[0_10px_30px_-8px_rgb(255_93_108/0.5)] hover:brightness-110">
            Cash out {formatSpark(Math.floor(stake * display))}
          </Button>
        ) : (
          <Button onClick={start} disabled={pending} className="w-full py-3 font-semibold">
            {pending ? "Lifting off…" : `Lift off — ${formatSpark(stake)}`}
          </Button>
        )}
        <p className="text-center text-[0.625rem] leading-relaxed text-text-3">
          The crash point is committed before the curve starts. P(C ≥ c) = 0.97/c at every target — the same maths as Limbo, wearing motion.
        </p>
      </div>
    </div>
  );
}

/** The curve up to `m`: x = elapsed share, y = multiplier share, both normalized 0–100. */
function curvePath(multiplier: number): string {
  const maxY = Math.max(2, multiplier * 1.15);
  const steps = 42;
  let d = "M 0 100";
  for (let i = 0; i <= steps; i++) {
    const m = 1 + (multiplier - 1) * (i / steps) ** 1.9; // ease-in, like the real growth
    const x = (i / steps) * xAt(multiplier);
    const y = 100 - ((m - 1) / (maxY - 1)) * 100;
    d += ` L ${x.toFixed(3)} ${Math.max(0, y).toFixed(3)}`;
  }
  return d;
}

/** The curve is anchored to the right edge wherever the multiplier is now. */
function xAt(multiplier: number): number {
  const reach = Math.min(1, Math.log(Math.max(multiplier, 1.0001)) / Math.log(10)); // 10× spans the full width
  return 8 + reach * 88;
}
