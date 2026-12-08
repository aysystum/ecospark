"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { motion } from "motion/react";
import { Flame, Gauge } from "lucide-react";
import { cn } from "@/lib/cn";
import type { GameProps } from "../types";
import { sfx } from "../sfx";
import { TUNING } from "../rival";
import { mulberry32, seedFrom } from "../rng";
import { Countdown, Hint } from "../ui";

type Phase = "ready" | "count" | "play";

interface Ripple {
  id: number;
  x: number;
  y: number;
}

const DURATIONS = [30, 45] as const;

export function TapRush({ difficulty, onFinish, onProgress, muted }: GameProps) {
  const [phase, setPhase] = useState<Phase>("ready");
  const [duration, setDuration] = useState<(typeof DURATIONS)[number]>(30);
  const [taps, setTaps] = useState(0);
  const [rival, setRival] = useState(0);
  const [left, setLeft] = useState(30);
  const [ripples, setRipples] = useState<Ripple[]>([]);

  const finishRef = useRef(onFinish);
  const progressRef = useRef(onProgress);
  useEffect(() => {
    finishRef.current = onFinish;
    progressRef.current = onProgress;
  });

  const tapsRef = useRef(0);
  const rivalRef = useRef(0);
  const stampRef = useRef<number[]>([]);
  const nextId = useRef(1);
  const muteRef = useRef(muted);
  const [tps, setTps] = useState(0);

  useEffect(() => {
    muteRef.current = muted;
  }, [muted]);

  useEffect(() => {
    progressRef.current({ mine: "0 taps", theirs: "0 taps", status: `${duration}s match` });
  }, [duration]);

  /** The match clock and the rival's simulated thumb. */
  useEffect(() => {
    if (phase !== "play") return;
    const total = duration * 1000;
    const start = performance.now();
    const rate = TUNING.tap.rate[difficulty];
    const rng = mulberry32(seedFrom("tap", difficulty, duration));
    let last = start;

    const id = window.setInterval(() => {
      const now = performance.now();
      const dt = Math.min(140, now - last) / 1000;
      last = now;
      if (now - start > 300) rivalRef.current += rate * dt * (0.55 + rng() * 0.95);
      const remaining = Math.max(0, total - (now - start));
      setRival(Math.floor(rivalRef.current));
      setLeft(Math.ceil(remaining / 1000));
      setTps(stampRef.current.filter((t) => now - t < 1000).length);
      progressRef.current({
        mine: `${tapsRef.current} taps`,
        theirs: `${Math.floor(rivalRef.current)} taps`,
        status: `${Math.ceil(remaining / 1000)}s left`,
      });
      if (remaining <= 0) {
        window.clearInterval(id);
        const theirs = Math.floor(rivalRef.current);
        const mine = tapsRef.current;
        finishRef.current({
          outcome: mine > theirs ? "win" : mine < theirs ? "loss" : "draw",
          myScore: mine,
          rivalScore: theirs,
          myLabel: `${mine} taps`,
          rivalLabel: `${theirs} taps`,
          stats: [
            { label: "Taps", mine: String(mine), theirs: String(theirs) },
            { label: "Taps / second", mine: (mine / duration).toFixed(2), theirs: (theirs / duration).toFixed(2) },
            { label: "Match", mine: `${duration}s`, theirs: `${duration}s` },
          ],
          note: mine > theirs ? "Fastest thumb in the canopy." : mine < theirs ? "Their thumb never tired." : "Dead heat — even the clock flinched.",
        });
      }
    }, 100);

    return () => window.clearInterval(id);
  }, [phase, duration, difficulty]);

  const tap = useCallback(
    (e?: React.PointerEvent<HTMLButtonElement>) => {
      if (phase !== "play") return;
      tapsRef.current += 1;
      stampRef.current.push(performance.now());
      if (stampRef.current.length > 40) stampRef.current.shift();
      setTaps(tapsRef.current);
      if (!muteRef.current) sfx.tap(stampRef.current.length > 6 ? 5 : Math.min(5, Math.floor(stampRef.current.length / 2)));
      if (navigator.vibrate) navigator.vibrate(6);
      const host = e?.currentTarget;
      if (e && host) {
        const r = host.getBoundingClientRect();
        const id = nextId.current++;
        setRipples((cur) => [...cur.slice(-7), { id, x: e.clientX - r.left, y: e.clientY - r.top }]);
        window.setTimeout(() => setRipples((cur) => cur.filter((x) => x.id !== id)), 560);
      }
    },
    [phase],
  );

  // Space bar is a legitimate second thumb.
  useEffect(() => {
    if (phase !== "play") return;
    const onKey = (e: KeyboardEvent) => {
      if (e.code === "Space" || e.code === "Enter") {
        e.preventDefault();
        tap();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [phase, tap]);

  function begin() {
    tapsRef.current = 0;
    rivalRef.current = 0;
    stampRef.current = [];
    setTaps(0);
    setRival(0);
    setLeft(duration);
    setRipples([]);
    setPhase("count");
  }

  if (phase === "ready") {
    return (
      <div className="sd-gate">
        <div className="sd-gate-art" data-art="tap" aria-hidden>
          <span className="sd-gate-ring" />
          <span className="sd-gate-ring d2" />
          <span className="sd-gate-glyph">◉</span>
        </div>
        <h3>Pick your clock</h3>
        <p>Taps count for as long as the clock runs. Combo speed raises the pitch — and the crowd.</p>
        <div className="sd-seg">
          {DURATIONS.map((d) => (
            <button key={d} type="button" onClick={() => setDuration(d)} aria-pressed={duration === d} className={cn("sd-seg-btn", duration === d && "is-on")}>
              <span className="sd-seg-num">{d}</span>
              <span className="sd-seg-sub">seconds</span>
            </button>
          ))}
        </div>
        <button type="button" className="sd-cta" onClick={begin}>
          Start the burn
        </button>
        <Hint>Space bar works too — it is one tap per press.</Hint>
      </div>
    );
  }

  if (phase === "count") {
    return <Countdown onDone={() => setPhase("play")} label={`${duration}-second tap battle`} />;
  }

  return (
    <div className="sd-tap">
      <div className="sd-tap-hud">
        <div>
          <span className="sd-kicker">You</span>
          <motion.strong key={taps} initial={{ scale: 1.18 }} animate={{ scale: 1 }} transition={{ type: "spring", stiffness: 500, damping: 24 }} className="sd-tap-count">
            {taps}
          </motion.strong>
        </div>
        <div className="sd-tap-clock">
          <Gauge className="size-3.5" aria-hidden />
          <span className="tabular">{left}s</span>
        </div>
        <div className="sd-tap-rival">
          <span className="sd-kicker">Them</span>
          <strong className="sd-tap-count small tabular">{rival}</strong>
        </div>
      </div>

      <button
        type="button"
        className={cn("sd-tap-pad", tps >= 9 && "is-blazing", tps >= 6 && "is-hot")}
        onPointerDown={tap}
        aria-label="Tap"
      >
        <span className="sd-tap-pad-glow" aria-hidden />
        <span className="sd-tap-pad-inner">
          <Flame className={cn("size-9", tps >= 6 ? "opacity-100" : "opacity-60")} aria-hidden />
          <span className="sd-tap-pad-label">Tap</span>
          <span className="sd-tap-tps tabular">{tps.toFixed(1)} / s</span>
        </span>
        {ripples.map((r) => (
          <span key={r.id} className="sd-ripple" style={{ left: r.x, top: r.y }} aria-hidden />
        ))}
      </button>

      <Hint>Keep the rhythm under 1.2 s between taps to hold the combo.</Hint>
    </div>
  );
}
