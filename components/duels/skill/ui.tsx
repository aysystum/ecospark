"use client";

import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { cn } from "@/lib/cn";
import { sfx } from "./sfx";

/** 3 · 2 · 1 · GO — shared by every game that needs a start gate. */
export function Countdown({ onDone, label }: { onDone: () => void; label?: string }) {
  const [n, setN] = useState(3);
  const [done, setDone] = useState(false);

  useEffect(() => {
    if (done) return;
    if (n > 0) {
      sfx.countdown(n === 1);
      const t = window.setTimeout(() => setN((v) => v - 1), 650);
      return () => window.clearTimeout(t);
    }
    sfx.go();
    const t = window.setTimeout(() => {
      setDone(true);
      onDone();
    }, 380);
    return () => window.clearTimeout(t);
  }, [n, done, onDone]);

  return (
    <div className="sd-count" aria-live="assertive">
      {label && <p className="sd-count-label">{label}</p>}
      <AnimatePresence mode="popLayout">
        <motion.span
          key={n}
          initial={{ opacity: 0, scale: 0.4, filter: "blur(8px)" }}
          animate={{ opacity: 1, scale: 1, filter: "blur(0px)" }}
          exit={{ opacity: 0, scale: 1.9, filter: "blur(10px)" }}
          transition={{ type: "spring", stiffness: 320, damping: 22 }}
          className={cn("sd-count-num", n === 0 && "sd-count-go")}
        >
          {n === 0 ? "GO" : n}
        </motion.span>
      </AnimatePresence>
    </div>
  );
}

/** Round pips: one per round, filled green for you, red for the rival. */
export function Pips({ total, mine, theirs }: { total: number; mine: number; theirs: number }) {
  const cells: ("you" | "them" | "open")[] = [];
  let m = mine;
  let t = theirs;
  for (let i = 0; i < total; i++) {
    if (m > 0) {
      cells.push("you");
      m--;
    } else if (t > 0) {
      cells.push("them");
      t--;
    } else cells.push("open");
  }
  return (
    <div className="sd-pips" aria-hidden>
      {cells.map((c, i) => (
        <span key={i} className={cn("sd-pip", c === "you" && "is-you", c === "them" && "is-them")} />
      ))}
    </div>
  );
}

/** A keycap-style hint line under the game surface. */
export function Hint({ children }: { children: React.ReactNode }) {
  return <p className="sd-hint">{children}</p>;
}

/** One-line banner used inside games for "too early", "check!" and similar. */
export function Flash({ text, tone = "accent" }: { text: string; tone?: "accent" | "danger" | "warn" }) {
  return (
    <AnimatePresence>
      <motion.p
        key={text}
        initial={{ opacity: 0, y: 6 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0 }}
        className={cn("sd-flash", tone === "danger" && "is-danger", tone === "warn" && "is-warn")}
      >
        {text}
      </motion.p>
    </AnimatePresence>
  );
}
