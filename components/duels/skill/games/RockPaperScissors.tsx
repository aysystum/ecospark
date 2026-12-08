"use client";

import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { cn } from "@/lib/cn";
import type { GameProps } from "../types";
import { sfx } from "../sfx";
import { TUNING } from "../rival";
import { useRng } from "../useRng";
import { Hint, Pips } from "../ui";

type Hand = "rock" | "paper" | "scissors";
type Phase = "pick" | "shoot" | "reveal";

const HANDS: Hand[] = ["rock", "paper", "scissors"];
const GLYPH: Record<Hand, string> = { rock: "✊", paper: "✋", scissors: "✌" };
const BEATS: Record<Hand, Hand> = { rock: "scissors", paper: "rock", scissors: "paper" };
/** The hand that beats this one. */
const COUNTER: Record<Hand, Hand> = { rock: "paper", paper: "scissors", scissors: "rock" };
const ROUNDS = 5;
const WIN_AT = 3;

export function RockPaperScissors({ difficulty, onFinish, onProgress }: GameProps) {
  const [phase, setPhase] = useState<Phase>("pick");
  const [mineHand, setMineHand] = useState<Hand | null>(null);
  const [theirHand, setTheirHand] = useState<Hand | null>(null);
  const [mine, setMine] = useState(0);
  const [theirs, setTheirs] = useState(0);
  const [round, setRound] = useState(1);
  const [tally, setTally] = useState<Record<Hand, number>>({ rock: 0, paper: 0, scissors: 0 });
  const [verdict, setVerdict] = useState<string | null>(null);
  const [history, setHistory] = useState<("you" | "them" | "push")[]>([]);

  const rng = useRng("rps", difficulty);
  const timer = useRef<number | null>(null);
  const finishRef = useRef(onFinish);
  const progressRef = useRef(onProgress);
  useEffect(() => {
    finishRef.current = onFinish;
    progressRef.current = onProgress;
  });
  useEffect(
    () => () => {
      if (timer.current) window.clearTimeout(timer.current);
    },
    [],
  );

  const read = TUNING.rps.read[difficulty];

  function rivalHand(counts: Record<Hand, number>): Hand {
    const favourite = HANDS.reduce((best, h) => (counts[h] > counts[best] ? h : best), HANDS[0]);
    const seen = counts[favourite];
    // Only a rival who has seen you twice can start reading you — and even then
    // it is a guess, not an oracle.
    if (seen >= 2 && rng.current() < read) return COUNTER[favourite];
    return HANDS[Math.floor(rng.current() * 3)];
  }

  function shoot(hand: Hand) {
    if (phase !== "pick") return;
    setMineHand(hand);
    setTheirHand(null);
    setVerdict(null);
    setPhase("shoot");
    sfx.tick();
    const rival = rivalHand(tally);

    timer.current = window.setTimeout(() => {
      setTheirHand(rival);
      setPhase("reveal");
      sfx.land();

      const push = BEATS[hand] === rival && BEATS[rival] === hand ? false : hand === rival;
      const iWon = !push && BEATS[hand] === rival;
      const nextMine = mine + (!push && iWon ? 1 : 0);
      const nextTheirs = theirs + (!push && !iWon ? 1 : 0);
      setMine(nextMine);
      setTheirs(nextTheirs);
      setTally((t) => ({ ...t, [hand]: t[hand] + 1 }));
      setHistory((h) => [...h, push ? "push" : iWon ? "you" : "them"]);
      setVerdict(push ? "Same hand — push, no point." : iWon ? "You take the round." : "They take the round.");
      progressRef.current({ mine: `${nextMine}`, theirs: `${nextTheirs}`, status: `Round ${round} · ${hand} vs ${rival}` });

      const finished = nextMine >= WIN_AT || nextTheirs >= WIN_AT || round >= ROUNDS;
      timer.current = window.setTimeout(() => {
        if (!finished) {
          setRound((r) => r + 1);
          setPhase("pick");
          setMineHand(null);
          setTheirHand(null);
          setVerdict(null);
          return;
        }
        const outcome = nextMine > nextTheirs ? "win" : nextMine < nextTheirs ? "loss" : "draw";
        const pushes = history.filter((x) => x === "push").length + (push ? 1 : 0);
        finishRef.current({
          outcome,
          myScore: nextMine,
          rivalScore: nextTheirs,
          myLabel: `${nextMine} of ${round} rounds`,
          rivalLabel: `${nextTheirs} of ${round} rounds`,
          stats: [
            { label: "Rounds won", mine: `${nextMine}`, theirs: `${nextTheirs}` },
            { label: "Rounds played", mine: `${round}`, theirs: `${round}` },
            { label: "Pushes", mine: `${pushes}`, theirs: `${pushes}` },
          ],
          note:
            outcome === "win"
              ? "Read them like weather."
              : outcome === "loss"
                ? "They saw your tell."
                : "Perfectly matched hands.",
        });
        if (outcome === "win") sfx.win();
        else if (outcome === "loss") sfx.lose();
        else sfx.draw();
      }, 1500);
    }, 900);
  }

  return (
    <div className="sd-rps-wrap">
      <div className="sd-react-head">
        <Pips total={ROUNDS} mine={mine} theirs={theirs} />
        <span className="sd-kicker">
          Round {Math.min(round, ROUNDS)} · first to {WIN_AT}
        </span>
      </div>

      <div className="sd-rps-arena">
        <div className={cn("sd-rps-hand", phase === "shoot" && "is-shaking")}>
          <span className="sd-rps-owner">You</span>
          <span className="sd-rps-glyph">{mineHand ? GLYPH[mineHand] : "…"}</span>
          <span className="sd-rps-name">{mineHand ?? "pick"}</span>
        </div>

        <div className="sd-rps-mid">
          <span className="sd-rps-beat">{verdict ?? "3 · 2 · 1"}</span>
          <div className="sd-rps-hist">
            {history.slice(-5).map((h, i) => (
              <span key={i} className={cn("sd-rps-hdot", h === "you" && "is-you", h === "them" && "is-them")} />
            ))}
          </div>
        </div>

        <div className={cn("sd-rps-hand is-them", phase === "shoot" && "is-shaking")}>
          <span className="sd-rps-owner">Them</span>
          <span className="sd-rps-glyph">{theirHand ? GLYPH[theirHand] : "…"}</span>
          <span className="sd-rps-name">{theirHand ?? "…"}</span>
        </div>
      </div>

      <AnimatePresence mode="wait">
        {phase === "pick" ? (
          <motion.div key="pick" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} className="sd-rps-picks">
            {HANDS.map((h) => (
              <button key={h} type="button" className="sd-rps-pick" onClick={() => shoot(h)} aria-label={h}>
                <span>{GLYPH[h]}</span>
                <em>{h}</em>
              </button>
            ))}
          </motion.div>
        ) : (
          <motion.p key="wait" initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="sd-rps-wait">
            {phase === "shoot" ? "Shoot…" : "Next round in a moment"}
          </motion.p>
        )}
      </AnimatePresence>

      <Hint>Best of five. Champions learn your favourite hand — mix it up.</Hint>
    </div>
  );
}
