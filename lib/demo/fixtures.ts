/**
 * Demo-mode fixtures (used only when Supabase is not configured).
 *
 * The numbers are internally consistent with lib/economy: a Grove-tier user
 * (lifetime 8,960 → tier 2), task values from the difficulty table, the 1.5×
 * daily bonus, and a weekly leaderboard that pays per leaderboardPrize().
 */
import { tierForPoints } from "@/lib/economy/tiers";
import { taskBasePoints, taskValue } from "@/lib/economy/earning";
import type { DashboardData, TodayTask, Viewer } from "@/lib/data/types";

export const DEMO_TAKEN_USERNAMES = new Set(["greenling", "leafy", "solarpunk", "riverkeeper", "mossy", "canopy_kid"]);
export const DEMO_REFERRER = { code: "GRN7K2QX", username: "greenling", displayName: "Asha · greenling" };

const LIFETIME = 8_960;

export const DEMO_VIEWER: Viewer = {
  mode: "demo",
  id: "00000000-0000-4000-8000-00000000d3e0",
  email: "demo@ecospark.app",
  username: "riya_grows",
  displayName: "Riya",
  avatarUrl: null,
  tier: tierForPoints(LIFETIME),
  prestige: 0,
  lifetimePoints: LIFETIME,
  balance: 4_120,
  locked: 350,
  streakCurrent: 23,
  streakBest: 41,
  streakFreezes: 1,
  // The demo streak was "kept alive" this morning, so the rescue banner rests.
  lastActiveDate: new Date().toISOString().slice(0, 10),
  timezone: "Asia/Kolkata",
  companion: "rill",
  onboarded: true,
  referralCode: "R7YAG4WS",
  location: { lat: 12.97, lon: 77.59 },
};

function endOfLocalDay(): string {
  const d = new Date();
  d.setHours(23, 59, 59, 0);
  return d.toISOString();
}

function task(
  id: string,
  title: string,
  description: string,
  category: TodayTask["category"],
  difficulty: number,
  co2Grams: number,
  proof: TodayTask["proof"],
  state: TodayTask["state"] = "active",
  isDailyBonus = false,
): TodayTask {
  return {
    id,
    title,
    description,
    category,
    difficulty,
    spark: taskValue({ basePoints: taskBasePoints(difficulty), isDailyBonus }),
    co2Grams,
    proof,
    isDailyBonus,
    state,
    expiresAt: endOfLocalDay(),
  };
}

export const DEMO_TASKS: TodayTask[] = [
  task("t1", "Swap one car trip for a bike or walk", "Any trip under 5 km you'd normally drive. Photo of the bike, the route, or you on it.", "transport", 3, 2_100, "photo", "active", true),
  task("t2", "Cook a fully plant-based dinner", "No meat, fish, dairy or eggs. Show us the plate.", "food", 2, 1_400, "photo", "verified"),
  task("t3", "Unplug standby devices overnight", "TV, consoles, chargers — at the wall. Tick it off in the morning.", "energy", 1, 180, "checkbox"),
  task("t4", "Take a 5-minute shower", "Run the timer while you're in. Short showers are the biggest home water lever.", "water", 2, 350, "timer", "submitted"),
  task("t5", "Learn: how the grid balances supply", "A 6-minute lesson and 3 questions on how renewables stay reliable.", "learning", 2, 0, "quiz"),
  task("t6", "Pick up 10 pieces of litter", "Anywhere public. One photo of the haul before it goes in the right bin.", "community", 3, 90, "photo"),
];

function sparkline(): number[] {
  // Deterministic gentle upward trend with weekend dips.
  const out: number[] = [];
  let seed = 11;
  for (let i = 0; i < 30; i++) {
    seed = (seed * 9301 + 49297) % 233280;
    const noise = seed / 233280;
    const weekend = i % 7 === 5 || i % 7 === 6 ? -120 : 0;
    out.push(Math.round(260 + i * 9 + noise * 220 + weekend));
  }
  return out;
}

export function demoDashboard(): DashboardData {
  const now = Date.now();
  const nextSundayClose = (() => {
    const d = new Date();
    const day = d.getUTCDay();
    const add = (7 - day) % 7;
    const close = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + add, 23, 59, 59));
    return close.getTime() < now ? new Date(close.getTime() + 7 * 864e5) : close;
  })();
  return {
    viewer: DEMO_VIEWER,
    brief:
      "Yesterday's plant-based dinner pushed you past 23 days — your longest run since August. Today's 1.5× bonus is a bike swap worth 90 Spark, and you're 140 behind @mossy for 11th place this week.",
    tasks: DEMO_TASKS,
    leaderboard: {
      seasonEndsAt: nextSundayClose.toISOString(),
      neighbours: [
        { rank: 10, username: "solarpunk", displayName: "Theo", score: 3_420, isViewer: false },
        { rank: 11, username: "mossy", displayName: "Mei", score: 3_180, isViewer: false },
        { rank: 12, username: "riya_grows", displayName: "Riya", score: 3_040, isViewer: true },
        { rank: 13, username: "riverkeeper", displayName: "Jonah", score: 2_990, isViewer: false },
      ],
    },
    courses: [
      { slug: "energy-switch", title: "The Energy Switch", cover: { motif: "waves", hue: 42 }, lessonsDone: 3, lessonsTotal: 5, reward: 300 },
      { slug: "water-wise", title: "Water Wise", cover: { motif: "ripples", hue: 195 }, lessonsDone: 1, lessonsTotal: 4, reward: 150 },
    ],
    event: {
      slug: "world-soil-day",
      name: "World Soil Day: 50,000 roots",
      description: "Plant, compost or mulch — every nature task this week counts toward the global target.",
      progress: 31_840,
      target: 50_000,
      endsAt: new Date(now + 3 * 864e5 + 5 * 36e5).toISOString(),
      unit: "actions",
    },
    notifications: [
      { id: "n1", kind: "task", title: "Plant-based dinner verified", body: "+30 Spark · AI confidence 0.94", createdAt: new Date(now - 14 * 36e5).toISOString(), read: false },
      { id: "n2", kind: "leaderboard", title: "You climbed to 12th", body: "140 Spark from 11th place.", createdAt: new Date(now - 20 * 36e5).toISOString(), read: false },
      { id: "n3", kind: "social", title: "mossy followed you", body: "Mei is in your Grove's league.", createdAt: new Date(now - 30 * 36e5).toISOString(), read: true },
    ],
    earnedToday: 30,
    sparkline: sparkline(),
  };
}
