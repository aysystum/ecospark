"use client";

import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { cn } from "@/lib/cn";
import type { GameProps } from "../types";
import { sfx } from "../sfx";
import { TUNING } from "../rival";
import { useRng } from "../useRng";
import { Hint, Pips } from "../ui";

type Side = "heads" | "tails";
type Phase = "pick" | "flip" | "reveal";
const ROUNDS = 5;
const WIN_AT = 3;

export function CoinToss({ difficulty, onFinish, onProgress }: GameProps) {
  const [phase, setPhase] = useState<Phase>("pick");
  const [pick, setPick] = useState<Side | null>(null);
  const [landed, setLanded] = useState<Side | null>(null);
  const [mine, setMine] = useState(0);
  const [theirs, setTheirs] = useState(0);
  const [round, setRound] = useState(1);
  const [log, setLog] = useState<{ round: number; side: Side; mine: boolean | null }[]>([]);
  const [verdict, setVerdict] = useState<string | null>(null);

  const finishRef = useRef(onFinish);
  const progressRef = useRef(onProgress);
  useEffect(() => {
    finishRef.current = onFinish;
    progressRef.current = onProgress;
  });

  const rng = useRng("coin", difficulty);
  const timer = useRef<number | null>(null);
  useEffect(() => () => {
    if (timer.current) window.clearTimeout(timer.current);
  }, []);

  function toss(side: Side) {
    if (phase !== "pick") return;
    setPick(side);
    setPhase("flip");
    setLanded(null);
    setVerdict("The coin is up…");
    sfx.coin();
    const result: Side = rng.current() < 0.5 ? "heads" : "tails";
    const rivalRight = rng.current() < TUNING.coin.skill[difficulty];
    timer.current = window.setTimeout(() => {
      setLanded(result);
      setPhase("reveal");
      sfx.land();
      const iWon = side === result;
      const theyWon = rivalRight;
      let mineInc = 0;
      let theirsInc = 0;
      if (iWon && !theyWon) mineInc = 1;
      else if (!iWon && theyWon) theirsInc = 1;
      const nextMine = mine + mineInc;
      const nextTheirs = theirs + theirsInc;
      setMine(nextMine);
      setTheirs(nextTheirs);
      setLog((l) => [...l, { round, side: result, mine: iWon }]);
      setVerdict(
        iWon && theyWon
          ? "Both called it — no point."
          : !iWon && !theyWon
            ? "Neither called it — no point."
            : iWon
              ? "You called it."
              : "Their call landed.",
      );
      progressRef.current({ mine: `${nextMine}`, theirs: `${nextTheirs}`, status: `Round ${round} · ${result}` });

      timer.current = window.setTimeout(() => {
        if (nextMine >= WIN_AT || nextTheirs >= WIN_AT || round >= ROUNDS) {
          const outcome = nextMine > nextTheirs ? "win" : nextMine < nextTheirs ? "loss" : "draw";
          finishRef.current({
            outcome,
            myScore: nextMine,
            rivalScore: nextTheirs,
            myLabel: `${nextMine} of ${round} calls`,
            rivalLabel: `${nextTheirs} of ${round} calls`,
            stats: [
              { label: "Correct calls", mine: `${nextMine}`, theirs: `${nextTheirs}` },
              { label: "Rounds played", mine: `${round}`, theirs: `${round}` },
              { label: "Best of", mine: `${ROUNDS}`, theirs: `${ROUNDS}` },
            ],
            note: outcome === "win" ? "The coin likes your voice." : outcome === "loss" ? "Physics had other plans." : "The coin refused to pick a side.",
          });
          if (outcome === "win") sfx.win();
          else if (outcome === "loss") sfx.lose();
          else sfx.draw();
        } else {
          setRound((r) => r + 1);
          setPhase("pick");
          setPick(null);
          setLanded(null);
          setVerdict(null);
        }
      }, 1400);
    }, 1550);
  }

  return (
    <div className="sd-coin-wrap">
      <div className="sd-react-head">
        <Pips total={ROUNDS} mine={mine} theirs={theirs} />
        <span className="sd-kicker">
          Round {Math.min(round, ROUNDS)} · first to {WIN_AT}
        </span>
      </div>

      <div className="sd-coin-stage">
        <div className={cn("sd-coin", phase === "flip" && "is-flipping", landed === "tails" && "is-tails")} aria-hidden>
          <span className="sd-coin-face sd-coin-heads">
            <span className="sd-coin-glyph">☀</span>
            <span className="sd-coin-word">Heads</span>
          </span>
          <span className="sd-coin-face sd-coin-tails">
            <span className="sd-coin-glyph">☾</span>
            <span className="sd-coin-word">Tails</span>
          </span>
          <span className="sd-coin-edge" />
        </div>

        <AnimatePresence mode="wait">
          <motion.p key={verdict ?? "empty"} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="sd-coin-verdict">
            {verdict ?? "Call it in the air."}
          </motion.p>
        </AnimatePresence>

        {phase === "pick" && (
          <div className="sd-coin-picks">
            <button type="button" className="sd-coin-pick" onClick={() => toss("heads")}>
              <span className="sd-coin-mini">☀</span>
              Heads
            </button>
            <button type="button" className="sd-coin-pick" onClick={() => toss("tails")}>
              <span className="sd-coin-mini">☾</span>
              Tails
            </button>
          </div>
        )}
        {phase !== "pick" && pick && (
          <p className="sd-coin-call">
            You called <strong>{pick}</strong>
          </p>
        )}
      </div>

      <div className="sd-log">
        {log.slice(-5).map((l) => (
          <span key={l.round} className={cn("sd-log-dot", l.mine ? "is-you" : "is-them")} title={`Round ${l.round}: ${l.side}`}>
            {l.side === "heads" ? "☀" : "☾"}
          </span>
        ))}
      </div>

      <Hint>Five rounds, first to three. Both right or both wrong is a push.</Hint>
    </div>
  );
}
