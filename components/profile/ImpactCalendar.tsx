"use client";

import { useMemo } from "react";
import { Flame, Sprout } from "lucide-react";
import type { ImpactDay, ProfileImpact } from "@/lib/settings/types";

/**
 * GitHub-style impact calendar: one square per day for the last six months,
 * shaded by how much verified action landed. It counts tasks (heaviest),
 * lessons, community posts, casino plays and trades — the same weights the
 * server used, so the totals above and the squares below always agree.
 */

const LEVELS = [0, 0.22, 0.4, 0.62, 0.9];

function levelOf(score: number): number {
  if (score <= 0) return 0;
  if (score <= 2) return 1;
  if (score <= 5) return 2;
  if (score <= 9) return 3;
  return 4;
}

function dayTitle(d: ImpactDay): string {
  const date = new Date(`${d.date}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
  if (d.score === 0) return `No activity · ${date}`;
  const bits: string[] = [];
  if (d.tasks) bits.push(`${d.tasks} ${d.tasks === 1 ? "task" : "tasks"}`);
  if (d.lessons) bits.push(`${d.lessons} ${d.lessons === 1 ? "lesson" : "lessons"}`);
  if (d.posts) bits.push(`${d.posts} ${d.posts === 1 ? "post" : "posts"}`);
  if (d.bets) bits.push(`${d.bets} ${d.bets === 1 ? "play" : "plays"}`);
  if (d.trades) bits.push(`${d.trades} ${d.trades === 1 ? "trade" : "trades"}`);
  return `${bits.join(" · ")} · ${date}`;
}

export function ImpactCalendar({ impact }: { impact: ProfileImpact | null }) {
  const weeks = useMemo(() => {
    if (!impact?.days.length) return [] as (ImpactDay | null)[][];
    const days = impact.days.slice(-182);
    const pad = new Date(`${days[0].date}T00:00:00Z`).getUTCDay();
    const cells: (ImpactDay | null)[] = [...Array<null>(pad).fill(null), ...days];
    const out: (ImpactDay | null)[][] = [];
    for (let i = 0; i < cells.length; i += 7) out.push(cells.slice(i, i + 7));
    return out;
  }, [impact]);

  if (!impact || weeks.length === 0) {
    return (
      <div className="rounded-2xl border border-dashed border-line px-5 py-8 text-center">
        <Sprout className="mx-auto size-6 text-text-3" aria-hidden />
        <p className="mt-2 text-sm text-text-2">No activity shared yet.</p>
        <p className="mt-0.5 text-xs text-text-3">Verified tasks, plays and trades paint this calendar once they land.</p>
      </div>
    );
  }

  const monthLabels: { col: number; label: string }[] = [];
  let lastMonth = -1;
  weeks.forEach((week, col) => {
    const first = week.find((d): d is ImpactDay => d != null);
    if (!first) return;
    const month = new Date(`${first.date}T00:00:00Z`).getUTCMonth();
    if (month !== lastMonth) {
      monthLabels.push({ col, label: new Date(`${first.date}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", timeZone: "UTC" }) });
      lastMonth = month;
    }
  });

  return (
    <div className="rounded-3xl border border-line bg-ink-2/40 p-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-text-3">Last six months</p>
          <p className="tabular mt-1 font-display text-xl font-semibold text-text-1">
            {impact.total.toLocaleString()} <span className="text-sm font-normal text-text-3">activity points</span>
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-4 text-xs text-text-3">
          <span className="flex items-center gap-1.5">
            <Flame className="size-3.5 text-[var(--warn)]" aria-hidden />
            <span className="tabular font-semibold text-text-1">{impact.currentStreak}</span> day streak
          </span>
          <span>
            best <span className="tabular font-semibold text-text-1">{impact.bestStreak}</span>
          </span>
          <span>
            active <span className="tabular font-semibold text-text-1">{impact.activeDays}</span>
          </span>
        </div>
      </div>

      <div className="mt-4 overflow-x-auto pb-1">
        <div className="relative" style={{ width: weeks.length * 17 }}>
          <div className="relative mb-1 h-3 text-[0.5625rem] text-text-3">
            {monthLabels.map((m) => (
              <span key={`${m.label}-${m.col}`} className="absolute whitespace-nowrap" style={{ left: m.col * 17 }}>
                {m.label}
              </span>
            ))}
          </div>
          <div
            className="grid grid-flow-col gap-[3px]"
            style={{ gridTemplateColumns: `repeat(${weeks.length}, 14px)`, gridTemplateRows: "repeat(7, 14px)" }}
            role="img"
            aria-label={`Impact calendar: ${impact.total} activity points over ${impact.activeDays} active days`}
          >
            {weeks.flat().map((d, i) =>
              d ? (
                <span
                  key={d.date}
                  title={dayTitle(d)}
                  className="rounded-[3px] ring-1 ring-inset ring-white/[0.04] transition-transform duration-150 hover:scale-[1.18] hover:ring-accent/50"
                  style={{ background: d.score === 0 ? "rgba(255,255,255,0.045)" : `color-mix(in oklab, var(--accent) ${LEVELS[levelOf(d.score)] * 100}%, rgba(255,255,255,0.045))` }}
                />
              ) : (
                <span key={`pad-${i}`} aria-hidden />
              ),
            )}
          </div>
        </div>
      </div>

      <div className="mt-3 flex items-center justify-end gap-1.5 text-[0.625rem] text-text-3">
        Less
        {LEVELS.map((v) => (
          <span
            key={v}
            aria-hidden
            className="size-[10px] rounded-[2px]"
            style={{ background: v === 0 ? "rgba(255,255,255,0.045)" : `color-mix(in oklab, var(--accent) ${v * 100}%, rgba(255,255,255,0.045))` }}
          />
        ))}
        More
      </div>
    </div>
  );
}
