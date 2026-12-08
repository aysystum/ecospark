/**
 * Earning maths — task value, the daily soft taper (§7.4) and streak helpers.
 * Pure: the server applies these inside `credit_user()`; the client uses them
 * only to preview ("this task will pay ~90 Spark").
 */
import {
  DAILY_BONUS_MULTIPLIER,
  DAILY_LOGIN_CALENDAR,
  STREAK_MILESTONES,
  TASK_POINTS_BY_DIFFICULTY,
} from "./constants";
import { prestigeMultiplier } from "./tiers";

export interface TaperBand {
  /** Spark already earned today at which this band begins. */
  from: number;
  /** Fraction of the raw award paid inside this band. */
  rate: number;
}

/** After 1,200 Spark in a day further awards pay 50%; after 2,000, 25%. */
export const DEFAULT_TAPER: readonly TaperBand[] = [
  { from: 0, rate: 1 },
  { from: 1_200, rate: 0.5 },
  { from: 2_000, rate: 0.25 },
];

/**
 * Applies the marginal soft taper to a raw faucet award.
 *
 * Bands are marginal, like tax brackets: the paid amount for `raw` is the
 * integral of the band rate over the paid-out range. Because a band boundary
 * is measured in Spark *paid* (what the wallet actually received today), we
 * walk the bands converting raw Spark into paid Spark until the raw award is
 * exhausted. Result is floored to an integer.
 */
export function applyDailyTaper(
  earnedToday: number,
  raw: number,
  bands: readonly TaperBand[] = DEFAULT_TAPER,
): { paid: number; tapered: boolean } {
  if (raw <= 0) return { paid: 0, tapered: false };
  let paidSoFar = Math.max(0, earnedToday);
  let remainingRaw = raw;
  let paid = 0;
  for (let i = 0; i < bands.length && remainingRaw > 0; i++) {
    const band = bands[i];
    const end = bands[i + 1]?.from ?? Infinity;
    if (paidSoFar >= end) continue;
    const roomPaid = end - Math.max(paidSoFar, band.from);
    const rawNeeded = roomPaid / band.rate;
    const rawUsed = Math.min(remainingRaw, rawNeeded);
    const got = rawUsed * band.rate;
    paid += got;
    paidSoFar += got;
    remainingRaw -= rawUsed;
  }
  const floored = Math.floor(paid + 1e-9);
  return { paid: floored, tapered: floored < raw };
}

export function taskBasePoints(difficulty: number): number {
  const d = Math.min(5, Math.max(1, Math.round(difficulty)));
  return TASK_POINTS_BY_DIFFICULTY[d - 1];
}

export interface TaskValueInput {
  basePoints: number;
  isDailyBonus?: boolean;
  /** Streak / event / guild multiplier stored on the user_task row. */
  multiplier?: number;
  prestige?: number;
}

export function taskValue({ basePoints, isDailyBonus, multiplier = 1, prestige = 0 }: TaskValueInput): number {
  const bonus = isDailyBonus ? DAILY_BONUS_MULTIPLIER : 1;
  return Math.floor(basePoints * bonus * multiplier * prestigeMultiplier(prestige));
}

/** Day index is 0-based within the 7-day calendar; wraps after day 7. */
export function dailyLoginReward(consecutiveDay: number): number {
  const i = ((Math.max(1, Math.floor(consecutiveDay)) - 1) % DAILY_LOGIN_CALENDAR.length + DAILY_LOGIN_CALENDAR.length) % DAILY_LOGIN_CALENDAR.length;
  return DAILY_LOGIN_CALENDAR[i];
}

export function nextStreakMilestone(current: number) {
  return STREAK_MILESTONES.find((m) => m.days > current) ?? null;
}

export function streakMilestoneFor(days: number) {
  return STREAK_MILESTONES.find((m) => m.days === days) ?? null;
}

/**
 * Wishlist projection (§15): days of activity until a target is affordable,
 * at the user's recent daily earn rate. Returns null when the rate is zero.
 */
export function daysUntilAffordable(balance: number, price: number, dailyRate: number): number | null {
  if (balance >= price) return 0;
  if (dailyRate <= 0) return null;
  return Math.ceil((price - balance) / dailyRate);
}
