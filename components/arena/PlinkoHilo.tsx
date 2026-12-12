"use client";

import { useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { hiloCashOutAction, hiloGuessAction, hiloStartAction } from "@/app/(app)/arena/actions";
import { CARD_RANK_LABELS, CARD_SUITS } from "@/lib/arena/games/cards";
import type { HiloView } from "@/lib/arena/views";
import { asView, reportArenaError, useArenaStore } from "./arenaStore";
import { blip } from "./bits";
import { formatSpark } from "@/lib/economy/format";
import { cn } from "@/lib/cn";
import { SkBetAmount, SkPodium, SkStat } from "./stake/ui";

/* ── Hi-Lo ─────────────────────────────────────────────────────────────────
 * One card face up; call the next one. Ties push. The deck is a secret until
 * the run ends — the client only ever sees dealt cards. Stake's Hi-Lo has no
 * autoplay (a run is hand-played), so neither does this one.
 */

export function HiloGame() {
  const open = useArenaStore((s) => s.open.hilo);
  const setHilo = useArenaStore((s) => s.setHilo);
  const apply = useArenaStore((s) => s.applyResult);
  const balance = useArenaStore((s) => s.balance);
  const maxBet = useArenaStore((s) => s.maxBet);
  const [stake, setStake] = useState(100);
  const [pending, setPending] = useState(false);
  const [view, setView] = useState<HiloView | null>(open);
  const v = view ?? open;
  const active = v?.status === "active";

  async function start() {
    setPending(true);
    try {
      const r = await hiloStartAction({ stake });
      if (!r.ok) return reportArenaError(r.error);
      apply(r);
      const nv = asView<HiloView>(r.view);
      setHilo(nv);
      setView(nv);
    } finally {
      setPending(false);
    }
  }

  async function guess(g: "higher" | "lower") {
    if (!v) return;
    setPending(true);
    try {
      const r = await hiloGuessAction({ roundId: v.roundId, guess: g });
      if (!r.ok) return reportArenaError(r.error);
      apply(r);
      const nv = asView<HiloView>(r.view);
      setHilo(nv);
      setView(nv);
      blip(r.bet ? "lose" : "tick");
    } finally {
      setPending(false);
    }
  }

  async function cashOut() {
    if (!v) return;
    setPending(true);
    try {
      const r = await hiloCashOutAction({ roundId: v.roundId });
      if (!r.ok) return reportArenaError(r.error);
      apply(r);
      const nv = asView<HiloView>(r.view);
      setHilo(nv);
      setView(nv);
      blip("win");
    } finally {
      setPending(false);
    }
  }

  const card = v ? v.currentCard : null;
  const higher = v?.odds?.higher;
  const lower = v?.odds?.lower;
  const run = v?.history ?? [];
  const settled = v != null && v.status !== "active";

  return (
    <div className="sk-game" data-game="hilo">
      <aside className="sk-sidebar">
        {active && v ? (
          <>
            <SkStat label="Run so far" value={`${v.multiplier.toFixed(4)}×`} tone="up" />
            <SkStat label="Cards cleared" value={`${v.wins}`} />
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={pending || !higher?.legal}
                onClick={() => guess("higher")}
                className="sk-action-btn"
              >
                <span className="block text-[13px] font-extrabold uppercase tracking-wide">▲ Higher</span>
                <span className="tabular mt-0.5 block text-[10.5px] text-[var(--sk-text2)]">
                  {higher?.legal ? `${(higher.winChance * 100).toFixed(1)}% · ${higher.multiplier.toFixed(2)}×` : "not legal"}
                </span>
              </button>
              <button
                type="button"
                disabled={pending || !lower?.legal}
                onClick={() => guess("lower")}
                className="sk-action-btn"
              >
                <span className="block text-[13px] font-extrabold uppercase tracking-wide">▼ Lower</span>
                <span className="tabular mt-0.5 block text-[10.5px] text-[var(--sk-text2)]">
                  {lower?.legal ? `${(lower.winChance * 100).toFixed(1)}% · ${lower.multiplier.toFixed(2)}×` : "not legal"}
                </span>
              </button>
            </div>
            <SkPodium tone="gold" onClick={cashOut} disabled={pending || v.wins === 0}>
              {v.wins === 0 ? "Win a call first" : `Cash out ${formatSpark(Math.floor(v.stake * v.multiplier))}`}
            </SkPodium>
          </>
        ) : (
          <>
            <SkBetAmount value={stake} onChange={setStake} disabled={pending} cap={Math.min(maxBet, balance || maxBet)} />
            <SkPodium onClick={start} disabled={pending || stake > balance}>
              {pending ? "Shuffling…" : `Deal — ${formatSpark(stake)}`}
            </SkPodium>
            <SkStat label="Deck" value="Six decks · reshuffled" />
            <SkStat label="Tie rule" value="Push — replay" />
          </>
        )}

        <div className="sk-sidebar-foot">
          <SkStat label="Balance" value={formatSpark(balance)} />
        </div>
      </aside>

      <div className="sk-display">
        <div className="sk-history">
          {run.length === 0 && <span className="sk-pill">Fresh deck</span>}
          {run.map((h, i) => (
            <span key={i} className={cn("sk-chip tabular", h.outcome === "win" ? "mid" : h.outcome === "push" ? "" : "text-[var(--danger)]")}>
              {CARD_RANK_LABELS[Math.floor(h.card / 4)]}
              {CARD_SUITS[h.card % 4]}
            </span>
          ))}
        </div>

        <div className="sk-stage">
          <div className="sk-panel items-center">
            <div className="flex min-h-[220px] items-center justify-center">
              <AnimatePresence mode="popLayout">
                {card != null ? (
                  <motion.div
                    key={`${card}-${run.length}`}
                    initial={{ y: -60, opacity: 0, rotate: -6 }}
                    animate={{ y: 0, opacity: 1, rotate: 0 }}
                    exit={{ y: 40, opacity: 0 }}
                    transition={{ type: "spring", stiffness: 320, damping: 24 }}
                    className="sk-playcard"
                    style={{ width: 150, height: 210 }}
                  >
                    <div className="text-center">
                      <p className="sk-playrank" style={{ fontSize: 52 }}>
                        {CARD_RANK_LABELS[Math.floor(card / 4)]}
                      </p>
                      <p className="sk-playsuit" style={{ fontSize: 40, color: card % 4 === 1 || card % 4 === 2 ? "#c2454f" : "#22271f" }}>
                        {CARD_SUITS[card % 4]}
                      </p>
                    </div>
                  </motion.div>
                ) : (
                  <motion.div key="back" initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="sk-playcard back" style={{ width: 150, height: 210 }}>
                    <span className="text-4xl">✦</span>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            <p className={cn("text-center text-sm", settled ? (v!.payout > 0 ? "text-[var(--sk-primary)]" : "text-[var(--danger)]") : "text-[var(--sk-text2)]")}>
              {!v
                ? "Deal a card, then call the next one higher or lower."
                : v.status === "active"
                  ? `${v.wins} correct call${v.wins === 1 ? "" : "s"} · ${v.multiplier.toFixed(4)}× · cashing out pays ${formatSpark(Math.floor(v.stake * v.multiplier))}`
                  : v.payout > 0
                    ? `Cashed ${v.multiplier.toFixed(4)}× — ${formatSpark(v.payout)}`
                    : "Wrong call. The run ends."}
            </p>
          </div>
        </div>

        <div className="sk-controls">
          <span className="sk-pill tabular">Mₖ = 0.97 · Π (1/pᵢ)</span>
          <span className="sk-pill tabular">ties push</span>
        </div>
      </div>
    </div>
  );
}
