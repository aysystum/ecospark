import "server-only";

import { demoSlice, lockDemoFunds, releaseDemoFunds, type DemoSession } from "@/lib/demo/session";
import { isFaucetReason, type LedgerReason } from "@/lib/economy/ledger";
import type { TaskCategory } from "@/lib/data/types";

/**
 * Duels — 1v1 task challenges (spec §23.2). Both sides stake Spark; the
 * highest verified-action score in the window takes the pot minus a 5% rake.
 *
 * Scoring is real: the viewer's points are counted from their own ledger —
 * every verified task since the duel started counts — so doing tasks is the
 * way to win, which is the whole point. Opponents in demo mode are the
 * fixture community, simulated with a seeded pace that stays plausible.
 */

export type DuelCategory = TaskCategory | "any";
export type DuelDuration = "10m" | "1h" | "24h" | "7d";
export type DuelSide = "me" | "them";
export type DuelStatus = "lobby" | "live" | "settled";
export type DuelResult = "won" | "lost" | "tie";

export interface DuelOpponent {
  username: string;
  displayName: string;
  blurb: string;
}

export interface DemoDuel {
  id: string;
  category: DuelCategory;
  stake: number;
  createdAt: number;
  endsAt: number;
  /** Who posted the challenge. */
  challenger: "me" | DuelOpponent;
  /** null while the challenge sits in the lobby. */
  opponent: DuelOpponent | null;
  /** Verified-action points counted for the viewer. */
  myScore: number;
  /** Seeded simulation of the rival's pace. */
  theirScore: number;
  status: DuelStatus;
  result: DuelResult | null;
  /** Total returned to the viewer at settlement (stake-side accounting). */
  payout: number;
}

export interface DemoDuelsSlice {
  duels: DemoDuel[];
  record: { won: number; lost: number; tie: number };
}

const SLICE = "duels";
export const DUEL_RAKE = 0.05;
export const MIN_DUEL_STAKE = 50;
export const MAX_DUEL_STAKE = 2500;

const DURATIONS: Record<DuelDuration, number> = { "10m": 60e4 * 10, "1h": 36e5, "24h": 864e5, "7d": 7 * 864e5 };

/** The rival pool: familiar names from the demo community. */
const RIVALS: DuelOpponent[] = [
  { username: "solarpunk", displayName: "Theo", blurb: "Cycles everywhere; strong on transport and energy." },
  { username: "mossy", displayName: "Mei", blurb: "Water-wise specialist with a 61-day streak." },
  { username: "riverkeeper", displayName: "Jonah", blurb: "Lives near the wetlands; nature and waste are his turf." },
  { username: "canopy_kid", displayName: "Sam", blurb: "Newer rival, hungry, plays every category." },
];

export function duelDurationMs(d: DuelDuration): number {
  return DURATIONS[d];
}

function seededOpponent(id: string): DuelOpponent {
  const n = [...id].reduce((a, c) => a + c.charCodeAt(0), 0);
  return RIVALS[n % RIVALS.length];
}

/** A plausible points-per-hour pace for a rival, seeded per duel. */
function rivalPace(id: string): number {
  const n = [...id].reduce((a, c) => a + c.charCodeAt(0) * 7, 0);
  return 45 + (n % 55); // 45–100 pts/hour
}

export function initialDuelsSlice(now: number): DemoDuelsSlice {
  const mk = (i: number, category: DuelCategory, stake: number, ageMs: number, dur: DuelDuration, rival: number): DemoDuel => {
    const id = `dx${(now + i * 7919).toString(36)}`;
    const rivalRef = RIVALS[rival];
    return {
      id,
      category,
      stake,
      createdAt: now - ageMs,
      endsAt: now - ageMs + DURATIONS[dur],
      challenger: rivalRef,
      opponent: null,
      myScore: 0,
      theirScore: 0,
      status: "lobby",
      result: null,
      payout: 0,
    };
  };
  return {
    duels: [
      // A lived-in lobby: two open challenges from the community at first visit.
      mk(1, "water", 250, 2.2 * 36e5, "24h", 1),
      mk(2, "any", 500, 40 * 60e3, "1h", 0),
    ],
    record: { won: 0, lost: 0, tie: 0 },
  };
}

export function duelsSlice(s: DemoSession): DemoDuelsSlice {
  return demoSlice(s, SLICE, () => initialDuelsSlice(Date.now()));
}

/* ── Scoring ──────────────────────────────────────────────────────────── */

/**
 * The viewer's duel score: every faucet credit the ledger recorded since the
 * duel started — verified tasks, bonuses, streak milestones. That is the
 * duel's real teeth: it pays to actually go do things.
 */
function myScoreFromLedger(s: DemoSession, since: number): number {
  let sum = 0;
  for (const e of s.wallet.ledger) {
    const at = Date.parse(e.createdAt);
    if (at < since) break;
    if (at >= since && e.amount > 0 && isFaucetReason(e.reason as LedgerReason)) sum += e.amount;
  }
  return sum;
}

/* ── Actions (pure slice transitions; the caller moves the money) ─────── */

export function createDuel(slice: DemoDuelsSlice, s: DemoSession, input: { category: DuelCategory; stake: number; duration: DuelDuration; mode: "direct" | "lobby" }): DemoDuel {
  const now = Date.now();
  const id = `dx${now.toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;
  const duel: DemoDuel = {
    id,
    category: input.category,
    stake: input.stake,
    createdAt: now,
    endsAt: now + DURATIONS[input.duration],
    challenger: "me",
    opponent: input.mode === "direct" ? seededOpponent(id) : null,
    myScore: 0,
    theirScore: 0,
    status: input.mode === "direct" ? "live" : "lobby",
    result: null,
    payout: 0,
  };
  slice.duels.unshift(duel);
  lockDemoFunds(s, input.stake, { reason: "pool_contribution", memo: `Duel — ${input.category} · stake locked`, refType: "duel", refHref: "/duels" });
  return duel;
}

export function acceptDuel(slice: DemoDuelsSlice, s: DemoSession, id: string): DemoDuel | null {
  const duel = slice.duels.find((d) => d.id === id && d.status === "lobby");
  if (!duel) return null;
  duel.status = "live";
  duel.createdAt = Date.now(); // the clock starts on acceptance
  duel.endsAt = duel.createdAt + (duel.endsAt - duel.createdAt || DURATIONS["24h"]);
  lockDemoFunds(s, duel.stake, { reason: "pool_contribution", memo: `Duel vs ${duel.challenger !== "me" ? duel.challenger.displayName : "rival"} — stake locked`, refType: "duel", refHref: "/duels" });
  return duel;
}

export function cancelDuel(slice: DemoDuelsSlice, s: DemoSession, id: string): DemoDuel | null {
  const duel = slice.duels.find((d) => d.id === id && d.status === "lobby" && d.challenger === "me");
  if (!duel) return null;
  duel.status = "settled";
  duel.result = "tie"; // refunded, recorded as a wash
  releaseDemoFunds(s, duel.stake, duel.stake, { reason: "pool_payout", memo: "Duel — cancelled, stake refunded", refType: "duel" });
  return duel;
}

/** Settle one duel whose window has closed. */
function settle(slice: DemoDuelsSlice, s: DemoSession, duel: DemoDuel): void {
  duel.status = "settled";
  const pot = duel.stake * 2;
  const rake = Math.floor(pot * DUEL_RAKE);
  if (duel.myScore > duel.theirScore) {
    duel.result = "won";
    duel.payout = pot - rake;
    slice.record.won += 1;
    releaseDemoFunds(s, duel.stake, duel.payout, {
      reason: "pool_payout",
      memo: `Duel won vs ${opponentName(duel)} — ${(100 - DUEL_RAKE * 100).toFixed(0)}% of the pot`,
      refType: "duel",
      idempotencyKey: `duel:settle:${duel.id}`,
    });
  } else if (duel.myScore < duel.theirScore) {
    duel.result = "lost";
    duel.payout = 0;
    slice.record.lost += 1;
    releaseDemoFunds(s, duel.stake, 0, { reason: "pool_contribution", memo: `Duel lost vs ${opponentName(duel)} — the rake keeps the ledger honest`, refType: "duel", idempotencyKey: `duel:settle:${duel.id}` });
  } else {
    duel.result = "tie";
    duel.payout = duel.stake;
    slice.record.tie += 1;
    releaseDemoFunds(s, duel.stake, duel.stake, { reason: "pool_payout", memo: "Duel — a dead heat, stakes returned", refType: "duel", idempotencyKey: `duel:settle:${duel.id}` });
  }
}

function opponentName(duel: DemoDuel): string {
  if (duel.opponent) return duel.opponent.displayName;
  return duel.challenger === "me" ? "your rival" : duel.challenger.displayName;
}

/**
 * The heartbeat: counts the viewer's real ledger points, advances each
 * rival's simulated score along its seeded pace, and settles anything whose
 * window has closed. Called on page load, on poll, and after actions.
 */
export function syncDuels(slice: DemoDuelsSlice, s: DemoSession): void {
  const now = Date.now();
  for (const duel of slice.duels) {
    if (duel.status !== "live") continue;
    duel.myScore = myScoreFromLedger(s, duel.createdAt);
    const span = duel.endsAt - duel.createdAt;
    const hours = (span / 36e5) * Math.min(1, Math.max(0, (now - duel.createdAt) / span));
    duel.theirScore = Math.round(rivalPace(duel.id) * hours);
    if (now >= duel.endsAt) settle(slice, s, duel);
  }
}

/* ── Views ────────────────────────────────────────────────────────────── */

export interface DuelView {
  id: string;
  category: DuelCategory;
  stake: number;
  pot: number;
  createdAt: string;
  endsAt: string;
  status: DuelStatus;
  challenger: "you" | { username: string; displayName: string; blurb: string };
  opponent: { username: string; displayName: string; blurb: string } | null;
  myScore: number;
  theirScore: number;
  result: DuelResult | null;
  payout: number;
  mine: boolean;
}

export function duelView(d: DemoDuel): DuelView {
  const rival = d.challenger === "me" ? d.opponent : (d.challenger as DuelOpponent);
  return {
    id: d.id,
    category: d.category,
    stake: d.stake,
    pot: d.stake * 2,
    createdAt: new Date(d.createdAt).toISOString(),
    endsAt: new Date(d.endsAt).toISOString(),
    status: d.status,
    challenger: d.challenger === "me" ? "you" : (d.challenger as DuelOpponent),
    opponent: rival ? { username: rival.username, displayName: rival.displayName, blurb: rival.blurb } : null,
    myScore: d.myScore,
    theirScore: d.theirScore,
    result: d.result,
    payout: d.payout,
    mine: d.challenger === "me",
  };
}

export function duelsView(slice: DemoDuelsSlice): { live: DuelView[]; lobby: DuelView[]; history: DuelView[] } {
  const views = slice.duels.map(duelView);
  return {
    live: views.filter((d) => d.status === "live"),
    lobby: views.filter((d) => d.status === "lobby"),
    history: views.filter((d) => d.status === "settled"),
  };
}

export const RIVAL_POOL = RIVALS;
