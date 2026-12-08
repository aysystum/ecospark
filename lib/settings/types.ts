/**
 * View models for Settings, Notifications and the public profile. The live
 * Supabase layer (lib/data/account.ts) and demo mode both produce exactly
 * these shapes, so components never branch on where data came from.
 */
import type { CompanionId, TaskCategory } from "@/lib/data/types";
import type { Rarity } from "@/lib/economy/constants";
import type { TierId } from "@/lib/economy/tiers";
import type { NotificationEntry } from "./notifications";
import type { ProfileValues, UserSettings, Visibility } from "./schema";

export type DataMode = "live" | "demo";

/* ── Settings ───────────────────────────────────────────────────────────── */

export interface TimeZoneOption {
  id: string;
  /** "Kolkata" */
  city: string;
  /** "Asia" */
  region: string;
  /** "GMT+5:30" at render time */
  offset: string;
  offsetMinutes: number;
}

export interface CountryOption {
  code: string;
  name: string;
}

export interface AccountSettingsData {
  mode: DataMode;
  /** Server clock at render, so relative dates hydrate identically. */
  now: number;
  profile: ProfileValues;
  account: {
    id: string;
    username: string;
    email: string | null;
    createdAt: string | null;
    usernameChangedAt: string | null;
    usernameCost: number;
    balance: number;
    locked: number;
    tier: TierId;
    avatarUrl: string | null;
    bannerUrl: string | null;
  };
  settings: UserSettings;
  arena: { selfExcludedUntil: string | null; ageConfirmedAt: string | null };
  deletion: { deletedAt: string | null };
  timeZones: TimeZoneOption[];
  countries: CountryOption[];
}

/* ── Notifications ──────────────────────────────────────────────────────── */

export interface NotificationsPageData {
  mode: DataMode;
  viewerId: string;
  timeZone: string;
  now: number;
  items: NotificationEntry[];
  /** True when older notices exist beyond the page. */
  truncated: boolean;
  /** The viewer's companion, for the empty state. */
  companion: CompanionId | null;
}

/* ── Public profile ─────────────────────────────────────────────────────── */

export type FrameStyle = "ring" | "wave" | "petals" | "aurora" | "vines" | "nova";
export type BannerScene = "kelp" | "canopy" | "glacier";

export interface CosmeticFrame {
  name: string;
  rarity: Rarity;
  style: FrameStyle;
  colors: string[];
  /** Revolutions-ish per second; 0.25–0.8 in the catalogue. */
  speed: number;
}

export interface CosmeticBanner {
  name: string;
  rarity: Rarity;
  scene: BannerScene;
}

export interface CosmeticNameplate {
  name: string;
  rarity: Rarity;
  effect: "ember" | "prism";
  colors: string[];
}

export interface CosmeticTitle {
  name: string;
  rarity: Rarity;
  text: string;
}

export interface Cosmetics {
  frame: CosmeticFrame | null;
  banner: CosmeticBanner | null;
  nameplate: CosmeticNameplate | null;
  title: CosmeticTitle | null;
}

export interface ProfileAchievement {
  slug: string;
  name: string;
  description: string;
  category: "action" | "consistency" | "learning" | "social" | "arena" | "collection" | "hidden";
  icon: string;
  tier: number;
  unlockedAt: string | null;
}

export interface ProfileAction {
  id: string;
  title: string;
  category: TaskCategory;
  co2Grams: number;
  verifiedAt: string;
}

/** What anyone may see, even on a private profile. */
export interface ProfileIdentity {
  username: string;
  displayName: string;
  avatarUrl: string | null;
  /** Uploaded cover image; null falls back to the generated scene. */
  bannerUrl: string | null;
  tier: TierId;
  prestige: number;
  companion: CompanionId | null;
  cosmetics: Cosmetics;
}

export interface ImpactDay {
  date: string;
  tasks: number;
  bets: number;
  lessons: number;
  posts: number;
  trades: number;
  /** Weighted activity for this day, precomputed for the heatmap. */
  score: number;
}

export interface ProfileImpact {
  days: ImpactDay[];
  total: number;
  activeDays: number;
  bestDay: number;
  currentStreak: number;
  bestStreak: number;
}

export interface PublicProfile extends ProfileIdentity {
  bio: string;
  lifetimePoints: number;
  streakCurrent: number;
  streakBest: number;
  joinedAt: string;
  /** Present only when the owner shares their location. */
  country: CountryOption | null;
  guild: { slug: string; name: string } | null;
  stats: {
    tasksVerified: number;
    co2Grams: number;
    coursesCompleted: number;
    followers: number;
    following: number;
    bestWeeklyRank: number | null;
  };
  recent: ProfileAction[];
  achievements: ProfileAchievement[];
  visibility: Visibility;
  /** Six months of daily activity; null when the viewer may not see it. */
  impact: ProfileImpact | null;
}

export interface ProfileViewer {
  mode: DataMode;
  isSelf: boolean;
  isFollowing: boolean;
  timeZone: string;
  now: number;
}

export type PublicProfileResult =
  | { kind: "not_found" }
  | { kind: "restricted"; reason: "private" | "followers"; identity: ProfileIdentity; viewer: ProfileViewer }
  | { kind: "full"; profile: PublicProfile; viewer: ProfileViewer };
