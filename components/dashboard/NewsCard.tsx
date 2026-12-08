"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ArrowRight, ArrowUpRight, Newspaper, RefreshCw } from "lucide-react";
import type { NewsArticle, NewsResponse } from "@/app/api/news/route";
import { timeAgo } from "@/components/news/NewsCard";

/** loading → first paint; ready → a story; offline/degraded/error → honest empty states. */
type State = "loading" | "ready" | "offline" | "degraded" | "error";

/**
 * The dashboard's window onto The Green Times: the freshest story from the
 * server's cached wire, one click from the full paper. Empty state is honest
 * — offline means no key configured, degraded means the wire is throttled,
 * and both offer a real retry instead of an endless "Fetching…".
 */
export function NewsCard() {
  const [article, setArticle] = useState<NewsArticle | null>(null);
  const [state, setState] = useState<State>("loading");
  const [message, setMessage] = useState("");

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/news", { cache: "no-store" });
      if (!res.ok) throw new Error(String(res.status));
      const data = (await res.json()) as NewsResponse;
      if (data.offline) {
        setState("offline");
        return;
      }
      const first = data.articles?.[0] ?? null;
      setArticle(first);
      if (first) {
        setState("ready");
        return;
      }
      setMessage(data.message ?? "");
      setState(data.degraded ? "degraded" : "error");
    } catch {
      setArticle(null);
      setMessage("");
      setState("error");
    }
  }, []);

  // One frame late, on purpose: the effect then never sets state synchronously,
  // which is what keeps the first paint from cascading into a second render.
  useEffect(() => {
    const id = requestAnimationFrame(() => void load());
    return () => cancelAnimationFrame(id);
  }, [load]);

  return (
    <section className="panel flex h-full flex-col rounded-[var(--radius-xl)] p-5">
      <div className="flex items-center justify-between">
        <h2 className="flex items-center gap-2 text-sm font-medium">
          <Newspaper className="size-4 text-accent" aria-hidden /> Green Times
        </h2>
        <Link href="/news" className="rounded-md p-1 text-text-3 transition-colors hover:text-text-1" aria-label="Open the newsroom">
          <ArrowRight className="size-4" />
        </Link>
      </div>
      <div className="mt-4 flex flex-1 items-stretch">
        {article && state === "ready" ? (
          <Link href="/news" className="group flex flex-1 flex-col rounded-xl p-1 transition-colors hover:bg-white/[0.03]">
            <p className="line-clamp-3 text-sm font-medium leading-snug text-text-1">{article.title}</p>
            <p className="mt-auto flex items-center gap-1.5 pt-3 text-[0.6875rem] text-text-3">
              <span className="truncate">{article.sourceName}</span>
              {article.publishedAt && (
                <>
                  <span aria-hidden>·</span>
                  <span className="shrink-0">{timeAgo(article.publishedAt)}</span>
                </>
              )}
              <ArrowUpRight className="ml-auto size-3.5 shrink-0 text-accent transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5" aria-hidden />
            </p>
          </Link>
        ) : state === "loading" ? (
          <div className="flex flex-1 flex-col justify-center gap-2" aria-live="polite">
            <span className="sr-only">Fetching the latest green stories</span>
            <div className="h-3 w-4/5 animate-pulse rounded bg-ink-3" />
            <div className="h-3 w-3/5 animate-pulse rounded bg-ink-3" />
            <div className="mt-2 h-2.5 w-2/5 animate-pulse rounded bg-ink-3/70" />
          </div>
        ) : (
          <div className="flex flex-1 flex-col justify-center gap-2" aria-live="polite">
            <p className="text-xs leading-relaxed text-text-3">
              {state === "offline"
                ? "The wire isn't connected yet — a GNews key brings the newsroom online."
                : state === "degraded"
                  ? message || "The wire is resting for a moment."
                  : "The wire is unreachable right now."}
            </p>
            {state !== "offline" && (
              <button
                type="button"
                onClick={() => {
                  setState("loading");
                  void load();
                }}
                className="inline-flex w-fit items-center gap-1.5 rounded-md border border-line px-2 py-1 text-[0.6875rem] font-semibold text-text-3 transition-colors hover:border-accent/40 hover:text-text-1"
              >
                <RefreshCw className="size-3" aria-hidden /> Retry
              </button>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
