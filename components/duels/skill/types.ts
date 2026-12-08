/** Shared vocabulary for the skill-duel arena. */

export type SkillGameId = "tap" | "reaction" | "coin" | "rps" | "precision" | "memory" | "chess";

export type Difficulty = 1 | 2 | 3;

export type Outcome = "win" | "loss" | "draw";

export interface MatchStat {
  label: string;
  mine: string;
  theirs: string;
}

export interface MatchResult {
  outcome: Outcome;
  /** Headline numbers shown in the result card. */
  myScore: number;
  rivalScore: number;
  myLabel: string;
  rivalLabel: string;
  /** Optional round-by-round detail. */
  stats?: MatchStat[];
  /** One line of colour text under the verdict. */
  note?: string;
}

/** What the stage's versus strip shows while a game is running. */
export interface HudState {
  mine: string;
  theirs: string;
  status: string;
}

export interface GameProps {
  difficulty: Difficulty;
  /** Called exactly once, when the match is decided. */
  onFinish: (result: MatchResult) => void;
  onProgress: (hud: HudState) => void;
  /** Mute state comes from the stage so the toggle is shared. */
  muted: boolean;
}

export interface GameMeta {
  id: SkillGameId;
  name: string;
  tagline: string;
  /** What the player does, in one short phrase. */
  verb: string;
  /** Match length as shown on the card. */
  length: string;
  /** Accent pair used for the card art and in-match glow. */
  accent: string;
  accent2: string;
  /** What the rival's difficulty actually changes, per level. */
  difficultyNote: [string, string, string];
}
