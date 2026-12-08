/**
 * Demo-mode fixtures for Settings, Notifications and profiles. Consistent
 * with lib/demo/fixtures.ts (same viewer, same leaderboard neighbours, the
 * same three dashboard notifications) and with supabase/seed.sql (cosmetics
 * and achievements use the catalogue's names and data).
 */
import { DEMO_VIEWER, demoDashboard } from "@/lib/demo/fixtures";
import { demoCompleted } from "@/lib/demo/tasks";
import { tierForPoints } from "@/lib/economy/tiers";
import { DEFAULT_SETTINGS, deepMerge } from "./defaults";
import { coarsenLocation } from "./location";
import type { NotificationEntry } from "./notifications";
import { notificationHref } from "./notifications";
import type { ProfileValues, UserSettings } from "./schema";
import type { Cosmetics, ProfileAchievement, ProfileAction, PublicProfile } from "./types";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

export const DEMO_PROFILE: ProfileValues = {
  displayName: DEMO_VIEWER.displayName,
  bio: "Bengaluru cyclist and balcony gardener. Trying to cut a tonne of CO₂e this year, one bike trip at a time.",
  country: "IN",
  timezone: DEMO_VIEWER.timezone,
  home: coarsenLocation(DEMO_VIEWER.location),
  interests: ["water", "transport", "food", "nature"],
  dailyGoal: 3,
  companion: DEMO_VIEWER.companion ?? "rill",
};

export const DEMO_SETTINGS: UserSettings = deepMerge(DEFAULT_SETTINGS, {
  privacy: { locationLight: true },
  notifications: { leaderboard: { email: true } },
});

export const DEMO_ACCOUNT_CREATED_AT = "2026-08-14T09:12:00.000Z";
export const DEMO_AGE_CONFIRMED_AT = "2026-08-14T09:12:00.000Z";

/* ── Notifications ──────────────────────────────────────────────────────── */

type Seed = [id: string, kind: NotificationEntry["kind"], title: string, body: string, hoursAgo: number, data?: Record<string, unknown>];

/**
 * The dashboard's three notices first (same ids, same read state, so the top
 * bar's unread badge agrees), then two weeks of read history across every kind.
 */
export function demoNotifications(now: number): NotificationEntry[] {
  const head: NotificationEntry[] = demoDashboard().notifications.map((n) => ({
    ...n,
    href: notificationHref(n.kind, n.kind === "social" ? { username: "mossy" } : {}),
  }));
  const older: Seed[] = [
    ["n4", "arena", "Market settled: Delhi's AQI stays under 200", "Your 150 Spark stake on Yes returned 268 Spark.", 38],
    ["n5", "event", "World Soil Day has started", "Every nature task this week counts toward 50,000 roots. You've added 3 so far.", 52],
    ["n6", "task", "Proof needs another look", "The photo for “Collect shower warm-up water” was too dark to verify. You can resubmit once for free.", 58],
    ["n7", "streak", "Your streak is at risk", "4 hours left to verify one task and keep your 20-day streak.", 75],
    ["n8", "reward", "Weekly prize paid", "You finished 9th last week, worth 300 Spark.", 98],
    ["n9", "social", "greenling followed you", "Asha is on a 112-day streak.", 122, { username: "greenling" }],
    ["n10", "system", "New sign-in on Chrome for Windows", "If this wasn't you, reset your password from Settings.", 146, { href: "/settings#account" }],
    ["n11", "leaderboard", "The weekly board closed", "You finished 9th of 4,212. A new week has started.", 194],
    ["n12", "task", "Bike swap verified", "Swapping a car trip earned 90 Spark. The AI was 97% confident.", 218],
    ["n13", "social", "mossy joined your Grove", "Mei is now part of Balcony Botanists.", 290, { username: "mossy" }],
    ["n14", "arena", "Arena check-in", "You've played for an hour. Today's net result is 40 Spark down.", 362],
    ["n15", "system", "Welcome to EcoSpark", "Your first six tasks are waiting. Verify one to start a streak.", 500, { href: "/tasks" }],
  ];
  return [
    ...head,
    ...older.map(([id, kind, title, body, hoursAgo, data]) => ({
      id,
      kind,
      title,
      body,
      createdAt: new Date(now - hoursAgo * HOUR).toISOString(),
      read: true,
      href: notificationHref(kind, data ?? {}),
    })),
  ];
}

/* ── Profiles ───────────────────────────────────────────────────────────── */

const FRAMES = {
  tidewire: { name: "Tidewire", rarity: "uncommon", style: "wave", colors: ["#1fa9c9", "#8af0ff"], speed: 0.8 },
  solarBloom: { name: "Solar Bloom", rarity: "rare", style: "petals", colors: ["#ffb547", "#ff7a45"], speed: 0.5 },
  heartwood: { name: "Heartwood Crown", rarity: "legendary", style: "vines", colors: ["#ffcb5c", "#7a4a1f"], speed: 0.25 },
  mossRing: { name: "Moss Ring", rarity: "common", style: "ring", colors: ["#3f7d5c", "#7fe0a8"], speed: 0.35 },
} satisfies Record<string, NonNullable<Cosmetics["frame"]>>;

const NONE: Cosmetics = { frame: null, banner: null, nameplate: null, title: null };

/** Catalogue mirror of seed.sql achievements (non-hidden, plus Night Owl). */
const ACHIEVEMENTS: Omit<ProfileAchievement, "unlockedAt">[] = [
  { slug: "first-root", name: "First Root", description: "Verify your first task.", category: "action", icon: "seed", tier: 1 },
  { slug: "green-thumb", name: "Green Thumb", description: "Verify 50 tasks.", category: "action", icon: "leaf", tier: 2 },
  { slug: "old-growth-hands", name: "Old-Growth Hands", description: "Verify 500 tasks.", category: "action", icon: "tree", tier: 4 },
  { slug: "week-of-fire", name: "Week of Fire", description: "Reach a 7-day streak.", category: "consistency", icon: "flame", tier: 1 },
  { slug: "moon-cycle", name: "Moon Cycle", description: "Reach a 30-day streak.", category: "consistency", icon: "moon", tier: 2 },
  { slug: "centurion", name: "Centurion", description: "Reach a 100-day streak.", category: "consistency", icon: "shield", tier: 3 },
  { slug: "orbit", name: "Orbit", description: "Reach a 365-day streak.", category: "consistency", icon: "orbit", tier: 5 },
  { slug: "first-lesson", name: "First Lesson", description: "Complete your first course.", category: "learning", icon: "book", tier: 1 },
  { slug: "pathfinder", name: "Pathfinder", description: "Complete a full learning path.", category: "learning", icon: "compass", tier: 3 },
  { slug: "first-friend", name: "First Friend", description: "Follow someone.", category: "social", icon: "heart", tier: 1 },
  { slug: "grove-founder", name: "Grove Founder", description: "Found a Grove.", category: "social", icon: "crest", tier: 3 },
  { slug: "first-roll", name: "First Roll", description: "Place your first Arena bet.", category: "arena", icon: "dice", tier: 1 },
  { slug: "collector", name: "Collector", description: "Own 10 cosmetics.", category: "collection", icon: "gem", tier: 2 },
  { slug: "ton-saved", name: "A Tonne Lighter", description: "Avert one tonne of CO₂e.", category: "action", icon: "globe", tier: 4 },
];

function achievements(now: number, unlocked: Record<string, number>): ProfileAchievement[] {
  return ACHIEVEMENTS.map((a) => ({ ...a, unlockedAt: a.slug in unlocked ? new Date(now - unlocked[a.slug] * DAY).toISOString() : null }));
}

function actions(now: number, rows: [string, ProfileAction["category"], number, number][]): ProfileAction[] {
  return rows.map(([title, category, co2Grams, daysAgo], i) => ({ id: `a${i}`, title, category, co2Grams, verifiedAt: new Date(now - daysAgo * DAY).toISOString() }));
}

export interface DemoProfileFixture {
  profile: (now: number) => PublicProfile;
  /** Whether the demo viewer follows this person at the start of a visit. */
  followedByViewer: boolean;
}

/** The demo viewer's own profile, before any edits made in Settings. */
export function demoSelfProfile(now: number): PublicProfile {
  return {
    username: DEMO_VIEWER.username,
    displayName: DEMO_VIEWER.displayName,
    avatarUrl: null,
    bannerUrl: null,
    tier: DEMO_VIEWER.tier,
    prestige: 0,
    companion: DEMO_VIEWER.companion,
    cosmetics: {
      frame: FRAMES.tidewire,
      banner: { name: "Kelp Forest", rarity: "uncommon", scene: "kelp" },
      nameplate: null,
      title: { name: "Tide Turner", rarity: "uncommon", text: "Tide Turner" },
    },
    bio: DEMO_PROFILE.bio,
    lifetimePoints: DEMO_VIEWER.lifetimePoints,
    streakCurrent: DEMO_VIEWER.streakCurrent,
    streakBest: DEMO_VIEWER.streakBest,
    joinedAt: DEMO_ACCOUNT_CREATED_AT,
    country: null, // resolved from settings at read time
    guild: { slug: "balcony-botanists", name: "Balcony Botanists" },
    stats: { tasksVerified: 187, co2Grams: 214_600, coursesCompleted: 2, followers: 48, following: 31, bestWeeklyRank: 9 },
    recent: demoCompleted()
      .slice(0, 6)
      .map((t) => ({ id: t.id, title: t.title, category: t.category, co2Grams: t.co2Grams, verifiedAt: t.verifiedAt })),
    achievements: achievements(now, { "first-root": 108, "green-thumb": 41, "week-of-fire": 96, "moon-cycle": 52, "first-lesson": 77, "first-friend": 101, "first-roll": 23 }),
    visibility: "public",
    impact: null,
  };
}

const OTHERS: Record<string, DemoProfileFixture> = {
  mossy: {
    followedByViewer: true,
    profile: (now) => ({
      username: "mossy",
      displayName: "Mei",
      avatarUrl: null,
      bannerUrl: null,
      tier: tierForPoints(21_400),
      prestige: 0,
      companion: "fern",
      cosmetics: { ...NONE, frame: FRAMES.solarBloom, banner: { name: "Night Canopy", rarity: "rare", scene: "canopy" } },
      bio: "Composting evangelist in Osaka. If it grew, it can grow again.",
      lifetimePoints: 21_400,
      streakCurrent: 64,
      streakBest: 64,
      joinedAt: "2026-06-02T03:20:00.000Z",
      country: { code: "JP", name: "Japan" },
      guild: { slug: "balcony-botanists", name: "Balcony Botanists" },
      stats: { tasksVerified: 402, co2Grams: 488_300, coursesCompleted: 5, followers: 211, following: 96, bestWeeklyRank: 3 },
      recent: actions(now, [
        ["Start or feed a compost bin", "waste", 500, 0.3],
        ["Plan a meat-free day", "food", 3_600, 1.2],
        ["Plant something", "nature", 800, 1.9],
        ["Take public transport instead of a ride", "transport", 1_700, 2.4],
        ["Repair something instead of replacing it", "waste", 3_000, 3.6],
      ]),
      achievements: achievements(now, { "first-root": 180, "green-thumb": 120, "week-of-fire": 170, "moon-cycle": 34, "first-lesson": 150, pathfinder: 40, "first-friend": 175, collector: 12 }),
      visibility: "public",
      impact: null,
    }),
  },
  greenling: {
    followedByViewer: true,
    profile: (now) => ({
      username: "greenling",
      displayName: "Asha",
      avatarUrl: null,
      bannerUrl: null,
      tier: tierForPoints(63_250),
      prestige: 0,
      companion: "lumen",
      cosmetics: {
        frame: FRAMES.heartwood,
        banner: { name: "Glacier Dawn", rarity: "epic", scene: "glacier" },
        nameplate: { name: "Prism Shimmer", rarity: "epic", effect: "prism", colors: [] },
        title: { name: "Carbon Cutter", rarity: "rare", text: "Carbon Cutter" },
      },
      bio: "Nairobi. Solar installer by day, Grove captain by night. Ask me about heat pumps.",
      lifetimePoints: 63_250,
      streakCurrent: 112,
      streakBest: 140,
      joinedAt: "2026-03-21T07:45:00.000Z",
      country: { code: "KE", name: "Kenya" },
      guild: { slug: "solar-commons", name: "Solar Commons" },
      stats: { tasksVerified: 1_034, co2Grams: 1_284_000, coursesCompleted: 8, followers: 1_890, following: 140, bestWeeklyRank: 1 },
      recent: actions(now, [
        ["Switch one bulb to LED", "energy", 2_400, 0.2],
        ["Join a local clean-up", "community", 1_500, 0.9],
        ["Teach someone one climate fact", "community", 0, 1.4],
        ["Line-dry a full load of laundry", "energy", 1_800, 2.1],
        ["Walk a 20-minute errand", "transport", 1_300, 2.8],
        ["Fix a running toilet", "water", 1_200, 4.5],
      ]),
      achievements: achievements(now, {
        "first-root": 250, "green-thumb": 210, "old-growth-hands": 30, "week-of-fire": 240, "moon-cycle": 200, centurion: 128,
        "first-lesson": 230, pathfinder: 90, "first-friend": 248, "grove-founder": 160, "first-roll": 180, collector: 75, "ton-saved": 18,
      }),
      visibility: "public",
      impact: null,
    }),
  },
  solarpunk: {
    followedByViewer: false,
    profile: (now) => ({
      username: "solarpunk",
      displayName: "Theo",
      avatarUrl: null,
      bannerUrl: null,
      tier: tierForPoints(9_870),
      prestige: 0,
      companion: "volt",
      cosmetics: { ...NONE, frame: FRAMES.mossRing },
      bio: "Rotterdam. Building a balcony solar rig from salvaged panels. Followers see the progress.",
      lifetimePoints: 9_870,
      streakCurrent: 31,
      streakBest: 31,
      joinedAt: "2026-07-09T18:02:00.000Z",
      country: null,
      guild: null,
      stats: { tasksVerified: 233, co2Grams: 301_900, coursesCompleted: 3, followers: 77, following: 54, bestWeeklyRank: 6 },
      recent: actions(now, [
        ["Lower your thermostat by 1°C for a day", "energy", 600, 0.4],
        ["Swap one car trip for a bike or walk", "transport", 2_100, 1.1],
        ["Quiz: what's in your electricity mix?", "learning", 0, 2.2],
      ]),
      achievements: achievements(now, { "first-root": 140, "green-thumb": 60, "week-of-fire": 130, "moon-cycle": 2, "first-lesson": 120, "first-friend": 139 }),
      visibility: "followers",
      impact: null,
    }),
  },
  riverkeeper: {
    followedByViewer: false,
    profile: (now) => ({
      username: "riverkeeper",
      displayName: "Jonah",
      avatarUrl: null,
      bannerUrl: null,
      tier: tierForPoints(7_410),
      prestige: 0,
      companion: "rill",
      cosmetics: NONE,
      bio: "",
      lifetimePoints: 7_410,
      streakCurrent: 12,
      streakBest: 33,
      joinedAt: "2026-05-30T11:40:00.000Z",
      country: null,
      guild: null,
      stats: { tasksVerified: 160, co2Grams: 150_200, coursesCompleted: 1, followers: 19, following: 22, bestWeeklyRank: 11 },
      recent: actions(now, [["Run the dishwasher only when full", "water", 300, 0.5]]),
      achievements: achievements(now, { "first-root": 150, "green-thumb": 20, "week-of-fire": 140, "moon-cycle": 60 }),
      visibility: "private",
      impact: null,
    }),
  },
};

export function demoOtherProfile(username: string): DemoProfileFixture | null {
  return Object.prototype.hasOwnProperty.call(OTHERS, username) ? OTHERS[username] : null;
}

export const DEMO_INITIAL_FOLLOWING: readonly string[] = Object.entries(OTHERS)
  .filter(([, f]) => f.followedByViewer)
  .map(([u]) => u);

/** Every fixture identity a demo surface can reference (profiles, follows, DMs). */
export const DEMO_KNOWN_USERNAMES: readonly string[] = Object.keys(OTHERS);
