"use client";

import { useMemo, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { ChevronDown, Download, Lock, Search, Wallet as WalletIcon } from "lucide-react";
export interface WalletEntry {
  id: string;
  amount: number;
  lockedDelta: number;
  balanceAfter: number;
  lockedAfter: number;
  reason: string;
  refType: string | null;
  refHref: string | null;
  memo: string;
  createdAt: string;
}
import { useViewerStore } from "@/components/shell/viewerStore";
import { SparkIcon } from "@/components/ui/SparkIcon";
import { formatSigned, formatSpark } from "@/lib/economy/format";
import { useNow } from "@/lib/hooks/useNow";
import { cn } from "@/lib/cn";

/**
 * The wallet (§15): spendable versus locked, a thirty-day net sparkline,
 * and the ledger itself — every line expandable, filterable, exportable.
 * "Why do I have 4,120 Spark?" is answerable here, line by line.
 */

type Group = "all" | "earn" | "spend" | "arena" | "duels";

const GROUPS: { id: Group; label: string; reasons: string[] }[] = [
  { id: "all", label: "Everything", reasons: [] },
  {
    id: "earn",
    label: "Earned",
    reasons: ["task_verified", "task_bonus", "daily_bonus", "streak_bonus", "streak_milestone", "referral_bonus", "referral_milestone", "learn_completed", "quiz_perfect", "achievement", "season_pass", "leaderboard_prize", "guild_payout", "event_reward", "welcome_grant"],
  },
  {
    id: "spend",
    label: "Spent",
    reasons: ["case_purchase", "reward_purchase", "marketplace_buy", "marketplace_sell", "craft_cost", "streak_freeze", "task_reroll", "username_change", "guild_creation", "season_pass_purchase"],
  },
  {
    id: "arena",
    label: "Arena",
    reasons: ["bet_stake", "bet_payout", "bet_refund", "perp_margin", "perp_pnl", "perp_fee", "perp_funding", "perp_liquidation", "market_stake", "market_payout", "market_refund"],
  },
  { id: "duels", label: "Duels", reasons: ["pool_contribution", "pool_payout"] },
];

function groupOf(reason: string): Exclude<Group, "all"> {
  for (const g of GROUPS) if (g.id !== "all" && g.reasons.includes(reason)) return g.id;
  return "earn";
}

function labelOf(reason: string): string {
  return reason.replaceAll("_", " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

export function WalletView({ wallet }: { wallet: { balance: number; locked: number; lifetime: number; tier: string; entries: WalletEntry[] } }) {
  const liveBalance = useViewerStore((s) => s.balance);
  const liveLocked = useViewerStore((s) => s.locked);
  const now = useNow(60_000) ?? 0;
  const [group, setGroup] = useState<Group>("all");
  const [query, setQuery] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);

  const balance = liveBalance > 0 || liveLocked > 0 ? liveBalance : wallet.balance;
  const locked = liveLocked > 0 ? liveLocked : wallet.locked;

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return wallet.entries.filter((e) => {
      if (group !== "all" && groupOf(e.reason) !== group) return false;
      if (q && !`${e.memo} ${e.reason}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [wallet.entries, group, query]);

  const sparkline = useMemo(() => {
    // Daily net over the last 30 days, oldest first.
    const days = new Map<string, number>();
    for (const e of wallet.entries) {
      const day = e.createdAt.slice(0, 10);
      days.set(day, (days.get(day) ?? 0) + e.amount - (e.lockedDelta ?? 0) * 0);
    }
    return [...days.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).slice(-30).map(([, v]) => v);
  }, [wallet.entries]);

  const earnedTotal = wallet.entries.filter((e) => e.amount > 0).reduce((a, e) => a + e.amount, 0);
  const spentTotal = wallet.entries.filter((e) => e.amount < 0).reduce((a, e) => a - e.amount, 0);

  function exportCsv() {
    const rows = [
      ["id", "when", "amount", "locked_delta", "balance_after", "reason", "memo"],
      ...filtered.map((e) => [e.id, e.createdAt, String(e.amount), String(e.lockedDelta), String(e.balanceAfter), e.reason, `"${e.memo.replaceAll('"', "'")}"`]),
    ];
    const blob = new Blob([rows.map((r) => r.join(",")).join("\n")], { type: "text/csv" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `ecospark-ledger-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  return (
    <div className="mx-auto max-w-4xl px-4 pb-16 pt-6">
      {/* Headline */}
      <div className="glass grain relative overflow-hidden rounded-[32px] p-8">
        <div aria-hidden className="absolute -right-28 -top-28 size-80 rounded-full bg-[var(--spark-glow)] opacity-20 blur-3xl" />
        <div className="relative flex flex-wrap items-start justify-between gap-6">
          <div>
            <p className="flex items-center gap-2 text-xs font-medium uppercase tracking-[0.16em] text-text-3">
              <WalletIcon className="size-4" aria-hidden /> Spendable balance
            </p>
            <p className="mt-2 flex items-baseline gap-2">
              <SparkIcon className="size-6 self-center" aria-hidden />
              <span className="tabular font-display text-5xl font-bold tracking-tight text-[var(--spark)]">{formatSpark(balance)}</span>
            </p>
            {locked > 0 && (
              <p className="tabular mt-2 flex items-center gap-1.5 text-xs text-text-2">
                <Lock className="size-3" aria-hidden /> {formatSpark(locked)} locked in open rounds and duels
              </p>
            )}
            <p className="tabular mt-1 text-xs text-text-3">
              {wallet.tier !== "low" && <span className="capitalize">{wallet.tier}</span>} tier · {formatSpark(wallet.lifetime)} lifetime — spending never costs tier.
            </p>
          </div>

          {/* Sparkline */}
          <div className="min-w-[180px]">
            <p className="text-[0.5625rem] font-medium uppercase tracking-[0.16em] text-text-3">Net · last 30 days</p>
            <Sparkline values={sparkline} className="mt-2 h-14 w-full" />
            <div className="mt-1 flex justify-between text-[0.5625rem] text-text-3">
              <span className="tabular text-accent">+{formatSpark(earnedTotal)} in</span>
              <span className="tabular text-danger">−{formatSpark(spentTotal)} out</span>
            </div>
          </div>
        </div>
      </div>

      {/* Filters */}
      <div className="mt-6 flex flex-wrap items-center gap-2">
        {GROUPS.map((g) => (
          <button
            key={g.id}
            type="button"
            onClick={() => setGroup(g.id)}
            className={cn("rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors", group === g.id ? "border-accent/50 bg-accent/15 text-accent" : "border-line bg-ink-2 text-text-2 hover:text-text-1")}
          >
            {g.label}
          </button>
        ))}
        <div className="ml-auto flex items-center gap-2">
          <div className="flex items-center gap-1.5 rounded-lg border border-line bg-ink-1 px-2.5 py-1.5">
            <Search className="size-3.5 text-text-3" aria-hidden />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search the ledger"
              aria-label="Search the ledger"
              className="w-40 bg-transparent text-xs text-text-1 outline-none placeholder:text-text-3"
            />
          </div>
          <button type="button" onClick={exportCsv} className="flex items-center gap-1.5 rounded-lg border border-line bg-ink-2 px-3 py-1.5 text-xs font-semibold text-text-2 transition-colors hover:border-accent/40 hover:text-accent">
            <Download className="size-3.5" aria-hidden /> CSV
          </button>
        </div>
      </div>

      {/* Ledger */}
      <div className="mt-4 overflow-hidden rounded-3xl border border-line">
        {filtered.map((e, i) => {
          const open = openId === e.id;
          const day = new Date(e.createdAt);
          return (
            <div key={e.id} className={cn("border-line bg-ink-2/40", i % 2 === 1 && "bg-ink-1/40", open && "bg-ink-3/60")}>
              <button type="button" onClick={() => setOpenId(open ? null : e.id)} className="flex w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-white/[0.03]" aria-expanded={open}>
                <span className={cn("tabular w-24 shrink-0 rounded-md px-1.5 py-0.5 text-center text-xs font-bold", e.amount > 0 ? "bg-accent/10 text-accent" : e.amount < 0 ? "bg-danger/10 text-danger" : "bg-white/5 text-text-3")}>
                  {e.amount === 0 ? "—" : formatSigned(e.amount)}
                </span>
                <span className="min-w-0 flex-1 truncate text-sm text-text-2">{e.memo || labelOf(e.reason)}</span>
                <span className="tabular hidden shrink-0 text-[0.625rem] text-text-3 sm:block">{day.toLocaleDateString(undefined, { month: "short", day: "numeric" })}</span>
                <span className="tabular shrink-0 text-[0.625rem] text-text-3">{day.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })}</span>
                <ChevronDown className={cn("size-3.5 shrink-0 text-text-3 transition-transform", open && "rotate-180")} aria-hidden />
              </button>
              <AnimatePresence initial={false}>
                {open && (
                  <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.18 }} className="overflow-hidden">
                    <dl className="grid grid-cols-[max-content_1fr] gap-x-6 gap-y-1.5 px-5 pb-4 pt-1 text-xs">
                      <dt className="text-text-3">Reason</dt>
                      <dd className="tabular text-text-2">{labelOf(e.reason)} <span className="text-text-3">({e.reason})</span></dd>
                      <dt className="text-text-3">Balance after</dt>
                      <dd className="tabular text-text-2">{formatSpark(e.balanceAfter)}{e.lockedAfter > 0 && <span className="text-text-3"> · {formatSpark(e.lockedAfter)} locked</span>}</dd>
                      {e.lockedDelta !== 0 && (
                        <>
                          <dt className="text-text-3">Locked Δ</dt>
                          <dd className="tabular text-text-2">{formatSigned(e.lockedDelta)}</dd>
                        </>
                      )}
                      <dt className="text-text-3">When</dt>
                      <dd className="tabular text-text-2">{day.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}</dd>
                      {e.refHref && (
                        <dt className="text-text-3">Reference</dt>
                      )}
                      {e.refHref && (
                        <dd>
                          <a href={e.refHref} className="font-semibold text-accent hover:underline">
                            {e.refType ?? "view"} →
                          </a>
                        </dd>
                      )}
                    </dl>
                  </motion.div>
                )}
              </AnimatePresence>
              <div className="border-t border-line/60" />
            </div>
          );
        })}
        {filtered.length === 0 && (
          <p className="px-4 py-10 text-center text-sm text-text-3">Nothing matches that filter. The ledger itself never empties — it&apos;s append-only.</p>
        )}
      </div>

      <p className="mt-4 text-center text-[0.625rem] text-text-3">
        Append-only and reconciled nightly: Σ entries = balance + locked. {now > 0 ? "Every line above is live." : ""}
      </p>
    </div>
  );
}

function Sparkline({ values, className }: { values: number[]; className?: string }) {
  if (values.length < 2) return <div className={cn("rounded-lg border border-line bg-ink-1", className)} />;
  const max = Math.max(...values.map(Math.abs), 10);
  const pts = values
    .map((v, i) => `${(i / (values.length - 1)) * 100},${50 - (v / max) * 46}`)
    .join(" ");
  const zeros = values.filter((v) => v !== 0).length;
  return (
    <svg viewBox="0 0 100 100" preserveAspectRatio="none" className={cn("rounded-lg border border-line bg-ink-1", className)} aria-hidden>
      <line x1="0" y1="50" x2="100" y2="50" stroke="var(--line-strong)" strokeWidth="0.5" />
      <polyline points={pts} fill="none" stroke="var(--spark)" strokeWidth="2" vectorEffect="non-scaling-stroke" strokeLinejoin="round" opacity={zeros ? 1 : 0.4} />
    </svg>
  );
}
