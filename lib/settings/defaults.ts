import {
  CHANNELS,
  MOTION_PREFS,
  NOTIFY_TOPICS,
  SESSION_REMINDERS,
  VISIBILITIES,
  type ChannelPrefs,
  type NotifyTopic,
  type SettingsPatch,
  type UserSettings,
} from "./schema";

/**
 * Defaults lean private where a choice exposes the user (location light is
 * off) and on where it is the product (leaderboards, in-app notices).
 * Mirrored by the read paths in migration 1500 (get_public_profile).
 */
export const DEFAULT_SETTINGS: UserSettings = {
  privacy: { visibility: "public", leaderboard: true, locationLight: false },
  notifications: {
    task: { inApp: true, email: false, push: true },
    streak: { inApp: true, email: true, push: true },
    leaderboard: { inApp: true, email: false, push: false },
    social: { inApp: true, email: false, push: false },
    arena: { inApp: true, email: false, push: false },
    event: { inApp: true, email: false, push: false },
    system: { inApp: true, email: true, push: false },
  },
  graphics: { no3d: false },
  motion: "system",
  arena: { sessionReminderMinutes: 60 },
};

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);
const pick = <T extends string | number>(allowed: readonly T[], v: unknown, fallback: T): T =>
  allowed.includes(v as T) ? (v as T) : fallback;
const bool = (v: unknown, fallback: boolean) => (typeof v === "boolean" ? v : fallback);

/**
 * Read any stored `settings` value — missing, partial, hand-edited or written
 * by an older build — into a complete, valid document. Invalid leaves fall
 * back to their defaults individually; nothing throws.
 */
export function normalizeSettings(raw: unknown): UserSettings {
  const src = isObject(raw) ? raw : {};
  const privacy = isObject(src.privacy) ? src.privacy : {};
  const notifications = isObject(src.notifications) ? src.notifications : {};
  const graphics = isObject(src.graphics) ? src.graphics : {};
  const arena = isObject(src.arena) ? src.arena : {};

  const d = DEFAULT_SETTINGS;
  const topics = {} as Record<NotifyTopic, ChannelPrefs>;
  for (const topic of NOTIFY_TOPICS) {
    const row = isObject(notifications[topic]) ? (notifications[topic] as Json) : {};
    const prefs = {} as ChannelPrefs;
    for (const ch of CHANNELS) prefs[ch] = bool(row[ch], d.notifications[topic][ch]);
    topics[topic] = prefs;
  }
  // Security notices cannot be switched off, whatever is stored.
  topics.system.inApp = true;
  topics.system.email = true;

  return {
    privacy: {
      visibility: pick(VISIBILITIES, privacy.visibility, d.privacy.visibility),
      leaderboard: bool(privacy.leaderboard, d.privacy.leaderboard),
      locationLight: bool(privacy.locationLight, d.privacy.locationLight),
    },
    notifications: topics,
    graphics: { no3d: bool(graphics.no3d, d.graphics.no3d) },
    motion: pick(MOTION_PREFS, src.motion, d.motion),
    arena: { sessionReminderMinutes: pick(SESSION_REMINDERS, arena.sessionReminderMinutes, d.arena.sessionReminderMinutes) },
  };
}

/**
 * Deep merge, object into object; any other value replaces. The same rule as
 * public.jsonb_deep_merge() in SQL, so an optimistic client update and the
 * server's merged result always agree.
 */
export function deepMerge<T>(base: T, patch: unknown): T {
  if (!isObject(base) || !isObject(patch)) return (patch === undefined ? base : patch) as T;
  const out: Json = { ...base };
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) continue;
    out[key] = isObject(out[key]) && isObject(value) ? deepMerge(out[key], value) : value;
  }
  return out as T;
}

/** Apply a validated patch to complete settings. */
export function applySettingsPatch(settings: UserSettings, patch: SettingsPatch): UserSettings {
  return normalizeSettings(deepMerge(settings, patch));
}
