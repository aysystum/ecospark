import "server-only";

import { creditDemo, demoSlice, lockDemoFunds, releaseDemoFunds, type DemoSession } from "@/lib/demo/session";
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
  /** A custom duel posted publicly: title, objective, skill tag, difficulty. */
  isPublic?: boolean;
  title?: string | null;
  objective?: string | null;
  skill?: string | null;
  difficulty?: 1 | 2 | 3 | null;
  /** When the duel was settled, and how: the first finisher, or the window. */
  settledAt?: number;
  settledBy?: "finish" | "deadline" | null;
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

export function createDuel(
  slice: DemoDuelsSlice,
  s: DemoSession,
  input: {
    category: DuelCategory;
    stake: number;
    duration: DuelDuration;
    mode: "direct" | "lobby";
    title?: string | null;
    objective?: string | null;
    skill?: string | null;
    difficulty?: 1 | 2 | 3 | null;
  },
): DemoDuel {
  const now = Date.now();
  const id = `dx${now.toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;
  const duel: DemoDuel = {
    id,
    category: input.category,
    stake: input.stake,
    createdAt: now,
    endsAt: now + DURATIONS[input.duration],
    isPublic: input.mode === "lobby",
    title: input.title ?? null,
    objective: input.objective ?? null,
    skill: input.skill ?? null,
    difficulty: input.difficulty ?? null,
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

/**
 * Pay a won duel, exactly as duel_settle() does in SQL: the winner's own
 * stake is released back to spendable, the rival's stake is destroyed, and
 * the winnings (the rival's stake less the rake) are credited separately.
 * The rake is burned, never paid to anyone.
 */
function awardWinner(s: DemoSession, duel: DemoDuel, idempotencyKey: string): void {
  const pot = duel.stake * 2;
  const rake = Math.floor(pot * DUEL_RAKE);
  const prize = pot - rake;
  releaseDemoFunds(s, duel.stake, duel.stake, {
    reason: "pool_payout",
    memo: `Duel won vs ${opponentName(duel)} — your stake back`,
    refType: "duel",
    idempotencyKey: `${idempotencyKey}:won`,
  });
  if (prize - duel.stake > 0) {
    creditDemo(s, {
      amount: prize - duel.stake,
      reason: "pool_payout",
      memo: `Duel won vs ${opponentName(duel)} — ${(100 - DUEL_RAKE * 100).toFixed(0)}% of the pot`,
      refType: "duel",
      idempotencyKey: `${idempotencyKey}:win`,
      metadata: { rake },
    });
  }
  duel.payout = prize;
}

/** Settle one duel whose window has closed. */
function settle(slice: DemoDuelsSlice, s: DemoSession, duel: DemoDuel): void {
  duel.status = "settled";
  duel.settledAt = duel.endsAt;
  duel.settledBy = "deadline";
  if (duel.myScore > duel.theirScore) {
    duel.result = "won";
    slice.record.won += 1;
    awardWinner(s, duel, `duel:settle:${duel.id}`);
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
 * When the simulated rival would have got its first verified task. A duel
 * ends the moment one side has one, so the rival needs a believable moment:
 * its seeded pace says how hard it is trying, and the finish lands somewhere
 * between half and five-sixths of the window. The viewer's own first faucet
 * credit inside the window is the real equivalent, read from the ledger.
 */
function rivalFinishAt(duel: DemoDuel): number {
  const pace = rivalPace(duel.id); // 45–100 "effort"
  const fraction = 0.83 - (pace - 45) / 55 * 0.33; // 0.83 easy … 0.5 hard
  return duel.createdAt + (duel.endsAt - duel.createdAt) * fraction;
}

/** The first verified-action credit the viewer earned inside the window. */
function myFinishAt(s: DemoSession, duel: DemoDuel): number | null {
  for (const e of s.wallet.ledger) {
    const at = Date.parse(e.createdAt);
    if (at < duel.createdAt) break;
    if (at <= Date.now() && e.amount > 0 && isFaucetReason(e.reason as LedgerReason)) return at;
  }
  return null;
}

/**
 * The heartbeat: counts the viewer's real ledger points, advances the rival's
 * simulated score, and settles the first side to finish — or, if neither
 * does, whoever leads when the window closes. Called on page load, on poll,
 * and after actions.
 */
export function syncDuels(slice: DemoDuelsSlice, s: DemoSession): void {
  const now = Date.now();
  for (const duel of slice.duels) {
    if (duel.status !== "live") continue;
    duel.myScore = myScoreFromLedger(s, duel.createdAt);
    const span = duel.endsAt - duel.createdAt;
    const hours = (span / 36e5) * Math.min(1, Math.max(0, (now - duel.createdAt) / span));
    duel.theirScore = Math.round(rivalPace(duel.id) * hours);

    const mine = myFinishAt(s, duel);
    const theirs = rivalFinishAt(duel);
    if (mine !== null && mine <= theirs) {
      settleInstant(slice, s, duel, true);
      continue;
    }
    if (theirs <= now) {
      settleInstant(slice, s, duel, false);
      continue;
    }
    if (now >= duel.endsAt) settle(slice, s, duel);
  }
}

/** The first finisher takes it; the loser's stake is spent, exactly as live. */
function settleInstant(slice: DemoDuelsSlice, s: DemoSession, duel: DemoDuel, iWon: boolean): void {
  duel.status = "settled";
  duel.settledAt = Date.now();
  duel.settledBy = "finish";
  if (iWon) {
    duel.myScore = Math.max(duel.myScore, 1);
    duel.result = "won";
    slice.record.won += 1;
    awardWinner(s, duel, `duel:settle:${duel.id}`);
  } else {
    duel.theirScore = Math.max(duel.theirScore, 1);
    duel.result = "lost";
    duel.payout = 0;
    slice.record.lost += 1;
    releaseDemoFunds(s, duel.stake, 0, {
      reason: "pool_contribution",
      memo: `Duel lost vs ${opponentName(duel)} — they got there first`,
      refType: "duel",
      idempotencyKey: `duel:settle:${duel.id}`,
    });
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
  isPublic: boolean;
  title: string | null;
  objective: string | null;
  skill: string | null;
  difficulty: 1 | 2 | 3 | null;
  /** How the duel ended: the first finisher, or the 24h horn. */
  settledBy: "finish" | "deadline" | null;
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
    isPublic: Boolean(d.isPublic),
    title: d.title ?? null,
    objective: d.objective ?? null,
    skill: d.skill ?? null,
    difficulty: d.difficulty ?? null,
    settledBy: d.settledBy ?? null,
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
