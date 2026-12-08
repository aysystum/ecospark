"use client";

import { useState } from "react";
import { motion } from "motion/react";
import { Crown, Flame, Trophy, Users } from "lucide-react";
import { formatSpark } from "@/lib/economy/format";
import { useNow } from "@/lib/hooks/useNow";
import { Medal } from "@/components/ui/Medals";
import { cn } from "@/lib/cn";

/**
 * The boards (§13). One global close — Sunday 23:59:59 UTC — shown to every
 * user in their own timezone. Weekly/streak/all-time rank individuals; the
 * Grove board ranks teams. The viewer's row is always on screen.
 */

export interface BoardRow {
  rank: number;
  username: string;
  displayName: string;
  score: number;
  isViewer: boolean;
}

export interface Board {
  rows: BoardRow[];
  unit: string;
  /** For boards with a hard close: the next boundary, ISO. */
  endsAt?: string;
}

type Tab = "weekly" | "streak" | "guild" | "allTime";

const TABS: { id: Tab; label: string; icon: typeof Trophy }[] = [
  { id: "weekly", label: "Weekly", icon: Trophy },
  { id: "streak", label: "Streak", icon: Flame },
  { id: "guild", label: "Groves", icon: Users },
  { id: "allTime", label: "All-time", icon: Crown },
];

const PRIZES = [5000, 3000, 2000, 1000, 500];

export function LeaderboardView({ boards }: { boards: Record<string, Board> }) {
  const [tab, setTab] = useState<Tab>("weekly");
  const now = useNow(1000);
  const board = boards[tab];

  return (
    <div className="mx-auto max-w-3xl px-4 pb-16 pt-6">
      <div className="glass grain relative overflow-hidden rounded-3xl p-6">
        <div aria-hidden className="absolute -right-24 -top-24 size-72 rounded-full bg-accent/10 blur-3xl" />
        <div className="relative flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <span className="grid size-12 place-items-center rounded-2xl border border-line-strong bg-ink-2 text-accent shadow-[0_0_36px_-10px_var(--accent-glow)]">
              <Trophy className="size-6" aria-hidden />
            </span>
            <div>
              <h1 className="font-display text-2xl font-semibold tracking-tight">Leaderboard</h1>
              <p className="text-xs text-text-3">{board.unit}</p>
            </div>
          </div>
          {board.endsAt && <CloseCountdown endsAt={board.endsAt} now={now} />}
        </div>

        <nav aria-label="Boards" className="relative mt-5 grid grid-cols-4 gap-1.5">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              aria-current={tab === t.id}
              className={cn(
                "flex items-center justify-center gap-1.5 rounded-xl border py-2 text-xs font-semibold transition-colors",
                tab === t.id ? "border-accent/50 bg-accent/15 text-accent" : "border-line bg-ink-2 text-text-2 hover:text-text-1",
              )}
            >
              <t.icon className="size-3.5" aria-hidden /> {t.label}
            </button>
          ))}
        </nav>
      </div>

      {tab === "weekly" && <PrizeStrip />}

      <motion.ul layout className="mt-5 space-y-1.5">
        {board.rows.map((row, i) => (
          <motion.li
            key={row.username}
            layout
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: i * 0.03 }}
            className={cn(
              "flex items-center gap-3 rounded-2xl border px-4 py-3",
              row.isViewer ? "border-accent/50 bg-accent/10" : "border-line bg-ink-2/50",
            )}
          >
            {row.rank <= 3 ? (
              <Medal place={row.rank as 1 | 2 | 3} size={30} />
            ) : (
              <span className="tabular grid size-8 shrink-0 place-items-center rounded-xl bg-white/5 text-sm font-bold text-text-3">{row.rank}</span>
            )}
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold text-text-1">
                {row.displayName}
                <span className="ml-1.5 text-xs font-normal text-text-3">@{row.username}</span>
              </p>
              {row.rank <= PRIZES.length && tab === "weekly" && (
                <p className="tabular text-[0.5625rem] text-[var(--spark)]">prize {formatSpark(PRIZES[row.rank - 1])}</p>
              )}
            </div>
            <span className={cn("tabular font-display text-lg font-semibold", row.isViewer ? "text-accent" : "text-text-1")}>
              {row.score >= 10_000 ? formatSpark(row.score) : row.score.toLocaleString()}
            </span>
          </motion.li>
        ))}
      </motion.ul>

      {tab === "weekly" && (
        <p className="mt-4 text-center text-[0.625rem] leading-relaxed text-text-3">
          Equal scores break by who reached them first. The final hour goes live — positions swap as they happen, and anyone within three of a prize line gets a nudge.
        </p>
      )}
    </div>
  );
}

/** §13.1: one global close, displayed locally. */
function CloseCountdown({ endsAt, now }: { endsAt: string; now: number | null }) {
  if (now == null) return <span className="tabular rounded-xl border border-line bg-ink-2 px-3 py-2 text-xs text-text-3">…</span>;
  const ms = Date.parse(endsAt) - now;
  const urgent = ms < 36e5;
  const d = Math.floor(ms / 864e5);
  const h = Math.floor((ms % 864e5) / 36e5);
  const m = Math.floor((ms % 36e5) / 60e3);
  const s = Math.floor((ms % 60e3) / 1000);
  return (
    <div className={cn("rounded-xl border px-4 py-2 text-center", urgent ? "border-warn/40 bg-warn/10" : "border-line bg-ink-2")}>
      <p className={cn("tabular font-display text-lg font-bold leading-none", urgent ? "text-warn" : "text-text-1")}>
        {d > 0 ? `${d}d ` : ""}
        {String(h).padStart(2, "0")}:{String(m).padStart(2, "0")}:{String(s).padStart(2, "0")}
      </p>
      <p className="mt-0.5 text-[0.5625rem] uppercase tracking-wider text-text-3">closes Sun 23:59:59 UTC</p>
    </div>
  );
}

function PrizeStrip() {
  return (
    <div className="mt-4 grid grid-cols-5 gap-1.5">
      {PRIZES.map((p, i) => (
        <div key={i} className={cn("rounded-xl border px-2 py-2 text-center", i === 0 ? "border-[var(--spark)]/40 bg-[var(--spark)]/10" : "border-line bg-ink-2/50")}>
          <p className="text-[0.5625rem] uppercase tracking-wider text-text-3">#{i + 1}</p>
          <p className="tabular text-sm font-bold text-[var(--spark)]">{formatSpark(p)}</p>
        </div>
      ))}
    </div>
  );
}
