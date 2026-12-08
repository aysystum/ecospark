"use client";

import { AnimatePresence, motion, useInView, useReducedMotion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { Footprints, Camera, Check, Droplets, Leaf, Recycle, Timer, Utensils } from "lucide-react";
import { AnimatedNumber } from "@/components/ui/AnimatedNumber";
import { SparkIcon } from "@/components/ui/SparkIcon";
// Direct module imports keep the landing bundle to HMAC + dice (no paytable tables).
import { fairFloatSource, hashServerSeed } from "@/lib/arena/fair";
import { diceMultiplier, diceWinChance, playDice } from "@/lib/arena/games/dice";
import { cn } from "@/lib/cn";
import type { ComponentType, SVGProps } from "react";

/* ── Task resolve demo (§11.1) ─────────────────────────────────────────── */

interface DemoTask {
  title: string;
  category: "transport" | "food" | "water" | "waste";
  difficulty: number;
  spark: number;
  co2: string;
  proof: string;
  icon: ComponentType<SVGProps<SVGSVGElement>>;
  bonus?: boolean;
}

const TASKS: DemoTask[] = [
  { title: "Swap one car trip for a bike ride", category: "transport", difficulty: 3, spark: 90, co2: "2.1 kg", proof: "Photo", icon: Footprints, bonus: true },
  { title: "Cook a fully plant-based dinner", category: "food", difficulty: 2, spark: 30, co2: "1.4 kg", proof: "Photo", icon: Utensils },
  { title: "Fix or report a dripping tap", category: "water", difficulty: 2, spark: 30, co2: "0.3 kg", proof: "Checkbox", icon: Droplets },
  { title: "Sort a week of recycling properly", category: "waste", difficulty: 1, spark: 10, co2: "0.6 kg", proof: "Photo", icon: Recycle },
];

function useLoop(ms: number, active: boolean) {
  const [i, setI] = useState(0);
  useEffect(() => {
    if (!active) return;
    const id = window.setInterval(() => setI((n) => n + 1), ms);
    return () => window.clearInterval(id);
  }, [ms, active]);
  return i;
}

export function TaskDemo() {
  const ref = useRef<HTMLDivElement>(null);
  const inView = useInView(ref, { margin: "-20% 0px" });
  const reduce = useReducedMotion();
  const tick = useLoop(3200, inView && !reduce);
  const [balance, setBalance] = useState(4_120);
  // The card is "resolving" from the moment the tick advances until its
  // reward has been counted into the balance.
  const [settledTick, setSettledTick] = useState(0);
  const resolving = tick !== settledTick;
  const order = [0, 1, 2].map((k) => TASKS[(tick + k) % TASKS.length]);

  useEffect(() => {
    if (tick === settledTick) return;
    const prev = TASKS[(tick - 1) % TASKS.length];
    const id = window.setTimeout(() => {
      setSettledTick(tick);
      setBalance((b) => b + prev.spark);
    }, 380);
    return () => window.clearTimeout(id);
  }, [tick, settledTick]);

  return (
    <div ref={ref} className="relative flex h-full flex-col">
      <div className="mb-4 flex items-center justify-between">
        <span className="text-xs font-medium uppercase tracking-[0.14em] text-text-3">Today · 4 of 6 left</span>
        <span className="flex items-center gap-1.5 rounded-full border border-spark/25 bg-spark/[0.08] px-2.5 py-1 text-sm font-semibold text-spark">
          <SparkIcon className="size-3.5" />
          <AnimatedNumber value={balance} />
        </span>
      </div>
      <div className="relative h-[250px]">
        <AnimatePresence initial={false} mode="popLayout">
          {order.map((task, depth) => (
            <motion.div
              key={`${task.title}-${tick + depth}`}
              layout
              initial={{ opacity: 0, y: 40, scale: 0.92 }}
              animate={{ opacity: 1 - depth * 0.3, y: depth * 86, scale: 1 - depth * 0.025, zIndex: 10 - depth }}
              exit={{ opacity: 0, y: -46, scale: 1.04, filter: "blur(8px)" }}
              transition={{ type: "spring", stiffness: 220, damping: 26 }}
              className="absolute inset-x-0 top-0"
            >
              <TaskCardMini task={task} resolving={depth === 0 && resolving} />
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
    </div>
  );
}

function TaskCardMini({ task, resolving }: { task: DemoTask; resolving: boolean }) {
  const Icon = task.icon;
  const color = `var(--cat-${task.category})`;
  return (
    <div className="panel relative overflow-hidden rounded-[var(--radius-lg)] p-4">
      <div aria-hidden className="absolute inset-y-0 left-0 w-1" style={{ background: color, boxShadow: `0 0 18px ${color}` }} />
      <div className="flex items-start gap-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-xl" style={{ background: `color-mix(in oklab, ${color} 14%, transparent)`, color }}>
          <Icon className="size-5" aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <p className="truncate text-[0.9375rem] font-medium text-text-1">{task.title}</p>
            {task.bonus && <span className="shrink-0 rounded-md bg-spark/15 px-1.5 py-0.5 text-[0.625rem] font-bold uppercase tracking-wider text-spark">1.5× Bonus</span>}
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-text-3">
            <span className="flex gap-0.5" aria-label={`Difficulty ${task.difficulty} of 5`}>
              {[1, 2, 3, 4, 5].map((d) => (
                <span key={d} className="h-1.5 w-3 rounded-full" style={{ background: d <= task.difficulty ? color : "var(--line-strong)" }} />
              ))}
            </span>
            <span className="flex items-center gap-1"><Leaf className="size-3" aria-hidden />{task.co2} CO₂e</span>
            <span className="flex items-center gap-1"><Camera className="size-3" aria-hidden />{task.proof}</span>
            <span className="flex items-center gap-1"><Timer className="size-3" aria-hidden />6h 12m</span>
          </div>
        </div>
        <span className="flex items-center gap-1 text-sm font-semibold text-spark tabular">
          +{task.spark}
          <SparkIcon className="size-3.5" />
        </span>
      </div>
      <AnimatePresence>
        {resolving && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="absolute inset-0 grid place-items-center bg-accent/15 backdrop-blur-[2px]"
          >
            <motion.span
              initial={{ scale: 0.4, rotate: -20 }}
              animate={{ scale: 1, rotate: 0 }}
              transition={{ type: "spring", stiffness: 420, damping: 16 }}
              className="grid size-11 place-items-center rounded-full bg-accent text-accent-ink shadow-[0_0_40px_var(--accent-glow)]"
            >
              <Check className="size-6" strokeWidth={3} aria-hidden />
            </motion.span>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

/* ── Agent demo (§21.2) ────────────────────────────────────────────────── */

const QUESTION = "Can I afford the Aurora frame?";
const ANSWER =
  "Not yet — it's 12,000 and you have 8,340. At your recent pace of about 520 a day, that's Thursday. Or skip the two silver cases you've been eyeing and it's yours tomorrow.";

export function AgentDemo() {
  const ref = useRef<HTMLDivElement>(null);
  const inView = useInView(ref, { once: true, margin: "-20% 0px" });
  const reduce = useReducedMotion();
  const [chars, setChars] = useState(0);
  const started = inView || reduce;

  useEffect(() => {
    if (!started) return;
    if (reduce) {
      setChars(ANSWER.length);
      return;
    }
    let n = 0;
    const delay = window.setTimeout(function step() {
      n += 2 + Math.floor(Math.random() * 3);
      setChars(Math.min(ANSWER.length, n));
      if (n < ANSWER.length) window.setTimeout(step, 28);
    }, 900);
    return () => window.clearTimeout(delay);
  }, [started, reduce]);

  return (
    <div ref={ref} className="flex h-full flex-col gap-3" aria-label="Example conversation with the EcoSpark agent">
      <motion.div
        initial={reduce ? false : { opacity: 0, x: 20 }}
        animate={started ? { opacity: 1, x: 0 } : undefined}
        transition={{ type: "spring", stiffness: 200, damping: 24 }}
        className="ml-auto max-w-[80%] rounded-2xl rounded-br-md bg-accent/90 px-4 py-2.5 text-sm font-medium text-accent-ink"
      >
        {QUESTION}
      </motion.div>
      <div className="flex max-w-[92%] gap-2.5">
        <span className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-full bg-gradient-to-br from-accent to-accent-2 text-accent-ink">
          <Leaf className="size-3.5" aria-hidden />
        </span>
        <div className="panel min-h-[96px] rounded-2xl rounded-tl-md px-4 py-3 text-sm leading-relaxed text-text-1">
          {chars === 0 ? (
            <span className="inline-flex gap-1 py-1.5" aria-label="Agent is typing">
              {[0, 1, 2].map((i) => (
                <span key={i} className="size-1.5 animate-bounce rounded-full bg-text-3" style={{ animationDelay: `${i * 120}ms` }} />
              ))}
            </span>
          ) : (
            <>
              {ANSWER.slice(0, chars)}
              {chars < ANSWER.length && <span className="ml-0.5 inline-block h-4 w-0.5 translate-y-0.5 animate-pulse bg-accent" />}
            </>
          )}
        </div>
      </div>
      <div className="mt-auto flex flex-wrap gap-2 pt-2">
        {["Plan my week", "Why 4,120 Spark?", "What's my best next task?"].map((s) => (
          <span key={s} className="rounded-full border border-line px-3 py-1 text-xs text-text-2">
            {s}
          </span>
        ))}
      </div>
    </div>
  );
}

/* ── Provably fair dice (§20.1) — real rolls from a revealed demo pair ── */

// A fixed, already-revealed seed pair, so the server render and the browser
// compute identical rolls. Every value below is HMAC-SHA256 output from
// lib/arena — anyone can recompute it with the published algorithm.
const DEMO_SERVER_SEED = "696d15200324be14442e49c46d22e5564320145f55c96dc85d543163397f249b";
const DEMO_CLIENT_SEED = "greenling-7f3a";
const DEMO_STAKE = 50;
const DEMO_BET = { target: 50, direction: "under" } as const;
const DEMO_HASH = hashServerSeed(DEMO_SERVER_SEED);
const ROLLS = [41, 42, 43, 44, 45].map((nonce) => {
  const r = playDice(DEMO_BET, fairFloatSource({ serverSeed: DEMO_SERVER_SEED, clientSeed: DEMO_CLIENT_SEED, nonce }), DEMO_STAKE);
  return { nonce, roll: r.roll, win: r.win, payout: r.payout };
});
const DEMO_MULTIPLIER = diceMultiplier(DEMO_BET);
const DEMO_CHANCE = Math.round(diceWinChance(DEMO_BET) * 100);

export function FairDiceDemo() {
  const ref = useRef<HTMLDivElement>(null);
  const inView = useInView(ref, { margin: "-20% 0px" });
  const reduce = useReducedMotion();
  const tick = useLoop(2600, inView && !reduce);
  const r = ROLLS[tick % ROLLS.length];

  return (
    <div ref={ref} className="flex h-full flex-col">
      <div className="panel rounded-[var(--radius-lg)] p-4">
        <div className="flex items-center justify-between text-xs text-text-3">
          <span>Roll under {DEMO_BET.target.toFixed(2)}</span>
          <span className="tabular">
            {DEMO_CHANCE}% to win, pays {DEMO_MULTIPLIER.toFixed(2)}×
          </span>
        </div>
        <div className="relative mt-4 h-2.5 rounded-full bg-[linear-gradient(90deg,var(--accent)_0%,var(--accent)_50%,var(--danger)_50%,var(--danger)_100%)] opacity-80">
          <motion.div
            className="absolute -top-2.5 h-7 w-1.5 -translate-x-1/2 rounded-full bg-white shadow-[0_0_14px_white]"
            animate={{ left: `${r.roll}%` }}
            transition={{ type: "spring", stiffness: 120, damping: 14 }}
          />
        </div>
        <div className="mt-5 flex items-end justify-between">
          <AnimatePresence mode="wait">
            <motion.span
              key={r.nonce}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              className={cn("font-display text-4xl font-semibold tabular", r.win ? "text-accent" : "text-danger")}
            >
              {r.roll.toFixed(2)}
            </motion.span>
          </AnimatePresence>
          <span className={cn("text-sm font-semibold tabular", r.win ? "text-accent" : "text-text-3")}>
            {r.win ? `+${r.payout} Spark` : `−${DEMO_STAKE} Spark`}
          </span>
        </div>
      </div>
      <dl className="mt-4 space-y-2 font-mono text-[0.6875rem] leading-relaxed">
        <div className="flex gap-2">
          <dt className="w-24 shrink-0 text-text-3">server hash</dt>
          <dd className="truncate text-text-2">{DEMO_HASH}</dd>
        </div>
        <div className="flex gap-2">
          <dt className="w-24 shrink-0 text-text-3">client seed</dt>
          <dd className="text-text-2">{DEMO_CLIENT_SEED}</dd>
        </div>
        <div className="flex gap-2">
          <dt className="w-24 shrink-0 text-text-3">nonce</dt>
          <dd className="tabular text-text-2">{r.nonce}</dd>
        </div>
      </dl>
      <p className="mt-auto pt-3 text-[0.6875rem] text-text-3">
        Real HMAC-SHA256 rolls from a revealed demo seed pair. Hash the revealed seed and replay any nonce to check them.
      </p>
    </div>
  );
}
