"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Crosshair } from "lucide-react";
import { cn } from "@/lib/cn";
import type { GameProps } from "./../types";
import { sfx } from "../sfx";
import { TUNING } from "../rival";
import { useRng } from "../useRng";
import { Countdown, Hint } from "../ui";

type Phase = "ready" | "count" | "sweep" | "round";

const ROUNDS = 5;

export function Precision({ difficulty, onFinish, onProgress }: GameProps) {
  const [phase, setPhase] = useState<Phase>("ready");
  const [round, setRound] = useState(1);
  const [mine, setMine] = useState(0);
  const [theirs, setTheirs] = useState(0);
  const [last, setLast] = useState<{ mine: number; theirs: number } | null>(null);
  const [history, setHistory] = useState<{ mine: number; theirs: number }[]>([]);

  const needle = useRef<HTMLSpanElement | null>(null);
  const pos = useRef(0.5);
  const raf = useRef(0);
  const timer = useRef<number | null>(null);
  const phaseRef = useRef<Phase>("ready");
  const roundRef = useRef(1);
  const mineRef = useRef(0);
  const theirsRef = useRef(0);
  const finishRef = useRef(onFinish);
  const progressRef = useRef(onProgress);

  useEffect(() => {
    finishRef.current = onFinish;
    progressRef.current = onProgress;
  });

  useEffect(() => {
    phaseRef.current = phase;
    roundRef.current = round;
  }, [phase, round]);

  const rng = useRng("precision", difficulty);
  const accuracy = TUNING.precision.accuracy[difficulty];

  /** Speed ramps every round: 1.7s per traverse at round 1 down to 0.75s. */
  const period = Math.max(750, 1750 - (round - 1) * 250);

  useEffect(() => {
    if (phase !== "sweep") return;
    const t0 = performance.now();
    const tick = (now: number) => {
      const elapsed = (now - t0) % period;
      const t = elapsed / period;
      pos.current = t < 0.5 ? t * 2 : 2 - t * 2;
      if (needle.current) needle.current.style.left = `${pos.current * 100}%`;
      raf.current = requestAnimationFrame(tick);
    };
    raf.current = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf.current);
  }, [phase, period]);

  useEffect(
    () => () => {
      cancelAnimationFrame(raf.current);
      if (timer.current) window.clearTimeout(timer.current);
    },
    [],
  );

  const stop = useCallback(() => {
    if (phaseRef.current !== "sweep") return;
    cancelAnimationFrame(raf.current);
    const offset = Math.abs(pos.current - 0.5) * 2; // 0 centre → 1 edge
    const score = Math.max(0, Math.round(100 * (1 - offset) ** 1.7));
    const rivalScore = Math.max(0, Math.min(100, Math.round(accuracy * 100 + (rng.current() * 2 - 1) * 16)));
    if (score >= 90) sfx.win();
    else if (score >= 55) sfx.place();
    else sfx.wrong();
    setLast({ mine: score, theirs: rivalScore });
    setHistory((h) => [...h, { mine: score, theirs: rivalScore }]);
    mineRef.current += score;
    theirsRef.current += rivalScore;
    setMine(mineRef.current);
    setTheirs(theirsRef.current);
    progressRef.current({
      mine: `${mineRef.current}`,
      theirs: `${theirsRef.current}`,
      status: `Round ${roundRef.current} · ${score >= 90 ? "bullseye" : `${score} pts`}`,
    });

    const finished = roundRef.current >= ROUNDS;
    setPhase("round");
    timer.current = window.setTimeout(() => {
      if (!finished) {
        setRound((r) => r + 1);
        setPhase("sweep");
        setLast(null);
        return;
      }
      const outcome = mineRef.current > theirsRef.current ? "win" : mineRef.current < theirsRef.current ? "loss" : "draw";
      const best = Math.max(...history.map((h) => h.mine), score);
      const avg = Math.round((mineRef.current) / ROUNDS);
      finishRef.current({
        outcome,
        myScore: mineRef.current,
        rivalScore: theirsRef.current,
        myLabel: `${mineRef.current} pts`,
        rivalLabel: `${theirsRef.current} pts`,
        stats: [
          { label: "Total", mine: `${mineRef.current}`, theirs: `${theirsRef.current}` },
          { label: "Best round", mine: `${best}`, theirs: `${Math.max(...history.map((h) => h.theirs), rivalScore)}` },
          { label: "Average", mine: `${avg}`, theirs: `${Math.round(theirsRef.current / ROUNDS)}` },
        ],
        note:
          outcome === "win"
            ? "Steady hands, sharp eye."
            : outcome === "loss"
              ? "The needle got away from you."
              : "A pixel either way.",
      });
      if (outcome === "win") sfx.win();
      else if (outcome === "loss") sfx.lose();
      else sfx.draw();
    }, 1250);
  }, [accuracy, history, rng]);

  useEffect(() => {
    if (phase !== "sweep") return;
    const onKey = (e: KeyboardEvent) => {
      if (e.code === "Space" || e.code === "Enter") {
        e.preventDefault();
        stop();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [phase, stop]);

  if (phase === "ready") {
    return (
      <div className="sd-gate">
        <div className="sd-gate-art" data-art="precision" aria-hidden>
          <span className="sd-gate-cross">
            <Crosshair className="size-14" />
          </span>
        </div>
        <h3>Five passes. One sweet spot.</h3>
        <p>A needle sweeps the bar and gets faster every round. Stop it as close to the centre as you can — the middle is worth a hundred.</p>
        <button type="button" className="sd-cta" onClick={() => setPhase("count")}>
          Steady the needle
        </button>
        <Hint>Tap the bar, or press Space, to lock the needle.</Hint>
      </div>
    );
  }

  if (phase === "count") {
    return <Countdown onDone={() => setPhase("sweep")} label="Five rounds, rising speed" />;
  }

  return (
    <div className="sd-prec-wrap">
      <div className="sd-react-head">
                <span className="sd-kicker">
          Round {Math.min(round, ROUNDS)} of {ROUNDS}
        </span>
        <span className="sd-kicker tabular">
          You {mine} · Them {theirs}
        </span>
      </div>

      <button type="button" className={cn("sd-prec", phase === "sweep" ? "is-live" : "is-locked")} onClick={stop} aria-label="Stop the needle">
        <span className="sd-prec-zone" aria-hidden />
        <span className="sd-prec-zone mid" aria-hidden />
        <span className="sd-prec-bull" aria-hidden />
        <span className="sd-prec-needle" ref={needle} aria-hidden />
        <span className="sd-prec-labels" aria-hidden>
          <em>0</em>
          <em>50</em>
          <em>100</em>
        </span>
      </button>

      <div className="sd-prec-rounds">
        {Array.from({ length: ROUNDS }).map((_, i) => (
          <span key={i} className={cn("sd-prec-ring", history[i] && "is-filled", history[i] && history[i].mine >= 90 && "is-bull")}>
            {history[i] ? history[i].mine : "·"}
          </span>
        ))}
      </div>

      <AnimatePresence>
        {last && (
          <motion.p key={`${round}-${last.mine}`} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="sd-prec-verdict">
            <span className={cn("is-mine", last.mine > last.theirs && "is-ahead")}>You {last.mine}</span>
            <span className="sd-prec-sep">·</span>
            <span className={cn("is-theirs", last.theirs > last.mine && "is-ahead")}>Them {last.theirs}</span>
          </motion.p>
        )}
      </AnimatePresence>

      <Hint>{phase === "round" ? "Next pass…" : "Centre is 100. The needle speeds up each round."}</Hint>
    </div>
  );
}
