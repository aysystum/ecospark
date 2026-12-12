import "server-only";

import { connection } from "next/server";
import { demoOtherProfile } from "@/lib/settings/demo-data";
import { readDemoAccount } from "@/lib/settings/demo-store";
import { isDemoMode } from "@/lib/env";
import { getServerSupabase } from "@/lib/supabase/server";

/**
 * The community feed (§16). One loader, two tabs: "For you" is the ranked
 * public wire; "Following" narrows to people the viewer follows. Rows are
 * RLS-shaped — the database already decided what this viewer may see.
 */

export interface FeedPost {
  id: string;
  authorId: string;
  username: string;
  displayName: string;
  avatarUrl: string | null;
  tier: number;
  body: string;
  kind: string;
  /** task_proof chips render verified actions; image/video entries render as media grids. */
  media: { type?: string; title?: string; category?: string; spark?: number; co2_grams?: number; url?: string; w?: number; h?: number }[];
  likeCount: number;
  commentCount: number;
  viewerLiked: boolean;
  createdAt: string;
  /** How many distinct members have opened this post. */
  viewCount: number;
  /** How many paid boosts it has ever received. */
  boostCount: number;
  /** When the current boost window ends, ISO, or null when unboosted. */
  boostedUntil: string | null;
}

export interface CommunityData {
  mode: "live" | "demo";
  viewer: { username: string; avatarUrl: string | null };
  forYou: FeedPost[];
  followingUsernames: string[];
  /** Verified tasks the viewer can attach as proofs in the composer. */
  shareableTasks: { id: string; title: string; spark: number; co2Grams: number; category: string }[];
}

export async function getCommunityData(): Promise<CommunityData> {
  await connection();
  if (isDemoMode) return demoCommunity();

  const supabase = await getServerSupabase();
  const { data: auth } = (await supabase?.auth.getUser()) ?? { data: { user: null } };
  if (!supabase || !auth.user) {
    return { mode: "live", viewer: { username: "", avatarUrl: null }, forYou: [], followingUsernames: [], shareableTasks: [] };
  }

  const [postsRes, followsRes, mineRes, tasksRes] = await Promise.all([
    supabase
      .from("posts")
      .select("id, author_id, body, media, kind, like_count, comment_count, view_count, boost_count, boosted_until, created_at, profiles:author_id(username, display_name, avatar_url, tier), post_likes(user_id)")
      .order("boosted_until", { ascending: false, nullsFirst: false })
      .order("created_at", { ascending: false })
      .limit(30),
    supabase.from("follows").select("following_id, profiles:following_id(username)").eq("follower_id", auth.user.id),
    supabase.from("profiles").select("username, avatar_url").eq("id", auth.user.id).maybeSingle(),
    supabase
      .from("user_tasks")
      .select("id, points_awarded, task_templates(title, category, co2_grams)")
      .eq("user_id", auth.user.id)
      .eq("state", "verified")
      .order("resolved_at", { ascending: false })
      .limit(6),
  ]);

  const rows = (postsRes.data ?? []) as Record<string, unknown>[];
  const forYou: FeedPost[] = rows.map((r) => {
    const p = r.profiles as { username: string; display_name: string | null; avatar_url: string | null; tier: number } | null;
    const likes = (r.post_likes ?? []) as { user_id: string }[];
    return {
      id: String(r.id),
      authorId: String(r.author_id),
      username: p?.username ?? "unknown",
      displayName: p?.display_name || p?.username || "A grower",
      avatarUrl: p?.avatar_url ?? null,
      tier: Number(p?.tier ?? 0),
      body: String(r.body ?? ""),
      kind: String(r.kind ?? "update"),
      media: (r.media ?? []) as FeedPost["media"],
      likeCount: Number(r.like_count ?? 0),
      commentCount: Number(r.comment_count ?? 0),
      viewCount: Number(r.view_count ?? 0),
      boostCount: Number(r.boost_count ?? 0),
      boostedUntil: (r.boosted_until as string | null) ?? null,
      viewerLiked: likes.some((l) => l.user_id === auth.user!.id),
      createdAt: String(r.created_at),
    };
  });

  const followingUsernames = ((followsRes.data ?? []) as { profiles?: { username?: string } | { username?: string }[] }[]).map((f) => {
    const p = f.profiles;
    return Array.isArray(p) ? (p[0]?.username ?? "") : (p?.username ?? "");
  }).filter(Boolean);

  const shareableTasks = ((tasksRes.data ?? []) as { id: string; points_awarded: number | null; task_templates: { title: string; category: string; co2_grams: number | null } | { title: string; category: string; co2_grams: number | null }[] | null }[]).map((t) => {
    const tt = Array.isArray(t.task_templates) ? t.task_templates[0] : t.task_templates;
    return {
      id: t.id,
      title: tt?.title ?? "Verified task",
      spark: Number(t.points_awarded ?? 0),
      co2Grams: Number(tt?.co2_grams ?? 0),
      category: tt?.category ?? "nature",
    };
  });

  return {
    mode: "live",
    viewer: { username: (mineRes.data as { username: string } | null)?.username ?? "", avatarUrl: (mineRes.data as { avatar_url: string | null } | null)?.avatar_url ?? null },
    forYou,
    followingUsernames,
    shareableTasks,
  };
}

/* ── Demo fixtures ───────────────────────────────────────────────────────── */

const DEMO_POSTS: [author: string, body: string, hoursAgo: number, likes: number, comments: number, media?: FeedPost["media"]][] = [
  ["greenling", "Week 12 of balcony composting: the first proper handful of black gold came out today. The tomatoes never knew anything better.", 2, 34, 6],
  ["fernweh", "Cycled the whole week to the workshop — 41 km that didn't burn a drop. The streak flame and my knees are both on fire.", 5, 21, 3],
  ["tideline", "Our Grove cleared the riverbank stretch by the old bridge. 14 bags. The herons came back before we even finished.", 9, 57, 12, [{ type: "task_proof", title: "Join a community clean-up", category: "community", spark: 120, co2_grams: 800 }]],
  ["mossy", "PSA for anyone doing the energy audit task: a €10 thermal camera rental found the draft behind my wardrobe. Fixed with a rolled towel and tape.", 26, 18, 4],
  ["canopy_kid", "Finished the Climate Foundations path tonight. The quiz on feedback loops humbled me twice.", 31, 12, 2],
];

function demoCommunity(): CommunityData {
  void demoOtherProfile;
  const now = Date.now();
  const forYou: FeedPost[] = DEMO_POSTS.map(([author, body, hours, likes, comments, media], i) => {
    const p = demoOtherProfile(author)?.profile(now);
    return {
      id: `demo-post-${i}`,
      authorId: `demo-${author}`,
      username: author,
      displayName: p?.displayName ?? author,
      avatarUrl: p?.avatarUrl ?? null,
      tier: typeof p?.tier === "number" ? p.tier : 1,
      body,
      kind: media ? "task_proof" : "update",
      media: media ?? [],
      likeCount: likes,
      viewCount: likes * 11 + 37,
      boostCount: 0,
      boostedUntil: null,
      commentCount: comments,
      viewerLiked: i === 1,
      createdAt: new Date(now - hours * 3_600_000).toISOString(),
    };
  });
  return {
    mode: "demo",
    viewer: { username: "riya_grows", avatarUrl: null },
    forYou,
    followingUsernames: ["greenling", "fernweh"],
    shareableTasks: [{ id: "demo-task-1", title: "Swap one car trip for a bike ride", spark: 90, co2Grams: 2100, category: "transport" }],
  };
}
