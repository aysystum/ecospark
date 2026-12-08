"use client";

import { create } from "zustand";
import { useViewerStore } from "@/components/shell/viewerStore";
import type { ArenaBetView, ArenaPageData, ArenaSeedPublic, ArenaSeedRevealed, ArenaStatsView, BlackjackView, CrashOpenView, HiloView, MinesView, TowerView } from "@/lib/arena/views";
import type { OkResult } from "@/app/(app)/arena/actions";

/**
 * Client mirror of the Arena session. The server owns every number; this
 * store only reflects what actions return (wallet, bet feed, sanitized
 * round views, seed commitment) so the whole Arena UI and the top-bar
 * balance stay live without a page refresh.
 */

export interface OpenRoundViews {
  mines: MinesView | null;
  tower: TowerView | null;
  hilo: HiloView | null;
  blackjack: BlackjackView | null;
  crash: CrashOpenView | null;
}

interface ArenaState {
  hydrated: boolean;
  eligible: boolean;
  gateReason: ArenaPageData["gateReason"];
  balance: number;
  locked: number;
  maxBet: number;
  seed: ArenaSeedPublic | null;
  bets: ArenaBetView[];
  stats: ArenaStatsView;
  revealed: ArenaSeedRevealed[];
  open: OpenRoundViews;
  /** Incremented whenever a new bet lands, for feed animations. */
  landed: number;
  error: string | null;

  hydrate: (data: ArenaPageData) => void;
  applyResult: (r: OkResult) => void;
  setSeed: (seed: ArenaSeedPublic) => void;
  addRevealed: (r: ArenaSeedRevealed) => void;
  setMines: (v: MinesView | null) => void;
  setTower: (v: TowerView | null) => void;
  setHilo: (v: HiloView | null) => void;
  setBlackjack: (v: BlackjackView | null) => void;
  setCrash: (v: CrashOpenView | null) => void;
  setError: (message: string | null) => void;
}

function viewToRound(v: Record<string, unknown> | undefined): Record<string, unknown> | null {
  return v ?? null;
}

/** Casts a sanitized action/view payload into its game view type. */
export function asView<T>(v: Record<string, unknown> | null | undefined): T | null {
  return (v as unknown as T) ?? null;
}

export const useArenaStore = create<ArenaState>((set, get) => ({
  hydrated: false,
  eligible: true,
  gateReason: null,
  balance: 0,
  locked: 0,
  maxBet: 1000,
  seed: null,
  bets: [],
  stats: { wagered: 0, won: 0, plays: 0, net: 0, bestWin: 0, worstLoss: 0, sessionRtp: null },
  revealed: [],
  open: { mines: null, tower: null, hilo: null, blackjack: null, crash: null },
  landed: 0,
  error: null,

  hydrate: (data) => {
    if (get().hydrated) return;
    set({
      hydrated: true,
      eligible: data.eligible,
      gateReason: data.gateReason,
      balance: data.balance.balance,
      locked: data.balance.locked,
      maxBet: data.maxBet,
      seed: data.seed,
      bets: data.bets,
      stats: data.stats,
      revealed: data.revealed,
      open: {
        mines: asView<MinesView>(viewToRound(data.openRounds.find((r) => r.game === "mines")?.view)),
        tower: asView<TowerView>(viewToRound(data.openRounds.find((r) => r.game === "tower")?.view)),
        hilo: asView<HiloView>(viewToRound(data.openRounds.find((r) => r.game === "hilo")?.view)),
        blackjack: asView<BlackjackView>(viewToRound(data.openRounds.find((r) => r.game === "blackjack")?.view)),
        crash: data.crash,
      },
    });
  },

  applyResult: (r) => {
    if (!r.ok) return;
    const risen = r.balance.balance > get().balance;
    set((s) => ({
      balance: r.balance.balance,
      locked: r.balance.locked,
      bets: r.bet ? [r.bet, ...s.bets].slice(0, 60) : s.bets,
      landed: r.bet ? s.landed + 1 : s.landed,
      stats: r.bet
        ? (() => {
            const wagered = s.stats.wagered + r.bet.stake;
            const won = s.stats.won + r.bet.payout;
            const delta = r.bet.payout - r.bet.stake;
            return {
              ...s.stats,
              wagered,
              won,
              plays: s.stats.plays + 1,
              net: won - wagered,
              bestWin: Math.max(s.stats.bestWin, delta),
              worstLoss: Math.min(s.stats.worstLoss, delta),
              sessionRtp: wagered > 0 ? (won / wagered) * 100 : null,
            };
          })()
        : s.stats,
    }));
    // Keep the top bar in step with the ledger.
    useViewerStore.getState().applyWallet(r.balance);
    if (risen) useViewerStore.setState((v) => ({ pulse: v.pulse + 1 }));
  },

  setSeed: (seed) => set({ seed }),
  addRevealed: (r) => set((s) => ({ revealed: [r, ...s.revealed].slice(0, 12) })),
  setMines: (v) => set((s) => ({ open: { ...s.open, mines: v } })),
  setTower: (v) => set((s) => ({ open: { ...s.open, tower: v } })),
  setHilo: (v) => set((s) => ({ open: { ...s.open, hilo: v } })),
  setBlackjack: (v) => set((s) => ({ open: { ...s.open, blackjack: v } })),
  setCrash: (v) => set((s) => ({ open: { ...s.open, crash: v } })),
  setError: (message) => set({ error: message }),
}));

/** The standard error path for refusals: surface once, clear on hover of the toast. */
export function reportArenaError(message: string) {
  useArenaStore.getState().setError(message);
  window.setTimeout(() => {
    if (useArenaStore.getState().error === message) useArenaStore.getState().setError(null);
  }, 4200);
}
