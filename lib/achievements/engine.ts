/**
 * Achievement engine — pure functions over the stats the app already tracks.
 * Ported from V1's achievements.js: every tier checks a number that actually
 * exists on the profile, so the showcase can never display a badge the data
 * doesn't back. Kept dependency-free so it is trivially unit-testable.
 *
 * Units are V2's: lifetime Spark (not "points") and CO₂ in kilograms.
 */

export interface AchievementStats {
  tasksCompleted: number;
  streakCurrent: number;
  lifetimeSpark: number;
  /** Kilograms of CO₂ saved. */
  co2Kg: number;
  followers: number;
  lessonsCompleted: number;
}

export interface Achievement {
  id: string;
  /** lucide-react icon name — map to the component at the render site. */
  icon: string;
  /** Design-token colour (CSS custom property) so themes restyle it for free. */
  accent: string;
  name: string;
  desc: string;
  value: number;
  goal: number;
  /** 0..1, clamped at 1 even when the goal is overshot. */
  progress: number;
  unlocked: boolean;
}

type AchievementDef = Omit<Achievement, "progress" | "unlocked">;

/** Stats arrive from the wire; clamp anything that isn't a usable count. */
function stat(n: number): number {
  return Number.isFinite(n) && n > 0 ? n : 0;
}

export function computeAchievements(s: AchievementStats): Achievement[] {
  const tasks = stat(s.tasksCompleted);
  const streak = stat(s.streakCurrent);
  const spark = stat(s.lifetimeSpark);
  const co2 = stat(s.co2Kg);
  const followers = stat(s.followers);
  const lessons = stat(s.lessonsCompleted);

  const defs: readonly AchievementDef[] = [
    { id: "first-task", icon: "Sprout", accent: "var(--accent)", name: "First Step", desc: "Complete your first eco-task", value: tasks, goal: 1 },
    { id: "tasks-10", icon: "Recycle", accent: "var(--cat-nature)", name: "Green Routine", desc: "Complete 10 eco-tasks", value: tasks, goal: 10 },
    { id: "tasks-50", icon: "Medal", accent: "var(--rarity-uncommon)", name: "Action Hero", desc: "Complete 50 eco-tasks", value: tasks, goal: 50 },
    { id: "streak-3", icon: "Flame", accent: "var(--warn)", name: "Warming Up", desc: "Keep a 3-day streak", value: streak, goal: 3 },
    { id: "streak-7", icon: "Flame", accent: "var(--cat-food)", name: "Week Warrior", desc: "Keep a 7-day streak", value: streak, goal: 7 },
    { id: "streak-30", icon: "Trophy", accent: "var(--rarity-legendary)", name: "Unstoppable", desc: "Keep a 30-day streak", value: streak, goal: 30 },
    { id: "points-1k", icon: "Zap", accent: "var(--spark)", name: "Point Collector", desc: "Earn 1,000 lifetime Spark", value: spark, goal: 1_000 },
    { id: "points-25k", icon: "Gem", accent: "var(--spark-2)", name: "Point Machine", desc: "Earn 25,000 lifetime Spark", value: spark, goal: 25_000 },
    { id: "co2-1kg", icon: "Globe", accent: "var(--cat-water)", name: "Carbon Cutter", desc: "Save 1 kg of CO₂", value: co2, goal: 1 },
    { id: "co2-10kg", icon: "Globe", accent: "var(--info)", name: "Climate Champion", desc: "Save 10 kg of CO₂", value: co2, goal: 10 },
    { id: "followers-5", icon: "Handshake", accent: "var(--cat-learning)", name: "Community Root", desc: "Reach 5 followers", value: followers, goal: 5 },
    { id: "followers-25", icon: "Sparkles", accent: "var(--rarity-epic)", name: "Local Legend", desc: "Reach 25 followers", value: followers, goal: 25 },
    { id: "learn-3", icon: "GraduationCap", accent: "var(--cat-community)", name: "Curious Mind", desc: "Finish 3 lessons", value: lessons, goal: 3 },
    { id: "learn-10", icon: "GraduationCap", accent: "var(--rarity-mythic)", name: "Deep Diver", desc: "Finish 10 lessons", value: lessons, goal: 10 },
  ];

  return defs.map((d) => ({
    ...d,
    progress: Math.min(1, d.value / d.goal),
    unlocked: d.value >= d.goal,
  }));
}

/**
 * Pinned showcase for the profile header strip: unlocked badges first — the
 * most over-achieved first (value may exceed goal, so the raw ratio, not the
 * clamped progress, ranks them) — then locked ones closest to completing.
 */
export function pinnedAchievements(s: AchievementStats, cap = 3): Achievement[] {
  const all = computeAchievements(s);
  const unlocked = all.filter((a) => a.unlocked).sort((a, b) => b.value / b.goal - a.value / a.goal);
  const locked = all.filter((a) => !a.unlocked).sort((a, b) => b.progress - a.progress);
  return [...unlocked, ...locked].slice(0, cap);
}
