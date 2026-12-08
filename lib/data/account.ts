import "server-only";

import { cache } from "react";
import { connection } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { USERNAME_PATTERN } from "@/lib/auth/schemas";
import { DEMO_TASKS, DEMO_VIEWER } from "@/lib/demo/fixtures";
import { demoCompleted } from "@/lib/demo/tasks";
import { SINKS } from "@/lib/economy/constants";
import type { Rarity } from "@/lib/economy/constants";
import type { TierId } from "@/lib/economy/tiers";
import { isDemoMode } from "@/lib/env";
import { COUNTRY_CODES, isCountryCode } from "@/lib/settings/countries";
import { DEMO_ACCOUNT_CREATED_AT, DEMO_AGE_CONFIRMED_AT, DEMO_INITIAL_FOLLOWING, demoOtherProfile, demoSelfProfile } from "@/lib/settings/demo-data";
import { readDemoSession } from "@/lib/demo/session";
import { readDemoAccount, type DemoAccount } from "@/lib/settings/demo-store";
import { demoImpact, summariseImpact, withScore } from "@/lib/profile/impact";
import { normalizeSettings } from "@/lib/settings/defaults";
import { coarsenLocation } from "@/lib/settings/location";
import { notificationFromRow, type NotificationEntry, type NotificationRow } from "@/lib/settings/notifications";
import { COMPANION_CHOICES, DAILY_GOALS, TASK_CATEGORIES, type CompanionChoice, type DailyGoal, type ProfileValues, type TaskCategoryId } from "@/lib/settings/schema";
import { isValidTimeZone, offsetLabel, offsetMinutes } from "@/lib/settings/time";
import type {
  AccountSettingsData,
  BannerScene,
  CosmeticFrame,
  CosmeticNameplate,
  Cosmetics,
  CountryOption,
  FrameStyle,
  NotificationsPageData,
  ProfileAchievement,
  ProfileIdentity,
  ProfileImpact,
  ProfileViewer,
  PublicProfile,
  PublicProfileResult,
  TimeZoneOption,
} from "@/lib/settings/types";
import { getServerSupabase } from "@/lib/supabase/server";
import type { CompanionId, TaskCategory } from "./types";
import { getViewer } from "./viewer";

/**
 * Data access for Settings, Notifications, public profiles and the data
 * export. Live reads run under RLS with the user's own JWT; private profile
 * columns come only from get_my_profile(), and other people's profiles only
 * from get_public_profile(), which applies their privacy settings in SQL.
 * Demo mode reads the visitor's in-memory demo account.
 */

/* ── Shared lookups ─────────────────────────────────────────────────────── */

const RARITIES: readonly Rarity[] = ["common", "uncommon", "rare", "epic", "legendary", "mythic"];

let countryCache: CountryOption[] | null = null;
function countryOptions(): CountryOption[] {
  if (countryCache) return countryCache;
  const names = new Intl.DisplayNames(["en"], { type: "region" });
  countryCache = COUNTRY_CODES.map((code) => ({ code, name: names.of(code) ?? code })).sort((a, b) => a.name.localeCompare(b.name, "en"));
  return countryCache;
}

function countryName(code: string): string {
  return countryOptions().find((c) => c.code === code)?.name ?? code;
}

let zoneCache: { hour: number; list: TimeZoneOption[] } | null = null;
/** Every IANA zone this server knows, with offsets as of this hour. Labels are built here so hydration can't disagree. */
function timeZoneOptions(now: number, ensure: string): TimeZoneOption[] {
  const hour = Math.floor(now / 3_600_000);
  if (!zoneCache || zoneCache.hour !== hour) {
    const ids = typeof Intl.supportedValuesOf === "function" ? Intl.supportedValuesOf("timeZone") : [];
    const list = [...new Set([...ids, "UTC"])].filter(isValidTimeZone).map((id) => zoneOption(id, now));
    list.sort((a, b) => a.region.localeCompare(b.region) || a.city.localeCompare(b.city));
    zoneCache = { hour, list };
  }
  // A stored zone the runtime no longer lists (renamed or aliased) must stay selectable.
  return zoneCache.list.some((z) => z.id === ensure) || !isValidTimeZone(ensure) ? zoneCache.list : [zoneOption(ensure, now), ...zoneCache.list];
}

function zoneOption(id: string, now: number): TimeZoneOption {
  const parts = id.split("/");
  const region = parts.length > 1 ? parts[0] : "Other";
  const city = (parts.length > 1 ? parts.slice(1).reverse().join(", ") : id).replaceAll("_", " ");
  return { id, city, region, offset: offsetLabel(id, now), offsetMinutes: offsetMinutes(id, now) };
}

const isCompanion = (v: unknown): v is CompanionChoice => typeof v === "string" && (COMPANION_CHOICES as readonly string[]).includes(v);
const isGoal = (v: unknown): v is DailyGoal => typeof v === "number" && (DAILY_GOALS as readonly number[]).includes(v);
const isCategory = (v: unknown): v is TaskCategoryId => typeof v === "string" && (TASK_CATEGORIES as readonly string[]).includes(v);

/* ── Live rows ──────────────────────────────────────────────────────────── */

interface ProfileRow {
  id: string;
  username: string;
  display_name: string | null;
  avatar_url: string | null;
  banner_url: string | null;
  bio: string | null;
  country: string | null;
  timezone: string;
  home_lat: number | string | null;
  home_lon: number | string | null;
  tier: number;
  lifetime_points: number | string;
  interests: string[] | null;
  daily_goal: number;
  equipped: Record<string, unknown> | null;
  settings: unknown;
  age_confirmed_at: string | null;
  username_changed_at: string | null;
  self_excluded_until: string | null;
  deleted_at: string | null;
  created_at: string;
}

/** The caller's full row (private columns included), once per request. */
const getMyProfileRow = cache(async (): Promise<ProfileRow | null> => {
  const supabase = await getServerSupabase();
  if (!supabase) return null;
  const { data } = await supabase.rpc("get_my_profile");
  return (data as ProfileRow | null) ?? null;
});

async function usernameCost(supabase: SupabaseClient): Promise<number> {
  const { data } = await supabase.from("app_config").select("value").eq("key", "username_change_cost").maybeSingle();
  const n = Number(data?.value);
  return Number.isFinite(n) && n > 0 ? n : SINKS.usernameChange;
}

function profileValuesFromRow(row: ProfileRow): ProfileValues {
  const lat = row.home_lat === null ? null : Number(row.home_lat);
  const lon = row.home_lon === null ? null : Number(row.home_lon);
  const companion = row.equipped?.companion;
  const interests = (row.interests ?? []).filter(isCategory);
  return {
    displayName: row.display_name ?? "",
    bio: row.bio ?? "",
    country: (row.country ?? "").trim().toUpperCase(),
    timezone: isValidTimeZone(row.timezone) ? row.timezone : "UTC",
    home: lat === null || lon === null ? null : coarsenLocation({ lat, lon }),
    interests: interests.length ? interests : ["energy"],
    dailyGoal: isGoal(row.daily_goal) ? row.daily_goal : 3,
    companion: isCompanion(companion) ? companion : "fern",
  };
}

/* ── Settings page ──────────────────────────────────────────────────────── */

export async function getAccountSettings(): Promise<AccountSettingsData> {
  if (isDemoMode) {
    await connection();
    const acct = await readDemoAccount();
    const now = Date.now();
    return {
      mode: "demo",
      now,
      profile: acct.profile,
      account: {
        username: acct.username,
        id: DEMO_VIEWER.id,
        email: DEMO_VIEWER.email,
        createdAt: DEMO_ACCOUNT_CREATED_AT,
        usernameChangedAt: acct.usernameChangedAt,
        usernameCost: SINKS.usernameChange,
        balance: acct.balance,
        locked: DEMO_VIEWER.locked,
        tier: DEMO_VIEWER.tier,
        avatarUrl: null,
        bannerUrl: null,
      },
      settings: acct.settings,
      arena: { selfExcludedUntil: acct.selfExcludedUntil, ageConfirmedAt: DEMO_AGE_CONFIRMED_AT },
      deletion: { deletedAt: acct.deletedAt },
      timeZones: timeZoneOptions(now, acct.profile.timezone),
      countries: countryOptions(),
    };
  }

  const viewer = await getViewer(); // redirects to /login without a session
  const supabase = (await getServerSupabase())!;
  const [row, cost] = await Promise.all([getMyProfileRow(), usernameCost(supabase)]);
  if (!row) throw new Error("Profile not found for the signed-in user.");
  const now = Date.now();
  const profile = profileValuesFromRow(row);
  return {
    mode: "live",
    now,
    profile,
    account: {
      id: viewer.id,
      username: row.username,
      email: viewer.email,
      createdAt: row.created_at,
      usernameChangedAt: row.username_changed_at,
      usernameCost: cost,
      balance: viewer.balance,
      locked: viewer.locked,
      tier: viewer.tier,
      avatarUrl: row.avatar_url,
      bannerUrl: row.banner_url,
    },
    settings: normalizeSettings(row.settings),
    arena: { selfExcludedUntil: row.self_excluded_until, ageConfirmedAt: row.age_confirmed_at },
    deletion: { deletedAt: row.deleted_at },
    timeZones: timeZoneOptions(now, profile.timezone),
    countries: countryOptions(),
  };
}

/* ── Notifications ──────────────────────────────────────────────────────── */

const NOTIFICATION_PAGE = 200;

export async function getNotificationsPage(): Promise<NotificationsPageData> {
  if (isDemoMode) {
    await connection();
    const acct = await readDemoAccount();
    return {
      mode: "demo",
      viewerId: DEMO_VIEWER.id,
      timeZone: acct.profile.timezone,
      now: Date.now(),
      items: acct.notifications,
      truncated: false,
      companion: acct.profile.companion,
    };
  }

  const viewer = await getViewer();
  const supabase = (await getServerSupabase())!;
  const { data } = await supabase
    .from("notifications")
    .select("id, kind, title, body, data, read_at, created_at")
    .eq("user_id", viewer.id)
    .order("created_at", { ascending: false })
    .limit(NOTIFICATION_PAGE + 1);
  const rows = data ?? [];
  return {
    mode: "live",
    viewerId: viewer.id,
    timeZone: viewer.timezone,
    now: Date.now(),
    items: rows.slice(0, NOTIFICATION_PAGE).map(toNotificationEntry),
    truncated: rows.length > NOTIFICATION_PAGE,
    companion: viewer.companion,
  };
}

/** Request-memoised, so generateMetadata and the page share one read. */
export const loadNotificationsPage = cache(getNotificationsPage);

export function toNotificationEntry(n: NotificationRow): NotificationEntry {
  return notificationFromRow(n);
}

/* ── Public profile ─────────────────────────────────────────────────────── */

/** Accepts "/u/riya_grows" and "/u/@riya_grows"; anything malformed is simply not found. */
export function normaliseUsernameParam(raw: string): string | null {
  let v = raw;
  try {
    v = decodeURIComponent(raw);
  } catch {
    // keep the raw value
  }
  v = v.trim().replace(/^@/, "").toLowerCase();
  return USERNAME_PATTERN.test(v) ? v : null;
}

export async function getPublicProfile(rawUsername: string): Promise<PublicProfileResult> {
  const username = normaliseUsernameParam(rawUsername);
  if (isDemoMode) {
    await connection();
    if (!username) return { kind: "not_found" };
    return demoPublicProfile(username, await readDemoAccount(), Date.now());
  }
  if (!username) return { kind: "not_found" };

  const viewer = await getViewer();
  const supabase = (await getServerSupabase())!;
  const [profileRes, impactRes] = await Promise.all([
    supabase.rpc("get_public_profile", { p_username: username }),
    supabase.rpc("profile_impact", { p_username: username, p_days: 182 }),
  ]);
  if (profileRes.error || !profileRes.data) return { kind: "not_found" };
  const result = mapLiveProfile(profileRes.data as LiveProfile, { mode: "live", timeZone: viewer.timezone, now: Date.now() });
  if (result.kind === "full") result.profile.impact = impactOf(impactRes.data);
  return result;
}

interface LiveImpactDay {
  date: string;
  tasks?: number;
  bets?: number;
  lessons?: number;
  posts?: number;
  trades?: number;
}

/** get_public_profile's activity calendar, coerced into the render shape. */
function impactOf(raw: unknown): ProfileImpact | null {
  const payload = raw as { restricted?: boolean; days?: LiveImpactDay[] } | null;
  if (!payload || payload.restricted || !Array.isArray(payload.days)) return null;
  const days = payload.days
    .filter((d) => typeof d?.date === "string")
    .map((d) =>
      withScore({
        date: d.date.slice(0, 10),
        tasks: Number(d.tasks) || 0,
        bets: Number(d.bets) || 0,
        lessons: Number(d.lessons) || 0,
        posts: Number(d.posts) || 0,
        trades: Number(d.trades) || 0,
      }),
    );
  return days.length ? summariseImpact(days) : null;
}

interface LiveCosmetic {
  name: string;
  rarity: string;
  data: Record<string, unknown> | null;
}

interface LiveIdentity {
  username: string;
  display_name: string;
  avatar_url: string | null;
  banner_url: string | null;
  tier: number;
  prestige: number;
  companion: string | null;
  cosmetics: Partial<Record<"frame" | "banner" | "nameplate" | "title", LiveCosmetic>>;
}

type LiveProfile =
  | { restricted: true; reason: "private" | "followers"; identity: LiveIdentity; viewer: { is_self: boolean; is_following: boolean } }
  | {
      restricted: false;
      identity: LiveIdentity;
      viewer: { is_self: boolean; is_following: boolean };
      visibility: PublicProfile["visibility"];
      bio: string;
      lifetime_points: number;
      streak_current: number;
      streak_best: number;
      joined_at: string;
      country: string | null;
      guild: { slug: string; name: string } | null;
      stats: { tasks_verified: number; co2_grams: number; courses_completed: number; followers: number; following: number; best_weekly_rank: number | null };
      recent: { id: string; title: string; category: TaskCategory; co2_grams: number; verified_at: string }[];
      achievements: { slug: string; name: string; description: string; category: ProfileAchievement["category"]; icon: string; tier: number; unlocked_at: string | null }[];
    };

const FRAME_STYLES: readonly FrameStyle[] = ["ring", "wave", "petals", "aurora", "vines", "nova"];
const BANNER_SCENES: readonly BannerScene[] = ["kelp", "canopy", "glacier"];
const HEX = /^#[0-9a-f]{6}$/i;

const rarityOf = (v: unknown): Rarity => (RARITIES.includes(v as Rarity) ? (v as Rarity) : "common");
const colorsOf = (v: unknown): string[] => (Array.isArray(v) ? v.filter((c): c is string => typeof c === "string" && HEX.test(c)).slice(0, 4) : []);

/** Catalogue `data` is free-form jsonb; only well-formed shapes are rendered. */
export function parseCosmetics(raw: LiveIdentity["cosmetics"] | null | undefined): Cosmetics {
  const c = raw ?? {};
  const frameData = c.frame?.data ?? {};
  const style = FRAME_STYLES.includes(frameData.style as FrameStyle) ? (frameData.style as FrameStyle) : "ring";
  const frameColors = colorsOf(frameData.colors);
  const frame: CosmeticFrame | null = c.frame
    ? { name: c.frame.name, rarity: rarityOf(c.frame.rarity), style, colors: frameColors.length ? frameColors : ["#46f0a0", "#b8f56a"], speed: Math.min(2, Math.max(0.1, Number(frameData.speed) || 0.4)) }
    : null;
  const scene = c.banner?.data?.scene;
  const banner = c.banner && BANNER_SCENES.includes(scene as BannerScene) ? { name: c.banner.name, rarity: rarityOf(c.banner.rarity), scene: scene as BannerScene } : null;
  const rawEffect = c.nameplate?.data?.effect;
  const effect: CosmeticNameplate["effect"] | null = rawEffect === "ember" ? "ember" : rawEffect === "prism" ? "prism" : null;
  const nameplate: CosmeticNameplate | null =
    c.nameplate && effect ? { name: c.nameplate.name, rarity: rarityOf(c.nameplate.rarity), effect, colors: colorsOf(c.nameplate.data?.colors) } : null;
  const text = c.title?.data?.text;
  const title = c.title && typeof text === "string" && text.trim() ? { name: c.title.name, rarity: rarityOf(c.title.rarity), text: text.trim().slice(0, 40) } : null;
  return { frame, banner, nameplate, title };
}

function identityOf(i: LiveIdentity): ProfileIdentity {
  return {
    username: i.username,
    displayName: i.display_name || i.username,
    avatarUrl: i.avatar_url,
    bannerUrl: i.banner_url ?? null,
    tier: Math.max(0, Math.min(5, Number(i.tier) || 0)) as TierId,
    prestige: Number(i.prestige) || 0,
    companion: isCompanion(i.companion) ? i.companion : null,
    cosmetics: parseCosmetics(i.cosmetics),
  };
}

function mapLiveProfile(p: LiveProfile, base: Omit<ProfileViewer, "isSelf" | "isFollowing">): PublicProfileResult {
  const viewer: ProfileViewer = { ...base, isSelf: p.viewer.is_self, isFollowing: p.viewer.is_following };
  const identity = identityOf(p.identity);
  if (p.restricted) return { kind: "restricted", reason: p.reason, identity, viewer };
  const country = p.country && isCountryCode(p.country.trim()) ? { code: p.country.trim(), name: countryName(p.country.trim()) } : null;
  return {
    kind: "full",
    viewer,
    profile: {
      ...identity,
      bio: p.bio ?? "",
      lifetimePoints: Number(p.lifetime_points) || 0,
      streakCurrent: Number(p.streak_current) || 0,
      streakBest: Number(p.streak_best) || 0,
      joinedAt: p.joined_at,
      country,
      guild: p.guild,
      stats: {
        tasksVerified: Number(p.stats?.tasks_verified) || 0,
        co2Grams: Number(p.stats?.co2_grams) || 0,
        coursesCompleted: Number(p.stats?.courses_completed) || 0,
        followers: Number(p.stats?.followers) || 0,
        following: Number(p.stats?.following) || 0,
        bestWeeklyRank: p.stats?.best_weekly_rank == null ? null : Number(p.stats.best_weekly_rank),
      },
      recent: (p.recent ?? []).map((r) => ({ id: r.id, title: r.title, category: r.category, co2Grams: Number(r.co2_grams) || 0, verifiedAt: r.verified_at })),
      achievements: (p.achievements ?? []).map((a) => ({
        slug: a.slug,
        name: a.name,
        description: a.description,
        category: a.category,
        icon: a.icon,
        tier: Number(a.tier) || 1,
        unlockedAt: a.unlocked_at,
      })),
      visibility: p.visibility,
      impact: null,
    },
  };
}

/** Demo: the viewer's own profile reflects their Settings edits; others are fixtures with real privacy rules. */
function demoPublicProfile(username: string, acct: DemoAccount, now: number): PublicProfileResult {
  const base = { mode: "demo" as const, timeZone: acct.profile.timezone, now };

  if (username === acct.username) {
    const fixture = demoSelfProfile(now);
    const s = acct.settings;
    return {
      kind: "full",
      viewer: { ...base, isSelf: true, isFollowing: false },
      profile: {
        ...fixture,
        username: acct.username,
        displayName: acct.profile.displayName || acct.username,
        bio: acct.profile.bio,
        companion: acct.profile.companion as CompanionId,
        country: s.privacy.locationLight && acct.profile.country ? { code: acct.profile.country, name: countryName(acct.profile.country) } : null,
        stats: { ...fixture.stats, following: fixture.stats.following - DEMO_INITIAL_FOLLOWING.length + acct.following.length },
        visibility: s.privacy.visibility,
        impact: demoImpact(acct.username),
      },
    };
  }

  const other = demoOtherProfile(username);
  if (!other) return { kind: "not_found" };
  const profile = other.profile(now);
  const isFollowing = acct.following.includes(username);
  const viewer: ProfileViewer = { ...base, isSelf: false, isFollowing };
  const followers = profile.stats.followers + (isFollowing === other.followedByViewer ? 0 : isFollowing ? 1 : -1);
  if (profile.visibility === "private" || (profile.visibility === "followers" && !isFollowing)) {
    const { username: u, displayName, avatarUrl, bannerUrl, tier, prestige, companion, cosmetics } = profile;
    return { kind: "restricted", reason: profile.visibility, identity: { username: u, displayName, avatarUrl, bannerUrl, tier, prestige, companion, cosmetics }, viewer };
  }
  return { kind: "full", viewer, profile: { ...profile, stats: { ...profile.stats, followers }, impact: demoImpact(profile.username) } };
}

/* ── Data export (§18) ──────────────────────────────────────────────────── */

/** Own-row tables included in the export, with the column that scopes them to the caller. RLS is the real boundary. */
const EXPORT_TABLES: [table: string, ownerColumn: string][] = [
  ["wallets", "user_id"],
  ["ledger_entries", "user_id"],
  ["user_tasks", "user_id"],
  ["notifications", "user_id"],
  ["daily_logins", "user_id"],
  ["user_course_progress", "user_id"],
  ["user_achievements", "user_id"],
  ["user_inventory", "user_id"],
  ["user_shards", "user_id"],
  ["loot_box_openings", "user_id"],
  ["fairness_seeds", "user_id"],
  ["casino_bets", "user_id"],
  ["perp_positions", "user_id"],
  ["prediction_stakes", "user_id"],
  ["user_season_pass", "user_id"],
  ["guild_members", "user_id"],
  ["follows", "follower_id"],
  ["blocks", "blocker_id"],
  ["posts", "author_id"],
  ["comments", "author_id"],
  ["messages", "sender_id"],
  ["agent_memories", "user_id"],
  ["agent_conversations", "user_id"],
  ["agent_messages", "user_id"],
];

const EXPORT_PAGE = 1000; // PostgREST's default max rows per request
const EXPORT_MAX_ROWS = 50_000;

async function selectAll(supabase: SupabaseClient, table: string, column: string, userId: string): Promise<{ rows: unknown[]; truncated: boolean }> {
  const rows: unknown[] = [];
  for (let from = 0; from < EXPORT_MAX_ROWS; from += EXPORT_PAGE) {
    const { data, error } = await supabase.from(table).select("*").eq(column, userId).range(from, from + EXPORT_PAGE - 1);
    if (error) throw new Error(error.message);
    rows.push(...(data ?? []));
    if (!data || data.length < EXPORT_PAGE) return { rows, truncated: false };
  }
  return { rows, truncated: true };
}

export interface DataExport {
  filename: string;
  body: string;
}

const todayStamp = (now: number) => new Date(now).toISOString().slice(0, 10);

/** Everything the caller can see about themselves, as one JSON document. Null when signed out. */
export async function buildDataExport(): Promise<DataExport | null> {
  const now = Date.now();
  const header = {
    format: "ecospark-data-export",
    version: 1,
    exported_at: new Date(now).toISOString(),
    note: "Everything EcoSpark stores about you that your account can read. Spark is a virtual points currency with no monetary value.",
  };

  if (isDemoMode) {
    await connection();
    const [acct, session] = await Promise.all([readDemoAccount(), readDemoSession()]);
    const doc = {
      ...header,
      demo: true,
      note: "Demo account: this export contains sample data only, shaped like a real export.",
      account: { id: DEMO_VIEWER.id, email: DEMO_VIEWER.email, username: acct.username, created_at: DEMO_ACCOUNT_CREATED_AT },
      profile: {
        ...acct.profile,
        tier: DEMO_VIEWER.tier,
        lifetime_points: DEMO_VIEWER.lifetimePoints,
        streak_current: DEMO_VIEWER.streakCurrent,
        streak_best: DEMO_VIEWER.streakBest,
        self_excluded_until: acct.selfExcludedUntil,
        deleted_at: acct.deletedAt,
      },
      settings: acct.settings,
      wallet: { balance: session.wallet.balance, locked: session.wallet.locked },
      ledger: session.wallet.ledger,
      tables: {
        user_tasks: [...DEMO_TASKS, ...demoCompleted()],
        notifications: acct.notifications,
        follows: acct.following.map((u) => ({ following: u })),
      },
    };
    return { filename: `ecospark-${acct.username}-${todayStamp(now)}.json`, body: JSON.stringify(doc, null, 2) };
  }

  const supabase = await getServerSupabase();
  if (!supabase) return null;
  const { data: auth } = await supabase.auth.getUser();
  const user = auth.user;
  if (!user) return null;

  const { data: profile } = await supabase.rpc("get_my_profile");
  const results = await Promise.all(
    EXPORT_TABLES.map(async ([table, column]) => {
      try {
        return [table, await selectAll(supabase, table, column, user.id)] as const;
      } catch (e) {
        return [table, { error: e instanceof Error ? e.message : "unreadable" }] as const;
      }
    }),
  );
  const { data: followers } = await supabase.from("follows").select("follower_id, created_at").eq("following_id", user.id).limit(EXPORT_MAX_ROWS);

  const tables: Record<string, unknown> = {};
  const errors: Record<string, string> = {};
  const truncated: string[] = [];
  for (const [table, r] of results) {
    if ("error" in r) errors[table] = r.error;
    else {
      tables[table] = r.rows;
      if (r.truncated) truncated.push(table);
    }
  }
  tables.followers = followers ?? [];

  const p = profile as (ProfileRow & Record<string, unknown>) | null;
  const doc = {
    ...header,
    account: { id: user.id, email: user.email ?? null, username: p?.username ?? null, created_at: user.created_at },
    profile: p,
    tables,
    ...(truncated.length ? { truncated: { tables: truncated, max_rows: EXPORT_MAX_ROWS } } : {}),
    ...(Object.keys(errors).length ? { unavailable: errors } : {}),
  };
  const username = p?.username ?? "account";
  return { filename: `ecospark-${username}-${todayStamp(now)}.json`, body: JSON.stringify(doc, null, 2) };
}
