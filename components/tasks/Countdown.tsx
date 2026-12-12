"use client";

import { useNow } from "@/lib/hooks/useNow";
import { cn } from "@/lib/cn";

/**
 * Live task countdowns (§1.3): ticking every second, humanized, and styled
 * for the three states that matter — normal, urgent (under an hour) and
 * ended. The clock is shared, so a page of cards ticks together without
 * each card owning an interval, and it survives tab switches and reconnects
 * because the value is recomputed from the absolute deadline every tick.
 */

export function msLeft(expiresAt: string, now: number): number {
  return Date.parse(expiresAt) - now;
}

/** "2d 04h 12m", "59m 21s", "48s" — always to the second. */
export function humanize(ms: number): string {
  if (ms <= 0) return "0s";
  const d = Math.floor(ms / 864e5);
  const h = Math.floor((ms % 864e5) / 36e5);
  const m = Math.floor((ms % 36e5) / 6e4);
  const s = Math.floor((ms % 6e4) / 1000);
  if (d > 0) return `${d}d ${String(h).padStart(2, "0")}h ${String(m).padStart(2, "0")}m`;
  if (h > 0) return `${h}h ${String(m).padStart(2, "0")}m ${String(s).padStart(2, "0")}s`;
  if (m > 0) return `${m}m ${String(s).padStart(2, "0")}s`;
  return `${s}s`;
}

export type CountdownState = "ended" | "urgent" | "normal";

export function countdownState(ms: number): CountdownState {
  if (ms <= 0) return "ended";
  return ms < 36e5 ? "urgent" : "normal";
}

export function TaskCountdown({
  expiresAt,
  className,
  endedLabel = "Ended",
}: {
  expiresAt: string;
  className?: string;
  endedLabel?: string;
}) {
  const now = useNow(1000);
  if (now === null) {
    // Hydration-stable placeholder with reserved width: no shift on mount.
    return <span className={cn("inline-block", className)}>–</span>;
  }
  const left = msLeft(expiresAt, now);
  const state = countdownState(left);
  if (state === "ended") return <span className={cn("font-medium text-text-3", className)}>{endedLabel}</span>;
  return (
    <span
      className={cn("tabular", state === "urgent" && "animate-pulse font-semibold text-warn", className)}
      role="timer"
      aria-label={`Ends in ${humanize(left)}`}
    >
      {humanize(left)}
    </span>
  );
}
