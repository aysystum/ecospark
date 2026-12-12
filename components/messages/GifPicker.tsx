"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { motion, useReducedMotion } from "motion/react";
import { Search, Sticker, X } from "lucide-react";
import { cn } from "@/lib/cn";
import { listGifPacksAction, type GifPack, type GifSticker } from "@/app/(app)/messages/actions";
import type { MessageAttachment } from "@/lib/data/messages";

/**
 * The composer's sticker picker. Packs come from the admin-curated catalog
 * (gif_catalog via listGifPacksAction) — the same source /api/gifs serves,
 * so a console change reaches every composer without a deploy. Opening is a
 * plain popover above the composer button: Escape closes it, a click outside
 * closes it, and each sticker is a real button with its label as the name.
 */
export function GifPicker({
  onPick,
  onClose,
  disabled,
}: {
  onPick: (attachment: MessageAttachment) => void;
  onClose: () => void;
  disabled?: boolean;
}) {
  const reduce = useReducedMotion();
  const [packs, setPacks] = useState<GifPack[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  // Fetch once per open; the panel is mounted only while it is visible.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const r = await listGifPacksAction();
      if (cancelled) return;
      if (r.ok) setPacks(r.packs);
      else setError(r.error);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  // Escape and outside clicks both dismiss the popover.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    const onDown = (e: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) onClose();
    };
    window.addEventListener("keydown", onKey);
    // Capture so a click on any composer control closes before it acts.
    window.addEventListener("pointerdown", onDown, true);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("pointerdown", onDown, true);
    };
  }, [onClose]);

  const q = query.trim().toLowerCase();
  const shown = useMemo(() => {
    if (!packs) return null;
    if (!q) return packs;
    return packs
      .map((p) => ({
        ...p,
        stickers: p.stickers.filter(
          (s) => s.label.toLowerCase().includes(q) || s.tags.toLowerCase().includes(q) || p.name.toLowerCase().includes(q),
        ),
      }))
      .filter((p) => p.stickers.length > 0);
  }, [packs, q]);

  const total = shown?.reduce((n, p) => n + p.stickers.length, 0) ?? 0;

  const pick = (pack: GifPack, sticker: GifSticker) => {
    onPick({ url: sticker.url, type: "gif", name: sticker.label || pack.name, size: null });
    onClose();
  };

  return (
    <motion.div
      ref={rootRef}
      initial={reduce ? false : { opacity: 0, y: 8, scale: 0.98 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={{ duration: 0.16, ease: "easeOut" }}
      role="dialog"
      aria-label="Choose a GIF or sticker"
      className="glass grain absolute bottom-full left-0 z-30 mb-2 w-[min(21rem,calc(100vw-2.5rem))] overflow-hidden rounded-2xl shadow-[var(--shadow-float)]"
    >
      <div className="flex items-center gap-2 border-b border-line px-3 py-2.5">
        <label className="flex min-w-0 flex-1 items-center gap-2 rounded-xl border border-line bg-ink-1/70 px-2.5 focus-within:border-accent/50">
          <Search className="size-3.5 shrink-0 text-text-3" aria-hidden />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search stickers…"
            aria-label="Search stickers"
            className="w-full bg-transparent py-1.5 text-xs text-text-1 outline-none placeholder:text-text-3"
          />
        </label>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close sticker picker"
          className="grid size-7 shrink-0 place-items-center rounded-lg text-text-3 transition-colors hover:bg-white/[0.06] hover:text-text-1 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          <X className="size-3.5" aria-hidden />
        </button>
      </div>

      <div className="max-h-64 overflow-y-auto p-3" aria-busy={!packs && !error}>
        {error && <p className="px-2 py-8 text-center text-xs text-danger">{error}</p>}

        {!error && !packs && (
          <div className="grid grid-cols-4 gap-2">
            {Array.from({ length: 8 }, (_, i) => (
              <span key={i} className="aspect-square animate-pulse rounded-xl bg-white/[0.05]" />
            ))}
          </div>
        )}

        {!error && packs && total === 0 && (
          <p className="px-2 py-8 text-center text-xs text-text-3">
            {q ? "No stickers match that." : "No sticker packs yet — a moderator can add the first one."}
          </p>
        )}

        {(shown ?? []).map((pack) => (
          <section key={pack.id} aria-label={pack.name} className="mb-3 last:mb-0">
            <h3 className="mb-1.5 flex items-center gap-1.5 px-0.5 text-[0.625rem] font-semibold uppercase tracking-[0.12em] text-text-3">
              <Sticker className="size-3" aria-hidden /> {pack.name}
            </h3>
            <div className="grid grid-cols-4 gap-2">
              {pack.stickers.map((sticker) => (
                <button
                  key={sticker.id}
                  type="button"
                  onClick={() => pick(pack, sticker)}
                  disabled={disabled}
                  aria-label={`Send sticker ${sticker.label || pack.name}`}
                  className={cn(
                    "group/sticker relative aspect-square overflow-hidden rounded-xl border border-line bg-ink-1/60 transition-transform",
                    "hover:scale-[1.04] hover:border-accent/50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:pointer-events-none disabled:opacity-50",
                  )}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={sticker.url} alt="" loading="lazy" className="size-full object-contain" />
                  {sticker.label && (
                    <span className="pointer-events-none absolute inset-x-0 bottom-0 truncate bg-ink-0/75 px-1.5 py-1 text-[0.5625rem] font-medium text-text-2 opacity-0 transition-opacity group-hover/sticker:opacity-100 group-focus-visible/sticker:opacity-100">
                      {sticker.label}
                    </span>
                  )}
                </button>
              ))}
            </div>
          </section>
        ))}
      </div>
    </motion.div>
  );
}
