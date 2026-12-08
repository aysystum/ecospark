"use client";

import { create } from "zustand";
import type { Viewer } from "@/lib/data/types";

/**
 * Client mirror of the signed-in user for chrome that must stay live across
 * routes (balance, streak, tier gates). Hydrated from the server; the wallet
 * then updates over Supabase Realtime (§8). The client never computes a
 * balance — it only displays what the server's `wallets` row says.
 */
interface ViewerState {
  viewer: Viewer | null;
  balance: number;
  locked: number;
  /** Briefly true after an increase, to drive the earn flourish. */
  pulse: number;
  hydrate: (v: Viewer) => void;
  applyWallet: (w: { balance: number; locked: number }) => void;
}

export const useViewerStore = create<ViewerState>((set, get) => ({
  viewer: null,
  balance: 0,
  locked: 0,
  pulse: 0,
  hydrate: (v) => {
    const cur = get();
    if (cur.viewer === v) return;
    // A fresh server render (navigation refresh, revalidatePath after an
    // action) is authoritative for the same user too, so take its wallet.
    const rose = cur.viewer?.id === v.id && v.balance > cur.balance;
    set({ viewer: v, balance: v.balance, locked: v.locked, pulse: rose ? cur.pulse + 1 : cur.pulse });
  },
  applyWallet: ({ balance, locked }) => {
    const prev = get().balance;
    set({ balance, locked, pulse: balance > prev ? get().pulse + 1 : get().pulse });
  },
}));
