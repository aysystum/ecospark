"use client";

import Image from "next/image";
import { cn } from "@/lib/cn";

/**
 * The one avatar (Q6): every surface that shows a person renders their
 * profile photo through this component, and accounts without one get the
 * EcoSpark default — initials on the brand gradient. A bare username where
 * an avatar belongs is a defect; this is the fix.
 *
 * Cosmetics follow the face, not just the profile page: an equipped frame
 * paints a gradient ring around the photo here, so the top bar, the feed, the
 * boards and every list agree with the owner's profile. `frame` is the item's
 * palette; `frameStyle` picks ring / dual / glow so a "crown" frame and a
 * "halo" frame read differently at 32px.
 */

const SIZES = { xs: 24, sm: 32, md: 40, lg: 56, xl: 88 } as const;

export type AvatarFrameStyle = "ring" | "dual" | "glow" | "crown" | "orbit" | "wave";

export interface AvatarFrame {
  colors: readonly string[];
  style?: AvatarFrameStyle;
  /** Sparse, named rarity for a faint outer lift on legendary+ frames. */
  rarity?: string;
}

export function Avatar({
  username,
  displayName,
  avatarUrl,
  size = "md",
  className,
  frame,
}: {
  username: string;
  displayName?: string | null;
  avatarUrl?: string | null;
  size?: keyof typeof SIZES;
  className?: string;
  /** The equipped frame, if any. Omit for a plain avatar. */
  frame?: AvatarFrame | null;
}) {
  const px = SIZES[size];
  const label = (displayName || username || "?").trim();
  const initials = label.slice(0, 2).toUpperCase();

  const colors = frame?.colors?.length ? frame.colors : null;
  const ringWidth = px <= 32 ? 2 : px <= 56 ? 3 : 4;

  // A conic sweep is the shared basis; the style varies stops and glow.
  const gradient = (() => {
    if (!colors) return undefined;
    const c = [...colors, colors[0]];
    if (frame?.style === "dual") return `conic-gradient(from 200deg, ${c[0]} 0deg, ${c[0]} 150deg, ${c[1 % c.length]} 150deg, ${c[1 % c.length]} 360deg)`;
    return `conic-gradient(from 210deg, ${c.join(", ")})`;
  })();

  const halo =
    frame?.style === "glow" || frame?.style === "crown" || frame?.rarity === "legendary" || frame?.rarity === "mythic"
      ? `0 0 ${Math.round(px * 0.55)}px -${Math.round(px * 0.18)}px ${colors?.[0] ?? "var(--accent)"}`
      : undefined;

  const inner = (
    <span
      className={cn(
        "grid size-full place-items-center overflow-hidden rounded-full border-ink-0 bg-gradient-to-br from-ink-3 to-ink-2 text-accent select-none",
        colors ? "border-transparent" : "border border-line-strong",
      )}
    >
      {avatarUrl ? (
        <Image src={avatarUrl} alt="" width={px} height={px} unoptimized className="absolute inset-0 size-full object-cover" />
      ) : (
        <span className="font-bold" style={{ fontSize: Math.max(10, px * 0.32) }}>
          {initials}
        </span>
      )}
    </span>
  );

  return (
    <span
      className={cn("relative inline-grid shrink-0 place-items-center rounded-full", colors && "p-[3px]", className)}
      style={{
        width: colors ? px + ringWidth * 2 : px,
        height: colors ? px + ringWidth * 2 : px,
        background: gradient,
        boxShadow: halo,
      }}
      aria-hidden={false}
      role="img"
      aria-label={`${label}'s avatar${frame ? `, ${frame.rarity ?? "custom"} frame equipped` : ""}`}
    >
      <span className="relative size-full overflow-hidden rounded-full">{inner}</span>
    </span>
  );
}
