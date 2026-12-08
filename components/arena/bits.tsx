"use client";

import { Minus, Plus, Volume2, VolumeX } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useState } from "react";
import { GAME_META, type ArenaBetView } from "@/lib/arena/views";
import { formatSpark } from "@/lib/economy/format";
import { cn } from "@/lib/cn";
import { useArenaStore } from "./arenaStore";

/**
 * Shared Arena controls: the stake rail every game shares, the bet feed and
 * the numbers-only presentation the spec's "tabular figures" rule asks for.
 */

/* ── Stake input ────────────────────────────────────────────────────────── */

export function StakeInput({ stake, onChange, disabled, min = 10, max }: { stake: number; onChange: (v: number) => void; disabled?: boolean; min?: number; max?: number }) {
  const storeMax = useArenaStore((s) => s.maxBet);
  const cap = max ?? storeMax;
  const balance = useArenaStore((s) => s.balance);

  const clamp = (v: number) => Math.max(min, Math.min(cap, Math.floor(v) || min));

  return (
    <div className="space-y-2">
      <label className="flex items-center justify-between text-xs font-medium uppercase tracking-[0.14em] text-text-3">
        Stake
        <span className="tabular normal-case tracking-normal text-text-3">
          {formatSpark(stake)} <span className="text-text-3/70">· cap {formatSpark(cap)}</span>
        </span>
      </label>
      <div className="flex overflow-hidden rounded-xl border border-line-strong bg-ink-1 focus-within:border-accent/50">
        <button
          type="button"
          aria-label="Halve stake"
          disabled={disabled}
          onClick={() => onChange(clamp(stake / 2))}
          className="grid w-11 place-items-center text-text-2 transition-colors hover:bg-white/5 hover:text-text-1 disabled:opacity-40"
        >
          <Minus className="size-4" />
        </button>
        <input
          type="number"
          inputMode="numeric"
          value={stake}
          disabled={disabled}
          min={min}
          onChange={(e) => onChange(clamp(Number(e.target.value)))}
          className="tabular w-full bg-transparent py-3 text-center font-display text-lg font-semibold text-text-1 outline-none [appearance:textfield] disabled:opacity-50 [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
        />
        <button
          type="button"
          aria-label="Double stake"
          disabled={disabled}
          onClick={() => onChange(clamp(stake * 2))}
          className="grid w-11 place-items-center text-text-2 transition-colors hover:bg-white/5 hover:text-text-1 disabled:opacity-40"
        >
          <Plus className="size-4" />
        </button>
      </div>
      <div className="flex gap-2">
        {[
          { label: "Min", v: min },
          { label: "100", v: 100 },
          { label: "1k", v: 1000 },
          { label: "Max", v: Math.min(cap, balance) },
        ]
          .filter((c) => c.v >= min && c.v <= cap)
          .map((c) => (
            <button
              key={c.label}
              type="button"
              disabled={disabled}
              onClick={() => onChange(clamp(c.v))}
              className="flex-1 rounded-lg border border-line bg-ink-2 py-1.5 text-xs font-medium text-text-2 transition-colors hover:border-accent/40 hover:text-text-1 disabled:opacity-40"
            >
              {c.label}
            </button>
          ))}
      </div>
    </div>
  );
}

/* ── Bet feed ───────────────────────────────────────────────────────────── */

/**
 * One line of story per bet. Demo bets are camelCase, live bets come back
 * from Postgres in snake_case, so every read falls back across both spellings
 * (and onto the bet's own multiplier) rather than printing NaN.
 */
function betSubtitle(bet: ArenaBetView): string {
  const d = bet.detail as Record<string, unknown>;
  const num = (...vals: unknown[]): number | null => {
    for (const v of vals) {
      const n = Number(v);
      if (v != null && Number.isFinite(n)) return n;
    }
    return null;
  };
  const times = (v: unknown, digits = 2) => {
    const n = Number(v);
    return Number.isFinite(n) ? `${n.toFixed(digits)}×` : null;
  };
  switch (bet.game) {
    case "dice": {
      const roll = num(d.roll);
      const target = num(d.target);
      if (roll != null && target != null) return `rolled ${roll.toFixed(2)} · ${String(d.direction ?? "")} ${target.toFixed(2)}`;
      return times(d.multiplier ?? bet.multiplier) ? `won at ${times(d.multiplier ?? bet.multiplier)}` : "rolled";
    }
    case "limbo": {
      const result = num(d.result, d.result_multiplier, bet.multiplier);
      const target = num(d.target);
      if (result == null) return "climbed";
      return target != null ? `${result.toFixed(2)}× vs ${target}× target` : `${result.toFixed(2)}×`;
    }
    case "crash": {
      const won = Boolean(d.win ?? d.cashed_out ?? bet.payout > bet.stake);
      const at = num(d.cash_out, d.cashOut, won ? bet.multiplier : null);
      const crash = num(d.crash_point, d.crashPoint);
      if (won) return at != null ? `bailed at ${at.toFixed(2)}×` : "bailed in time";
      return crash != null ? `broke at ${crash.toFixed(2)}×` : "broke";
    }
    case "mines": {
      const busted = d.hitMine != null || d.hit_mine != null;
      if (busted) return "hit a mine";
      const mult = num(d.multiplier, bet.multiplier);
      return mult != null ? `cashed ${mult.toFixed(4)}×` : "cashed out";
    }
    case "plinko": {
      const rows = num(d.rows);
      return rows != null ? `${rows} rows · bucket ${String(d.bucket ?? "?")}` : "dropped";
    }
    case "hilo": {
      const mult = num(d.multiplier, bet.multiplier);
      return mult != null ? `cashed ${mult.toFixed(4)}×` : "called it wrong";
    }
    case "keno": {
      const picks = Array.isArray(d.picks) ? d.picks.length : null;
      return picks != null ? `${String(d.hitCount ?? "?")} of ${picks} spots` : "drew";
    }
    case "tower": {
      const picks = Array.isArray(d.picks) ? d.picks.length : null;
      return picks != null ? `climbed ${picks} rows` : "fell off";
    }
    case "wheel":
      return `segment ${String(d.segment ?? "?")}`;
    case "blackjack":
      return Array.isArray(d.hands) && d.hands.length > 1 ? "split hand" : "straight hand";
    default:
      return "";
  }
}

export function BetFeed({ limit = 8 }: { limit?: number }) {
  const bets = useArenaStore((s) => s.bets);
  const landed = useArenaStore((s) => s.landed);
  const recent = bets.slice(0, limit);

  return (
    <ul className="space-y-2">
      <AnimatePresence initial={false}>
        {recent.map((bet) => (
          <motion.li
            key={bet.id}
            layout
            initial={{ opacity: 0, y: -8, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0 }}
            transition={{ type: "spring", stiffness: 420, damping: 34 }}
            className="flex items-center gap-3 rounded-xl border border-line bg-ink-2/60 px-3 py-2"
          >
            <span className="tabular w-14 shrink-0 text-[0.6875rem] font-medium text-text-3">{GAME_META[bet.game].label}</span>
            <span className="min-w-0 flex-1 truncate text-[0.6875rem] text-text-3">{betSubtitle(bet)}</span>
            <span
              className={cn(
                "tabular shrink-0 rounded-md px-1.5 py-0.5 text-[0.6875rem] font-semibold",
                bet.payout > bet.stake ? "bg-accent/15 text-accent" : bet.payout > 0 ? "bg-white/10 text-text-2" : "bg-danger/10 text-danger",
              )}
            >
              {bet.payout - bet.stake >= 0 ? "+" : ""}
              {formatSpark(bet.payout - bet.stake)}
            </span>
          </motion.li>
        ))}
      </AnimatePresence>
      {recent.length === 0 && (
        <li className="rounded-xl border border-dashed border-line px-3 py-6 text-center text-xs text-text-3">
          No bets yet this session. Every chip on this table was earned by real action.
        </li>
      )}
      {landed >= 0 && recent.length > 0 && <li aria-hidden className="h-0" />}
    </ul>
  );
}

/* ── Number strip (recent outcomes per game) ───────────────────────────── */

export function OutcomeStrip({ values, format }: { values: (string | number)[]; format?: (v: string | number) => string }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {values.slice(0, 14).map((v, i) => (
        <span
          key={`${i}-${v}`}
          className={cn(
            "tabular rounded-md border px-1.5 py-0.5 text-[0.6875rem] font-semibold",
            i === 0 ? "border-accent/40 bg-accent/10 text-accent" : "border-line bg-ink-2/60 text-text-3",
          )}
        >
          {format ? format(v) : String(v)}
        </span>
      ))}
    </div>
  );
}

/* ── Toast ──────────────────────────────────────────────────────────────── */

export function ArenaToast() {
  const error = useArenaStore((s) => s.error);
  const setError = useArenaStore((s) => s.setError);
  return (
    <AnimatePresence>
      {error && (
        <motion.div
          initial={{ opacity: 0, y: 16, scale: 0.96 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 8, scale: 0.98 }}
          role="alert"
          onClick={() => setError(null)}
          className="fixed bottom-24 left-1/2 z-50 max-w-md -translate-x-1/2 cursor-pointer rounded-2xl border border-danger/30 bg-[#2a0d12]/90 px-5 py-3 text-sm text-[#ffd7db] shadow-[0_16px_48px_-12px_rgb(0_0_0/0.7)] backdrop-blur-xl"
        >
          {error}
        </motion.div>
      )}
    </AnimatePresence>
  );
}

/* ── Sound (§23.12, scoped to the Arena for now) ───────────────────────── */

let ctx: AudioContext | null = null;
let muted = false;

export function useArenaSound() {
  const [on, setOn] = useState(true);
  useEffect(() => {
    muted = !on;
  }, [on]);
  const toggle = () => setOn((v) => !v);
  return { on, toggle };
}

/** Short designed blips: a rise for wins, a thud for losses, a tick for reveals. */
export function blip(kind: "win" | "lose" | "tick" | "big") {
  if (muted || typeof window === "undefined") return;
  try {
    ctx ??= new AudioContext();
    if (ctx.state === "suspended") void ctx.resume();
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain).connect(ctx.destination);
    if (kind === "win" || kind === "big") {
      osc.type = "sine";
      osc.frequency.setValueAtTime(kind === "big" ? 523 : 392, t);
      osc.frequency.exponentialRampToValueAtTime(kind === "big" ? 1046 : 784, t + 0.16);
      gain.gain.setValueAtTime(0.08, t);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + (kind === "big" ? 0.4 : 0.22));
      osc.start(t);
      osc.stop(t + (kind === "big" ? 0.42 : 0.24));
    } else if (kind === "lose") {
      osc.type = "triangle";
      osc.frequency.setValueAtTime(196, t);
      osc.frequency.exponentialRampToValueAtTime(110, t + 0.18);
      gain.gain.setValueAtTime(0.06, t);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.2);
      osc.start(t);
      osc.stop(t + 0.21);
    } else {
      osc.type = "square";
      osc.frequency.setValueAtTime(660, t);
      gain.gain.setValueAtTime(0.025, t);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.06);
      osc.start(t);
      osc.stop(t + 0.07);
    }
  } catch {
    // audio is a garnish, never a dependency
  }
}

export function SoundToggle({ on, onToggle }: { on: boolean; onToggle: () => void }) {
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-pressed={on}
      aria-label={on ? "Mute Arena sounds" : "Unmute Arena sounds"}
      className={cn(
        "grid size-9 place-items-center rounded-lg border transition-colors",
        on ? "border-accent/40 bg-accent/10 text-accent" : "border-line bg-ink-2 text-text-3 hover:text-text-2",
      )}
    >
      {on ? <Volume2 className="size-4" /> : <VolumeX className="size-4" />}
    </button>
  );
}
