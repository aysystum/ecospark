"use client";

import Link from "next/link";
import { motion, useReducedMotion } from "motion/react";
import { useNow } from "@/lib/hooks/useNow";
import { ArrowUpRight, Lock } from "lucide-react";
import { AnimatedNumber } from "@/components/ui/AnimatedNumber";
import { ProgressRing } from "@/components/ui/ProgressRing";
import { SparkIcon } from "@/components/ui/SparkIcon";
import { formatCountdown, StreakFlame, useMidnightCountdown } from "@/components/shell/StreakFlame";
import { useViewerStore } from "@/components/shell/viewerStore";
import { nextStreakMilestone, tierProgress } from "@/lib/economy";
import { formatSpark } from "@/lib/economy/format";
import type { DashboardData } from "@/lib/data/types";
import { cn } from "@/lib/cn";

const ease = [0.16, 1, 0.3, 1] as const;

/** Staggered entrance for dashboard cards (§24.1 choreography). */
export function Stagger({ i, className, children }: { i: number; className?: string; children: React.ReactNode }) {
  const reduce = useReducedMotion();
  return (
    <motion.div
      className={className}
      initial={reduce ? false : { opacity: 0, y: 16, filter: "blur(6px)" }}
      animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
      transition={{ duration: 0.8, ease, delay: 0.05 + i * 0.06 }}
    >
      {children}
    </motion.div>
  );
}

export function BalanceCard({ data }: { data: DashboardData }) {
  // Select primitives — a selector returning a fresh object re-renders forever.
  const hydrated = useViewerStore((s) => s.viewer !== null);
  const liveBalance = useViewerStore((s) => s.balance);
  const liveLocked = useViewerStore((s) => s.locked);
  const balance = hydrated ? liveBalance : data.viewer.balance;
  const locked = hydrated ? liveLocked : data.viewer.locked;
  return (
    <Link href="/wallet" className="glass group relative flex h-full flex-col overflow-hidden rounded-[var(--radius-xl)] p-5 transition-transform duration-500 ease-[var(--ease-spring)] hover:-translate-y-0.5">
      <div aria-hidden className="absolute -right-10 -top-12 size-40 rounded-full bg-spark/15 blur-3xl" />
      <div className="flex items-center justify-between text-xs font-medium uppercase tracking-[0.14em] text-text-3">
        Spendable
        <ArrowUpRight className="size-4 opacity-0 transition-opacity group-hover:opacity-100" aria-hidden />
      </div>
      <div className="mt-2 flex items-center gap-2">
        <SparkIcon className="size-7" />
        <AnimatedNumber value={balance} className="font-display text-[2.1rem] font-semibold leading-none text-spark" />
      </div>
      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-text-3">
        <span className="flex items-center gap-1">
          <Lock className="size-3" aria-hidden /> <span className="tabular">{formatSpark(locked)}</span> locked
        </span>
        <span className="text-accent">
          +<span className="tabular">{formatSpark(data.earnedToday)}</span> today
        </span>
      </div>
      <Sparkline values={data.sparkline} className="mt-auto pt-4" />
    </Link>
  );
}

export function Sparkline({ values, className }: { values: number[]; className?: string }) {
  const w = 240;
  const h = 44;
  const max = Math.max(1, ...values);
  const min = Math.min(0, ...values);
  const pts = values.map((v, i) => [(i / Math.max(1, values.length - 1)) * w, h - ((v - min) / (max - min || 1)) * (h - 4) - 2]);
  const d = pts.map((p, i) => `${i ? "L" : "M"}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(" ");
  return (
    <svg viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" className={cn("h-12 w-full", className)} role="img" aria-label="Net Spark over the last 30 days">
      <defs>
        <linearGradient id="spark-area" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="var(--spark)" stopOpacity="0.35" />
          <stop offset="1" stopColor="var(--spark)" stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={`${d} L${w},${h} L0,${h} Z`} fill="url(#spark-area)" />
      <path d={d} fill="none" stroke="var(--spark)" strokeWidth="1.6" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
      <circle cx={pts.at(-1)?.[0]} cy={pts.at(-1)?.[1]} r="2.8" fill="var(--spark)" />
    </svg>
  );
}

export function TierCard({ data }: { data: DashboardData }) {
  const p = tierProgress(data.viewer.lifetimePoints);
  return (
    <div className="glass flex h-full items-center gap-4 rounded-[var(--radius-xl)] p-5">
      <ProgressRing value={p.pct} size={84} stroke={7} label={`${Math.round(p.pct * 100)}% to ${p.next?.name ?? "max tier"}`}>
        <span className="text-center leading-none">
          <span className="block font-display text-lg font-semibold tabular">{Math.round(p.pct * 100)}%</span>
        </span>
      </ProgressRing>
      <div className="min-w-0">
        <p className="text-xs font-medium uppercase tracking-[0.14em] text-text-3">Tier {p.tier.id}</p>
        <p className="font-display text-xl font-semibold">{p.tier.name}</p>
        <p className="mt-1 text-xs leading-snug text-text-2">
          {p.next ? (
            <>
              <span className="tabular">{formatSpark(p.toNext)}</span> to {p.next.name} — unlocks {p.next.unlocks[0].toLowerCase()}
            </>
          ) : (
            "Top tier reached. Prestige awaits."
          )}
        </p>
      </div>
    </div>
  );
}

export function StreakCard({ data }: { data: DashboardData }) {
  const v = data.viewer;
  const left = useMidnightCountdown(v.timezone);
  const safe = data.tasks.some((t) => t.state === "verified");
  const next = nextStreakMilestone(v.streakCurrent);
  return (
    <div className="glass relative flex h-full items-center gap-4 overflow-hidden rounded-[var(--radius-xl)] p-5">
      <div aria-hidden className="absolute -left-8 -top-10 size-36 rounded-full bg-[#ff8a3d]/15 blur-3xl" />
      <StreakFlame days={v.streakCurrent} size={64} />
      <div className="min-w-0">
        <p className="text-xs font-medium uppercase tracking-[0.14em] text-text-3">Streak</p>
        <p className="font-display text-xl font-semibold">
          <span className="tabular">{v.streakCurrent}</span> days
        </p>
        <p className={cn("mt-1 text-xs leading-snug", safe ? "text-accent" : left !== null && left < 4 * 36e5 ? "text-warn" : "text-text-2")}>
          {safe ? "Safe for today ✓" : left !== null ? `${formatCountdown(left)} to keep it alive` : "One verified task keeps it alive"}
          {next && <span className="text-text-3"> · {next.days - v.streakCurrent}d to +{formatSpark(next.reward)}</span>}
        </p>
      </div>
    </div>
  );
}

export function SeasonCountdown({ endsAt }: { endsAt: string }) {
  const now = useNow(60_000);
  if (now === null) return <span className="tabular">—</span>;
  const ms = Math.max(0, new Date(endsAt).getTime() - now);
  const d = Math.floor(ms / 864e5);
  const h = Math.floor((ms % 864e5) / 36e5);
  const local = new Date(endsAt).toLocaleString([], { weekday: "short", hour: "numeric", minute: "2-digit" });
  return (
    <span className="tabular" title={`Closes ${local} your time (Sunday 23:59:59 UTC)`}>
      {d > 0 ? `${d}d ${h}h` : `${h}h ${Math.floor((ms % 36e5) / 6e4)}m`}
    </span>
  );
}
