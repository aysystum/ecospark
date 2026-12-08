import { z } from "zod";
import { usernameSchema } from "@/lib/auth/schemas";
import { isCountryCode } from "./countries";
import { coarsenLocation } from "./location";
import { isValidTimeZone } from "./time";

/**
 * Settings contracts (§18, §6.3: "Zod validation at every boundary, with the
 * server schema as the source of truth"). The same shapes are enforced again
 * in Postgres by update_my_settings() and friends (migration 1500), because
 * RPCs are reachable without going through these server actions.
 */

/* ── Enumerations ───────────────────────────────────────────────────────── */

export const TASK_CATEGORIES = ["energy", "water", "waste", "transport", "food", "nature", "community", "learning"] as const;
export const COMPANION_CHOICES = ["fern", "rill", "volt", "lumen"] as const;
export const DAILY_GOALS = [1, 3, 6] as const;

export const VISIBILITIES = ["public", "followers", "private"] as const;
export const CHANNELS = ["inApp", "email", "push"] as const;
/** Preference topics. `event` also covers reward notices; `system` is account and security. */
export const NOTIFY_TOPICS = ["task", "streak", "leaderboard", "social", "arena", "event", "system"] as const;
export const MOTION_PREFS = ["system", "reduced"] as const;
export const SESSION_REMINDERS = [15, 30, 45, 60] as const;
export const EXCLUSION_PERIODS = ["24h", "7d", "30d", "permanent"] as const;

/** Typed to confirm a self-exclusion. Compared case-insensitively, here and in SQL. */
export const EXCLUSION_CONFIRM_PHRASE = "exclude me";

export type TaskCategoryId = (typeof TASK_CATEGORIES)[number];
export type CompanionChoice = (typeof COMPANION_CHOICES)[number];
export type DailyGoal = (typeof DAILY_GOALS)[number];
export type Visibility = (typeof VISIBILITIES)[number];
export type Channel = (typeof CHANNELS)[number];
export type NotifyTopic = (typeof NOTIFY_TOPICS)[number];
export type MotionPref = (typeof MOTION_PREFS)[number];
export type SessionReminder = (typeof SESSION_REMINDERS)[number];
export type ExclusionPeriod = (typeof EXCLUSION_PERIODS)[number];

export type ChannelPrefs = Record<Channel, boolean>;

/** The `profiles.settings` jsonb document this page owns. Unknown keys written by other features are preserved. */
export interface UserSettings {
  privacy: { visibility: Visibility; leaderboard: boolean; locationLight: boolean };
  notifications: Record<NotifyTopic, ChannelPrefs>;
  graphics: { no3d: boolean };
  motion: MotionPref;
  arena: { sessionReminderMinutes: SessionReminder };
}

/** Deep-partial patch, as sent to update_my_settings(). */
export type SettingsPatch = {
  privacy?: Partial<UserSettings["privacy"]>;
  notifications?: Partial<Record<NotifyTopic, Partial<ChannelPrefs>>>;
  graphics?: Partial<UserSettings["graphics"]>;
  motion?: MotionPref;
  arena?: Partial<UserSettings["arena"]>;
};

/* ── Profile ────────────────────────────────────────────────────────────── */

// Line breaks are fine in a bio; other control characters never are.
const CONTROL = /[\u0000-\u0009\u000b-\u001f\u007f]/;
const CONTROL_OR_NEWLINE = /[\u0000-\u001f\u007f]/;

export const displayNameSchema = z
  .string()
  .trim()
  .max(40, "Keep your display name to 40 characters or fewer.")
  .refine((v) => !CONTROL_OR_NEWLINE.test(v), "Display names fit on one line. Remove line breaks and special characters.");

export const bioSchema = z
  .string()
  .trim()
  .max(280, "Bios are capped at 280 characters. Trim a few words and try again.")
  .refine((v) => !CONTROL.test(v), "Remove the special characters from your bio.")
  .transform((v) => v.replace(/\n{3,}/g, "\n\n"));

// Annotated `boolean` so the output stays `string` rather than narrowing to the code union.
const isCountryOrEmpty = (v: string): boolean => v === "" || isCountryCode(v);

export const countrySchema = z.string().trim().toUpperCase().refine(isCountryOrEmpty, "Pick a country from the list, or leave it unset.");

export const timezoneSchema = z.string().trim().refine(isValidTimeZone, "Pick a timezone from the list. Your streak resets at midnight there.");

export const homeLocationSchema = z
  .object({
    lat: z.number().min(-90, "Latitude runs from -90 to 90.").max(90, "Latitude runs from -90 to 90."),
    lon: z.number().min(-180, "Longitude runs from -180 to 180.").max(180, "Longitude runs from -180 to 180."),
  })
  .nullable()
  .transform((v) => coarsenLocation(v));

export const interestsSchema = z
  .array(z.enum(TASK_CATEGORIES))
  .min(1, "Pick at least one interest. Your daily tasks lean toward them.")
  .max(TASK_CATEGORIES.length)
  .transform((v) => [...new Set(v)]);

export const dailyGoalSchema = z.literal(DAILY_GOALS, { error: "Choose a daily goal of 1, 3 or 6 tasks." });
export const companionSchema = z.enum(COMPANION_CHOICES, { error: "Choose one of the four companions." });

export const profileSchema = z.object({
  displayName: displayNameSchema,
  bio: bioSchema,
  country: countrySchema,
  timezone: timezoneSchema,
  home: homeLocationSchema,
  interests: interestsSchema,
  dailyGoal: dailyGoalSchema,
  companion: companionSchema,
});

export type ProfileInput = z.input<typeof profileSchema>;
export type ProfileValues = z.output<typeof profileSchema>;

/* ── Settings patch ─────────────────────────────────────────────────────── */

const channelPatch = z.strictObject({ inApp: z.boolean(), email: z.boolean(), push: z.boolean() }).partial();

export const settingsPatchSchema = z
  .strictObject({
    privacy: z.strictObject({ visibility: z.enum(VISIBILITIES), leaderboard: z.boolean(), locationLight: z.boolean() }).partial(),
    notifications: z
      .strictObject({
        task: channelPatch,
        streak: channelPatch,
        leaderboard: channelPatch,
        social: channelPatch,
        arena: channelPatch,
        event: channelPatch,
        system: channelPatch.refine(
          (p) => p.inApp !== false && p.email !== false,
          "Account and security notices always arrive in the app and by email.",
        ),
      })
      .partial(),
    graphics: z.strictObject({ no3d: z.boolean() }).partial(),
    motion: z.enum(MOTION_PREFS),
    arena: z.strictObject({ sessionReminderMinutes: z.literal(SESSION_REMINDERS) }).partial(),
  })
  .partial()
  .refine((p) => Object.keys(p).length > 0, "There was nothing to save.");

/* ── Account ────────────────────────────────────────────────────────────── */

export const usernameChangeSchema = z.object({ username: usernameSchema });

/* ── Arena & wellbeing ──────────────────────────────────────────────────── */

export const selfExclusionSchema = z.object({
  period: z.enum(EXCLUSION_PERIODS, { error: "Choose how long to pause the Arena." }),
  confirm: z
    .string()
    .trim()
    .toLowerCase()
    .refine((v) => v === EXCLUSION_CONFIRM_PHRASE, `Type "${EXCLUSION_CONFIRM_PHRASE}" exactly to confirm.`),
});

/* ── Data ───────────────────────────────────────────────────────────────── */

/** Deleting asks for the username, typed — the same rule the SQL function checks. */
export function deletionSchema(username: string) {
  return z.object({
    confirm: z
      .string()
      .trim()
      .toLowerCase()
      .refine((v) => v === username.toLowerCase(), `Type your username, ${username}, to confirm.`),
  });
}

/** First issue message from a failed parse, for single-line error copy. */
export function firstIssue(error: z.ZodError): string {
  return error.issues[0]?.message ?? "Check the highlighted fields and try again.";
}

/** Field → first message, for inline errors on the profile form. */
export function fieldIssues(error: z.ZodError): Partial<Record<string, string>> {
  const out: Partial<Record<string, string>> = {};
  for (const issue of error.issues) {
    const key = String(issue.path[0] ?? "form");
    out[key] ??= issue.message;
  }
  return out;
}
