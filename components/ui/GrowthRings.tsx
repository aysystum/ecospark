"use client";

import { useMemo } from "react";
import { cn } from "@/lib/cn";

/**
 * Growth rings — the tier signature (§14). The number of visible rings is the
 * tier's rank, so a Canopy member's crest reads at a glance next to a
 * Seedling's. Pure SVG, currentColor-driven, and static under reduced motion.
 *
 * Variants:
 *  - "rings"  static ornament (profile crest, card corners)
 *  - "burst"  one-shot shockwave when the `burstKey` changes (loot reveals)
 *  - "spin"   an indeterminate loader made of the same rings
 */

export type GrowthRingsVariant = "rings" | "burst" | "spin";

const TIER_RING_COUNT: Record<string, number> = {
  seedling: 1,
  sapling: 2,
  grove: 3,
  canopy: 4,
  heartwood: 5,
  "old growth": 6,
};

export function tierRingCount(tier: string | number): number {
  if (typeof tier === "number") return Math.max(1, Math.min(6, tier));
  return TIER_RING_COUNT[tier.toLowerCase()] ?? 2;
}

export function GrowthRings({
  tier,
  size = 64,
  variant = "rings",
  burstKey,
  className,
}: {
  /** Tier name (see lib/economy/tiers) or a 1–6 rank. */
  tier: string | number;
  size?: number;
  variant?: GrowthRingsVariant;
  /** Change this to replay the burst (e.g. the loot item's id). */
  burstKey?: string | number;
  className?: string;
}) {
  const count = tierRingCount(tier);
  const rings = useMemo(() => {
    const out: { r: number; dash?: string; opacity: number }[] = [];
    for (let i = 0; i < count; i++) {
      const r = 12 + i * ((44 - 12) / Math.max(1, count - 1 || 1));
      out.push({
        r,
        opacity: 0.35 + (i / Math.max(1, count - 1)) * 0.65,
        // The outermost ring of 5+ rings carries the dashed ornament.
        dash: count >= 5 && i === count - 1 ? "3 5" : undefined,
      });
    }
    return out;
  }, [count]);

  return (
    <span
      role="img"
      aria-label={`Growth crest — ${count} ring${count === 1 ? "" : "s"}`}
      className={cn("relative inline-block", className)}
      style={{ width: size, height: size }}
    >
      <svg viewBox="0 0 64 64" className="size-full" aria-hidden>
        <circle cx="32" cy="32" r="30" fill="none" stroke="currentColor" strokeOpacity="0.08" strokeWidth="1.5" />
        {rings.map((ring, i) => (
          <circle
            key={i}
            cx="32"
            cy="32"
            r={ring.r}
            fill="none"
            stroke="currentColor"
            strokeOpacity={ring.opacity}
            strokeWidth={i === count - 1 ? 2.2 : 1.4}
            strokeLinecap="round"
            strokeDasharray={ring.dash}
            className={cn(variant !== "rings" && !prefersReduced() && "origin-center")}
            style={
              variant === "spin"
                ? { animation: `es-spin ${5 + i * 1.4}s linear infinite${i % 2 ? " reverse" : ""}`, transformOrigin: "32px 32px" }
                : undefined
            }
          />
        ))}
        {/* Heart of the crest */}
        <circle cx="32" cy="32" r="4.5" fill="currentColor" fillOpacity="0.9" />
      </svg>

      {variant === "burst" && (
        <span
          key={burstKey}
          aria-hidden
          className="pointer-events-none absolute inset-0 rounded-full border-2 border-current es-ring-burst"
          style={{ animationPlayState: prefersReduced() ? "paused" : "running" }}
        />
      )}
    </span>
  );
}

function prefersReduced(): boolean {
  return typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}
