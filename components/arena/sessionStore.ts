"use client";

import { create } from "zustand";

/**
 * Session-level capital and P&L, shared by the Arena games and every trading
 * terminal. Casino plays are derived from the Arena store's settled bets;
 * trading has no bet feed, so the desk records its own committed margin and
 * realised closes here. Nothing in this store is authoritative — the server
 * owns the wallet, this only mirrors what it returned this session.
 */

export interface SessionEntry {
  id: string;
  at: number;
  kind: "casino" | "trading";
  label: string;
  /** Spark committed (stake or margin). */
  stake: number;
  /** Realised result, settled entries only. */
  pnl: number;
}

interface SessionState {
  entries: SessionEntry[];
  /** Bumped on every write so the widget can animate. */
  rev: number;
  recordOpen: (label: string, stake: number) => void;
  recordClose: (label: string, pnl: number) => void;
  reset: () => void;
}

let seq = 0;

export const useSessionStore = create<SessionState>((set) => ({
  entries: [],
  rev: 0,
  recordOpen: (label, stake) =>
    set((s) => ({
      entries: [...s.entries, { id: `t${++seq}`, at: Date.now(), kind: "trading", label, stake, pnl: 0 }],
      rev: s.rev + 1,
    })),
  recordClose: (label, pnl) =>
    set((s) => ({
      entries: [...s.entries, { id: `t${++seq}`, at: Date.now(), kind: "trading", label, stake: 0, pnl }],
      rev: s.rev + 1,
    })),
  reset: () => set({ entries: [], rev: 0 }),
}));
