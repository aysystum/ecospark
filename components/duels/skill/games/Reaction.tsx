"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Zap } from "lucide-react";
import { cn } from "@/lib/cn";
import type { GameProps, MatchResult } from "../types";
import { sfx } from "../sfx";
import { TUNING } from "../rival";
import { useRng } from "../useRng";
import { Countdown, Hint, Pips } from "../ui";

type Phase = "ready" | "count" | "wait" | "go" | "round";
const ROUNDS = 3;
const WIN_AT = 2;

export function Reaction({ difficulty, onFinish, onProgress }: GameProps) {
  const [phase, setPhase] = useState<Phase>("ready");
  const [round, setRound] = useState(1);
  const [mine, setMine] = useState(0);
  const [theirs, setTheirs] = useState(0);
  const [myMs, setMyMs] = useState<number | null>(null);
  const [rivalMs, setRivalMs] = useState<number | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const goAt = useRef(0);
  const timer = useRef<number | null>(null);
  const myTimes = useRef<number[]>([]);
  const theirTimes = useRef<number[]>([]);
  const finishRef = useRef(onFinish);
  const progressRef = useRef(onProgress);
  useEffect(() => {
    finishRef.current = onFinish;
    progressRef.current = onProgress;
  });

  const rng = useRng("reaction", difficulty);
  const clear = useCallback(() => {
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = null;
  }, []);
  useEffect(() => clear, [clear]);

  const settle = useCallback(
    (ms: number | false) => {
      clear();
      const mean = TUNING.reaction.mean[difficulty];
      const spread = TUNING.reaction.spread[difficulty];
      const theyMs = Math.max(150, Math.round(mean + (rng.current() * 2 - 1) * spread));
      const won = ms !== false && ms <= theyMs;

      setRivalMs(theyMs);
      setMyMs(ms === false ? null : ms);
      if (ms === false) {
        setNote("Too early — that round is theirs.");
        sfx.wrong();
      } else {
        setNote(won ? `You were ${theyMs - ms} ms faster.` : `They were ${ms - theyMs} ms faster.`);
        if (won) sfx.place();
        else sfx.wrong();
      }
      if (ms !== false) myTimes.current.push(ms);
      theirTimes.current.push(theyMs);

      const nextMine = mine + (won ? 1 : 0);
      const nextTheirs = theirs + (won ? 0 : 1);
      setMine(nextMine);
      setTheirs(nextTheirs);
      progressRef.current({
        mine: `${nextMine}`,
        theirs: `${nextTheirs}`,
        status: ms === false ? "False start" : `${ms} ms · theirs ${theyMs} ms`,
      });

      const finished = nextMine >= WIN_AT || nextTheirs >= WIN_AT || round >= ROUNDS;
      setPhase("round");
      timer.current = window.setTimeout(() => {
        if (!finished) {
          setRound((r) => r + 1);
          setMyMs(null);
          setRivalMs(null);
          setNote(null);
          setPhase("wait");
          return;
        }
        const outcome = nextMine > nextTheirs ? "win" : nextMine < nextTheirs ? "loss" : "draw";
        const bestMine = myTimes.current.length ? Math.min(...myTimes.current) : null;
        const bestTheirs = Math.min(...theirTimes.current);
        const avg = (xs: number[]) => (xs.length ? Math.round(xs.reduce((a, b) => a + b, 0) / xs.length) : 0);
        const result: MatchResult = {
          outcome,
          myScore: nextMine,
          rivalScore: nextTheirs,
          myLabel: `${nextMine} of ${ROUNDS} rounds`,
          rivalLabel: `${nextTheirs} of ${ROUNDS} rounds`,
          stats: [
            { label: "Best reaction", mine: bestMine === null ? "—" : `${bestMine} ms`, theirs: `${bestTheirs} ms` },
            { label: "Average", mine: myTimes.current.length ? `${avg(myTimes.current)} ms` : "—", theirs: `${avg(theirTimes.current)} ms` },
            { label: "Rounds won", mine: `${nextMine}`, theirs: `${nextTheirs}` },
          ],
          note:
            outcome === "win"
              ? "Nerves of carbon fibre."
              : outcome === "loss"
                ? "Blink and it is gone."
                : "Two brains, one stopwatch.",
        };
        if (outcome === "win") sfx.win();
        else if (outcome === "loss") sfx.lose();
        else sfx.draw();
        finishRef.current(result);
      }, finished ? 1400 : 1150);
    },
    [clear, difficulty, mine, round, rng, theirs],
  );

  // Wait for green: a random beat, then the signal.
  useEffect(() => {
    if (phase !== "wait") return;
    sfx.tick();
    timer.current = window.setTimeout(() => {
      goAt.current = performance.now();
      setPhase("go");
      sfx.go();
    }, 1200 + rng.current() * 2200);
    return clear;
  }, [phase, clear, rng]);

  const press = useCallback(() => {
    if (phase === "wait") settle(false);
    else if (phase === "go") settle(Math.round(performance.now() - goAt.current));
  }, [phase, settle]);

  useEffect(() => {
    if (phase !== "wait" && phase !== "go") return;
    const onKey = (e: KeyboardEvent) => {
      if (e.code === "Space" || e.code === "Enter") {
        e.preventDefault();
        press();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [phase, press]);

  if (phase === "ready") {
    return (
      <div className="sd-gate">
        <div className="sd-gate-art" data-art="reaction" aria-hidden>
          <span className="sd-gate-bolt">
            <Zap className="size-12" />
          </span>
        </div>
        <h3>Three rounds. One signal.</h3>
        <p>The panel stays dark for a random beat, then turns green. Tap the instant it does — tap early and the round is theirs.</p>
        <button type="button" className="sd-cta" onClick={() => setPhase("count")}>
          Take your marks
        </button>
        <Hint>Fastest two rounds take it. Space bar also counts.</Hint>
      </div>
    );
  }

  if (phase === "count") {
    return <Countdown onDone={() => setPhase("wait")} label={`Round ${round} of ${ROUNDS}`} />;
  }

  return (
    <div className="sd-react-wrap">
      <div className="sd-react-head">
        <Pips total={ROUNDS} mine={mine} theirs={theirs} />
        <span className="sd-kicker">
          Round {Math.min(round, ROUNDS)} · first to {WIN_AT}
        </span>
      </div>

      <button
        type="button"
        onClick={press}
        className={cn("sd-react", phase === "wait" && "is-wait", phase === "go" && "is-go", phase === "round" && "is-round")}
        aria-label={phase === "go" ? "Tap now" : "Wait for the signal"}
      >
        <span className="sd-react-bg" aria-hidden />
        <AnimatePresence mode="wait">
          {phase === "wait" && (
            <motion.span key="wait" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="sd-react-body">
              <span className="sd-react-pulse" aria-hidden />
              <span className="sd-react-title">Wait for green</span>
              <span className="sd-react-sub">Do not jump the gun</span>
            </motion.span>
          )}
          {phase === "go" && (
            <motion.span key="go" initial={{ opacity: 0, scale: 0.9 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0 }} className="sd-react-body">
              <span className="sd-react-title big">TAP</span>
              <span className="sd-react-sub">now</span>
            </motion.span>
          )}
          {phase === "round" && (
            <motion.span key="res" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="sd-react-body">
              <span className="sd-react-times">
                <span className={cn("sd-react-time", myMs !== null && rivalMs !== null && myMs < rivalMs && "is-best")}>
                  <em>You</em>
                  <strong className="tabular">{myMs === null ? "false" : `${myMs}`}</strong>
                  <em>ms</em>
                </span>
                <span className="sd-react-vs">vs</span>
                <span className={cn("sd-react-time", myMs !== null && rivalMs !== null && rivalMs < myMs && "is-best")}>
                  <em>Them</em>
                  <strong className="tabular">{rivalMs ?? "—"}</strong>
                  <em>ms</em>
                </span>
              </span>
              {note && <span className="sd-react-sub">{note}</span>}
            </motion.span>
          )}
        </AnimatePresence>
      </button>

      <Hint>{phase === "round" ? "Next round in a moment…" : "Click anywhere in the panel — or hit Space."}</Hint>
    </div>
  );
}
