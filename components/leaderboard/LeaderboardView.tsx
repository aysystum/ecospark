"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { motion, useReducedMotion } from "motion/react";
import { ArrowDown, ArrowUp, Crown, Flame, Info, Minus, Trophy, Users } from "lucide-react";
import { formatSpark } from "@/lib/economy/format";
import { useNow } from "@/lib/hooks/useNow";
import { Avatar } from "@/components/ui/Avatar";
import { cn } from "@/lib/cn";

/**
 * The boards (§13 + P2 §1). Each board opens with a podium — the champion
 * elevated and crowned, second and third flanking — then a ranked list where
 * every row carries a face. Prizes live behind one info button instead of a
 * strip of "#1 / #2 / #3" labels, and the viewer's own row pins to the bottom
 * whenever they fall outside the visible page.
 */

export interface BoardRow {
  rank: number;
  username: string;
  displayName: string;
  score: number;
  isViewer: boolean;
  avatarUrl?: string | null;
  title?: string | null;
  frameRarity?: string | null;
  /** Tie-break stat shown as a quiet second figure (best streak, etc.). */
  secondary?: number | null;
  /** Groves are teams: they sort together and never render a person avatar. */
  isGrove?: boolean;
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

const UNIT_LABEL: Record<Tab, string> = {
  weekly: "Spark this week",
  streak: "Current streak · days",
  guild: "Grove points this week",
  allTime: "Lifetime Spark",
};

export function LeaderboardView({ boards }: { boards: Record<string, Board> }) {
  const [tab, setTab] = useState<Tab>("weekly");
  const [prizesOpen, setPrizesOpen] = useState(false);
  const now = useNow(1000);
  const board = boards[tab];
  const reduce = useReducedMotion();

  const { podium, rest, viewerRow, viewerOffPage } = useMemo(() => {
    const rows = [...(board?.rows ?? [])].sort((a, b) => a.rank - b.rank);
    const top = rows.filter((r) => r.rank <= 3).slice(0, 3);
    const list = rows.filter((r) => r.rank > 3);
    // A viewer outside the returned window has rank 0 from the RPC's "and the
    // viewer" clause — surface them in a pinned strip rather than dropping them.
    const mine = rows.find((r) => r.isViewer) ?? null;
    return { podium: top, rest: list, viewerRow: mine, viewerOffPage: !!mine && mine.rank === 0 };
  }, [board]);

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
              <p className="text-xs text-text-3">{UNIT_LABEL[tab]}</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {board?.endsAt && <CloseCountdown endsAt={board.endsAt} now={now} />}
            <button
              type="button"
              onClick={() => setPrizesOpen(true)}
              aria-label="What the top players win"
              className="grid size-9 place-items-center rounded-xl border border-line bg-ink-2 text-text-3 transition-colors hover:border-line-strong hover:text-text-1"
            >
              <Info className="size-4" aria-hidden />
            </button>
          </div>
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

      {podium.length > 0 && (
        <Podium rows={podium} reduce={!!reduce} isGrove={tab === "guild"} />
      )}

      <motion.ul layout className="mt-4 space-y-1.5">
        {rest.map((row, i) => (
          <motion.li
            key={`${row.username}-${row.rank}`}
            layout
            initial={reduce ? false : { opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: Math.min(i, 10) * 0.025 }}
            className={cn(
              "flex items-center gap-3 rounded-2xl border px-3 py-2.5 sm:px-4",
              row.isViewer ? "border-accent/50 bg-accent/10" : "border-line bg-ink-2/50",
            )}
          >
            <RankBadge rank={row.rank} />
            <PersonAvatar row={row} isGrove={tab === "guild"} size="sm" />
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold text-text-1">
                {row.isGrove ? row.displayName : <Link href={`/u/${row.username}`} className="hover:underline">{row.displayName}</Link>}
                {!row.isGrove && <span className="ml-1.5 text-xs font-normal text-text-3">@{row.username}</span>}
              </p>
              {row.title && <p className="truncate text-[0.625rem] text-accent">{row.title}</p>}
            </div>
            <div className="text-right">
              <p className={cn("tabular font-display text-base font-semibold", row.isViewer ? "text-accent" : "text-text-1")}>
                {row.score >= 10_000 ? formatSpark(row.score) : row.score.toLocaleString()}
              </p>
              {row.secondary !== null && row.secondary !== undefined && row.secondary > 0 && (
                <p className="tabular text-[0.5625rem] text-text-3">best {row.secondary}</p>
              )}
            </div>
          </motion.li>
        ))}
        {rest.length === 0 && podium.length === 0 && (
          <li className="glass rounded-2xl px-6 py-14 text-center">
            <Trophy className="mx-auto size-8 text-text-3" aria-hidden />
            <p className="mt-3 font-display text-lg font-semibold">No ranks yet this week</p>
            <p className="mx-auto mt-1 max-w-xs text-sm text-text-2">The board fills as soon as the first tasks verify. Complete one and you take the crown.</p>
          </li>
        )}
      </motion.ul>

      {viewerOffPage && viewerRow && (
        <div className="sticky bottom-3 z-10 mt-4">
          <div className="glass flex items-center gap-3 rounded-2xl border-accent/40 px-4 py-2.5 shadow-[0_12px_40px_-12px_rgb(0_0_0/0.8)]">
            <span className="tabular grid size-8 shrink-0 place-items-center rounded-xl bg-accent/15 text-sm font-bold text-accent">#{viewerRow.rank || "—"}</span>
            <PersonAvatar row={viewerRow} size="sm" />
            <p className="min-w-0 flex-1 truncate text-sm font-semibold">
              You <span className="ml-1 text-xs font-normal text-text-3">@{viewerRow.username}</span>
            </p>
            <span className="tabular font-display text-base font-semibold text-accent">{viewerRow.score >= 10_000 ? formatSpark(viewerRow.score) : viewerRow.score.toLocaleString()}</span>
          </div>
        </div>
      )}

      {tab === "weekly" && (
        <p className="mt-4 text-center text-[0.625rem] leading-relaxed text-text-3">
          Equal scores break by who reached them first. The final hour goes live — positions swap as they happen.
        </p>
      )}

      <PrizeSheet open={prizesOpen} onClose={() => setPrizesOpen(false)} tab={tab} />
    </div>
  );
}

/* ── Podium ────────────────────────────────────────────────────────────── */

function Podium({ rows, reduce, isGrove }: { rows: BoardRow[]; reduce: boolean; isGrove: boolean }) {
  // Visual order is 2 – 1 – 3, so the champion stands centred and elevated.
  // A missing place (a young board with only two entrants) collapses to a
  // spacer on that side, which keeps the champion dead-centre.
  const byRank = new Map(rows.map((r) => [r.rank, r]));
  const slots = [byRank.get(2), byRank.get(1), byRank.get(3)];
  const crown = slots[1];
  const left = slots[0];
  const right = slots[2];
  // With only the champion present, centre them alone rather than leaving a
  // 3-column grid with two holes.
  const solo = crown && !left && !right;
  return (
    <div className={cn("relative mt-5 grid items-end gap-2 sm:gap-3", solo ? "grid-cols-1 max-w-[220px] mx-auto" : "grid-cols-3")}>
      {solo ? (
        <PodiumCard row={crown!} first reduce={reduce} isGrove={isGrove} />
      ) : (
        [left, crown, right].map((row, i) =>
          row ? (
            <PodiumCard key={`${row.username}-${row.rank}`} row={row} first={row.rank === 1} reduce={reduce} isGrove={isGrove} />
          ) : (
            <div key={`gap-${i}`} aria-hidden className="min-h-1" />
          ),
        )
      )}
    </div>
  );
}

function PodiumCard({ row, first, reduce, isGrove }: { row: BoardRow; first: boolean; reduce: boolean; isGrove: boolean }) {
  return (
    <motion.div
      initial={reduce ? false : { opacity: 0, y: 18, scale: 0.97 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={{ type: "spring", stiffness: 260, damping: 26, delay: first ? 0.04 : 0.12 }}
      className={cn(
        "relative flex flex-col items-center rounded-2xl border px-2 pb-3 text-center",
        first
          ? "border-[#ffcb5c]/45 bg-gradient-to-b from-[#ffcb5c]/12 to-transparent pt-7 pb-4 shadow-[0_0_48px_-16px_rgb(255_203_92/0.6)]"
          : "border-line bg-ink-2/60 pt-5",
      )}
    >
      {first && <ChampionCrown reduce={reduce} />}
      <div className={cn("relative", first ? "-mt-1" : "")}>
        <PersonAvatar row={row} isGrove={isGrove} size={first ? "xl" : "lg"} ring={first ? "gold" : row.rank === 2 ? "silver" : "bronze"} />
        <span
          className={cn(
            "tabular absolute -bottom-1.5 left-1/2 -translate-x-1/2 rounded-full px-2 py-0.5 text-[0.625rem] font-bold ring-1",
            first ? "bg-[#ffcb5c] text-[#3a2600] ring-[#ffe9a8]" : row.rank === 2 ? "bg-[#c3ccd4] text-[#1c2227] ring-[#eef2f5]" : "bg-[#d98d52] text-[#2a1408] ring-[#f7c9a5]",
          )}
        >
          {row.rank}
        </span>
      </div>
      <p className={cn("mt-3 max-w-full truncate font-semibold", first ? "text-sm sm:text-base" : "text-xs sm:text-sm")}>
        {isGrove ? row.displayName : <Link href={`/u/${row.username}`} className="hover:underline">{row.displayName}</Link>}
      </p>
      {!isGrove && <p className="max-w-full truncate text-[0.625rem] text-text-3">@{row.username}</p>}
      {row.title && <p className="mt-1 max-w-full truncate text-[0.5625rem] uppercase tracking-wider text-[#ffcb5c]">{row.title}</p>}
      <p className={cn("tabular mt-1.5 font-display font-bold", first ? "text-xl text-[#ffd98a]" : "text-sm")}>
        {row.score >= 10_000 ? formatSpark(row.score) : row.score.toLocaleString()}
      </p>
    </motion.div>
  );
}

/** A crown worth looking at: gold gradient, slow shimmer, two floating sparks. */
function ChampionCrown({ reduce }: { reduce: boolean }) {
  return (
    <div className="pointer-events-none absolute -top-6 left-1/2 -translate-x-1/2" aria-hidden>
      <motion.div
        initial={reduce ? false : { y: -6, opacity: 0, rotate: -8 }}
        animate={{ y: 0, opacity: 1, rotate: 0 }}
        transition={{ type: "spring", stiffness: 220, damping: 16, delay: 0.2 }}
        className="relative"
      >
        <svg viewBox="0 0 64 44" className="h-9 w-14 drop-shadow-[0_4px_10px_rgb(255_190_60/0.55)]">
          <defs>
            <linearGradient id="crown-gold" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#fff4c9" />
              <stop offset="42%" stopColor="#ffd05c" />
              <stop offset="100%" stopColor="#c98a1d" />
            </linearGradient>
            <linearGradient id="crown-shine" x1="0" y1="0" x2="1" y2="0">
              <stop offset="0%" stopColor="#ffffff" stopOpacity="0" />
              <stop offset="50%" stopColor="#ffffff" stopOpacity="0.85" />
              <stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
            </linearGradient>
          </defs>
          <path d="M4 38 L9 12 L22 24 L32 6 L42 24 L55 12 L60 38 Z" fill="url(#crown-gold)" stroke="#b9821a" strokeWidth="1.4" strokeLinejoin="round" />
          <rect x="4" y="36" width="56" height="6" rx="3" fill="#e8a92c" stroke="#b9821a" strokeWidth="1.2" />
          <circle cx="32" cy="6" r="3.4" fill="#fff6d5" stroke="#c98a1d" strokeWidth="1" />
          <circle cx="9" cy="12" r="2.6" fill="#fff6d5" stroke="#c98a1d" strokeWidth="1" />
          <circle cx="55" cy="12" r="2.6" fill="#fff6d5" stroke="#c98a1d" strokeWidth="1" />
          <rect x="15" y="24" width="6" height="10" rx="1.6" fill="#ffe9a8" opacity="0.7" />
          <rect x="29" y="22" width="6" height="12" rx="1.6" fill="#ffe9a8" opacity="0.8" />
          <rect x="43" y="24" width="6" height="10" rx="1.6" fill="#ffe9a8" opacity="0.7" />
          {!reduce && (
            <motion.rect
              x="-20" y="0" width="18" height="44" fill="url(#crown-shine)"
              initial={{ x: -24 }}
              animate={{ x: 74 }}
              transition={{ duration: 2.6, repeat: Infinity, repeatDelay: 2.4, ease: "easeInOut" }}
            />
          )}
        </svg>
        {!reduce && (
          <>
            <motion.span
              className="absolute -left-1 top-1 size-1 rounded-full bg-[#ffe9a8]"
              animate={{ opacity: [0, 1, 0], y: [-2, -10, -16] }}
              transition={{ duration: 2.4, repeat: Infinity, ease: "easeOut" }}
            />
            <motion.span
              className="absolute right-0 top-3 size-[3px] rounded-full bg-[#ffd05c]"
              animate={{ opacity: [0, 1, 0], y: [2, -6, -14] }}
              transition={{ duration: 2.4, repeat: Infinity, ease: "easeOut", delay: 1.1 }}
            />
          </>
        )}
      </motion.div>
    </div>
  );
}

/* ── Row pieces ────────────────────────────────────────────────────────── */

function PersonAvatar({ row, isGrove, size = "md", ring }: { row: BoardRow; isGrove?: boolean; size?: "sm" | "md" | "lg" | "xl"; ring?: "gold" | "silver" | "bronze" }) {
  const ringClass = ring === "gold" ? "ring-2 ring-[#ffcb5c]/80" : ring === "silver" ? "ring-2 ring-[#c3ccd4]/80" : ring === "bronze" ? "ring-2 ring-[#d98d52]/80" : "";
  if (isGrove) {
    return (
      <span className={cn("grid shrink-0 place-items-center rounded-full bg-gradient-to-br from-ink-3 to-ink-2 text-accent", ringClass, size === "xl" ? "size-[88px]" : size === "lg" ? "size-14" : size === "sm" ? "size-8" : "size-10")}>
        <Users className={size === "sm" ? "size-4" : "size-6"} aria-hidden />
      </span>
    );
  }
  return <Avatar username={row.username} displayName={row.displayName} avatarUrl={row.avatarUrl} size={size} className={cn("border-2", ringClass)} />;
}

function RankBadge({ rank }: { rank: number }) {
  if (rank === 0) return <span className="tabular grid size-8 shrink-0 place-items-center rounded-xl bg-white/5 text-xs font-bold text-text-3">—</span>;
  return <span className="tabular grid size-8 shrink-0 place-items-center rounded-xl bg-white/5 text-xs font-bold text-text-3">{rank}</span>;
}

/** Rank movement glyph — the boards re-rank live, so a direction is worth showing. */
export function RankDelta({ delta }: { delta: number | null }) {
  if (delta === null || delta === 0) return <Minus className="size-3 text-text-3" aria-hidden />;
  const up = delta > 0;
  return (
    <span className={cn("inline-flex items-center gap-0.5 text-[0.625rem] font-semibold", up ? "text-success" : "text-danger")}>
      {up ? <ArrowUp className="size-3" aria-hidden /> : <ArrowDown className="size-3" aria-hidden />}
      {Math.abs(delta)}
    </span>
  );
}

/* ── Prizes behind one info button (§1.2) ──────────────────────────────── */

function PrizeSheet({ open, onClose, tab }: { open: boolean; onClose: () => void; tab: Tab }) {
  if (!open) return null;
  const rows =
    tab === "weekly"
      ? PRIZES.map((p, i) => ({ place: i + 1, reward: `${formatSpark(p)} Spark`, extra: i === 0 ? "+ Weekly Champion title" : i < 3 ? "+ Laurel frame" : "" }))
      : tab === "streak"
        ? [
            { place: 1, reward: "Ember Crown frame", extra: "+ 2,500 Spark" },
            { place: 2, reward: "1,500 Spark", extra: "" },
            { place: 3, reward: "750 Spark", extra: "" },
          ]
        : tab === "guild"
          ? [
              { place: 1, reward: "Grove banner for the week", extra: "+ 5,000 Spark to the pool" },
              { place: 2, reward: "3,000 Spark to the pool", extra: "" },
              { place: 3, reward: "1,500 Spark to the pool", extra: "" },
            ]
          : [
              { place: 1, reward: "Hall of Sparks entry", extra: "+ Legacy frame" },
              { place: 2, reward: "Legacy frame", extra: "" },
              { place: 3, reward: "1,000 Spark", extra: "" },
            ];
  return (
    <div className="fixed inset-0 z-[70] grid place-items-center p-4" role="dialog" aria-modal="true" aria-labelledby="prize-title">
      <button type="button" className="absolute inset-0 bg-black/70 backdrop-blur-sm" onClick={onClose} aria-label="Close" />
      <motion.div
        initial={{ opacity: 0, y: 14, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ type: "spring", stiffness: 320, damping: 30 }}
        className="panel relative w-full max-w-sm overflow-hidden rounded-3xl p-5"
      >
        <div className="flex items-start gap-3">
          <span className="grid size-10 shrink-0 place-items-center rounded-2xl bg-[#ffcb5c]/15 text-[#ffcb5c]">
            <Trophy className="size-5" aria-hidden />
          </span>
          <div>
            <h2 id="prize-title" className="font-display text-lg font-semibold">{TABS.find((t) => t.id === tab)!.label} rewards</h2>
            <p className="text-xs text-text-3">Paid automatically when the board closes.</p>
          </div>
        </div>
        <ul className="mt-4 space-y-1.5">
          {rows.map((r) => (
            <li key={r.place} className="flex items-center gap-3 rounded-xl border border-line bg-ink-2/60 px-3 py-2">
              <span className={cn("tabular grid size-7 shrink-0 place-items-center rounded-lg text-xs font-bold", r.place === 1 ? "bg-[#ffcb5c]/20 text-[#ffcb5c]" : "bg-white/5 text-text-3")}>
                {r.place}
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium text-text-1">{r.reward}</p>
                {r.extra && <p className="truncate text-[0.625rem] text-text-3">{r.extra}</p>}
              </div>
            </li>
          ))}
        </ul>
        <button type="button" onClick={onClose} className="mt-4 w-full rounded-xl border border-line py-2 text-sm font-medium text-text-2 transition-colors hover:text-text-1">
          Got it
        </button>
      </motion.div>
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
