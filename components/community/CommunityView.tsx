"use client";

import { useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { AnimatePresence, motion } from "motion/react";
import { Flag, Heart, Loader2, MessageCircle, Pin, Send, ShieldCheck, Users, Zap } from "lucide-react";
import { addCommentAction, createPostAction, listCommentsAction, reportPostAction, toggleLikeAction } from "@/app/(app)/community/actions";
import type { CommunityData, FeedPost } from "@/lib/data/community";
import { formatSpark } from "@/lib/economy/format";
import { cn } from "@/lib/cn";

/**
 * The community (§16): a composer that only ever attaches proofs you
 * actually earned, two honest tabs, and post cards with live like/comment
 * state. Every write goes through the server RPCs; this file only renders
 * what came back.
 */

const CATEGORY_TINT: Record<string, string> = {
  energy: "var(--cat-energy)", water: "var(--cat-water)", waste: "var(--cat-waste)", transport: "var(--cat-transport)",
  food: "var(--cat-food)", nature: "var(--cat-nature)", community: "var(--cat-community)", learning: "var(--cat-learning)",
};

export function CommunityView({ data }: { data: CommunityData }) {
  const [tab, setTab] = useState<"foryou" | "following">("foryou");
  const [posts, setPosts] = useState<FeedPost[]>(data.forYou);

  const followingPosts = useMemo(() => posts.filter((p) => data.followingUsernames.includes(p.username)), [posts, data.followingUsernames]);
  const shown = tab === "foryou" ? posts : followingPosts;

  return (
    <div className="mx-auto max-w-3xl px-4 pb-20 pt-2 md:px-6">
      {/* Masthead */}
      <header className="glass grain relative overflow-hidden rounded-3xl p-6">
        <div aria-hidden className="absolute -right-24 -top-24 size-72 rounded-full bg-accent/10 blur-3xl" />
        <div className="relative flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="font-display text-3xl font-semibold tracking-tight md:text-4xl">Community</h1>
            <p className="mt-1.5 text-sm text-text-2">Real action, shown off. Every proof chip on this feed was verified by the app.</p>
          </div>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-ink-2/70 px-3 py-1.5 text-xs font-medium text-text-3">
            <Users className="size-3.5 text-accent" aria-hidden /> {data.mode === "demo" ? "demo feed" : "live feed"}
          </span>
        </div>
      </header>

      <Composer viewer={data.viewer} shareableTasks={data.shareableTasks} mode={data.mode} onPosted={() => { /* server revalidate refreshes the RSC row above */ }} />

      {/* Tabs */}
      <div className="mt-6 grid grid-cols-2 gap-1 rounded-2xl border border-line bg-ink-2/70 p-1">
        {(
          [
            ["foryou", "For you"],
            ["following", `Following${data.followingUsernames.length ? ` · ${data.followingUsernames.length}` : ""}`],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setTab(id)}
            className={cn("rounded-xl py-2.5 text-sm font-semibold transition-colors", tab === id ? "bg-accent/15 text-accent" : "text-text-3 hover:text-text-2")}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Feed */}
      <div className="mt-4 space-y-4">
        <AnimatePresence initial={false}>
          {shown.map((post, i) => (
            <motion.div key={post.id} layout initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: Math.min(i * 0.04, 0.2) }}>
              <PostCard post={post} />
            </motion.div>
          ))}
        </AnimatePresence>
        {shown.length === 0 && (
          <div className="rounded-3xl border border-dashed border-line px-6 py-14 text-center">
            <p className="font-display text-lg font-semibold text-text-1">{tab === "following" ? "Your following feed is quiet" : "The feed is empty"}</p>
            <p className="mx-auto mt-1 max-w-sm text-sm text-text-3">
              {tab === "following" ? "Follow a few growers from the leaderboard or a profile — their verified work lands here." : "Be the first: share what you did today."}
            </p>
          </div>
        )}
      </div>
    </div>
  );
}

/* ── Composer ───────────────────────────────────────────────────────────── */

function Composer({ viewer, shareableTasks, mode, onPosted }: { viewer: CommunityData["viewer"]; shareableTasks: CommunityData["shareableTasks"]; mode: CommunityData["mode"]; onPosted: () => void }) {
  const [body, setBody] = useState("");
  const [visibility, setVisibility] = useState<"public" | "followers" | "private">("public");
  const [attached, setAttached] = useState<CommunityData["shareableTasks"][number] | null>(null);
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  const submit = () => {
    if (!body.trim() && !attached) return;
    setError(null);
    start(async () => {
      const r = await createPostAction({ body: body.trim() || null, visibility, taskId: attached?.id ?? null });
      if (!r.ok) return setError(r.error);
      setBody("");
      setAttached(null);
      setDone(true);
      window.setTimeout(() => setDone(false), 2200);
      onPosted();
    });
  };

  return (
    <div className="glass grain mt-5 rounded-3xl p-5">
      <div className="flex gap-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-full border border-line-strong bg-gradient-to-br from-ink-3 to-ink-2 text-xs font-bold uppercase text-accent">
          {viewer.username.slice(0, 2) || "·"}
        </span>
        <div className="min-w-0 flex-1">
          <textarea
            value={body}
            onChange={(e) => setBody(e.target.value.slice(0, 2000))}
            rows={2}
            placeholder="What did you do for the planet today?"
            className="w-full resize-none rounded-xl border border-line-strong bg-ink-1 px-4 py-3 text-sm leading-relaxed text-text-1 outline-none placeholder:text-text-3 focus:border-accent/50"
          />
          {attached && (
            <div className="mt-2 flex items-center gap-2 rounded-xl border border-accent/30 bg-accent/[0.07] px-3 py-2 text-xs">
              <ShieldCheck className="size-4 shrink-0 text-accent" aria-hidden />
              <span className="min-w-0 flex-1 truncate font-medium text-text-1">{attached.title}</span>
              <span className="tabular shrink-0 text-[var(--spark)]">+{formatSpark(attached.spark)}</span>
              <button type="button" onClick={() => setAttached(null)} className="shrink-0 text-text-3 hover:text-text-1" aria-label="Remove the attached task">
                ×
              </button>
            </div>
          )}
          <div className="mt-2.5 flex flex-wrap items-center gap-2">
            <div className="flex overflow-hidden rounded-lg border border-line">
              {(["public", "followers", "private"] as const).map((v) => (
                <button
                  key={v}
                  type="button"
                  onClick={() => setVisibility(v)}
                  className={cn("px-2.5 py-1.5 text-[0.6875rem] font-semibold capitalize", visibility === v ? "bg-accent/15 text-accent" : "text-text-3 hover:text-text-2")}
                >
                  {v}
                </button>
              ))}
            </div>
            {shareableTasks.length > 0 && !attached && (
              <select
                value=""
                onChange={(e) => {
                  const t = shareableTasks.find((x) => x.id === e.target.value);
                  if (t) setAttached(t);
                }}
                className="rounded-lg border border-line bg-ink-2 px-2.5 py-1.5 text-[0.6875rem] font-semibold text-text-2 outline-none"
                aria-label="Attach a verified task"
              >
                <option value="">Attach a verified task…</option>
                {shareableTasks.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.title} · +{t.spark}
                  </option>
                ))}
              </select>
            )}
            <span className="tabular ml-auto text-[0.625rem] text-text-3">{body.length}/2000</span>
            <button
              type="button"
              onClick={submit}
              disabled={pending || (!body.trim() && !attached)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-accent px-4 py-2 text-sm font-bold text-[var(--accent-ink)] transition-[filter] hover:brightness-110 disabled:opacity-40"
            >
              {pending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : done ? <ShieldCheck className="size-4" aria-hidden /> : <Send className="size-4" aria-hidden />}
              {pending ? "Posting…" : done ? "Shared" : "Share"}
            </button>
          </div>
          {error && <p className="mt-2 text-xs text-danger">{error}</p>}
          {mode === "demo" && <p className="mt-2 text-[0.625rem] text-text-3">Demo session — posts land in the wire when a backend is connected.</p>}
        </div>
      </div>
    </div>
  );
}

/* ── Post card ──────────────────────────────────────────────────────────── */

function PostCard({ post }: { post: FeedPost }) {
  const [liked, setLiked] = useState(post.viewerLiked);
  const [likes, setLikes] = useState(post.likeCount);
  const [comments, setComments] = useState<{ id: string; username: string; displayName: string; body: string; createdAt: string }[] | null>(null);
  const [open, setOpen] = useState(false);
  const [commentDraft, setCommentDraft] = useState("");
  const [reporting, setReporting] = useState(false);
  const [, start] = useTransition();

  const proof = post.media.find((m) => m.type === "task_proof" || m.title);

  const toggleLike = () => {
    setLiked((v) => !v);
    setLikes((n) => n + (liked ? -1 : 1));
    start(async () => {
      const r = await toggleLikeAction(post.id);
      if (!r.ok) {
        setLiked(liked);
        setLikes(post.likeCount);
        return;
      }
      setLiked(r.liked);
      setLikes(r.likeCount);
    });
  };

  const openComments = () => {
    setOpen((v) => !v);
    if (!open && comments === null) {
      void listCommentsAction(post.id).then((r) => {
        if (r.ok) setComments(r.comments);
        else setComments([]);
      });
    }
  };

  const sendComment = () => {
    const body = commentDraft.trim();
    if (!body) return;
    setCommentDraft("");
    start(async () => {
      const r = await addCommentAction({ postId: post.id, body });
      if (!r.ok) return;
      setComments((cs) => [...(cs ?? []), { id: `c-${Date.now()}`, username: "you", displayName: "You", body, createdAt: new Date().toISOString() }]);
    });
  };

  return (
    <article className="glass grain rounded-3xl p-5">
      <header className="flex items-center gap-3">
        <Link href={`/u/${post.username}`} className="flex min-w-0 flex-1 items-center gap-3">
          <span className="grid size-10 shrink-0 place-items-center rounded-full border border-line-strong bg-gradient-to-br from-ink-3 to-ink-2 text-xs font-bold uppercase text-accent">
            {post.displayName.slice(0, 2).toUpperCase()}
          </span>
          <span className="min-w-0">
            <span className="block truncate text-sm font-semibold text-text-1">{post.displayName}</span>
            <span className="block truncate text-xs text-text-3">@{post.username} · {timeShort(post.createdAt)}</span>
          </span>
        </Link>
        <button
          type="button"
          onClick={() => setReporting((v) => !v)}
          aria-label="Report this post"
          className={cn("rounded-lg p-1.5 transition-colors", reporting ? "bg-danger/10 text-danger" : "text-text-3 hover:bg-white/5 hover:text-text-2")}
        >
          <Flag className="size-4" />
        </button>
      </header>

      {post.body && <p className="mt-3 whitespace-pre-wrap text-[0.9375rem] leading-relaxed text-text-1">{post.body}</p>}

      {proof && (
        <div className="mt-3 flex items-center gap-3 rounded-2xl border p-3" style={{ borderColor: `color-mix(in oklab, ${CATEGORY_TINT[proof.category ?? "nature"]} 35%, transparent)`, background: `color-mix(in oklab, ${CATEGORY_TINT[proof.category ?? "nature"]} 8%, transparent)` }}>
          <span className="grid size-10 shrink-0 place-items-center rounded-xl" style={{ background: `color-mix(in oklab, ${CATEGORY_TINT[proof.category ?? "nature"]} 18%, transparent)`, color: CATEGORY_TINT[proof.category ?? "nature"] }}>
            <ShieldCheck className="size-5" aria-hidden />
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-semibold text-text-1">{proof.title}</p>
            <p className="flex items-center gap-1 text-xs" style={{ color: CATEGORY_TINT[proof.category ?? "nature"] }}>
              <ShieldCheck className="size-3" aria-hidden /> verified proof
            </p>
          </div>
          <div className="shrink-0 text-right">
            <p className="tabular flex items-center justify-end gap-1 text-sm font-bold text-[var(--spark)]">
              <Zap className="size-3.5" aria-hidden /> {formatSpark(proof.spark ?? 0)}
            </p>
            <p className="text-[0.625rem] text-text-3">{((proof.co2_grams ?? 0) / 1000).toFixed(1)} kg CO₂e</p>
          </div>
        </div>
      )}

      <footer className="mt-4 flex items-center gap-2">
        <button
          type="button"
          onClick={toggleLike}
          aria-pressed={liked}
          className={cn(
            "inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold transition-all",
            liked ? "border-[#ff6d8a]/40 bg-[#ff6d8a]/10 text-[#ff8da3]" : "border-line bg-ink-2/60 text-text-3 hover:text-text-2",
          )}
        >
          <Heart className={cn("size-3.5", liked && "fill-current")} aria-hidden /> {likes}
        </button>
        <button
          type="button"
          onClick={openComments}
          className="inline-flex items-center gap-1.5 rounded-full border border-line bg-ink-2/60 px-3 py-1.5 text-xs font-semibold text-text-3 transition-colors hover:text-text-2"
        >
          <MessageCircle className="size-3.5" aria-hidden /> {post.commentCount || comments?.length || 0}
        </button>
        <Pin className="ml-auto size-3.5 text-text-3/40" aria-hidden />
      </footer>

      <AnimatePresence>
        {reporting && (
          <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} className="overflow-hidden">
            <div className="mt-3 flex flex-wrap items-center gap-2 rounded-xl border border-danger/25 bg-danger/[0.06] p-3">
              <span className="text-xs font-semibold text-text-2">Report:</span>
              {["spam", "harassment", "misinformation", "other"].map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => {
                    void reportPostAction(post.id, r).then(() => setReporting(false));
                  }}
                  className="rounded-full border border-danger/30 px-2.5 py-1 text-[0.6875rem] font-semibold capitalize text-text-2 hover:bg-danger/10"
                >
                  {r}
                </button>
              ))}
            </div>
          </motion.div>
        )}
        {open && (
          <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} className="overflow-hidden">
            <div className="mt-3 space-y-2 border-t border-line pt-3">
              {comments === null ? (
                <p className="py-2 text-xs text-text-3">Loading comments…</p>
              ) : (
                comments.map((c) => (
                  <div key={c.id} className="rounded-xl bg-ink-2/50 px-3 py-2">
                    <p className="text-xs font-semibold text-text-2">
                      {c.displayName} <span className="font-normal text-text-3">· {timeShort(c.createdAt)}</span>
                    </p>
                    <p className="mt-0.5 text-sm text-text-1">{c.body}</p>
                  </div>
                ))
              )}
              <div className="flex gap-2">
                <input
                  value={commentDraft}
                  onChange={(e) => setCommentDraft(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && sendComment()}
                  placeholder="Add a comment…"
                  className="min-w-0 flex-1 rounded-xl border border-line-strong bg-ink-1 px-3 py-2 text-sm text-text-1 outline-none placeholder:text-text-3 focus:border-accent/50"
                />
                <button type="button" onClick={sendComment} disabled={!commentDraft.trim()} className="rounded-xl bg-accent/15 px-3 text-accent transition-colors hover:bg-accent/25 disabled:opacity-40" aria-label="Send comment">
                  <Send className="size-4" />
                </button>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </article>
  );
}

function timeShort(iso: string): string {
  const mins = Math.round((Date.now() - Date.parse(iso)) / 60_000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `${hrs}h`;
  return `${Math.round(hrs / 24)}d`;
}
