"use client";

import { motion, useReducedMotion, useScroll, useSpring, useTransform, type MotionValue } from "motion/react";
import { useRef } from "react";

const STEPS = [
  { title: "Act", body: "Pick one of today's six tasks, tuned to what you care about — a bike instead of the car, a plant-based dinner, a fixed leak." },
  { title: "Prove", body: "Snap a photo, run a timer or answer a quiz. Most proofs are checked in seconds; unclear photos go to a person." },
  { title: "Earn", body: "A verified action mints Spark. It's the only way Spark is ever created — there is no way to buy it." },
  { title: "Climb", body: "Spend it on cosmetics, try it in the Arena, defend your streak, and rise from Seedling to Old Growth." },
];

/**
 * The core loop is a true sequence, so it's numbered — and it's the one place
 * the page uses scroll-tied choreography (§9.2): the line draws through the
 * steps as you read, and each step lights as the line reaches it.
 */
export function LoopSection() {
  const ref = useRef<HTMLElement>(null);
  const reduce = useReducedMotion();
  const { scrollYProgress } = useScroll({ target: ref, offset: ["start 75%", "end 55%"] });
  const progress = useSpring(scrollYProgress, { stiffness: 90, damping: 24, mass: 0.6 });

  return (
    <section id="how-it-works" ref={ref} aria-labelledby="loop-title" className="relative scroll-mt-24 px-5 py-28 md:px-10 md:py-36">
      <div className="mx-auto max-w-6xl">
        <h2 id="loop-title" className="max-w-2xl font-display text-[clamp(2.2rem,4.6vw,3.6rem)] font-semibold leading-[1.02] tracking-[-0.035em]">
          Four steps. Under ninety seconds.
        </h2>
        <p className="mt-5 max-w-xl text-lg leading-relaxed text-text-2">
          EcoSpark is a habit you can feel: something good happens in the world, and something grows in yours.
        </p>

        <ol className="relative mt-16 grid gap-10 md:grid-cols-4 md:gap-8">
          {/* The track and its drawn line (desktop: horizontal, mobile: vertical). */}
          <div aria-hidden className="absolute left-[19px] top-2 h-[calc(100%-1rem)] w-px bg-line md:left-0 md:top-[19px] md:h-px md:w-full" />
          <motion.div
            aria-hidden
            style={reduce ? undefined : { scaleY: progress }}
            className="absolute left-[19px] top-2 h-[calc(100%-1rem)] w-px origin-top bg-gradient-to-b from-accent via-spark to-accent md:hidden"
          />
          <motion.div
            aria-hidden
            style={reduce ? undefined : { scaleX: progress }}
            className="absolute left-0 top-[19px] hidden h-px w-full origin-left bg-gradient-to-r from-accent via-spark to-accent md:block"
          />
          {STEPS.map((step, i) => (
            <Step key={step.title} index={i} step={step} progress={progress} reduce={!!reduce} />
          ))}
        </ol>
      </div>
    </section>
  );
}

function Step({ index, step, progress, reduce }: { index: number; step: (typeof STEPS)[number]; progress: MotionValue<number>; reduce: boolean }) {
  const at = index / STEPS.length + 0.04;
  const lit = useTransform(progress, [at - 0.04, at + 0.06], [0, 1]);
  const color = useTransform(lit, (v) => `color-mix(in oklab, var(--accent) ${Math.round(v * 100)}%, var(--line-strong))`);
  const glow = useTransform(lit, (v) => `0 0 ${Math.round(v * 28)}px -4px var(--accent-glow)`);
  const textOpacity = useTransform(lit, [0, 1], [0.45, 1]);
  return (
    <li className="relative grid grid-cols-[40px_1fr] gap-5 md:block">
      <motion.span
        style={reduce ? undefined : { borderColor: color, boxShadow: glow, color }}
        className="relative z-10 grid size-10 place-items-center rounded-full border-2 border-accent bg-ink-0 font-display text-sm font-semibold text-accent tabular"
      >
        {index + 1}
      </motion.span>
      <motion.div style={reduce ? undefined : { opacity: textOpacity }} className="md:mt-7">
        <h3 className="font-display text-2xl font-semibold tracking-tight">{step.title}</h3>
        <p className="mt-2.5 max-w-[17rem] text-[0.9375rem] leading-relaxed text-text-2">{step.body}</p>
      </motion.div>
    </li>
  );
}
