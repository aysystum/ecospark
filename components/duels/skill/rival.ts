import type { Difficulty, SkillGameId } from "./types";
import { mulberry32, seedFrom } from "./rng";

/** The rival roster — the same community names that appear in the task duels. */

export interface Rival {
  name: string;
  handle: string;
  avatar: string;
  color: string;
  quip: Record<Difficulty, string>;
}

export const RIVALS: Rival[] = [
  {
    name: "Theo",
    handle: "solarpunk",
    avatar: "☀",
    color: "#ffc24b",
    quip: { 1: "Just here for the vibes.", 2: "I play this at lunch.", 3: "Unbeaten since Tuesday." },
  },
  {
    name: "Mei",
    handle: "mossy",
    avatar: "❧",
    color: "#34d399",
    quip: { 1: "Go easy on me.", 2: "Water-wise, game-wise.", 3: "I count frames for fun." },
  },
  {
    name: "Jonah",
    handle: "riverkeeper",
    avatar: "≈",
    color: "#4fc3f7",
    quip: { 1: "New here. Be kind.", 2: "Slow hands, fast mind.", 3: "The river taught me patience." },
  },
  {
    name: "Sam",
    handle: "canopy_kid",
    avatar: "✦",
    color: "#b27dff",
    quip: { 1: "First duel ever!", 2: "I have a system.", 3: "My thumbs are insured." },
  },
  {
    name: "Priya",
    handle: "gridwatch",
    avatar: "⌁",
    color: "#f472b6",
    quip: { 1: "Teach me the rules.", 2: "I read the meta.", 3: "I wrote the meta." },
  },
  {
    name: "Ade",
    handle: "compostbin",
    avatar: "✿",
    color: "#a3e635",
    quip: { 1: "Let's wing it.", 2: "Steady wins races.", 3: "Nothing gets past me." },
  },
];

/** A stable rival per (game, difficulty) so the same card always faces the same person. */
export function rivalFor(game: SkillGameId, difficulty: Difficulty, salt = 0): Rival {
  const rng = mulberry32(seedFrom(game, difficulty, salt));
  return RIVALS[Math.floor(rng() * RIVALS.length)];
}

export const DIFFICULTY_LABEL: Record<Difficulty, string> = { 1: "Rookie", 2: "Rival", 3: "Champion" };

/** Per-difficulty tuning table — one place for every game's numbers. */
export const TUNING = {
  tap: {
    /** Taps per second. */
    rate: { 1: 5.4, 2: 7.1, 3: 8.9 } as Record<Difficulty, number>,
  },
  reaction: {
    /** Mean reaction in ms, with ±spread. */
    mean: { 1: 360, 2: 285, 3: 228 } as Record<Difficulty, number>,
    spread: { 1: 55, 2: 38, 3: 24 } as Record<Difficulty, number>,
  },
  coin: {
    /** Probability the rival calls the flip right. */
    skill: { 1: 0.42, 2: 0.5, 3: 0.55 } as Record<Difficulty, number>,
  },
  rps: {
    /** Probability the rival picks the move that beats your favourite. */
    read: { 1: 0.12, 2: 0.3, 3: 0.52 } as Record<Difficulty, number>,
  },
  precision: {
    /** Accuracy 0–1 the rival hits. */
    accuracy: { 1: 0.5, 2: 0.68, 3: 0.82 } as Record<Difficulty, number>,
  },
  memory: {
    /** Milliseconds the rival takes per level. */
    perLevel: { 1: 3100, 2: 2300, 3: 1750 } as Record<Difficulty, number>,
  },
} as const;
