"use client";

import { useCallback, useSyncExternalStore } from "react";
import type { SkillGameId } from "./types";

/**
 * Local skill record. Deliberately browser-local: skill duels are free play, so
 * nothing here can touch the Spark ledger. Shaped to be dropped onto a profile
 * table later without changing the UI.
 *
 * Read through useSyncExternalStore so the lobby and an open match always see
 * the same snapshot, and a match finishing updates the cards behind it.
 */

export interface GameRecord {
  played: number;
  won: number;
  lost: number;
  drawn: number;
  best: number;
  rating: number;
  streak: number;
}

export type SkillRecord = Record<SkillGameId, GameRecord>;

const KEY = "ecospark:skill-duels:v1";
const EVENT = "ecospark:skill-record";

export const RANKS = [
  { name: "Seedling", min: 0 },
  { name: "Sprout", min: 1150 },
  { name: "Sapling", min: 1250 },
  { name: "Young Tree", min: 1350 },
  { name: "Canopy", min: 1450 },
  { name: "Old Growth", min: 1600 },
] as const;

export function rankOf(rating: number) {
  let out: (typeof RANKS)[number] = RANKS[0];
  for (const r of RANKS) if (rating >= r.min) out = r;
  const next = RANKS.find((r) => r.min > out.min);
  return { ...out, next: next?.min ?? null };
}

export const GAME_IDS: SkillGameId[] = ["tap", "reaction", "coin", "rps", "precision", "memory", "chess"];

function blank(): GameRecord {
  return { played: 0, won: 0, lost: 0, drawn: 0, best: 0, rating: 1200, streak: 0 };
}

function fresh(): SkillRecord {
  return GAME_IDS.reduce((acc, id) => ({ ...acc, [id]: blank() }), {} as SkillRecord);
}

function parse(raw: string | null): SkillRecord {
  if (!raw) return fresh();
  try {
    const parsed = JSON.parse(raw) as Partial<SkillRecord>;
    const base = fresh();
    for (const id of GAME_IDS) base[id] = { ...base[id], ...(parsed[id] ?? {}) };
    return base;
  } catch {
    return fresh();
  }
}

/* ── The external store ──────────────────────────────────────────────── */

/** Stable server snapshot — never handed to a writer. */
const EMPTY = fresh();

let cache: SkillRecord | null = null;
let cacheRaw: string | null = null;

function rawValue(): string | null {
  try {
    return window.localStorage.getItem(KEY);
  } catch {
    return null;
  }
}

function snapshot(): SkillRecord {
  const raw = rawValue();
  if (cache && raw === cacheRaw) return cache;
  cacheRaw = raw;
  cache = parse(raw);
  return cache;
}

function subscribe(cb: () => void) {
  const onStorage = (e: StorageEvent) => {
    if (e.key === KEY) cb();
  };
  window.addEventListener(EVENT, cb);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(EVENT, cb);
    window.removeEventListener("storage", onStorage);
  };
}

function persist(next: SkillRecord) {
  try {
    const raw = JSON.stringify(next);
    window.localStorage.setItem(KEY, raw);
    cache = next;
    cacheRaw = raw;
    window.dispatchEvent(new Event(EVENT));
  } catch {
    /* private mode / quota — the record is a bonus, never a blocker */
  }
}

/** Elo-ish swing: winning against a harder rival is worth more. */
export function ratingDelta(rating: number, opponentRating: number, outcome: "win" | "loss" | "draw") {
  const expected = 1 / (1 + 10 ** ((opponentRating - rating) / 400));
  const score = outcome === "win" ? 1 : outcome === "draw" ? 0.5 : 0;
  return Math.round(28 * (score - expected));
}

export function useSkillRecord() {
  const record = useSyncExternalStore(subscribe, snapshot, () => EMPTY);

  const commit = useCallback((id: SkillGameId, outcome: "win" | "loss" | "draw", score: number, delta: number) => {
    const base = snapshot();
    const g = base[id];
    persist({
      ...base,
      [id]: {
        played: g.played + 1,
        won: g.won + (outcome === "win" ? 1 : 0),
        lost: g.lost + (outcome === "loss" ? 1 : 0),
        drawn: g.drawn + (outcome === "draw" ? 1 : 0),
        best: Math.max(g.best, Math.round(score)),
        rating: Math.max(600, g.rating + delta),
        streak: outcome === "win" ? g.streak + 1 : 0,
      },
    });
  }, []);

  return { record, commit };
}

/** The rival's rating for a difficulty — used for the Elo swing. */
export const RIVAL_RATING: Record<1 | 2 | 3, number> = { 1: 1120, 2: 1260, 3: 1420 };
