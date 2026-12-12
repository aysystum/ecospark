"use client";

import { useMemo, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { Activity, ChevronDown, TrendingDown, TrendingUp } from "lucide-react";
import { formatSigned, formatSpark } from "@/lib/economy/format";
import { cn } from "@/lib/cn";
import { useArenaStore } from "./arenaStore";
import { useSessionStore } from "./sessionStore";

/**
 * The session P&L dock: a small, always-present readout of what this session
 * has staked and what it has returned, across casino plays and trading.
 * Collapsed it is a pill with the net and a live sparkline; expanded it shows
 * the same curve at size with the session's stake total. Casino entries come
 * from the Arena store's settled bets (the server's own numbers); trading
 * entries are recorded by the desks when they commit margin and realise a
 * close. It sits above the agent launcher on the right: the two used to share
 * the same corner and the launcher sat on top of this pill, while bottom-left
 * belongs to the rail's collapse handle.
 */
export function SessionPnl() {
  const bets = useArenaStore((s) => s.bets);
  const trades = useSessionStore((s) => s.entries);
  const reduce = useReducedMotion();
  const [open, setOpen] = useState(false);

  const series = useMemo(() => {
    const rows = [
      ...bets.map((b) => ({ at: Date.parse(b.createdAt) || 0, stake: Number(b.stake) || 0, pnl: (Number(b.payout) || 0) - (Number(b.stake) || 0) })),
      ...trades.map((t) => ({ at: t.at, stake: t.stake, pnl: t.pnl })),
    ].sort((a, b) => a.at - b.at);

    const points: { net: number; wagered: number }[] = [];
    for (const row of rows) {
      const prev = points[points.length - 1] ?? { net: 0, wagered: 0 };
      points.push({ net: prev.net + row.pnl, wagered: prev.wagered + row.stake });
    }
    const last = points[points.length - 1] ?? { net: 0, wagered: 0 };
    // One trade = one committed margin, not the open + close pair.
    return { points, net: last.net, wagered: last.wagered, plays: bets.length, trades: trades.filter((t) => t.stake > 0).length };
  }, [bets, trades]);

  const up = series.net >= 0;
  const stroke = up ? "#46f0a0" : "#ff5d6c";
  const values = series.points.map((p) => p.net);

  return (
    <div className="pointer-events-none fixed bottom-24 right-3 z-30 flex justify-end md:bottom-28 md:right-6">
      <AnimatePresence initial={false} mode="wait">
        {open ? (
          <motion.aside
            key="panel"
            initial={reduce ? { opacity: 0 } : { opacity: 0, y: 14, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={reduce ? { opacity: 0 } : { opacity: 0, y: 10, scale: 0.97 }}
            transition={{ type: "spring", stiffness: 340, damping: 30 }}
            aria-label="Session profit and loss"
            className="pointer-events-auto w-[290px] overflow-hidden rounded-2xl border border-line-strong bg-ink-1/95 shadow-[var(--shadow-float)] backdrop-blur-xl"
          >
            <div className="flex items-center justify-between gap-2 px-3.5 pt-3">
              <span className="flex items-center gap-1.5 text-[0.625rem] font-semibold uppercase tracking-[0.16em] text-text-3">
                <Activity className="size-3 text-accent" aria-hidden /> Session
              </span>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Minimise session P&L"
                className="grid size-6 place-items-center rounded-md text-text-3 transition-colors hover:bg-white/5 hover:text-text-1"
              >
                <ChevronDown className="size-4" aria-hidden />
              </button>
            </div>

            <div className="px-3.5 pt-1">
              <p className={cn("tabular flex items-baseline gap-1.5 font-display text-2xl font-bold leading-tight", up ? "text-accent" : "text-danger")}>
                {formatSigned(series.net)}
                {up ? <TrendingUp className="size-4 self-center" aria-hidden /> : <TrendingDown className="size-4 self-center" aria-hidden />}
              </p>
              <p className="tabular mt-0.5 text-[0.6875rem] text-text-3">
                Wagered {formatSpark(series.wagered)}
                <span className="mx-1.5 opacity-40">·</span>
                {series.plays} {series.plays === 1 ? "play" : "plays"}
                {series.trades > 0 && (
                  <>
                    <span className="mx-1.5 opacity-40">·</span>
                    {series.trades} trade{series.trades === 1 ? "" : "s"}
                  </>
                )}
              </p>
            </div>

            <div className="px-2.5 pb-2 pt-1.5">
              <Sparkline values={values} stroke={stroke} width={268} height={64} />
            </div>

            <p className="flex items-center gap-1.5 border-t border-line px-3.5 py-2 text-[0.5625rem] text-text-3">
              <span className="relative flex size-1.5">
                <span className="absolute inline-flex size-full animate-ping rounded-full bg-accent opacity-60" />
                <span className="relative inline-flex size-1.5 rounded-full bg-accent" />
              </span>
              Live — games and trading settle here
            </p>
          </motion.aside>
        ) : (
          <motion.button
            key="pill"
            type="button"
            onClick={() => setOpen(true)}
            initial={reduce ? { opacity: 0 } : { opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            aria-label={`Session profit and loss: ${formatSigned(series.net)} across ${series.plays} plays. Open the graph.`}
            className="pointer-events-auto flex items-center gap-2.5 rounded-full border border-line-strong bg-ink-1/95 py-1.5 pl-3 pr-2.5 shadow-[var(--shadow-float)] backdrop-blur-xl transition-colors hover:border-accent/40"
          >
            <Activity className="size-3.5 text-accent" aria-hidden />
            <span className={cn("tabular text-sm font-bold", up ? "text-accent" : "text-danger")}>{formatSigned(series.net)}</span>
            <Sparkline values={values} stroke={stroke} width={54} height={22} compact />
            <ChevronDown className="size-3.5 rotate-180 text-text-3" aria-hidden />
          </motion.button>
        )}
      </AnimatePresence>
    </div>
  );
}

/** The cumulative-net curve; a flat baseline when nothing has settled yet. */
function Sparkline({ values, stroke, width, height, compact = false }: { values: number[]; stroke: string; width: number; height: number; compact?: boolean }) {
  const W = width;
  const H = height;
  const pad = compact ? 1.5 : 4;

  if (values.length < 2) {
    return (
      <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} className="shrink-0" role="img" aria-label="No settled plays yet">
        <path d={`M${pad} ${H / 2}H${W - pad}`} stroke={stroke} strokeOpacity="0.4" strokeWidth="1.5" strokeDasharray="4 5" />
      </svg>
    );
  }

  const min = Math.min(0, ...values);
  const max = Math.max(0, ...values);
  const span = max - min || 1;
  const x = (i: number) => pad + (i / (values.length - 1)) * (W - pad * 2);
  const y = (v: number) => pad + (1 - (v - min) / span) * (H - pad * 2);
  const line = values.map((v, i) => `${i === 0 ? "M" : "L"}${x(i).toFixed(2)} ${y(v).toFixed(2)}`).join(" ");
  const area = `${line} L${x(values.length - 1).toFixed(2)} ${y(0).toFixed(2)} L${x(0).toFixed(2)} ${y(0).toFixed(2)} Z`;
  const id = `spark-${stroke.replace("#", "")}-${compact ? "s" : "l"}`;

  return (
    <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} className="shrink-0" role="img" aria-label="Cumulative session net">
      {!compact && (
        <defs>
          <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={stroke} stopOpacity="0.28" />
            <stop offset="100%" stopColor={stroke} stopOpacity="0" />
          </linearGradient>
        </defs>
      )}
      {!compact && <path d={`M${pad} ${y(0).toFixed(2)}H${W - pad}`} stroke="currentColor" className="text-line" strokeWidth="1" strokeDasharray="3 4" />}
      {!compact && <path d={area} fill={`url(#${id})`} />}
      <path d={line} fill="none" stroke={stroke} strokeWidth={compact ? 1.5 : 2} strokeLinejoin="round" strokeLinecap="round" />
      {!compact && <circle cx={x(values.length - 1)} cy={y(values[values.length - 1])} r="2.6" fill={stroke} />}
    </svg>
  );
}
