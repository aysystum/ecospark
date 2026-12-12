"use client";

import { useCallback, useEffect, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Newspaper, RefreshCw } from "lucide-react";
import type { NewsArticle, NewsResponse } from "@/app/api/news/route";
import { NewsCard } from "./NewsCard";
import { NewsReader } from "./NewsReader";
import { ECO_TOPICS, type TopicId } from "@/lib/news/topics";
import { cn } from "@/lib/cn";

/**
 * The Green Times — masthead, beat filters, a featured story and the wire
 * grid. Client-side over the server's cached GNews proxy: switch beats
 * without a page load, read in the in-app reader, retry honestly on errors.
 */

type LoadState = "loading" | "ready" | "error";

export function NewsView() {
  const [topic, setTopic] = useState<TopicId>("all");
  const [articles, setArticles] = useState<NewsArticle[]>([]);
  const [offline, setOffline] = useState(false);
  const [notice, setNotice] = useState("");
  const [state, setState] = useState<LoadState>("loading");
  const [reading, setReading] = useState<NewsArticle | null>(null);

  const load = useCallback(async (t: TopicId) => {
    try {
      const res = await fetch(`/api/news?topic=${t}`, { cache: "no-store" });
      if (!res.ok) throw new Error(String(res.status));
      const data = (await res.json()) as NewsResponse;
      setArticles(data.articles ?? []);
      setOffline(Boolean(data.offline));
      setNotice(data.degraded ? (data.message ?? "The wire is resting for a moment.") : "");
      setState("ready");
    } catch {
      setState("error");
    }
  }, []);

  // Deferred one frame: a synchronous fetch kick-off inside an effect sets
  // state during the same commit, which React renders twice.
  useEffect(() => {
    const id = requestAnimationFrame(() => void load(topic));
    return () => cancelAnimationFrame(id);
  }, [topic, load]);

  const featured = articles[0];
  const rest = articles.slice(1);

  return (
    <div className="mx-auto max-w-6xl px-4 pb-16 pt-6 md:px-6">
      {/* Masthead */}
      <header className="glass grain relative overflow-hidden rounded-3xl p-6 md:p-8">
        <div aria-hidden className="absolute -right-24 -top-24 size-72 rounded-full bg-accent/10 blur-3xl" />
        <div className="relative flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.2em] text-accent">The wire · refreshed every 10 minutes</p>
            <h1 className="mt-2 font-display text-4xl font-semibold tracking-tight md:text-5xl">
              The Green <span className="text-accent">Times</span>
            </h1>
            <p className="mt-3 max-w-xl text-sm leading-relaxed text-text-2">
              Real climate and environment stories from publishers around the world, rotating through ten green beats. Read here, finish there —
              full stories always belong to their publishers.
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              setState("loading");
              void load(topic);
            }}
            className="inline-flex items-center gap-2 rounded-xl border border-line bg-ink-2 px-3.5 py-2 text-xs font-semibold text-text-2 transition-colors hover:border-accent/40 hover:text-text-1"
          >
            <RefreshCw className={cn("size-3.5", state === "loading" && "animate-spin")} aria-hidden /> Refresh
          </button>
        </div>

        {/* Beat filters */}
        <nav aria-label="News beats" className="relative mt-6 flex flex-wrap gap-1.5">
          <TopicChip active={topic === "all"} onClick={() => setTopic("all")} label="All beats" />
          {ECO_TOPICS.map((t) => (
            <TopicChip key={t.id} active={topic === t.id} onClick={() => setTopic(t.id)} label={t.label} />
          ))}
        </nav>
      </header>

      {/* Body states */}
      {state === "loading" && <NewsSkeleton />}
      {state === "error" && (
        <div className="mt-6 rounded-3xl border border-danger/25 bg-danger/5 p-10 text-center">
          <Newspaper className="mx-auto size-8 text-danger/70" aria-hidden />
          <p className="mt-3 font-display text-lg font-semibold">The wire is unreachable</p>
          <p className="mt-1 text-sm text-text-2">GNews didn&apos;t answer. Try again in a moment.</p>
          <button
            type="button"
            onClick={() => {
              setState("loading");
              void load(topic);
            }}
            className="mt-5 inline-flex items-center gap-2 rounded-xl border border-line bg-ink-2 px-4 py-2 text-sm font-semibold text-text-2 hover:text-text-1"
          >
            <RefreshCw className="size-4" aria-hidden /> Retry
          </button>
        </div>
      )}
      {state === "ready" && articles.length === 0 && (
        <div className="mt-6 rounded-3xl border border-dashed border-line p-12 text-center">
          <Newspaper className="mx-auto size-8 text-text-3/60" aria-hidden />
          <p className="mt-3 font-display text-lg font-semibold">
            {offline ? "The wire isn't connected" : notice ? "The wire is resting" : "Nothing on this beat right now"}
          </p>
          <p className="mx-auto mt-1 max-w-md text-sm text-text-3">
            {offline
              ? "Set GNEWS_API_KEY on the server to bring The Green Times online. Every other part of EcoSpark keeps working."
              : notice || "GNews returned no stories for this beat — try another one."}
          </p>
          {notice && (
            <button
              type="button"
              onClick={() => {
              setState("loading");
              void load(topic);
            }}
              className="mt-5 inline-flex items-center gap-2 rounded-xl border border-line bg-ink-2 px-4 py-2 text-sm font-semibold text-text-2 hover:text-text-1"
            >
              <RefreshCw className="size-4" aria-hidden /> Retry
            </button>
          )}
        </div>
      )}
      {state === "ready" && articles.length > 0 && (
        <div className="mt-6">
          {featured && (
            <motion.div initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.4 }}>
              <NewsCard article={featured} onOpen={setReading} featured />
            </motion.div>
          )}
          <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <AnimatePresence initial={false}>
              {rest.map((a, i) => (
                <motion.div
                  key={a.url}
                  layout
                  className="h-full"
                  initial={{ opacity: 0, y: 12 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.3, delay: Math.min(i * 0.03, 0.24) }}
                >
                  <NewsCard article={a} onOpen={setReading} />
                </motion.div>
              ))}
            </AnimatePresence>
          </div>
        </div>
      )}

      <AnimatePresence>{reading && <NewsReader article={reading} onClose={() => setReading(null)} />}</AnimatePresence>
    </div>
  );
}

function TopicChip({ active, onClick, label }: { active: boolean; onClick: () => void; label: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        "rounded-full border px-3.5 py-1.5 text-xs font-semibold transition-all",
        active ? "border-accent/50 bg-accent/15 text-accent" : "border-line bg-ink-2/60 text-text-3 hover:border-accent/30 hover:text-text-2",
      )}
    >
      {label}
    </button>
  );
}

function NewsSkeleton() {
  return (
    <div className="mt-6 animate-pulse">
      <div className="h-56 rounded-3xl bg-ink-2 md:h-72" />
      <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {Array.from({ length: 6 }, (_, i) => (
          <div key={i} className="overflow-hidden rounded-2xl border border-line bg-ink-2">
            <div className="aspect-video bg-ink-3" />
            <div className="space-y-2 p-4">
              <div className="h-3 w-1/3 rounded bg-ink-3" />
              <div className="h-4 w-full rounded bg-ink-3" />
              <div className="h-4 w-2/3 rounded bg-ink-3" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
