"use client";

import { useEffect, useId, useRef, type ReactNode } from "react";
import { X } from "lucide-react";
import { cn } from "@/lib/cn";

/**
 * Modal confirmation built on the native <dialog>: the browser provides the
 * focus trap, Escape, the inert page behind and the top layer. Clicking the
 * backdrop closes it; focus returns to whatever opened it.
 */
export function Dialog({
  open,
  onClose,
  title,
  description,
  tone = "default",
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  description?: ReactNode;
  tone?: "default" | "spark" | "danger";
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const descId = useId();

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      aria-describedby={description ? descId : undefined}
      onClose={onClose}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="m-auto w-[min(30rem,calc(100vw-2rem))] overflow-visible bg-transparent p-0 text-text-1 backdrop:bg-ink-0/75 backdrop:backdrop-blur-md open:animate-rise"
    >
      <div
        className={cn(
          "glass grain relative overflow-hidden rounded-[28px] p-6 shadow-[var(--shadow-float)] md:p-7",
          tone === "spark" && "border-spark/25",
          tone === "danger" && "border-danger/30",
        )}
      >
        {tone === "spark" && <div aria-hidden className="pointer-events-none absolute -right-20 -top-24 size-64 rounded-full bg-spark/15 blur-3xl" />}
        {tone === "danger" && <div aria-hidden className="pointer-events-none absolute -right-20 -top-24 size-64 rounded-full bg-danger/15 blur-3xl" />}
        <button
          type="button"
          onClick={onClose}
          className="absolute right-4 top-4 z-[2] grid size-8 place-items-center rounded-lg text-text-3 transition-colors hover:bg-white/[0.06] hover:text-text-1"
          aria-label="Close"
        >
          <X className="size-4" aria-hidden />
        </button>
        <h2 id={titleId} className="relative z-[2] pr-8 font-display text-xl font-semibold tracking-tight">
          {title}
        </h2>
        {description && (
          <div id={descId} className="relative z-[2] mt-2 text-sm leading-relaxed text-text-2">
            {description}
          </div>
        )}
        <div className="relative z-[2] mt-5">{children}</div>
      </div>
    </dialog>
  );
}
