import { cn } from "@/lib/cn";
import type { ReactNode } from "react";
import type { Rarity } from "@/lib/economy/constants";

const rarityGlyph: Record<Rarity, string> = {
  common: "●",
  uncommon: "◆",
  rare: "▲",
  epic: "✦",
  legendary: "★",
  mythic: "✺",
};

/** Rarity chip — colour plus glyph plus label, so it's never colour-only (§23.13). */
export function RarityBadge({ rarity, className }: { rarity: Rarity; className?: string }) {
  return (
    <span
      className={cn("inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[0.6875rem] font-semibold uppercase tracking-wider", className)}
      style={{
        color: `var(--rarity-${rarity})`,
        borderColor: `color-mix(in oklab, var(--rarity-${rarity}) 35%, transparent)`,
        background: `color-mix(in oklab, var(--rarity-${rarity}) 10%, transparent)`,
      }}
    >
      <span aria-hidden>{rarityGlyph[rarity]}</span>
      {rarity}
    </span>
  );
}

type Tone = "neutral" | "accent" | "spark" | "danger" | "warn";
const tones: Record<Tone, string> = {
  neutral: "border-line text-text-2 bg-white/[0.03]",
  accent: "border-accent/30 text-accent bg-accent/10",
  spark: "border-spark/30 text-spark bg-spark/10",
  danger: "border-danger/30 text-danger bg-danger/10",
  warn: "border-warn/30 text-warn bg-warn/10",
};

export function Chip({ children, className, tone = "neutral" }: { children: ReactNode; className?: string; tone?: Tone }) {
  return (
    <span className={cn("inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium", tones[tone], className)}>
      {children}
    </span>
  );
}
