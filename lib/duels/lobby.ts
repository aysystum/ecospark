/**
 * Shapes and constants shared by the duels server actions and their client
 * views. They live here, not in `actions.ts`, because a `"use server"` module
 * may only export async functions — exporting a const from one is a build
 * error ("A 'use server' file can only export async functions, found object").
 */

export const LOBBY_DURATIONS = [1, 6, 24, 72] as const;
export type LobbyDuration = (typeof LOBBY_DURATIONS)[number];

export const DURATION_LABEL: Record<LobbyDuration, string> = {
  1: "1 hour",
  6: "6 hours",
  24: "A day",
  72: "3 days",
};

/** Skill tags offered in the composer — free text is validated against the same slug rule. */
export const DUEL_SKILLS = [
  "sorting", "cycling", "water-saving", "energy", "cooking", "gardening",
  "repair", "sharing", "learning", "outdoors", "community", "open",
] as const;

export const DUEL_TITLE_MIN = 4;
export const DUEL_TITLE_MAX = 80;
export const DUEL_OBJECTIVE_MIN = 10;
export const DUEL_OBJECTIVE_MAX = 280;

export interface LobbyDuelInput {
  title: string;
  objective: string;
  skill: string;
  difficulty: 1 | 2 | 3;
  category: string;
  hours: number;
  stake: number;
}
