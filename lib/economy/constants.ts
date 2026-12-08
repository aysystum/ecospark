/**
 * Faucet and sink defaults — spec §7.1 and §7.2.
 *
 * These are the compiled-in defaults. In production every value is overridden
 * by the versioned `app_config` table (§7.4, §22.4) so the economy can be tuned
 * without a deploy; the server reads config first and falls back to these.
 */

export const TASK_POINTS_BY_DIFFICULTY = [10, 30, 60, 120, 250] as const; // difficulty 1..5
export const DAILY_BONUS_MULTIPLIER = 1.5;
export const TASKS_ASSIGNED_PER_DAY = 6;

/** 7-day escalating login calendar; resets on a missed day. */
export const DAILY_LOGIN_CALENDAR = [5, 10, 15, 20, 30, 40, 50] as const;

export const STREAK_MILESTONES = [
  { days: 7, reward: 100 },
  { days: 30, reward: 300 },
  { days: 100, reward: 750 },
  { days: 365, reward: 2_000 },
  { days: 1_000, reward: 5_000 },
] as const;

export const COURSE_REWARD_BY_LEVEL = { beginner: 150, intermediate: 300, advanced: 450, expert: 600 } as const;
export const QUIZ_PERFECT_BONUS = 0.25;

export const REFERRAL = {
  referrer: 250,
  referee: 100,
  milestones: [
    { count: 5, reward: 1_000 },
    { count: 25, reward: 1_000 },
    { count: 100, reward: 1_000 },
  ],
} as const;

export const WELCOME_GRANT = 200;

export const SINKS = {
  streakFreeze: 500,
  streakFreezeMaxHeld: 3,
  taskReroll: 150,
  taskRerollMaxPerDay: 3,
  usernameChange: 2_500,
  usernameChangeCooldownDays: 30,
  guildCreation: 10_000,
  seasonPassPremium: 15_000,
  lootBox: { bronze: 750, silver: 2_500, gold: 7_500 },
  lootBoxTargetEv: 0.85,
  casinoHouseEdge: 0.03,
  perpTakerFee: 0.0005,
  predictionRake: 0.03,
  marketplaceCut: 0.05,
} as const;

export const COSMETIC_PRICE_BY_RARITY = {
  common: 500,
  uncommon: 1_500,
  rare: 4_000,
  epic: 10_000,
  legendary: 25_000,
  mythic: 50_000,
} as const;

export type Rarity = keyof typeof COSMETIC_PRICE_BY_RARITY;
export const RARITIES = Object.keys(COSMETIC_PRICE_BY_RARITY) as Rarity[];

/** Weekly leaderboard prizes (§13.1): top five fixed, then a taper to the top 100. */
export function leaderboardPrize(rank: number): number {
  if (!Number.isInteger(rank) || rank < 1) return 0;
  const top = [5_000, 3_000, 2_000, 1_000, 500];
  if (rank <= 5) return top[rank - 1];
  if (rank <= 10) return 300;
  if (rank <= 25) return 150;
  if (rank <= 50) return 75;
  if (rank <= 100) return 40;
  return 0;
}

/** Target: 70–85% of earned Spark destroyed within 30 days; inflation alarm above 0.95. */
export const SINK_RATIO_TARGET = { low: 0.7, high: 0.85, alarm: 0.95 } as const;
