"use client";

import { motion, useReducedMotion } from "motion/react";
import { AtSign, Check, Leaf } from "lucide-react";
import { Companion, COMPANION_IDS } from "@/components/companions/Companion";
import { SparkIcon } from "@/components/ui/SparkIcon";
import { GlobeLazy } from "@/components/three/globe";

const CARDS = [
  { icon: <SparkIcon className="size-5" />, title: "200 Spark welcome grant", body: "Lands when you finish the 40-second setup." },
  { icon: <AtSign className="size-5 text-accent" aria-hidden />, title: "Your name, claimed instantly", body: "Reserved the moment you sign up — not when you verify." },
  { icon: <Leaf className="size-5 text-accent" aria-hidden />, title: "Six tasks waiting", body: "Tuned to what you care about, ready the moment you verify." },
];

/**
 * The signup page's visual: the real Earth (NASA Blue Marble NG + VIIRS
 * night lights) rising like a horizon seen from orbit, with the product's
 * promise floating above it. Every asset here is original or NASA imagery.
 * The copy rides in the globe's overlay layer so it sits above the canvas.
 */
export function AuthVisual() {
  return (
    <div className="relative h-full overflow-hidden rounded-[32px] border border-line bg-[#02040a]">
      <GlobeLazy variant="panel" explorable={false} radius={32} overlay={<PanelCopy />} />
    </div>
  );
}

function PanelCopy() {
  const reduce = useReducedMotion();
  return (
    <div className="relative flex h-full flex-col p-10 xl:p-12">
      {/* Readability: darken the sky behind the copy, keep the planet vivid. */}
      <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 -z-10 h-[64%] bg-gradient-to-b from-[#02040a] via-[#02040a]/75 to-transparent" />
      <motion.h2
        initial={reduce ? false : { opacity: 0, y: 16 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 1, ease: [0.16, 1, 0.3, 1], delay: 0.25 }}
        className="max-w-md font-display text-[2.4rem] leading-[1.04] tracking-[-0.03em] text-white"
      >
        <span className="block font-semibold">Every good act</span>
        <span className="block font-light text-white/90">lights up the planet.</span>
      </motion.h2>
      <motion.p
        initial={reduce ? false : { opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.9, ease: [0.16, 1, 0.3, 1], delay: 0.4 }}
        className="mt-3 max-w-sm text-sm text-white/60"
      >
        That&apos;s the real Earth: NASA&apos;s Blue Marble, satellite city lights and clouds from a real day.
      </motion.p>

      <ul className="mt-8 grid max-w-md gap-3">
        {CARDS.map((c, i) => (
          <motion.li
            key={c.title}
            initial={reduce ? false : { opacity: 0, x: -18 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ type: "spring", stiffness: 140, damping: 20, delay: 0.5 + i * 0.12 }}
            className="flex items-start gap-3.5 rounded-2xl border border-white/10 bg-black/40 p-4 backdrop-blur-xl"
          >
            <span className="mt-0.5 grid size-9 shrink-0 place-items-center rounded-xl bg-white/[0.06]">{c.icon}</span>
            <span>
              <span className="flex items-center gap-1.5 text-sm font-semibold text-white">
                {c.title} <Check className="size-3.5 text-accent" aria-hidden />
              </span>
              <span className="mt-0.5 block text-[0.8125rem] leading-relaxed text-white/60">{c.body}</span>
            </span>
          </motion.li>
        ))}
      </ul>

      <motion.div
        initial={reduce ? false : { opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 1, ease: [0.16, 1, 0.3, 1], delay: 1 }}
        className="mt-auto flex items-end justify-between gap-6 rounded-3xl border border-white/10 bg-black/35 p-4 pl-5 backdrop-blur-xl"
      >
        <div>
          <p className="text-sm font-medium text-white">Pick a companion.</p>
          <p className="text-sm text-white/55">It grows with every good act.</p>
        </div>
        <div className="flex items-end -space-x-2">
          {COMPANION_IDS.map((id, i) => (
            <Companion key={id} id={id} size={i === 1 ? 70 : 58} className="drop-shadow-[0_10px_24px_rgba(0,0,0,0.6)]" />
          ))}
        </div>
      </motion.div>
    </div>
  );
}
