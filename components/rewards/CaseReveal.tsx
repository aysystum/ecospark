"use client";

import { useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { Sparkles } from "lucide-react";
import type { CaseTier } from "@/components/rewards/CaseArt";
import { CosmeticArt } from "@/components/rewards/CosmeticArt";
import { Button } from "@/components/ui/Button";
import { SparkIcon } from "@/components/ui/SparkIcon";
import { RARITY_META, type Rarity } from "@/lib/rewards/catalog";
import { formatSpark } from "@/lib/economy/format";
import { cn } from "@/lib/cn";

/**
 * The case reveal (§14.2) — a weighted reel that decelerates onto the drop
 * the server already decided, then a rarity-scaled card. The reel is theatre:
 * the roll is replayed from the recorded outcome, so what you see is what the
 * committed seed produced. Reduced motion cuts straight to the card.
 */

export interface RevealItem {
  slug: string;
  name: string;
  type: string;
  rarity: Rarity;
}

export interface DropInfo extends RevealItem {
  blurb: string;
  duplicate: boolean;
  /** Spark granted instead of a second copy. */
  spark: number;
  box: string;
  boxName: string;
}

export interface ReelSeed {
  /** One id per opening, so a re-open restarts the reel. */
  id: string;
  tier: CaseTier;
  boxName: string;
  pool: RevealItem[];
  /** Reel length; the winner lands on WIN_INDEX. */
  count: number;
}

export const WIN_INDEX = 34;
const TILE = 104;
const GAP = 12;

function buildReel(seed: ReelSeed): RevealItem[] {
  const pool = seed.pool.length > 0 ? seed.pool : [{ slug: "frame-moss-ring", name: "Moss Ring", type: "frame", rarity: "common" as Rarity }];
  return Array.from({ length: seed.count }, (_, i) => pool[(i * 7 + Math.floor(i / 3)) % pool.length]);
}

export function CaseReveal({
  seed,
  drop,
  onClose,
  onEquip,
}: {
  seed: ReelSeed | null;
  drop: DropInfo | null;
  onClose: () => void;
  onEquip?: (slug: string) => void;
}) {
  const still = useReducedMotion() ?? false;
  const [landedFor, setLandedFor] = useState<string | null>(null);
  const landed = seed != null && (still || landedFor === seed.id);

  const reel = useMemo(() => (seed ? buildReel(seed) : []), [seed]);

  // Pin the winner into the reel as soon as the server answers.
  const items = useMemo(() => {
    if (!drop || reel.length === 0) return reel;
    return reel.map((it, i) => (i === WIN_INDEX ? { ...it, slug: drop.slug, name: drop.name, type: drop.type, rarity: drop.rarity } : it));
  }, [reel, drop]);

  useEffect(() => {
    if (!seed || still) return;
    const t = window.setTimeout(() => setLandedFor(seed.id), 4700);
    return () => window.clearTimeout(t);
  }, [seed, still]);

  const showResult = landed && drop != null;
  const meta = drop ? RARITY_META[drop.rarity] : null;

  // The track is padded by half the viewport, so translating by exactly
  // WIN_INDEX tiles puts the winning tile's centre on the marker — no
  // measurement, no first-paint jump.
  const target = WIN_INDEX * (TILE + GAP);

  return (
    <AnimatePresence>
      {seed && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-50 grid place-items-center bg-black/80 p-3 backdrop-blur-md"
          role="dialog"
          aria-modal="true"
          aria-label={`${seed.boxName} opening`}
        >
          <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden">
            <div className="absolute left-1/2 top-1/2 size-[42rem] -translate-x-1/2 -translate-y-1/2 rounded-full bg-[var(--spark-glow)] opacity-[0.07] blur-3xl" />
          </div>

          <AnimatePresence mode="wait">
            {!showResult ? (
              <motion.div
                key="reel"
                initial={{ opacity: 0, scale: 0.97 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.98 }}
                transition={{ duration: 0.25 }}
                className="relative w-full max-w-3xl"
              >
                <div className="text-center">
                  <p className="text-[0.625rem] font-bold uppercase tracking-[0.34em] text-text-3">Opening</p>
                  <h2 className="mt-1 font-display text-2xl font-semibold tracking-tight sm:text-3xl">{seed.boxName}</h2>
                </div>

                <div className="relative mt-6 overflow-hidden rounded-3xl border border-line-strong bg-ink-1/80 py-6">
                  {/* Edge fades */}
                  <div aria-hidden className="pointer-events-none absolute inset-y-0 left-0 z-20 w-24 bg-gradient-to-r from-ink-1 to-transparent" />
                  <div aria-hidden className="pointer-events-none absolute inset-y-0 right-0 z-20 w-24 bg-gradient-to-l from-ink-1 to-transparent" />
                  {/* Centre marker */}
                  <div aria-hidden className="pointer-events-none absolute inset-y-0 left-1/2 z-30 w-px -translate-x-1/2 bg-gradient-to-b from-transparent via-[var(--spark)] to-transparent opacity-90" />
                  <div aria-hidden className="pointer-events-none absolute left-1/2 top-1 z-30 -translate-x-1/2">
                    <div className="size-2 rotate-45 border-x border-b border-[var(--spark)]" />
                  </div>
                  <div aria-hidden className="pointer-events-none absolute bottom-1 left-1/2 z-30 -translate-x-1/2">
                    <div className="size-2 rotate-45 border-x border-t border-[var(--spark)]" />
                  </div>

                  <motion.div
                    className="flex items-stretch will-change-transform"
                    style={{ gap: GAP, paddingLeft: `calc(50% - ${TILE / 2}px)`, paddingRight: `calc(50% - ${TILE / 2}px)` }}
                    initial={{ x: 0 }}
                    animate={{ x: -target }}
                    transition={still ? { duration: 0 } : { duration: 4.55, ease: [0.06, 0.62, 0.07, 1] }}
                  >
                    {items.map((it, i) => {
                      const m = RARITY_META[it.rarity];
                      return (
                        <div
                          key={`${it.slug}-${i}`}
                          className={cn(
                            "relative flex shrink-0 flex-col items-center justify-end overflow-hidden rounded-2xl border bg-ink-2/70 pb-2 pt-1",
                            i === WIN_INDEX && landed ? "ring-2" : "",
                          )}
                          style={{ width: TILE, borderColor: `${m.color}44`, boxShadow: `inset 0 -28px 34px -24px ${m.color}` }}
                        >
                          <div className="grid size-[74px] place-items-center">
                            <CosmeticArt slug={it.slug} type={it.type} rarity={it.rarity} name={it.name} still className="size-[74px]" />
                          </div>
                          <span className="mt-1 line-clamp-1 px-1 text-center text-[0.5625rem] font-semibold" style={{ color: m.color }}>
                            {it.name}
                          </span>
                        </div>
                      );
                    })}
                  </motion.div>
                </div>

                <p className="mt-4 text-center text-[0.625rem] text-text-3">
                  Provably fair — this reel replays the committed drop. Verify any opening at{" "}
                  <span className="text-accent">/arena/fair</span>.
                </p>
              </motion.div>
            ) : (
              <motion.div
                key="result"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                className="relative w-full max-w-sm"
              >
                {drop && meta && <Burst color={meta.color} intense={drop.rarity === "mythic" || drop.rarity === "legendary"} />}
                <motion.div
                  initial={{ scale: 0.72, y: 28, opacity: 0, rotate: -2 }}
                  animate={{ scale: 1, y: 0, opacity: 1, rotate: 0 }}
                  transition={{ type: "spring", stiffness: 210, damping: 20 }}
                  className="glass grain relative overflow-hidden rounded-[32px] p-6 text-center"
                  style={{ boxShadow: `0 0 90px -22px ${meta?.color ?? "#fff"}` }}
                >
                  <div
                    aria-hidden
                    className="absolute inset-x-0 top-0 h-40 opacity-45"
                    style={{ background: `linear-gradient(180deg, ${meta?.color ?? "#fff"}55, transparent)` }}
                  />
                  <p className="relative text-[0.625rem] font-bold uppercase tracking-[0.24em]" style={{ color: meta?.color }}>
                    {meta?.label} {drop ? `· ${drop.type.replaceAll("_", " ")}` : ""}
                  </p>

                  {/* The item, on the case's own light. */}
                  <div className="relative mx-auto mt-3 grid size-44 place-items-center">
                    <div aria-hidden className="absolute inset-3 rounded-full blur-2xl" style={{ background: `radial-gradient(closest-side, ${meta?.color ?? "#fff"}66, transparent 72%)` }} />
                    {drop && <CosmeticArt slug={drop.slug} type={drop.type} rarity={drop.rarity} name={drop.name} still={still} className="relative size-36 drop-shadow-[0_14px_30px_rgba(0,0,0,0.6)]" />}
                  </div>
                  <h2 className="relative mt-3 font-display text-2xl font-semibold tracking-tight text-text-1">{drop?.name}</h2>
                  <p className="relative mt-1 text-xs leading-relaxed text-text-3">
                    {drop?.duplicate ? "You already own this — it converted to Spark." : drop?.blurb}
                  </p>

                  {drop?.duplicate && (
                    <p
                      className="tabular relative mt-3 inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-sm font-semibold"
                      style={{ borderColor: `${meta?.color}66`, color: "var(--spark)" }}
                    >
                      <SparkIcon className="size-3.5" aria-hidden /> +{formatSpark(drop.spark)} Spark
                    </p>
                  )}

                  <div className="relative mt-5 flex gap-2">
                    {drop && !drop.duplicate && onEquip && !["emote", "loot_box"].includes(drop.type) && (
                      <Button
                        variant="secondary"
                        onClick={() => {
                          onEquip(drop.slug);
                          onClose();
                        }}
                        className="flex-1 py-2.5 text-sm font-semibold"
                      >
                        Equip now
                      </Button>
                    )}
                    <Button onClick={onClose} className="flex-1 py-2.5 text-sm font-semibold">
                      {drop?.duplicate ? "Collect" : "Nice"}
                    </Button>
                  </div>
                </motion.div>
              </motion.div>
            )}
          </AnimatePresence>

          <button
            type="button"
            onClick={onClose}
            className="absolute right-4 top-4 rounded-full border border-line-strong bg-ink-1/80 px-3 py-1.5 text-xs font-semibold text-text-2 transition-colors hover:text-text-1"
          >
            Close
          </button>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

/** Rarity-scaled particle burst — pure CSS transforms, no layout thrash. */
function Burst({ color, intense }: { color: string; intense: boolean }) {
  const n = intense ? 26 : 14;
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 z-0 overflow-visible">
      {Array.from({ length: n }, (_, i) => {
        const a = (i / n) * Math.PI * 2 + (i % 3) * 0.2;
        const d = intense ? 210 : 150;
        return (
          <motion.span
            key={i}
            className="absolute left-1/2 top-1/2 block size-1.5 rounded-full"
            style={{ background: i % 3 === 0 ? "#fff" : color }}
            initial={{ x: 0, y: 0, opacity: 0.95, scale: 1 }}
            animate={{ x: Math.cos(a) * d, y: Math.sin(a) * d * 0.75 + 40, opacity: 0, scale: 0.2 }}
            transition={{ duration: intense ? 1.5 : 1.1, ease: "easeOut", delay: 0.05 + (i % 5) * 0.03 }}
          />
        );
      })}
      {intense && (
        <motion.div
          className="absolute inset-0 -z-10 rounded-full"
          style={{ background: `radial-gradient(closest-side, ${color}55, transparent 70%)` }}
          initial={{ opacity: 0.9, scale: 0.4 }}
          animate={{ opacity: 0, scale: 1.5 }}
          transition={{ duration: 0.9 }}
        />
      )}
    </div>
  );
}

/** Small inline marker used on equipable cards. */
export function EquippedBadge({ className }: { className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-1 rounded-full bg-accent/15 px-2 py-0.5 text-[0.5625rem] font-bold uppercase tracking-[0.1em] text-accent", className)}>
      <Sparkles className="size-3" aria-hidden /> Equipped
    </span>
  );
}
