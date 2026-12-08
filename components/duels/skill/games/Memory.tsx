"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { motion } from "motion/react";
import { Brain } from "lucide-react";
import { cn } from "@/lib/cn";
import type { GameProps } from "../types";
import { sfx } from "../sfx";
import { TUNING } from "../rival";
import { useRng } from "../useRng";
import { Countdown, Hint } from "../ui";

type Phase = "ready" | "count" | "show" | "input" | "fail" | "done";

const PADS = [
  { glyph: "◆", label: "Fen", className: "p0" },
  { glyph: "●", label: "Moss", className: "p1" },
  { glyph: "▲", label: "Sun", className: "p2" },
  { glyph: "■", label: "Clay", className: "p3" },
];
const TARGET = 8;
const STEP = 560;

export function Memory({ difficulty, onFinish, onProgress, muted }: GameProps) {
  const [phase, setPhase] = useState<Phase>("ready");
  const [level, setLevel] = useState(0);
  const [rivalLevel, setRivalLevel] = useState(0);
  const [seq, setSeq] = useState<number[]>([]);
  const [lit, setLit] = useState<number | null>(null);
  const [inputIdx, setInputIdx] = useState(0);
  const [wrong, setWrong] = useState<number | null>(null);
  const [running, setRunning] = useState(false);

  const timers = useRef<number[]>([]);
  const levelRef = useRef(0);
  const rivalRef = useRef(0);
  const doneRef = useRef(false);
  const mutedRef = useRef(muted);
  const finishRef = useRef(onFinish);
  const progressRef = useRef(onProgress);
  useEffect(() => {
    finishRef.current = onFinish;
    progressRef.current = onProgress;
  });
  useEffect(() => {
    mutedRef.current = muted;
  }, [muted]);

  const rng = useRng("memory", difficulty);

  const schedule = useCallback((fn: () => void, ms: number) => {
    const id = window.setTimeout(fn, ms);
    timers.current.push(id);
    return id;
  }, []);

  useEffect(
    () => () => {
      timers.current.forEach((id) => window.clearTimeout(id));
    },
    [],
  );

  const makeSeq = useCallback(
    (length: number) => Array.from({ length }, () => Math.floor(rng.current() * 4)),
    [rng],
  );

  const finish = useCallback(
    (outcome: "win" | "loss") => {
      if (doneRef.current) return;
      doneRef.current = true;
      setRunning(false);
      setPhase("done");
      const mineLv = levelRef.current;
      const theirsLv = rivalRef.current;
      finishRef.current({
        outcome,
        myScore: mineLv,
        rivalScore: theirsLv,
        myLabel: `${mineLv} levels`,
        rivalLabel: `${theirsLv} levels`,
        stats: [
          { label: "Levels cleared", mine: `${mineLv}`, theirs: `${theirsLv}` },
          { label: "Longest sequence", mine: `${Math.max(0, mineLv + 2)}`, theirs: `${Math.max(0, theirsLv + 2)}` },
          { label: "Race to", mine: `${TARGET}`, theirs: `${TARGET}` },
        ],
        note:
          outcome === "win"
            ? "You out-remembered them."
            : "Their fingers kept the pace. Revenge is one tap away.",
      });
      if (outcome === "win") sfx.win();
      else sfx.lose();
    },
    [],
  );

  // Rival clock: they clear a level every `perLevel` ms until the match ends.
  useEffect(() => {
    if (!running) return;
    const id = window.setInterval(() => {
      rivalRef.current += 1;
      setRivalLevel(rivalRef.current);
      progressRef.current({
        mine: `Level ${levelRef.current}`,
        theirs: `Level ${rivalRef.current}`,
        status: `Race to ${TARGET}`,
      });
      if (rivalRef.current >= TARGET && !doneRef.current) finish("loss");
    }, TUNING.memory.perLevel[difficulty]);
    return () => window.clearInterval(id);
  }, [running, difficulty, finish]);

  // Playback of the sequence.
  useEffect(() => {
    if (phase !== "show" || seq.length === 0) return;
    seq.forEach((pad, i) => {
      schedule(() => {
        setLit(pad);
        if (!mutedRef.current) sfx.tap(pad);
      }, i * STEP);
      schedule(() => setLit(null), i * STEP + 380);
    });
    schedule(() => {
      setPhase("input");
      setInputIdx(0);
    }, seq.length * STEP + 260);
  }, [phase, seq, schedule]);

  function begin() {
    doneRef.current = false;
    levelRef.current = 0;
    rivalRef.current = 0;
    setLevel(0);
    setRivalLevel(0);
    setInputIdx(0);
    setWrong(null);
    setSeq(makeSeq(3));
    setRunning(true);
    setPhase("count");
  }

  function press(pad: number) {
    if (phase !== "input") return;
    if (seq[inputIdx] === pad) {
      if (!mutedRef.current) sfx.tap(pad);
      setLit(pad);
      schedule(() => setLit(null), 140);
      const next = inputIdx + 1;
      if (next < seq.length) {
        setInputIdx(next);
        return;
      }
      const nextLevel = levelRef.current + 1;
      levelRef.current = nextLevel;
      setLevel(nextLevel);
      progressRef.current({ mine: `Level ${nextLevel}`, theirs: `Level ${rivalRef.current}`, status: `Race to ${TARGET}` });
      if (nextLevel >= TARGET) {
        finish("win");
        return;
      }
      setSeq(makeSeq(nextLevel + 3));
      setPhase("show");
    } else {
      if (!mutedRef.current) sfx.wrong();
      setWrong(pad);
      setPhase("fail");
      schedule(() => {
        setWrong(null);
        setSeq((s) => [...s]);
        setPhase("show");
      }, 900);
    }
  }

  useEffect(() => {
    if (phase !== "input") return;
    const onKey = (e: KeyboardEvent) => {
      const n = Number(e.key);
      if (n >= 1 && n <= 4) {
        e.preventDefault();
        press(n - 1);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  if (phase === "ready") {
    return (
      <div className="sd-gate">
        <div className="sd-gate-art" data-art="memory" aria-hidden>
          <span className="sd-gate-brain">
            <Brain className="size-12" />
          </span>
        </div>
        <h3>A race up the ladder.</h3>
        <p>The pads flash a sequence — repeat it to climb a level. Clear eight before your rival does. One wrong pad and you replay the same level.</p>
        <button type="button" className="sd-cta" onClick={begin}>
          Start climbing
        </button>
        <Hint>Keys 1–4 also work. Sequences start at three steps.</Hint>
      </div>
    );
  }

  if (phase === "count") {
    return <Countdown onDone={() => setPhase("show")} label={`Race to ${TARGET} levels`} />;
  }

  return (
    <div className="sd-mem-wrap">
      <div className="sd-react-head">
        <span className="sd-kicker">You · level {level}</span>
        <span className="sd-mem-race">
          race to {TARGET}
          <em className="tabular">
            {level} <span>·</span> {rivalLevel}
          </em>
        </span>
        <span className="sd-kicker">Them · level {rivalLevel}</span>
      </div>

      <div className="sd-mem-grid">
        {PADS.map((p, i) => (
          <button
            key={p.label}
            type="button"
            className={cn("sd-mem-pad", p.className, lit === i && "is-lit", wrong === i && "is-wrong", phase !== "input" && "is-locked")}
            onClick={() => press(i)}
            aria-label={p.label}
          >
            <span className="sd-mem-glyph">{p.glyph}</span>
            <span className="sd-mem-label">{p.label}</span>
          </button>
        ))}
        {phase === "fail" && (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="sd-mem-fail">
            Clean slate — watch again.
          </motion.div>
        )}
      </div>

      <div className="sd-mem-progress" aria-hidden>
        {Array.from({ length: TARGET }).map((_, i) => (
          <span key={i} className={cn("sd-mem-node", i < level && "is-you", i < rivalLevel && i >= level && "is-them")} />
        ))}
      </div>

      <Hint>
        {phase === "show" ? "Watch closely…" : phase === "fail" ? "Wrong pad — same level, fresh run." : `Level ${level + 1} · ${level + 3} steps`}
      </Hint>
    </div>
  );
}
