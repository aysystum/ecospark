/**
 * View models consumed by the authenticated app. Both the live Supabase data
 * layer and demo mode produce exactly these shapes, so UI never branches on
 * where data came from.
 */
import type { TierId } from "@/lib/economy/tiers";

export type TaskCategory = "energy" | "water" | "waste" | "transport" | "food" | "nature" | "community" | "learning";
export type ProofType = "none" | "photo" | "checkbox" | "quiz" | "geo" | "timer" | "receipt";
export type TaskState = "active" | "submitted" | "verified" | "rejected" | "expired" | "skipped";
export type CompanionId = "fern" | "rill" | "volt" | "lumen";

export interface Viewer {
  mode: "live" | "demo";
  id: string;
  email: string | null;
  username: string;
  displayName: string;
  avatarUrl: string | null;
  tier: TierId;
  prestige: number;
  lifetimePoints: number;
  balance: number;
  locked: number;
  streakCurrent: number;
  streakBest: number;
  streakFreezes: number;
  /** Local date (YYYY-MM-DD) of the last activity that counted — null never. */
  lastActiveDate: string | null;
  timezone: string;
  companion: CompanionId | null;
  onboarded: boolean;
  referralCode: string;
  location: { lat: number; lon: number } | null;
  /**
   * The equipped avatar frame's palette, resolved server-side. Every avatar in
   * the app paints this ring, so an equipped frame is visible on the top bar,
   * the feed and the boards — not only on the owner's profile page.
   */
  frame?: { colors: string[]; style?: string; rarity?: string; name?: string } | null;
}

export interface TodayTask {
  id: string;
  title: string;
  description: string;
  category: TaskCategory;
  difficulty: number;
  spark: number;
  co2Grams: number;
  proof: ProofType;
  isDailyBonus: boolean;
  state: TaskState;
  /**
   * ISO deadline for the daily bonus. `null` on an ordinary task, which has no
   * deadline — it stays open until the day rolls over and the line refills.
   */
  expiresAt: string | null;
  /** Why the last proof was bounced — the reviewer's or the model's reason. */
  reviewNote?: string | null;
  /** Why an approval passed, when staff attached one (§1.2). */
  approveNote?: string | null;
  /** Topic hero image for the card — a public media-bucket path. */
  imageUrl?: string | null;
  /** Quiz questions for quiz proofs (answers stay server-side). */
  quiz?: { q: string; options: string[] }[];
}

/** The viewer's own proposed tasks, pending staff review (§1.6). */
export interface ProposedTask {
  id: string;
  title: string;
  description: string;
  category: TaskCategory;
  difficulty: number;
  spark: number;
  imageUrl: string | null;
  proof: ProofType;
  state: "pending_review" | "rejected";
  note: string | null;
  createdAt: string;
}

export interface LeaderboardNeighbour {
  rank: number;
  username: string;
  displayName: string;
  score: number;
  isViewer: boolean;
}

export interface CourseCoverSpec {
  motif: "orbits" | "waves" | "ripples" | "loops" | "seeds" | "leaves" | "grid" | "bars";
  hue: number;
}

export interface CourseProgress {
  slug: string;
  title: string;
  cover: CourseCoverSpec;
  lessonsDone: number;
  lessonsTotal: number;
  reward: number;
}

export interface WorldEvent {
  slug: string;
  name: string;
  description: string;
  progress: number;
  target: number;
  endsAt: string;
  unit: string;
}

export interface NotificationItem {
  id: string;
  kind: "task" | "streak" | "leaderboard" | "social" | "system" | "arena";
  title: string;
  body: string;
  createdAt: string;
  read: boolean;
}

export interface DashboardData {
  viewer: Viewer;
  brief: string;
  tasks: TodayTask[];
  leaderboard: { seasonEndsAt: string; neighbours: LeaderboardNeighbour[] };
  courses: CourseProgress[];
  event: WorldEvent | null;
  notifications: NotificationItem[];
  earnedToday: number;
  /** Last 30 days of net Spark, oldest first, for the sparkline. */
  sparkline: number[];
}
