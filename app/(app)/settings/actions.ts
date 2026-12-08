"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { rateLimit } from "@/lib/auth/guards";
import { requestOrigin } from "@/lib/auth/origin";
import { RESERVED_USERNAMES } from "@/lib/auth/schemas";
import { DEMO_TAKEN_USERNAMES, DEMO_VIEWER } from "@/lib/demo/fixtures";
import { SINKS } from "@/lib/economy/constants";
import { isDemoMode } from "@/lib/env";
import { applySettingsPatch, normalizeSettings } from "@/lib/settings/defaults";
import { spendDemoSpark, updateDemoAccount } from "@/lib/settings/demo-store";
import { friendlyError } from "@/lib/settings/errors";
import { exclusionEnd, exclusionToStored, parseExclusion, wouldShorten } from "@/lib/settings/exclusion";
import { notificationHref } from "@/lib/settings/notifications";
import {
  deletionSchema,
  fieldIssues,
  firstIssue,
  profileSchema,
  selfExclusionSchema,
  settingsPatchSchema,
  usernameChangeSchema,
  type ProfileValues,
  type UserSettings,
} from "@/lib/settings/schema";
import { formatDateTime } from "@/lib/settings/time";
import { getServerSupabase } from "@/lib/supabase/server";

/**
 * Settings mutations (§18). Every action validates with zod, re-derives the
 * user from the session (never from input), rate-limits, and returns a shape
 * the UI renders directly. Live writes touch only the client-writable
 * profile columns granted in migration 1000; everything else goes through
 * the SECURITY DEFINER functions in migration 1500. Demo mode applies the
 * same rules to the visitor's in-memory demo account.
 */

export type SettingsResult<T> =
  | { ok: true; demo: boolean; data: T }
  | { ok: false; error: string; fields?: Partial<Record<string, string>> };

const USERNAME_COOLDOWN_MS = SINKS.usernameChangeCooldownDays * 864e5;

async function signedIn() {
  const supabase = await getServerSupabase();
  if (!supabase) return null;
  const { data } = await supabase.auth.getUser();
  return data.user ? { supabase, user: data.user } : null;
}

const SIGNED_OUT = { ok: false as const, error: friendlyError("not_authenticated") };
const SLOW_DOWN = { ok: false as const, error: friendlyError("rate_limited") };

/* ── Profile ────────────────────────────────────────────────────────────── */

const mediaSchema = z.object({
  avatarUrl: z.string().max(500).url().nullable(),
  bannerUrl: z.string().max(500).url().nullable(),
});

/**
 * Persists the two uploaded media slots after the browser has put the file in
 * storage. The URL must be https and live under the caller's own folder — the
 * RPC enforces that too, so a forged payload can't point at someone else's
 * object or an arbitrary remote image.
 */
export async function saveProfileMediaAction(
  input: unknown,
): Promise<SettingsResult<{ avatarUrl: string | null; bannerUrl: string | null }>> {
  const parsed = mediaSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "That image link didn't look right. Upload the file again." };
  const v = parsed.data;

  if (isDemoMode) return { ok: true, demo: true, data: v };

  const session = await signedIn();
  if (!session) return SIGNED_OUT;
  if (!rateLimit(`settings:media:${session.user.id}`, 12, 60_000).ok) return SLOW_DOWN;

  const { data, error } = await session.supabase.rpc("update_my_media", {
    p_avatar_url: v.avatarUrl,
    p_banner_url: v.bannerUrl,
  });
  if (error) return { ok: false, error: "We couldn't save that picture. Upload it again in a moment." };

  const row = (data ?? {}) as { avatar_url?: string | null; banner_url?: string | null };
  revalidatePath("/", "layout");
  revalidatePath("/settings");
  return { ok: true, demo: false, data: { avatarUrl: row.avatar_url ?? null, bannerUrl: row.banner_url ?? null } };
}

export async function saveProfileAction(input: unknown): Promise<SettingsResult<ProfileValues>> {
  const parsed = profileSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: firstIssue(parsed.error), fields: fieldIssues(parsed.error) };
  const v = parsed.data;

  if (isDemoMode) {
    await updateDemoAccount((a) => {
      a.profile = v;
    });
    return { ok: true, demo: true, data: v };
  }

  const session = await signedIn();
  if (!session) return SIGNED_OUT;
  if (!rateLimit(`settings:profile:${session.user.id}`, 20, 60_000).ok) return SLOW_DOWN;

  // Not client-writable: interests, daily goal and the companion (in `equipped`).
  const { error: prefsError } = await session.supabase.rpc("update_my_preferences", {
    p_interests: v.interests,
    p_daily_goal: v.dailyGoal,
    p_companion: v.companion,
  });
  if (prefsError) return { ok: false, error: friendlyError(prefsError.message) };

  // Client-writable columns only. RLS (profiles_update_own) pins the row to the caller.
  const { error } = await session.supabase
    .from("profiles")
    .update({
      display_name: v.displayName || null,
      bio: v.bio || null,
      country: v.country || null,
      timezone: v.timezone,
      home_lat: v.home?.lat ?? null,
      home_lon: v.home?.lon ?? null,
    })
    .eq("id", session.user.id);
  if (error) return { ok: false, error: friendlyError(error.message) };

  // Display name and companion appear in the shell and on the dashboard.
  revalidatePath("/", "layout");
  return { ok: true, demo: false, data: v };
}

/* ── Settings document (privacy, notifications, graphics, motion, arena) ─ */

export async function saveSettingsAction(input: unknown): Promise<SettingsResult<UserSettings>> {
  const parsed = settingsPatchSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: firstIssue(parsed.error) };

  if (isDemoMode) {
    const settings = await updateDemoAccount((a) => (a.settings = applySettingsPatch(a.settings, parsed.data)));
    return { ok: true, demo: true, data: settings };
  }

  const session = await signedIn();
  if (!session) return SIGNED_OUT;
  if (!rateLimit(`settings:doc:${session.user.id}`, 60, 60_000).ok) return SLOW_DOWN;

  const { data, error } = await session.supabase.rpc("update_my_settings", { p_patch: parsed.data });
  if (error) return { ok: false, error: friendlyError(error.message) };
  return { ok: true, demo: false, data: normalizeSettings(data) };
}

/* ── Account ────────────────────────────────────────────────────────────── */

export async function changeUsernameAction(input: unknown): Promise<SettingsResult<{ username: string; balance: number | null }>> {
  const parsed = usernameChangeSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: firstIssue(parsed.error), fields: { username: firstIssue(parsed.error) } };
  const username = parsed.data.username;
  const cost = SINKS.usernameChange;

  if (isDemoMode) {
    return updateDemoAccount((a, session): SettingsResult<{ username: string; balance: number | null }> => {
      const now = Date.now();
      if (username === a.username) return { ok: false, error: "That's already your username.", fields: { username: "That's already your username." } };
      if (RESERVED_USERNAMES.has(username)) return { ok: false, error: friendlyError("username_reserved"), fields: { username: friendlyError("username_reserved") } };
      if (DEMO_TAKEN_USERNAMES.has(username) || username === DEMO_VIEWER.username) {
        return { ok: false, error: friendlyError("username_taken"), fields: { username: friendlyError("username_taken") } };
      }
      if (a.usernameChangedAt && now - Date.parse(a.usernameChangedAt) < USERNAME_COOLDOWN_MS) return { ok: false, error: friendlyError("username_change_cooldown") };
      if (a.balance < cost) return { ok: false, error: friendlyError("insufficient_funds", { cost }) };
      const balance = spendDemoSpark(session, cost, { reason: "username_change", memo: `Username changed to ${username}`, refHref: "/settings#account" });
      a.username = username;
      a.usernameChangedAt = new Date(now).toISOString();
      revalidatePath("/", "layout");
      return { ok: true, demo: true, data: { username, balance } };
    });
  }

  const session = await signedIn();
  if (!session) return SIGNED_OUT;
  if (!rateLimit(`settings:username:${session.user.id}`, 5, 10 * 60_000).ok) return SLOW_DOWN;

  // change_username() re-checks availability, the 30-day cooldown and the
  // balance, and debits the sink through credit_user() in one transaction.
  const { data, error } = await session.supabase.rpc("change_username", { p_username: username });
  if (error) {
    const message = friendlyError(error.message, { cost });
    return { ok: false, error: message, fields: /username_/.test(error.message) ? { username: message } : undefined };
  }
  revalidatePath("/", "layout");
  const res = data as { username?: string; balance?: number } | null;
  return { ok: true, demo: false, data: { username: res?.username ?? username, balance: res?.balance ?? null } };
}

/** Sends a password reset link to the signed-in account's own address. */
export async function sendPasswordResetAction(): Promise<SettingsResult<{ email: string }>> {
  if (isDemoMode) return { ok: true, demo: true, data: { email: DEMO_VIEWER.email ?? "your inbox" } };

  const session = await signedIn();
  if (!session) return SIGNED_OUT;
  const email = session.user.email;
  if (!email) return { ok: false, error: "This account has no email address. Contact support to add one." };
  if (!rateLimit(`reset:${email}`, 3, 60 * 60_000).ok) return { ok: false, error: "We've sent a few reset links already. Check your inbox and spam folder, or try again in an hour." };

  const { error } = await session.supabase.auth.resetPasswordForEmail(email, {
    redirectTo: `${await requestOrigin()}/auth/callback?type=recovery&next=/reset/update`,
  });
  if (error) return { ok: false, error: friendlyError(error.message, {}, "We couldn't send the email right now. Try again in a few minutes.") };
  return { ok: true, demo: false, data: { email } };
}

/** Ends every session except this one (§10.6). */
export async function signOutOtherSessionsAction(): Promise<SettingsResult<null>> {
  if (isDemoMode) return { ok: true, demo: true, data: null };
  const session = await signedIn();
  if (!session) return SIGNED_OUT;
  const { error } = await session.supabase.auth.signOut({ scope: "others" });
  if (error) return { ok: false, error: friendlyError(error.message) };
  return { ok: true, demo: false, data: null };
}

/* ── Arena & wellbeing ──────────────────────────────────────────────────── */

export async function setSelfExclusionAction(input: unknown): Promise<SettingsResult<{ until: string }>> {
  const parsed = selfExclusionSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: firstIssue(parsed.error), fields: fieldIssues(parsed.error) };
  const { period, confirm } = parsed.data;

  if (isDemoMode) {
    return updateDemoAccount((a): SettingsResult<{ until: string }> => {
      const now = Date.now();
      if (wouldShorten(parseExclusion(a.selfExcludedUntil, now), period, now)) return { ok: false, error: friendlyError("self_exclusion_cannot_shorten") };
      const end = exclusionEnd(period, now);
      a.selfExcludedUntil = exclusionToStored(end);
      // Mirror the notice set_self_exclusion() writes in live mode.
      a.notifications.unshift({
        id: `demo-ex-${now}`,
        kind: "arena",
        title: period === "permanent" ? "Arena closed on this account" : "Arena paused",
        body:
          period === "permanent"
            ? "You closed the Arena permanently. Tasks, learning and rewards work as before."
            : `You chose a break from the Arena. It reopens on ${formatDateTime(end, a.profile.timezone)}.`,
        createdAt: new Date(now).toISOString(),
        read: false,
        href: notificationHref("arena", { href: "/settings#wellbeing" }),
      });
      return { ok: true, demo: true, data: { until: a.selfExcludedUntil } };
    });
  }

  const session = await signedIn();
  if (!session) return SIGNED_OUT;
  if (!rateLimit(`settings:exclusion:${session.user.id}`, 10, 60_000).ok) return SLOW_DOWN;
  const { data, error } = await session.supabase.rpc("set_self_exclusion", { p_period: period, p_confirm: confirm });
  if (error) return { ok: false, error: friendlyError(error.message) };
  revalidatePath("/", "layout");
  return { ok: true, demo: false, data: { until: String(data) } };
}

/* ── Data ───────────────────────────────────────────────────────────────── */

export async function requestDeletionAction(input: unknown): Promise<SettingsResult<{ deletedAt: string }>> {
  if (isDemoMode) {
    return updateDemoAccount((a): SettingsResult<{ deletedAt: string }> => {
      const parsed = deletionSchema(a.username).safeParse(input);
      if (!parsed.success) return { ok: false, error: firstIssue(parsed.error), fields: fieldIssues(parsed.error) };
      a.deletedAt ??= new Date().toISOString();
      return { ok: true, demo: true, data: { deletedAt: a.deletedAt } };
    });
  }

  const session = await signedIn();
  if (!session) return SIGNED_OUT;
  if (!rateLimit(`settings:delete:${session.user.id}`, 5, 10 * 60_000).ok) return SLOW_DOWN;
  const { data: me } = await session.supabase.rpc("get_my_profile");
  const username = (me as { username?: string } | null)?.username;
  if (!username) return { ok: false, error: friendlyError(null) };
  const parsed = deletionSchema(username).safeParse(input);
  if (!parsed.success) return { ok: false, error: firstIssue(parsed.error), fields: fieldIssues(parsed.error) };

  const { data, error } = await session.supabase.rpc("request_account_deletion", { p_confirm: parsed.data.confirm });
  if (error) return { ok: false, error: friendlyError(error.message) };
  revalidatePath("/", "layout");
  return { ok: true, demo: false, data: { deletedAt: String(data) } };
}

export async function cancelDeletionAction(): Promise<SettingsResult<null>> {
  if (isDemoMode) {
    return updateDemoAccount((a): SettingsResult<null> => {
      if (!a.deletedAt) return { ok: false, error: friendlyError("nothing_to_cancel") };
      a.deletedAt = null;
      return { ok: true, demo: true, data: null };
    });
  }
  const session = await signedIn();
  if (!session) return SIGNED_OUT;
  const { error } = await session.supabase.rpc("cancel_account_deletion");
  if (error) return { ok: false, error: friendlyError(error.message) };
  revalidatePath("/", "layout");
  return { ok: true, demo: false, data: null };
}
