"use client";

import { motion, useReducedMotion } from "motion/react";
import { useId } from "react";
import { useNow } from "@/lib/hooks/useNow";
import { cn } from "@/lib/cn";

/**
 * Streak flame rendered at its earned intensity (§13.2, §18): hotter, taller
 * and more animated as the streak grows; milestone bands shift the palette
 * (7 / 30 / 100 / 365 days) so a long streak is recognisable on sight.
 */
export function StreakFlame({ days, size = 22, className }: { days: number; size?: number; className?: string }) {
  const reduce = useReducedMotion();
  const id = useId();
  const band = days >= 365 ? 4 : days >= 100 ? 3 : days >= 30 ? 2 : days >= 7 ? 1 : 0;
  const palettes = [
    ["#ffd27a", "#ff8a3d"],
    ["#ffe08a", "#ff6a2b"],
    ["#fff1b0", "#ff4f3a"],
    ["#d9f7ff", "#5cb8ff"],
    ["#f5e1ff", "#b27dff"],
  ];
  const [inner, outer] = palettes[band];
  const intensity = Math.min(1, 0.45 + Math.log10(Math.max(1, days)) / 3.2);
  const dead = days === 0;

  return (
    <motion.svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      className={cn("shrink-0 overflow-visible", className)}
      aria-hidden
      animate={reduce || dead ? undefined : { scaleY: [1, 1.06, 0.97, 1.04, 1], scaleX: [1, 0.97, 1.03, 0.98, 1] }}
      transition={{ duration: 1.6 - intensity * 0.6, repeat: Infinity, ease: "easeInOut" }}
      style={{ transformOrigin: "50% 90%", filter: dead ? "grayscale(1) opacity(0.4)" : `drop-shadow(0 0 ${4 + intensity * 6}px ${outer})` }}
    >
      <defs>
        <radialGradient id={`${id}-g`} cx="50%" cy="72%" r="65%">
          <stop offset="0%" stopColor="#fff" />
          <stop offset="35%" stopColor={inner} />
          <stop offset="100%" stopColor={outer} />
        </radialGradient>
      </defs>
      <path
        d="M12 2.5c.6 3.1-1.2 4.9-2.7 6.6C7.6 11 6 12.9 6 15.6A6 6 0 0 0 12 21.5a6 6 0 0 0 6-5.9c0-2.4-1.1-4.2-2.3-5.6-.3 1.3-1 2.3-2.1 2.8.4-3.6-.3-7.4-1.6-10.3Z"
        fill={`url(#${id}-g)`}
      />
      <path d="M12 21.5a3.2 3.2 0 0 1-3.2-3.2c0-1.9 1.6-2.9 2.4-4.6.6 1.3 2.1 2 2.9 3.4a3.2 3.2 0 0 1-2.1 4.4Z" fill="#fff" fillOpacity={0.55 * intensity} />
    </motion.svg>
  );
}

/** Live countdown to midnight in the user's own timezone — when the streak is decided (§11.2). */
export function useMidnightCountdown(timeZone: string): number | null {
  const now = useNow(30_000);
  return now === null ? null : msToLocalMidnight(timeZone, new Date(now));
}

export function msToLocalMidnight(timeZone: string, now = new Date()): number {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone, hour12: false, hour: "2-digit", minute: "2-digit", second: "2-digit" }).formatToParts(now);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
  const elapsed = ((get("hour") % 24) * 3600 + get("minute") * 60 + get("second")) * 1000;
  return 864e5 - elapsed;
}

export function formatCountdown(ms: number): string {
  const h = Math.floor(ms / 36e5);
  const m = Math.floor((ms % 36e5) / 6e4);
  return h > 0 ? `${h}h ${m.toString().padStart(2, "0")}m` : `${m}m`;
}
