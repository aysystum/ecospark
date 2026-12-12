"use client";

import { useEffect, useRef, useState } from "react";
import { ExternalLink, Newspaper, X } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { proxiedImage, timeAgo, topicLabel } from "@/components/news/NewsCard";
import type { NewsArticle } from "@/app/api/news/route";

/**
 * The in-app reader (V1's NewsModal, without the scraping): the wire preview —
 * photo, headline, the wire's standfirst — plus a clear hand-off to the
 * publisher. Full text belongs to them; we never pretend otherwise.
 */

const dateFmt = new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric" });

function wireDate(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : dateFmt.format(d);
}

export function NewsReader({ article, onClose }: { article: NewsArticle; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = `news-reader-${article.url.replace(/[^\w-]/g, "").slice(-24)}`;
  const [imageFailed, setImageFailed] = useState(false);

  useEffect(() => {
    ref.current?.showModal();
  }, []);

  const thumb = proxiedImage(article.image);
  const showImage = Boolean(thumb) && !imageFailed;
  const date = wireDate(article.publishedAt);

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onClose={onClose}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="m-auto w-[min(42rem,calc(100vw-2rem))] overflow-visible bg-transparent p-0 text-text-1 backdrop:bg-ink-0/80 backdrop:backdrop-blur-md open:animate-rise"
    >
      <div className="glass grain relative overflow-hidden rounded-[28px] shadow-[var(--shadow-float)]">
        <button
          type="button"
          onClick={onClose}
          className="absolute right-4 top-4 z-10 grid size-8 place-items-center rounded-lg bg-ink-0/60 text-text-2 backdrop-blur-sm transition-colors hover:bg-white/[0.08] hover:text-text-1"
          aria-label="Close the reader"
        >
          <X className="size-4" aria-hidden />
        </button>

        <div className="max-h-[calc(100dvh-6rem)] overflow-y-auto">
          {/* Hero: the publisher's photo or an honest gradient */}
          <div className="relative aspect-video overflow-hidden">
            {showImage ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={thumb ?? ""} alt="" referrerPolicy="no-referrer" onError={() => setImageFailed(true)} className="size-full object-cover" />
            ) : (
              <div aria-hidden className="grain grid size-full place-items-center bg-[linear-gradient(135deg,var(--ink-3),var(--ink-1)_55%,color-mix(in_oklab,var(--accent)_18%,var(--ink-1)))]">
                <Newspaper className="size-12 text-text-3/70" />
              </div>
            )}
            <div aria-hidden className="absolute inset-0 bg-[linear-gradient(180deg,transparent_55%,var(--ink-2))]" />
            <span className="absolute left-5 top-5 z-[2] rounded-full border border-line-strong bg-ink-0/70 px-2.5 py-1 text-[0.5625rem] font-bold uppercase tracking-[0.14em] text-accent backdrop-blur-sm">
              {topicLabel(article.topic)}
            </span>
          </div>

          <div className="px-5 pb-6 md:px-7 md:pb-8">
            {/* Meta */}
            <div className="mt-4 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-semibold text-text-3">
              <span className="rounded-full border border-line-strong bg-ink-1 px-2.5 py-1 text-text-2">{article.sourceName}</span>
              {date && (
                <>
                  <span aria-hidden>·</span>
                  <span>{date}</span>
                </>
              )}
              {article.publishedAt && (
                <>
                  <span aria-hidden>·</span>
                  <span>{timeAgo(article.publishedAt)}</span>
                </>
              )}
            </div>

            <h2 id={titleId} className="mt-3 font-display text-2xl font-semibold leading-snug tracking-tight text-text-1 md:text-[1.75rem]">
              {article.title}
            </h2>

            {article.description ? (
              <p className="mt-4 text-[0.9375rem] leading-relaxed text-text-2">{article.description}</p>
            ) : (
              <p className="mt-4 text-sm italic text-text-3">This wire item arrived without a preview.</p>
            )}

            <p className="mt-4 rounded-2xl border border-dashed border-line px-4 py-3 text-xs leading-relaxed text-text-3">
              Story preview via the wire. The full article belongs to {article.sourceName} — we link out rather than scrape.
            </p>

            <Button asChild className="mt-5 w-full py-3 font-semibold sm:w-auto">
              <a href={article.url} target="_blank" rel="noopener noreferrer">
                <ExternalLink className="size-4 shrink-0" aria-hidden />
                <span className="min-w-0 truncate">Read the full story at {article.sourceName}</span>
              </a>
            </Button>
          </div>
        </div>
      </div>
    </dialog>
  );
}
