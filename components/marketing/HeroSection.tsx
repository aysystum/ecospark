"use client";

import Link from "next/link";
import { motion, useReducedMotion, useScroll, useTransform } from "motion/react";
import { useRef, type ReactNode } from "react";
import { Button } from "@/components/ui/Button";
import { HeroCanvas } from "@/components/three/hero/HeroCanvas";

const ease = [0.16, 1, 0.3, 1] as const;

/**
 * The hero is the page's one bold moment: the procedural root system growing
 * through dark water, with a single orchestrated load sequence. Everything
 * below it stays quiet.
 */
export function HeroSection({ impact }: { impact: ReactNode }) {
  const ref = useRef<HTMLElement>(null);
  const reduce = useReducedMotion();
  const { scrollYProgress } = useScroll({ target: ref, offset: ["start start", "end start"] });
  const copyY = useTransform(scrollYProgress, [0, 1], [0, reduce ? 0 : -90]);
  const copyOpacity = useTransform(scrollYProgress, [0, 0.7], [1, 0]);
  const canvasY = useTransform(scrollYProgress, [0, 1], [0, reduce ? 0 : 120]);

  const stagger = (i: number) =>
    reduce
      ? {}
      : {
          initial: { opacity: 0, y: 24, filter: "blur(10px)" },
          animate: { opacity: 1, y: 0, filter: "blur(0px)" },
          transition: { duration: 1.1, ease, delay: 0.35 + i * 0.14 },
        };

  return (
    <section ref={ref} className="grain relative isolate flex min-h-[100svh] flex-col overflow-hidden" aria-labelledby="hero-title">
      <div aria-hidden className="absolute inset-0 -z-20 bg-[radial-gradient(70%_60%_at_70%_45%,color-mix(in_oklab,var(--accent)_9%,transparent),transparent_70%),radial-gradient(50%_50%_at_10%_90%,color-mix(in_oklab,var(--accent-2)_5%,transparent),transparent_70%)]" />
      <motion.div style={{ y: canvasY }} className="absolute inset-0 -z-10">
        <HeroCanvas eventSource={ref} />
      </motion.div>
      <div aria-hidden className="absolute inset-x-0 bottom-0 -z-10 h-48 bg-gradient-to-b from-transparent to-ink-0" />
      {/* Narrow screens: the scene sits under the copy, so give the text a scrim. */}
      <div aria-hidden className="absolute inset-x-0 top-0 -z-10 h-[75%] bg-gradient-to-b from-ink-0/85 via-ink-0/55 to-transparent md:hidden" />

      <motion.div style={{ y: copyY, opacity: copyOpacity }} className="mx-auto flex w-full max-w-7xl flex-1 flex-col justify-center px-5 pb-28 pt-36 md:px-10">
        <div className="max-w-[44rem]">
          <h1 id="hero-title" className="font-display text-[clamp(2.8rem,6.2vw,5.1rem)] font-semibold leading-[0.95] tracking-[-0.04em] text-text-1 [text-shadow:0_0_80px_rgb(70_240_160/0.18)]">
            <motion.span {...stagger(0)} className="block">
              Every good act
            </motion.span>
            <motion.span {...stagger(1)} className="block pb-2 font-light text-text-1/90">
              grows something.
            </motion.span>
          </h1>
          <motion.p {...stagger(2)} className="mt-7 max-w-[33rem] text-[1.075rem] leading-relaxed text-text-2 md:text-lg">
            Do something good for the planet — cycle instead of drive, fix a leak, finish a course. Prove it, and earn Spark: the
            currency of a world that grows with you.
          </motion.p>
          <motion.div {...stagger(3)} className="mt-10 flex flex-wrap items-center gap-3">
            <Button asChild size="lg">
              <Link href="/signup">Start earning</Link>
            </Button>
            <Button asChild size="lg" variant="secondary">
              <a href="#how-it-works">See how it works</a>
            </Button>
          </motion.div>
          <motion.ul {...stagger(4)} className="mt-10 flex flex-wrap gap-x-7 gap-y-2 text-sm text-text-3">
            <li>No deposits, ever</li>
            <li>Provably fair games</li>
            <li>Every Spark accounted for</li>
          </motion.ul>
        </div>
      </motion.div>

      <div className="relative mx-auto w-full max-w-7xl px-5 pb-10 md:px-10">{impact}</div>
    </section>
  );
}
