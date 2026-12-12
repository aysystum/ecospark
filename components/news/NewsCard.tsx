"use client";

import { useState } from "react";
import { ArrowRight, Newspaper } from "lucide-react";
import { cn } from "@/lib/cn";
import { ECO_TOPICS } from "@/lib/news/topics";
import type { NewsArticle } from "@/app/api/news/route";

/**
 * One story of The Green Times. Publisher photos come from arbitrary hosts,
 * so <img> (not next/image) with an honest gradient fallback — a missing
 * image never breaks the card.
 */

export function topicLabel(id: string): string {
  return ECO_TOPICS.find((t) => t.id === id)?.label ?? id;
}

/** "12m ago" / "3h ago" / "2d ago", falling back to a short date for old wire copy. */
export function timeAgo(iso: string | null): string {
  if (!iso) return "";
  const mins = Math.round((Date.now() - Date.parse(iso)) / 60_000);
  if (!Number.isFinite(mins)) return "";
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.round(hrs / 24);
  if (days < 30) return `${days}d ago`;
  return new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

/**
 * Publisher CDNs commonly refuse a cross-site referrer, so a direct `<img>`
 * renders as a broken slot even though the bytes are fetchable. Routing the
 * thumbnail through our own proxy (which sends no referrer) makes it render,
 * and the edge cache makes the second view free.
 */
export function proxiedImage(url: string | null | undefined): string | null {
  if (!url) return null;
  return `/api/news/image?src=${encodeURIComponent(url)}`;
}

export function NewsCard({ article, onOpen, featured = false }: { article: NewsArticle; onOpen: (article: NewsArticle) => void; featured?: boolean }) {
  // Which URL failed, not a boolean: a new story resets the state by simply
  // differing from the failed one, with no effect and no extra render.
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const thumb = proxiedImage(article.image);
  const showImage = Boolean(thumb) && failedSrc !== thumb;

  return (
    <button
      type="button"
      onClick={() => onOpen(article)}
      className={cn(
        "group relative flex h-full w-full cursor-pointer flex-col overflow-hidden rounded-2xl border border-line bg-ink-2 text-left transition-colors duration-300 hover:border-accent/40",
        featured && "rounded-3xl md:h-[300px] md:flex-row",
      )}
    >
      {/* Media: the publisher's photo, or a gradient block that never breaks */}
      <div
        className={cn(
          "relative w-full shrink-0 overflow-hidden bg-ink-3",
          featured ? "aspect-[16/9] md:aspect-auto md:h-[300px] md:w-[44%]" : "aspect-[16/10]",
        )}
      >
        {showImage ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={thumb ?? ""}
            alt=""
            loading="lazy"
            referrerPolicy="no-referrer"
            onError={() => setFailedSrc(thumb ?? "")}
            className="size-full object-cover transition-transform duration-500 ease-[var(--ease-out-expo)] group-hover:scale-[1.04]"
          />
        ) : (
          <div aria-hidden className="grain grid size-full place-items-center bg-[linear-gradient(135deg,var(--ink-3),var(--ink-1)_55%,color-mix(in_oklab,var(--accent)_16%,var(--ink-1)))]">
            <Newspaper className={cn("text-text-3/70", featured ? "size-10" : "size-7")} />
          </div>
        )}
        <span className="absolute left-3 top-3 z-[2] rounded-full border border-line-strong bg-ink-0/70 px-2.5 py-1 text-[0.5625rem] font-bold uppercase tracking-[0.14em] text-accent backdrop-blur-sm">
          {topicLabel(article.topic)}
        </span>
      </div>

      {/* Body */}
      <div className={cn("flex min-w-0 flex-1 flex-col p-4", featured && "p-5 md:p-6")}>
        <div className="flex items-center gap-2 text-[0.6875rem] font-semibold text-text-3">
          <span className="truncate">{article.sourceName}</span>
          {article.publishedAt && (
            <>
              <span aria-hidden>·</span>
              <span className="shrink-0">{timeAgo(article.publishedAt)}</span>
            </>
          )}
        </div>
        <span
          className={cn(
            "mt-2 block font-display font-semibold leading-snug tracking-tight text-text-1",
            featured ? "line-clamp-3 text-lg md:text-2xl" : "line-clamp-3 text-sm",
          )}
        >
          {article.title}
        </span>
        <span
          className={cn(
            "mt-2 block leading-relaxed text-text-3",
            featured ? "line-clamp-3 min-h-[3.6rem] text-sm text-text-2" : "line-clamp-2 min-h-[2.2rem] text-xs",
          )}
        >
          {article.description || "\u00A0"}
        </span>
        {!featured && (
          <span className="mt-auto inline-flex items-center gap-1 pt-3 text-[0.6875rem] font-semibold text-text-3 transition-colors group-hover:text-accent">
            Read <ArrowRight className="size-3 transition-transform group-hover:translate-x-0.5" aria-hidden />
          </span>
        )}
        {featured && (
          <span className="mt-auto inline-flex items-center gap-1.5 pt-4 text-xs font-semibold text-accent">
            Open the reader <ArrowRight className="size-3.5 transition-transform duration-300 group-hover:translate-x-0.5" aria-hidden />
          </span>
        )}
      </div>
    </button>
  );
}
