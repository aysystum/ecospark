import type { ImpactDay, ProfileImpact } from "@/lib/settings/types";

/**
 * Impact-calendar maths: one weight per kind of real action, then the
 * summary numbers the profile shows above the heatmap. Pure and client-safe
 * so the server mapper and the calendar component never disagree.
 */

export type ImpactDayDraft = Omit<ImpactDay, "score">;

/** Tasks weigh most — they are the verified real-world work. */
export function dayScore(d: ImpactDayDraft): number {
  return d.tasks * 3 + d.lessons * 2 + d.posts * 2 + d.bets + d.trades;
}

export function withScore(d: ImpactDayDraft): ImpactDay {
  return { ...d, score: dayScore(d) };
}

export function summariseImpact(days: ImpactDay[]): ProfileImpact {
  const total = days.reduce((a, d) => a + d.score, 0);
  const activeDays = days.filter((d) => d.score > 0).length;
  const bestDay = days.reduce((a, d) => Math.max(a, d.score), 0);

  let bestStreak = 0;
  let run = 0;
  for (const d of days) {
    run = d.score > 0 ? run + 1 : 0;
    bestStreak = Math.max(bestStreak, run);
  }

  // Current streak walks back from today; a quiet today doesn't break a run
  // that is still alive from yesterday, matching how people read a streak.
  let currentStreak = 0;
  let i = days.length - 1;
  if (i >= 0 && days[i].score === 0) i -= 1;
  for (; i >= 0; i -= 1) {
    if (days[i].score === 0) break;
    currentStreak += 1;
  }

  return { days, total, activeDays, bestDay, currentStreak, bestStreak };
}

/** Deterministic sample activity for demo profiles (same pattern every render). */
export function demoImpact(username: string, length = 182): ProfileImpact {
  let seed = 0;
  for (let i = 0; i < username.length; i++) seed = (seed * 31 + username.charCodeAt(i)) >>> 0;
  const rand = () => {
    seed = (Math.imul(seed ^ (seed >>> 15), 0x2c1b3c6d) + 0x9e3779b9) >>> 0;
    return seed / 4294967296;
  };

  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);
  const days: ImpactDayDraft[] = [];
  for (let i = length - 1; i >= 0; i--) {
    const date = new Date(today.getTime() - i * 86_400_000);
    const weekday = date.getUTCDay();
    const quiet = weekday === 0 || weekday === 6;
    const active = rand() > (quiet ? 0.55 : 0.18);
    const tasks = active ? 1 + Math.floor(rand() * 3) : 0;
    const lessons = rand() > 0.86 ? 1 : 0;
    const bets = rand() > 0.72 ? 1 + Math.floor(rand() * 4) : 0;
    const posts = rand() > 0.9 ? 1 : 0;
    const trades = rand() > 0.88 ? 1 : 0;
    days.push({ date: date.toISOString().slice(0, 10), tasks, bets, lessons, posts, trades });
  }
  return summariseImpact(days.map(withScore));
}
