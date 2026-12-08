"use client";

import { cn } from "@/lib/cn";

/**
 * Case art (§14.2) — the three cache chests, rendered from the studio renders
 * in `public/rewards/cases`. The plates are lit on black, so they composite
 * with `mix-blend-mode: screen` over the page and keep their own floor glow
 * without a cut-out. `open` lifts the lid and pours light out of the seam.
 */

export type CaseTier = "bronze" | "silver" | "gold";

export const CASE_TIER_META: Record<
  CaseTier,
  { label: string; accent: string; glow: string; src: string }
> = {
  bronze: { label: "Bronze", accent: "#e0a479", glow: "rgb(224 164 121 / 0.45)", src: "/rewards/cases/bronze.webp" },
  silver: { label: "Silver", accent: "#dfe8f2", glow: "rgb(201 211 222 / 0.45)", src: "/rewards/cases/silver.webp" },
  gold: { label: "Gold", accent: "#ffcb5c", glow: "rgb(255 203 92 / 0.5)", src: "/rewards/cases/gold.webp" },
};

export function CaseArt({
  tier,
  className,
  still = false,
  open = false,
}: {
  tier: CaseTier;
  className?: string;
  still?: boolean;
  open?: boolean;
}) {
  const m = CASE_TIER_META[tier];
  return (
    <div className={cn("relative aspect-square select-none", className)} aria-hidden>
      {/* Floor glow */}
      <div
        className="absolute inset-x-2 bottom-1 h-1/3 rounded-[50%] blur-2xl"
        style={{ background: `radial-gradient(closest-side, ${m.glow}, transparent 72%)` }}
      />
      {/* The render itself */}
      <img
        src={m.src}
        alt=""
        draggable={false}
        decoding="async"
        className={cn(
          "relative size-full object-contain transition-transform duration-500",
          open ? "scale-[1.06] -translate-y-2" : "scale-100",
        )}
        style={{
          mixBlendMode: "screen",
          maskImage: "radial-gradient(circle at 50% 52%, #000 42%, rgba(0,0,0,0.65) 62%, transparent 88%)",
          WebkitMaskImage: "radial-gradient(circle at 50% 52%, #000 42%, rgba(0,0,0,0.65) 62%, transparent 88%)",
          filter: open ? `drop-shadow(0 0 34px ${m.glow})` : `drop-shadow(0 0 14px ${m.glow})`,
        }}
      />
      {/* Escaping light when open */}
      {open && (
        <div
          className={cn("pointer-events-none absolute inset-x-[18%] top-[16%] h-[46%] rounded-full blur-xl", still ? "opacity-60" : "animate-pulse")}
          style={{ background: `radial-gradient(closest-side, ${m.accent}, transparent 70%)`, opacity: 0.55 }}
        />
      )}
      {/* Idle gleam */}
      {!still && !open && (
        <div
          className="pointer-events-none absolute inset-0 animate-[es-gleam_5.5s_ease-in-out_infinite]"
          style={{
            background: `linear-gradient(115deg, transparent 38%, ${m.accent}22 47%, transparent 56%)`,
            maskImage: "radial-gradient(circle at 50% 50%, #000 60%, transparent 78%)",
            WebkitMaskImage: "radial-gradient(circle at 50% 50%, #000 60%, transparent 78%)",
          }}
        />
      )}
    </div>
  );
}
