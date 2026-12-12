import { Suspense } from "react";
import { connection } from "next/server";
import type { Metadata } from "next";
import { readDemoSession, walletView } from "@/lib/demo/session";
import { isFaucetReason, type LedgerReason } from "@/lib/economy/ledger";
import { isDemoMode } from "@/lib/env";
import { getServerSupabase } from "@/lib/supabase/server";
import { LeaderboardView, type BoardRow, type Board } from "@/components/leaderboard/LeaderboardView";

/** Demo fixtures carry faces so the podium reads like the live board. */
const DEMO_FACE: Record<string, string> = {
  greenling: "https://i.pravatar.cc/160?img=45",
  fernweh: "https://i.pravatar.cc/160?img=12",
  tideline: "https://i.pravatar.cc/160?img=32",
  solarray: "https://i.pravatar.cc/160?img=68",
  solarpunk: "https://i.pravatar.cc/160?img=15",
  mossy: "https://i.pravatar.cc/160?img=47",
  riverkeeper: "https://i.pravatar.cc/160?img=59",
  canopy_kid: "https://i.pravatar.cc/160?img=13",
  hortense: "https://i.pravatar.cc/160?img=26",
  riya_grows: "https://i.pravatar.cc/160?img=44",
};
import { Skeleton } from "@/components/ui/Skeleton";

/** Per-request route: render on demand rather than blocking the prerender. */
export const instant = false;

export const metadata: Metadata = {
  title: "Leaderboard",
  description: "Weekly, streak, Grove and all-time boards. The weekly board closes Sunday 23:59:59 UTC.",
};

/** The most recent Sunday 23:59:59 UTC boundary (week start). */
function weekStartUtc(now: Date): number {
  const day = now.getUTCDay();
  const back = (day === 0 ? 7 : day) + 1; // Monday 00:00 UTC
  const monday = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - back + 1);
  return monday;
}

export default function LeaderboardPage() {
  return (
    <Suspense fallback={<BoardSkeleton />}>
      <Leaderboard />
    </Suspense>
  );
}

async function Leaderboard() {
  await connection();
  if (!isDemoMode) {
    const boards = await loadLiveBoards();
    if (boards) return <LeaderboardView boards={boards} />;
  }
  const boards = await loadDemoBoards();
  return <LeaderboardView boards={boards} />;
}

/** Live boards from get_board() — ranks computed in Postgres, viewer flagged by the RPC. */
async function loadLiveBoards(): Promise<Record<string, Board> | null> {
  const supabase = await getServerSupabase();
  if (!supabase) return null;
  const [weekly, streak, alltime, groves, window] = await Promise.all([
    supabase.rpc("get_board", { p_board: "weekly", p_scope: "everyone", p_limit: 10 }),
    supabase.rpc("get_board", { p_board: "streak", p_scope: "everyone", p_limit: 10 }),
    supabase.rpc("get_board", { p_board: "alltime", p_scope: "everyone", p_limit: 10 }),
    supabase.rpc("get_grove_standings", { p_limit: 8 }),
    supabase.rpc("get_my_weekly_window"),
  ]);
  if (weekly.error || streak.error || alltime.error) return null;
  const map = (rows: unknown[] | null): BoardRow[] =>
    (rows ?? []).map((r) => {
      const row = r as {
        rank: number;
        username: string;
        display_name: string;
        avatar_url: string | null;
        score: number;
        secondary: number | null;
        title: string | null;
        frame: { rarity?: string } | null;
        is_viewer: boolean;
      };
      return {
        rank: Number(row.rank),
        username: row.username,
        displayName: row.display_name ?? row.username,
        avatarUrl: row.avatar_url ?? null,
        title: row.title ?? null,
        frameRarity: row.frame?.rarity ?? null,
        secondary: row.secondary === null || row.secondary === undefined ? null : Number(row.secondary),
        score: Number(row.score),
        isViewer: !!row.is_viewer,
      };
    });
  const endsAt = (() => {
    const w = (window.data ?? null) as { ends_at?: string } | null;
    return w?.ends_at ?? nextSundayClose().toISOString();
  })();
  const groveRows: BoardRow[] = ((groves.data ?? []) as { rank: number; slug: string; name: string; weekly_points: number; is_mine: boolean }[]).map((g) => {
    return { rank: Number(g.rank), username: g.slug, displayName: g.name, score: Number(g.weekly_points), isViewer: !!g.is_mine, isGrove: true };
  });
  return {
    weekly: { rows: map(weekly.data), unit: "Spark this week", endsAt },
    streak: { rows: map(streak.data), unit: "current streak · days" },
    guild: { rows: groveRows, unit: "Grove points this week" },
    allTime: { rows: map(alltime.data), unit: "lifetime Spark" },
  };
}

async function loadDemoBoards(): Promise<Record<string, Board>> {
  const s = await readDemoSession();
  const wallet = walletView(s);

  // The viewer's weekly score is real: every faucet credit since Monday UTC.
  const weekStart = weekStartUtc(new Date());
  let myWeekly = 0;
  for (const e of s.wallet.ledger) {
    if (Date.parse(e.createdAt) < weekStart) break;
    if (e.amount > 0 && isFaucetReason(e.reason as LedgerReason)) myWeekly += e.amount;
  }

  const me = { username: "riya_grows", displayName: "Riya", isViewer: true, streak: 23, lifetime: wallet.lifetime };

  const seedWeekly = 2740;
  const weekly: BoardRow[] = [
    { rank: 1, username: "greenling", displayName: "Asha", score: 4_180, isViewer: false },
    { rank: 2, username: "fernweh", displayName: "Kofi", score: 3_905, isViewer: false },
    { rank: 3, username: "tideline", displayName: "Mara", score: 3_660, isViewer: false },
    { rank: 4, username: "solarray", displayName: "Dev", score: 3_240, isViewer: false },
    { rank: 5, username: "solarpunk", displayName: "Theo", score: 3_120, isViewer: false },
    { rank: 6, username: "mossy", displayName: "Mei", score: 2_980, isViewer: false },
    { rank: 7, username: "riverkeeper", displayName: "Jonah", score: 2_845, isViewer: false },
    { rank: 8, username: "canopy_kid", displayName: "Sam", score: 2_690, isViewer: false },
    { rank: 9, username: "hortense", displayName: "Ines", score: 2_404, isViewer: false },
  ];
  const mineWeekly: BoardRow = { rank: 0, ...me, score: seedWeekly + myWeekly };
  const weeklyBoard = insertRow(weekly, mineWeekly);

  const streak: BoardRow[] = [
    { rank: 1, username: "fernweh", displayName: "Kofi", score: 214, isViewer: false },
    { rank: 2, username: "tideline", displayName: "Mara", score: 187, isViewer: false },
    { rank: 3, username: "mossy", displayName: "Mei", score: 61, isViewer: false },
    { rank: 4, username: "greenling", displayName: "Asha", score: 42, isViewer: false },
    { rank: 5, username: "solarray", displayName: "Dev", score: 31, isViewer: false },
  ];
  const streakBoard = insertRow(streak, { rank: 0, ...me, score: me.streak });

  const guilds: BoardRow[] = [
    { rank: 1, username: "balcony-botanists", displayName: "Balcony Botanists", score: 18_420, isViewer: true },
    { rank: 2, username: "tidewatchers", displayName: "Tidewatchers", score: 15_240, isViewer: false },
    { rank: 3, username: "relay-riders", displayName: "Relay Riders", score: 14_906, isViewer: false },
    { rank: 4, username: "soil-society", displayName: "The Soil Society", score: 11_860, isViewer: false },
    { rank: 5, username: "grid-shift", displayName: "Grid Shift", score: 9_704, isViewer: false },
  ];

  const allTime: BoardRow[] = [
    { rank: 1, username: "fernweh", displayName: "Kofi", score: 84_260, isViewer: false },
    { rank: 2, username: "greenling", displayName: "Asha", score: 61_002, isViewer: false },
    { rank: 3, username: "tideline", displayName: "Mara", score: 40_215, isViewer: false },
    { rank: 4, username: "solarray", displayName: "Dev", score: 22_180, isViewer: false },
    { rank: 5, username: "hortense", displayName: "Ines", score: 16_905, isViewer: false },
  ];
  const allTimeBoard = insertRow(allTime, { rank: 0, ...me, score: me.lifetime });

  const boards: Record<string, Board> = {
    weekly: { rows: weeklyBoard, unit: "Spark this week", endsAt: nextSundayClose().toISOString() },
    streak: { rows: streakBoard, unit: "current streak · days" },
    guild: { rows: guilds, unit: "Grove points this week" },
    allTime: { rows: allTimeBoard, unit: "lifetime Spark" },
  };
  return boards;
}

/** Slides the viewer into a fixture board at their true position. */
function insertRow(rows: BoardRow[], mine: BoardRow): BoardRow[] {
  const merged = [...rows, mine].sort((a, b) => b.score - a.score);
  merged.forEach((r, i) => (r.rank = i + 1));
  const idx = merged.findIndex((r) => r.isViewer);
  if (idx < 3) return merged.slice(0, 10);
  return merged.slice(Math.max(0, idx - 2), idx + 3);
}

/** The next Sunday 23:59:59 UTC (§13.1: one global close, local display). */
function nextSundayClose(): Date {
  const now = new Date();
  const day = now.getUTCDay();
  const add = (7 - day) % 7;
  const close = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + add, 23, 59, 59));
  if (close.getTime() <= now.getTime()) close.setUTCDate(close.getUTCDate() + 7);
  return close;
}

function BoardSkeleton() {
  return (
    <div className="mx-auto max-w-3xl px-4 pb-16 pt-6" aria-busy="true" aria-label="Loading the leaderboard">
      <Skeleton className="h-40 w-full rounded-3xl" />
      <div className="mt-5 space-y-1.5">
        {Array.from({ length: 8 }, (_, i) => (
          <Skeleton key={i} className="h-14 w-full rounded-2xl" />
        ))}
      </div>
    </div>
  );
}
