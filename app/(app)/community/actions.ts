"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { rateLimit } from "@/lib/auth/guards";
import { isDemoMode } from "@/lib/env";
import { readDemoSession } from "@/lib/demo/session";
import { pushDemoNotification } from "@/lib/settings/demo-store";
import { friendlyError } from "@/lib/settings/errors";
import { getServerSupabase } from "@/lib/supabase/server";

/**
 * Community write path (§16). Everything goes through the SECURITY DEFINER
 * RPCs — moderation, rate limits, counter updates and mention notifications
 * are the database's job. The actions only relay refusals in plain language.
 */

const mediaItem = z.object({ type: z.literal("image"), path: z.string().regex(/^posts\/[0-9a-f-]{36}\/[A-Za-z0-9._-]+$/), w: z.number().int().positive().optional(), h: z.number().int().positive().optional() });
const postSchema = z.object({
  body: z.string().max(2000).nullable(),
  visibility: z.enum(["public", "followers", "private"]),
  taskId: z.string().uuid().nullable().optional(),
  media: z.array(mediaItem).max(5).optional().default([]),
});

export type PostResult = { ok: true; postId: string } | { ok: false; error: string };

const RPC_ERRORS: Record<string, string> = {
  invalid_visibility: "That visibility isn't one of the choices.",
  post_too_long: "Posts cap at 2,000 characters — trim it down.",
  invalid_characters: "That text has characters we can't post.",
  proof_not_found: "That task isn't a verified one of yours.",
  proof_already_shared: "You've already shared that task.",
  rate_limited: "You're posting quickly — the tier limit is an hour apart. It resets shortly.",
  duplicate_post: "You just posted those exact words.",
  post_empty: "Write something, attach a photo, or share a verified task.",
};

export async function createPostAction(input: unknown): Promise<PostResult> {
  const parsed = postSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "That post couldn't be shaped for the feed." };
  const { body, visibility, taskId, media } = parsed.data;
  if (!body?.trim() && !taskId && media.length === 0) return { ok: false, error: "Write something, attach a photo, or share a verified task." };

  if (isDemoMode) {
    await new Promise((r) => setTimeout(r, 350)); // the beat of a real write
    revalidatePath("/community");
    return { ok: true, postId: `demo-${Date.now()}` };
  }

  const supabase = await getServerSupabase();
  const { data: auth } = (await supabase?.auth.getUser()) ?? { data: { user: null } };
  if (!supabase || !auth.user) return { ok: false, error: friendlyError("not_authenticated") };
  if (!rateLimit(`post:${auth.user.id}`, 12, 60_000).ok) return { ok: false, error: friendlyError("rate_limited") };

  const { data, error } = await supabase.rpc("create_post", { p_body: body?.trim() || null, p_visibility: visibility, p_task: taskId ?? null, p_media: JSON.stringify(media.map((m) => ({ type: "image", url: m.path, w: m.w, h: m.h }))) });
  if (error) {
    const sqlErr = (error as { message?: string }).message ?? "";
    const known = Object.keys(RPC_ERRORS).find((k) => sqlErr.includes(k));
    return { ok: false, error: known ? RPC_ERRORS[known] : "The feed refused that post. Try again in a moment." };
  }
  revalidatePath("/community");
  return { ok: true, postId: String(data) };
}

export async function toggleLikeAction(postId: string): Promise<{ ok: true; liked: boolean; likeCount: number } | { ok: false; error: string }> {
  if (isDemoMode) return { ok: false, error: "Likes land when the community goes live." };

  const supabase = await getServerSupabase();
  const { data: auth } = (await supabase?.auth.getUser()) ?? { data: { user: null } };
  if (!supabase || !auth.user) return { ok: false, error: friendlyError("not_authenticated") };
  if (!rateLimit(`like:${auth.user.id}`, 60, 60_000).ok) return { ok: false, error: friendlyError("rate_limited") };

  const r = await supabase.rpc("toggle_like", { p_post: postId });
  if (r.error) return { ok: false, error: "That like didn't land. Try again." };
  const d = r.data as { liked?: boolean; like_count?: number } | null;
  return { ok: true, liked: Boolean(d?.liked), likeCount: Number(d?.like_count ?? 0) };
}

const commentSchema = z.object({ postId: z.string().uuid(), body: z.string().min(1).max(600) });

export async function addCommentAction(input: unknown): Promise<{ ok: true; comment: CommentView } | { ok: false; error: string }> {
  const parsed = commentSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Comments need words (and cap at 600)." };
  if (isDemoMode) return { ok: false, error: "Comments land when the community goes live." };

  const supabase = await getServerSupabase();
  const { data: auth } = (await supabase?.auth.getUser()) ?? { data: { user: null } };
  if (!supabase || !auth.user) return { ok: false, error: friendlyError("not_authenticated") };
  if (!rateLimit(`comment:${auth.user.id}`, 30, 60_000).ok) return { ok: false, error: friendlyError("rate_limited") };

  const { data: created, error } = await supabase.rpc("add_comment", { p_post: parsed.data.postId, p_body: parsed.data.body.trim(), p_parent: null });
  if (error) return { ok: false, error: "That comment didn't land. Try again." };

  // Read the row back with its author: the optimistic bubble used to render a
  // hardcoded "You", which is why a comment showed as "You" instead of the
  // member's own name, handle and photo.
  const newId = (created as { id?: string } | null)?.id ?? null;
  let comment: CommentView | null = null;
  if (newId) {
    const { data } = await supabase
      .from("comments")
      .select("id, body, created_at, profiles:author_id(username, display_name, avatar_url)")
      .eq("id", newId)
      .maybeSingle();
    if (data) {
      const row = data as Record<string, unknown>;
      const p = row.profiles as { username: string; display_name: string | null; avatar_url: string | null } | null;
      comment = {
        id: String(row.id),
        username: p?.username ?? "unknown",
        displayName: p?.display_name || p?.username || "A grower",
        avatarUrl: p?.avatar_url ?? null,
        body: String(row.body),
        createdAt: String(row.created_at),
      };
    }
  }

  revalidatePath("/community");
  if (!comment) {
    // The write landed; only the read-back failed. Answer honestly rather than
    // inventing a row, and let the list refetch fill the gap.
    return { ok: false, error: "Comment posted, but it couldn't be shown yet — refresh the feed." };
  }
  return { ok: true, comment };
}

const REPORT_REASONS = ["spam", "harassment", "misinformation", "harmful", "other"] as const;

export async function reportPostAction(postId: string, reason: string, detail?: string): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!REPORT_REASONS.includes(reason as (typeof REPORT_REASONS)[number]) && reason !== "other") return { ok: false, error: "Pick a reason first." };
  if (isDemoMode) {
    pushDemoNotification(await readDemoSession(), {
      kind: "system",
      title: "Report filed",
      body: "Thanks — a moderator will take a look.",
      href: "/community",
    });
    return { ok: true };
  }
  const supabase = await getServerSupabase();
  const { data: auth } = (await supabase?.auth.getUser()) ?? { data: { user: null } };
  if (!supabase || !auth.user) return { ok: false, error: friendlyError("not_authenticated") };

  // resolve the post uuid to a valid target and file the report
  const { data: post } = await supabase.from("posts").select("id").eq("id", postId).maybeSingle();
  if (!post) return { ok: false, error: "That post is already gone." };
  const { error } = await supabase.rpc("report_content", { p_target_type: "post", p_target: postId, p_reason: detail ? `${reason}: ${detail.slice(0, 200)}` : reason });
  if (error) return { ok: false, error: "The report didn't file. Try again." };
  return { ok: true };
}

/** Comments for one post (RLS-filtered). */
export interface CommentView {
  id: string;
  username: string;
  displayName: string;
  avatarUrl: string | null;
  body: string;
  createdAt: string;
}

export async function listCommentsAction(postId: string): Promise<{ ok: true; comments: CommentView[] } | { ok: false; error: string }> {
  if (isDemoMode) return { ok: false, error: "Comments land when the community goes live." };
  const supabase = await getServerSupabase();
  if (!supabase) return { ok: false, error: friendlyError("not_authenticated") };
  const { data, error } = await supabase
    .from("comments")
    .select("id, body, created_at, profiles:author_id(username, display_name, avatar_url)")
    .eq("post_id", postId)
    .order("created_at", { ascending: true })
    .limit(50);
  if (error) return { ok: false, error: "Comments wouldn't load." };
  const comments = ((data ?? []) as Record<string, unknown>[]).map((c) => {
    const p = c.profiles as { username: string; display_name: string | null; avatar_url: string | null } | null;
    return {
      id: String(c.id),
      username: p?.username ?? "unknown",
      displayName: p?.display_name || p?.username || "A grower",
      avatarUrl: p?.avatar_url ?? null,
      body: String(c.body),
      createdAt: String(c.created_at),
    };
  });
  return { ok: true, comments };
}

/* ── Boosts ─────────────────────────────────────────────────────────────── */

export type BoostResult =
  | { ok: true; spent: number; boostedUntil: string; boostCount: number; balance: number }
  | { ok: false; error: string };

const BOOST_ERRORS: Record<string, string> = {
  cannot_boost_own_post: "You can't boost your own post.",
  post_not_found: "That post is gone.",
  post_not_open: "That post isn't open for boosts yet.",
  insufficient_funds: "Not enough Spark for that boost.",
  invalid_duration: "Pick a boost window.",
  self_excluded: "You've paused the Arena on this account — boosts count as play.",
  not_authenticated: "Please sign in again.",
};

export async function boostPostAction(input: { postId: string; hours: number }): Promise<BoostResult> {
  const parsed = z.object({ postId: z.string().uuid(), hours: z.union([z.literal(6), z.literal(24), z.literal(72)]) }).safeParse(input);
  if (!parsed.success) return { ok: false, error: "Pick a boost window." };
  if (isDemoMode) return { ok: false, error: "Boosts land when the community goes live." };

  const supabase = await getServerSupabase();
  if (!supabase) return { ok: false, error: friendlyError("not_authenticated") };
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return { ok: false, error: friendlyError("not_authenticated") };
  if (!rateLimit(`boost:${auth.user.id}`, 10, 60_000).ok) return { ok: false, error: friendlyError("rate_limited") };

  const { data, error } = await supabase.rpc("boost_post", { p_post: parsed.data.postId, p_hours: parsed.data.hours });
  if (error) {
    const key = Object.keys(BOOST_ERRORS).find((k) => error.message.includes(k));
    return { ok: false, error: key ? BOOST_ERRORS[key] : "That boost couldn't go through." };
  }
  const r = data as { spent?: number; boosted_until?: string; boost_count?: number; balance?: number } | null;
  revalidatePath("/community");
  return {
    ok: true,
    spent: Number(r?.spent ?? 0),
    boostedUntil: String(r?.boosted_until ?? ""),
    boostCount: Number(r?.boost_count ?? 0),
    balance: Number(r?.balance ?? 0),
  };
}

/** One view per member per post — the server de-dupes, so this is safe to call on open. */
export async function recordPostViewAction(postId: string): Promise<{ ok: boolean }> {
  if (isDemoMode) return { ok: false };
  const parsed = z.string().uuid().safeParse(postId);
  if (!parsed.success) return { ok: false };
  const supabase = await getServerSupabase();
  if (!supabase) return { ok: false };
  const { error } = await supabase.rpc("record_post_view", { p_post: postId });
  return { ok: !error };
}
