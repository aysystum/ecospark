"use client";

import Image from "next/image";
import Link from "next/link";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import {
  ArrowUpLeftSquare, ChevronLeft, ChevronRight, Film, Heart, ImagePlus, Loader2, Lock, MessageCircle,
  Eye, Pin, Rocket, Search, Send, ShieldCheck, Sparkles, Users, X, Zap,
} from "lucide-react";
import { addCommentAction, boostPostAction, createPostAction, listCommentsAction, recordPostViewAction, reportPostAction, toggleLikeAction } from "@/app/(app)/community/actions";
import { BOOST_TIERS } from "@/lib/community/boosts";
import { uploadImageAction } from "@/app/(app)/tasks/actions";
import { Avatar } from "@/components/ui/Avatar";
import { Button } from "@/components/ui/Button";
import type { CommunityData, FeedPost } from "@/lib/data/community";
import { formatSpark } from "@/lib/economy/format";
import { resolveMedia } from "@/lib/media";
import { cn } from "@/lib/cn";

/**
 * The community (§2): feed-first, dense but breathable — X's composer and
 * information rhythm, Instagram-style media grids with a lightbox, real
 * search with debounce. Every write goes through server RPCs; media rides
 * the public bucket under the poster's own folder.
 */

const CATEGORY_TINT: Record<string, string> = {
  energy: "var(--cat-energy)", water: "var(--cat-water)", waste: "var(--cat-waste)", transport: "var(--cat-transport)",
  food: "var(--cat-food)", nature: "var(--cat-nature)", community: "var(--cat-community)", learning: "var(--cat-learning)",
};

type MediaItem = { type?: string; url?: string; w?: number; h?: number };

export function CommunityView({ data }: { data: CommunityData }) {
  const [tab, setTab] = useState<"foryou" | "following">("foryou");
  const [posts, setPosts] = useState<FeedPost[]>(data.forYou);
  const [composing, setComposing] = useState(false);
  const [lightbox, setLightbox] = useState<{ items: MediaItem[]; index: number; post: FeedPost } | null>(null);
  const reduce = useReducedMotion();

  const followingPosts = useMemo(() => posts.filter((p) => data.followingUsernames.includes(p.username)), [posts, data.followingUsernames]);
  const shown = tab === "foryou" ? posts : followingPosts;

  // New-content marker: the server inserts ahead of this ref when the
  // composer succeeds, and the chip animates in.
  const [freshCount, setFreshCount] = useState(0);

  async function onPosted() {
    // Optimistic: the composer appends its own post; this hard refresh keeps ranks honest.
    setFreshCount((n) => n + 1);
    window.setTimeout(() => setFreshCount(0), 2600);
  }

  return (
    <div className="relative mx-auto max-w-3xl px-4 pb-20 pt-2 md:px-6">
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
        <FeedSearch />
      </header>

      {/* Composer trigger (the modal does the composing) */}
      <button
        type="button"
        onClick={() => setComposing(true)}
        className="glass grain mt-5 flex w-full items-center gap-3 rounded-3xl p-4 text-left transition-colors hover:border-line-strong"
        aria-label="Open the post composer"
      >
        <Avatar username={data.viewer.username} avatarUrl={data.viewer.avatarUrl} size="md" />
        <span className="flex-1 rounded-xl border border-line bg-ink-2/60 px-4 py-2.5 text-sm text-text-3">What did you do for the planet today?</span>
        <span className="inline-flex items-center gap-1.5 rounded-xl bg-accent px-4 py-2 text-sm font-bold text-[var(--accent-ink)]">
          <Sparkles className="size-4" aria-hidden /> Post
        </span>
      </button>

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

      <AnimatePresence>
        {freshCount > 0 && (
          <motion.div initial={{ opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} className="pointer-events-none sticky top-2 z-10 mt-3 flex justify-center">
            <span className="rounded-full bg-accent px-3.5 py-1.5 text-xs font-bold text-[var(--accent-ink)] shadow-[0_8px_30px_var(--accent-glow)]">Your post is live</span>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Feed */}
      <div className="mt-4 space-y-4">
        <AnimatePresence initial={false}>
          {shown.map((post, i) => (
            <motion.div key={post.id} layout={!!reduce ? false : true} initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: Math.min(i * 0.04, 0.2) }}>
              <PostCard post={post} onOpenLightbox={(idx) => setLightbox({ items: post.media, index: idx, post })} />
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

      <AnimatePresence>
        {composing && <ComposerModal data={data} onClose={() => setComposing(false)} />}
        {lightbox && <Lightbox state={lightbox} onClose={() => setLightbox(null)} />}
      </AnimatePresence>
    </div>
  );
}

/* ── Search ─────────────────────────────────────────────────────────────── */

function FeedSearch() {
  const [q, setQ] = useState("");
  const [results, setResults] = useState<{ people: { username: string; displayName: string; avatarUrl: string | null; tier: number }[] } | null>(null);
  const [open, setOpen] = useState(false);
  const timer = useRef<number | null>(null);

  useEffect(() => () => { if (timer.current) window.clearTimeout(timer.current); }, []);

  const onChange = (v: string) => {
    setQ(v);
    setOpen(v.trim().length >= 2);
    if (timer.current) window.clearTimeout(timer.current);
    if (v.trim().length < 2) return setResults(null);
    timer.current = window.setTimeout(async () => {
      const r = await fetch(`/api/community/search?q=${encodeURIComponent(v.trim())}`).then((x) => (x.ok ? x.json() : null)).catch(() => null);
      setResults(r);
    }, 220);
  };

  return (
    <div className="relative mt-4">
      <div className="flex items-center gap-2 rounded-xl border border-line bg-ink-1/80 px-3">
        <Search className="size-4 text-text-3" aria-hidden />
        <input
          value={q}
          onChange={(e) => onChange(e.target.value)}
          placeholder="Search people and posts…"
          className="w-full bg-transparent py-2.5 text-sm outline-none placeholder:text-text-3"
          aria-label="Search the community"
        />
        {q && (
          <button type="button" onClick={() => { setQ(""); setResults(null); setOpen(false); }} aria-label="Clear search">
            <X className="size-4 text-text-3 hover:text-text-1" />
          </button>
        )}
      </div>
      {results?.people?.length ? (
        <ul className="glass absolute inset-x-0 top-12 z-20 space-y-1 rounded-2xl border border-line-strong p-2">
          {results.people.slice(0, 6).map((p) => (
            <li key={p.username}>
              <Link href={`/u/${p.username}`} onClick={() => setOpen(false)} className="flex items-center gap-3 rounded-xl px-2.5 py-2 hover:bg-white/[0.05]">
                <Avatar username={p.username} displayName={p.displayName} avatarUrl={p.avatarUrl} size="sm" />
                <span className="min-w-0">
                  <span className="block truncate text-sm font-semibold">{p.displayName}</span>
                  <span className="block truncate text-xs text-text-3">@{p.username}</span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

/* ── Composer modal (§2.2) ──────────────────────────────────────────────── */

function ComposerModal({ data, onClose }: { data: CommunityData; onClose: () => void }) {
  const reduce = useReducedMotion();
  const [body, setBody] = useState("");
  const [visibility, setVisibility] = useState<"public" | "followers" | "private">("public");
  const [attached, setAttached] = useState<CommunityData["shareableTasks"][number] | null>(null);
  const [media, setMedia] = useState<{ path: string; w: number; h: number }[]>([]);
  const [previews, setPreviews] = useState<{ path: string; url: string }[]>([]);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const areaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !pending && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, pending]);
  // Focus only: the body already initialises empty, so resetting it here was a
  // redundant state write during mount.
  useEffect(() => {
    areaRef.current?.focus();
  }, []);

  async function pickFiles(fs: FileList | null) {
    if (!fs?.length) return;
    setUploadError(null);
    setUploading(true);
    for (const f of Array.from(fs).slice(0, 5 - media.length)) {
      if (!f.type.startsWith("image/")) continue;
      try {
        const fd = new FormData();
        fd.set("kind", "post-media");
        fd.set("file", f, "m.jpg");
        const r = await uploadImageAction(fd);
        if (!r.ok) setUploadError(r.error);
        else {
          setMedia((xs) => [...xs, { path: r.path, w: r.width, h: r.height }]);
          setPreviews((xs) => [...xs, { path: r.path, url: URL.createObjectURL(f) }]);
        }
      } catch {
        setUploadError("One of the photos didn't upload.");
      }
    }
    setUploading(false);
  }

  function removeMedia(idx: number) {
    setMedia((xs) => xs.filter((_, i) => i !== idx));
    setPreviews((xs) => {
      const gone = xs[idx];
      if (gone) URL.revokeObjectURL(gone.url);
      return xs.filter((_, i) => i !== idx);
    });
  }

  const submit = () =>
    start(async () => {
      setError(null);
      const r = await createPostAction({ body: body.trim() || null, visibility, taskId: attached?.id ?? null, media });
      if (!r.ok) return setError(r.error);
      setDone(true);
      window.setTimeout(onClose, 900);
    });

  const ready = body.trim().length > 0 || attached || media.length > 0;

  return (
    <motion.div
      className="fixed inset-0 z-[70] flex items-end justify-center bg-ink-0/70 backdrop-blur-md sm:items-center sm:p-4"
      initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
      onClick={(e) => e.target === e.currentTarget && !pending && onClose()}
    >
      <motion.div
        role="dialog" aria-modal="true" aria-labelledby="composer-title"
        initial={reduce ? false : { y: 60, opacity: 0, scale: 0.98 }} animate={{ y: 0, opacity: 1, scale: 1 }} exit={reduce ? undefined : { y: 40, opacity: 0 }}
        transition={{ type: "spring", stiffness: 300, damping: 30 }}
        className="relative max-h-[92dvh] w-full max-w-xl overflow-y-auto rounded-t-[28px] border border-line-strong bg-ink-1 p-5 shadow-[var(--shadow-float)] sm:rounded-[28px]"
      >
        <header className="flex items-center justify-between">
          <h2 id="composer-title" className="font-display text-lg font-semibold">New post</h2>
          <button onClick={onClose} disabled={pending} className="grid size-9 place-items-center rounded-xl text-text-3 hover:bg-white/[0.06] hover:text-text-1" aria-label="Close composer">
            <X className="size-4" />
          </button>
        </header>

        {done ? (
          <div className="py-14 text-center">
            <span className="mx-auto grid size-14 place-items-center rounded-full bg-accent text-accent-ink"><ShieldCheck className="size-7" aria-hidden /></span>
            <p className="mt-4 font-display text-xl font-semibold">Shared</p>
            <p className="mt-1 text-sm text-text-3">It lands in the feed the moment moderation clears it.</p>
          </div>
        ) : (
          <>
            <div className="mt-4 flex gap-3">
              <Avatar username={data.viewer.username} avatarUrl={data.viewer.avatarUrl} size="md" />
              <textarea
                ref={areaRef}
                value={body}
                onChange={(e) => setBody(e.target.value.slice(0, 2000))}
                rows={4}
                placeholder="What did you do for the planet today?"
                className="w-full resize-none rounded-xl border border-line-strong bg-ink-2 px-4 py-3 text-sm leading-relaxed outline-none placeholder:text-text-3 focus:border-accent/50"
                aria-label="Post text"
              />
            </div>

            {/* Attached task chip */}
            {attached && (
              <div className="mt-3 flex items-center gap-2 rounded-xl border border-accent/30 bg-accent/[0.07] px-3 py-2 text-xs">
                <ShieldCheck className="size-4 shrink-0 text-accent" aria-hidden />
                <span className="min-w-0 flex-1 truncate font-medium">{attached.title}</span>
                <span className="tabular shrink-0 text-[var(--spark)]">+{formatSpark(attached.spark)}</span>
                <button onClick={() => setAttached(null)} aria-label="Remove attached task" className="shrink-0 text-text-3 hover:text-text-1">×</button>
              </div>
            )}

            {/* Media previews */}
            {previews.length > 0 && (
              <div className={cn("mt-3 grid gap-2", previews.length === 1 ? "grid-cols-1" : "grid-cols-2")}>
                {previews.map((p, i) => (
                  <div key={p.path} className="relative overflow-hidden rounded-xl border border-line">
                    <Image src={p.url} alt="" width={400} height={300} unoptimized className="h-32 w-full object-cover" />
                    <button onClick={() => removeMedia(i)} className="absolute right-2 top-2 grid size-7 place-items-center rounded-lg bg-ink-0/80 text-xs hover:text-danger" aria-label="Remove photo">
                      <X className="size-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
            {uploading && (
              <div className="mt-3 flex h-20 items-center justify-center rounded-xl border border-dashed border-line-strong text-text-3">
                <Loader2 className="size-5 animate-spin" aria-hidden />
              </div>
            )}
            {uploadError && <p className="mt-2 text-xs text-danger">{uploadError}</p>}

            <div className="mt-3 flex flex-wrap items-center gap-2">
              <input ref={fileRef} type="file" accept="image/*" multiple max={5} className="sr-only" onChange={(e) => void pickFiles(e.target.files)} aria-label="Attach photos" />
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                disabled={media.length >= 5}
                className="inline-flex items-center gap-1.5 rounded-lg border border-line px-2.5 py-1.5 text-[0.6875rem] font-semibold text-text-2 transition-colors hover:border-accent/40 hover:text-text-1 disabled:opacity-40"
              >
                <ImagePlus className="size-3.5" aria-hidden /> Photo{media.length > 0 ? ` · ${media.length}/5` : ""}
              </button>
              {data.shareableTasks.length > 0 && !attached && (
                <select
                  value=""
                  onChange={(e) => {
                    const t = data.shareableTasks.find((x) => x.id === e.target.value);
                    if (t) setAttached(t);
                  }}
                  className="rounded-lg border border-line bg-ink-2 px-2.5 py-1.5 text-[0.6875rem] font-semibold text-text-2 outline-none"
                  aria-label="Attach a verified task"
                >
                  <option value="">Attach a verified task…</option>
                  {data.shareableTasks.map((t) => (
                    <option key={t.id} value={t.id}>{t.title} · +{t.spark}</option>
                  ))}
                </select>
              )}
              <div className="ml-auto flex overflow-hidden rounded-lg border border-line">
                {(["public", "followers", "private"] as const).map((v) => (
                  <button key={v} type="button" onClick={() => setVisibility(v)} className={cn("px-2.5 py-1.5 text-[0.6875rem] font-semibold capitalize", visibility === v ? "bg-accent/15 text-accent" : "text-text-3 hover:text-text-2")}>
                    {v}
                  </button>
                ))}
              </div>
              <span className="tabular text-[0.625rem] text-text-3">{body.length}/2000</span>
              <button
                type="button"
                onClick={submit}
                disabled={pending || !ready}
                className="inline-flex items-center gap-1.5 rounded-xl bg-accent px-4 py-2 text-sm font-bold text-[var(--accent-ink)] transition-[filter] hover:brightness-110 disabled:opacity-40"
              >
                {pending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Send className="size-4" aria-hidden />}
                {pending ? "Posting…" : "Post"}
              </button>
            </div>
            {error && <p className="mt-2 text-xs text-danger">{error}</p>}
            {data.mode === "demo" && <p className="mt-2 text-[0.625rem] text-text-3">Demo session — posts land in the wire when a backend is connected.</p>}
          </>
        )}
      </motion.div>
    </motion.div>
  );
}

/* ── Post card ──────────────────────────────────────────────────────────── */

function PostCard({ post, onOpenLightbox }: { post: FeedPost; onOpenLightbox: (index: number) => void }) {
  const [liked, setLiked] = useState(post.viewerLiked);
  const [likes, setLikes] = useState(post.likeCount);
  const [comments, setComments] = useState<{ id: string; username: string; displayName: string; avatarUrl?: string | null; body: string; createdAt: string }[] | null>(null);
  const [open, setOpen] = useState(false);
  const [commentDraft, setCommentDraft] = useState("");
  const [reporting, setReporting] = useState(false);
  const [boostOpen, setBoostOpen] = useState(false);
  const [viewCount, setViewCount] = useState(post.viewCount);
  const [boostCount, setBoostCount] = useState(post.boostCount);
  const [boostedUntil, setBoostedUntil] = useState(post.boostedUntil);
  const [boostBusy, setBoostBusy] = useState<number | null>(null);
  const [, start] = useTransition();

  // Count one view per member per post. The server de-dupes, so a refresh or a
  // remount cannot inflate it; the local counter only moves when it did.
  useEffect(() => {
    if (!open) return;
    void recordPostViewAction(post.id).then((r) => {
      if (r.ok) setViewCount((n) => n + 1);
    });
  }, [open, post.id]);

  const images = post.media.filter((m) => m.type === "image" && m.url) as MediaItem[];
  const proof = post.media.find((m) => m.type === "task_proof" || (m.title && !m.url));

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
      // The action returns the stored row with its author, so the bubble shows
      // the member's own name, handle and photo from the first paint.
      setComments((cs) => [...(cs ?? []), r.comment]);
    });
  };

  return (
    <article className="glass grain rounded-3xl p-5">
      <header className="flex items-center gap-3">
        <Link href={`/u/${post.username}`} className="flex min-w-0 flex-1 items-center gap-3">
          <Avatar username={post.username} displayName={post.displayName} avatarUrl={post.avatarUrl} size="md" />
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
          <ArrowUpLeftSquare className="size-4" />
        </button>
      </header>

      {post.body && <p className="mt-3 whitespace-pre-wrap text-[0.9375rem] leading-relaxed text-text-1">{post.body}</p>}

      {/* Media grid (§2.3): Instagram-style, opens the lightbox, zero layout shift */}
      {images.length > 0 && (
        <MediaGrid items={images} onOpen={onOpenLightbox} />
      )}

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
            "inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold transition-all active:scale-95",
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
        <button
          type="button"
          onClick={() => setBoostOpen((v) => !v)}
          aria-expanded={boostOpen}
          aria-label={boostedUntil ? "Boost this post again" : "Boost this post"}
          className={cn(
            "inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold transition-colors",
            boostedUntil ? "border-[var(--spark)]/40 bg-[var(--spark)]/10 text-[var(--spark)]" : "border-line bg-ink-2/60 text-text-3 hover:text-text-2",
          )}
        >
          <Rocket className="size-3.5" aria-hidden /> {boostCount > 0 ? boostCount : "Boost"}
        </button>
        <span className="ml-auto inline-flex items-center gap-1 text-[0.6875rem] tabular text-text-3" title="People who have opened this post">
          <Eye className="size-3.5" aria-hidden /> {viewCount.toLocaleString()}
        </span>
      </footer>

      <AnimatePresence>
        {boostOpen && (
          <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} className="overflow-hidden">
            <div className="mt-3 rounded-xl border border-[var(--spark)]/25 bg-[var(--spark)]/[0.05] p-3">
              <p className="text-xs font-semibold text-text-1">Lift this post in the feed</p>
              <p className="mt-0.5 text-[0.6875rem] leading-relaxed text-text-3">
                You pay from your own Spark; the author receives nothing. A boosted post sits higher for everyone while it runs.
                {boostedUntil && <span className="ml-1 text-[var(--spark)]">Already live until {new Date(boostedUntil).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric" })}.</span>}
              </p>
              <div className="mt-2.5 flex flex-wrap gap-1.5">
                {BOOST_TIERS.map((t) => (
                  <button
                    key={t.hours}
                    type="button"
                    disabled={boostBusy !== null}
                    onClick={() => {
                      setBoostBusy(t.hours);
                      start(async () => {
                        const r = await boostPostAction({ postId: post.id, hours: t.hours });
                        setBoostBusy(null);
                        if (!r.ok) { setBoostOpen(false); return; }
                        setBoostCount(r.boostCount);
                        setBoostedUntil(r.boostedUntil);
                        setBoostOpen(false);
                      });
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--spark)]/30 bg-ink-1 px-2.5 py-1.5 text-[0.6875rem] font-semibold text-text-2 transition-colors hover:border-[var(--spark)]/60 hover:text-text-1 disabled:opacity-50"
                  >
                    {boostBusy === t.hours ? <Loader2 className="size-3 animate-spin" aria-hidden /> : <Zap className="size-3 text-[var(--spark)]" aria-hidden />}
                    {t.label} · {formatSpark(t.spark)}
                  </button>
                ))}
              </div>
            </div>
          </motion.div>
        )}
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
                  <div key={c.id} className="flex gap-2.5 rounded-xl bg-ink-2/50 px-3 py-2">
                    <Avatar username={c.username} displayName={c.displayName} avatarUrl={c.avatarUrl ?? null} size="xs" />
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-text-2">
                        <Link href={`/u/${c.username}`} className="hover:underline">{c.displayName}</Link>{" "}
                        <span className="font-normal text-text-3">@{c.username} · {timeShort(c.createdAt)}</span>
                      </p>
                      <p className="mt-0.5 text-sm text-text-1">{c.body}</p>
                    </div>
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

/* ── Media grid + lightbox ──────────────────────────────────────────────── */

function MediaGrid({ items, onOpen }: { items: MediaItem[]; onOpen: (index: number) => void }) {
  if (items.length === 0) return null;
  const layout = items.length === 1 ? ["grid-cols-1"] : items.length === 2 ? ["grid-cols-2"] : items.length === 3 ? ["grid-cols-2", "col-span-2 grid-cols-1"] : ["grid-cols-2"];
  return (
    <div className={cn("mt-3 grid gap-1.5 overflow-hidden rounded-2xl", layout[0])} role="group" aria-label={`${items.length} photo${items.length === 1 ? "" : "s"}`}>
      {items.slice(0, 4).map((m, i) => {
        const url = resolveMedia(m.url) ?? "";
        return (
          <button key={i} type="button" onClick={() => onOpen(i)} className={cn("group relative overflow-hidden", items.length === 3 && i === 0 && "col-span-2")} aria-label={`Open photo ${i + 1}`}>
            <Image
              src={url}
              alt=""
              width={m.w ?? 800}
              height={m.h ?? 600}
              sizes="(max-width: 768px) 100vw, 640px"
              className="w-full object-cover transition-transform duration-300 group-hover:scale-[1.02]"
              style={{ aspectRatio: `${m.w ?? 800} / ${m.h ?? 600}` }}
            />
            {i === 3 && items.length > 4 && (
              <span className="absolute inset-0 grid place-items-center bg-ink-0/60 font-display text-2xl font-bold">+{items.length - 4}</span>
            )}
          </button>
        );
      })}
    </div>
  );
}

function Lightbox({ state, onClose }: { state: { items: MediaItem[]; index: number; post: FeedPost }; onClose: () => void }) {
  const [index, setIndex] = useState(state.index);
  const reduce = useReducedMotion();
  const next = useCallback(() => setIndex((i) => (i + 1) % state.items.length), [state.items.length]);
  const prev = useCallback(() => setIndex((i) => (i - 1 + state.items.length) % state.items.length), [state.items.length]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      if (e.key === "ArrowRight") next();
      if (e.key === "ArrowLeft") prev();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [next, onClose, prev]);

  const url = resolveMedia(state.items[index]?.url) ?? "";

  return (
    <motion.div
      className="fixed inset-0 z-[80] flex items-center justify-center bg-ink-0/95 backdrop-blur-sm"
      initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
      onClick={(e) => e.target === e.currentTarget && onClose()}
      role="dialog" aria-modal="true" aria-label="Photo viewer"
    >
      <button onClick={onClose} className="absolute right-4 top-4 grid size-10 place-items-center rounded-full bg-white/5 hover:bg-white/10" aria-label="Close viewer">
        <X className="size-5" />
      </button>
      {state.items.length > 1 && (
        <>
          <button onClick={(e) => { e.stopPropagation(); prev(); }} className="absolute left-3 top-1/2 grid size-11 -translate-y-1/2 place-items-center rounded-full bg-white/5 hover:bg-white/10" aria-label="Previous photo">
            <ChevronLeft className="size-5" />
          </button>
          <button onClick={(e) => { e.stopPropagation(); next(); }} className="absolute right-3 top-1/2 grid size-11 -translate-y-1/2 place-items-center rounded-full bg-white/5 hover:bg-white/10" aria-label="Next photo">
            <ChevronRight className="size-5" />
          </button>
        </>
      )}
      <motion.figure
        key={index}
        initial={reduce ? false : { opacity: 0, scale: 0.96 }} animate={{ opacity: 1, scale: 1 }}
        transition={{ duration: 0.2 }}
        className="max-h-[86dvh] max-w-[92vw]"
        onClick={(e) => e.stopPropagation()}
      >
        <Image src={url} alt="" width={state.items[index]?.w ?? 1600} height={state.items[index]?.h ?? 1200} unoptimized className="max-h-[80dvh] w-auto rounded-2xl object-contain" />
        <figcaption className="mt-3 flex items-center gap-2 text-xs text-text-3">
          <Avatar username={state.post.username} displayName={state.post.displayName} avatarUrl={state.post.avatarUrl} size="xs" />
          <Link href={`/u/${state.post.username}`} onClick={onClose} className="font-semibold text-text-1 hover:underline">@{state.post.username}</Link>
          <span>· {timeShort(state.post.createdAt)} · {index + 1} of {state.items.length}</span>
        </figcaption>
      </motion.figure>
    </motion.div>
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
