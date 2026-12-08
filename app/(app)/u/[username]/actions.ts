"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { rateLimit } from "@/lib/auth/guards";
import { usernameSchema } from "@/lib/auth/schemas";
import { isDemoMode } from "@/lib/env";
import { DEMO_KNOWN_USERNAMES, demoOtherProfile } from "@/lib/settings/demo-data";
import { readDemoAccount, updateDemoAccount } from "@/lib/settings/demo-store";
import { friendlyError } from "@/lib/settings/errors";
import { getServerSupabase } from "@/lib/supabase/server";

/**
 * Follow / unfollow from a profile. RLS on `follows` only allows inserting
 * rows where follower_id = auth.uid() and neither side has blocked the
 * other, and deleting your own rows. Re-renders the profile so a
 * followers-only profile opens up the moment you follow.
 */

const followSchema = z.object({ username: usernameSchema, follow: z.boolean() });

export type FollowResult = { ok: true; following: boolean } | { ok: false; error: string };

export async function setFollowAction(input: unknown): Promise<FollowResult> {
  const parsed = followSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "That profile couldn't be found." };
  const { username, follow } = parsed.data;

  if (isDemoMode) {
    if (!demoOtherProfile(username)) return { ok: false, error: "That profile couldn't be found." };
    await updateDemoAccount((a) => {
      a.following = follow ? [...new Set([...a.following, username])] : a.following.filter((u) => u !== username);
    });
    revalidatePath(`/u/${username}`);
    return { ok: true, following: follow };
  }

  const supabase = await getServerSupabase();
  const { data: auth } = (await supabase?.auth.getUser()) ?? { data: { user: null } };
  if (!supabase || !auth.user) return { ok: false, error: friendlyError("not_authenticated") };
  if (!rateLimit(`follow:${auth.user.id}`, 30, 60_000).ok) return { ok: false, error: friendlyError("rate_limited") };

  const { data: target } = await supabase.from("profiles").select("id").eq("username", username).maybeSingle();
  if (!target) return { ok: false, error: "That profile couldn't be found." };
  if (target.id === auth.user.id) return { ok: false, error: "You can't follow yourself." };

  const { error } = follow
    ? await supabase.from("follows").upsert({ follower_id: auth.user.id, following_id: target.id }, { onConflict: "follower_id,following_id", ignoreDuplicates: true })
    : await supabase.from("follows").delete().eq("follower_id", auth.user.id).eq("following_id", target.id);
  if (error) return { ok: false, error: friendlyError(error.message, {}, follow ? "We couldn't follow this person right now. Try again." : "We couldn't unfollow right now. Try again.") };

  revalidatePath(`/u/${username}`);
  return { ok: true, following: follow };
}

/* ── Follow lists ──────────────────────────────────────────────────────────
 * Followers / following for a profile's count tiles. Live mode joins follows
 * to profiles under RLS (follows are world-readable); demo mode builds the
 * list from the fixtures so the modal behaves identically offline.
 */

export interface FollowEntry {
  username: string;
  displayName: string;
  avatarUrl: string | null;
  tier: number;
}

export type FollowListResult = { ok: true; entries: FollowEntry[] } | { ok: false; error: string };

export async function listFollowsAction(username: string, kind: "followers" | "following"): Promise<FollowListResult> {
  if (!usernameSchema.safeParse(username).success) return { ok: false, error: "That profile couldn't be found." };

  if (isDemoMode) {
    const acct = await readDemoAccount();
    const pool = DEMO_KNOWN_USERNAMES.filter((u) => u !== username);
    // The viewer's own following list is their real demo state; everything
    // else is a plausible cross-section of the fixtures.
    const base =
      username === acct.username && kind === "following"
        ? [...acct.following]
        : pool.slice(0, kind === "following" ? 6 : 8);
    return {
      ok: true,
      entries: base.map((u) => {
        const f = demoOtherProfile(u)?.profile(Date.now());
        return {
          username: u,
          displayName: f?.displayName ?? u,
          avatarUrl: f?.avatarUrl ?? null,
          tier: typeof f?.tier === "number" ? f.tier : 0,
        };
      }),
    };
  }

  const supabase = await getServerSupabase();
  if (!supabase) return { ok: false, error: friendlyError("not_authenticated") };
  const { data: target } = await supabase.from("profiles").select("id").eq("username", username).maybeSingle();
  if (!target) return { ok: false, error: "That profile couldn't be found." };

  const query = supabase
    .from("follows")
    .select(kind === "followers" ? "follower_id, profiles!follows_follower_id_fkey(username, display_name, avatar_url, tier)" : "following_id, profiles!follows_following_id_fkey(username, display_name, avatar_url, tier)")
    .limit(50);
  const { data, error } = kind === "followers" ? await query.eq("following_id", target.id) : await query.eq("follower_id", target.id);
  if (error) return { ok: false, error: "We couldn't load that list right now." };
  const rows = (data ?? []) as Record<string, unknown>[];
  const entries: FollowEntry[] = [];
  for (const row of rows) {
    const p = (kind === "followers" ? row.profiles : row.profiles) as { username: string; display_name: string | null; avatar_url: string | null; tier: number } | null;
    if (!p?.username) continue;
    entries.push({ username: p.username, displayName: p.display_name || p.username, avatarUrl: p.avatar_url, tier: Number(p.tier ?? 0) });
  }
  return { ok: true, entries };
}
