"use client";

import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { cn } from "@/lib/cn";
import type { MessageAttachment } from "@/lib/data/messages";

/**
 * A small image/GIF lightbox for the thread. Native <dialog> does the focus
 * trapping and the backdrop; Escape closes through the dialog's own `cancel`
 * event, a click on the backdrop is caught by comparing targets, and the
 * close button is the first thing focus lands on. Reduced-motion users get
 * the same box without the entrance spring.
 */
export function AttachmentLightbox({ attachment, onClose }: { attachment: MessageAttachment | null; onClose: () => void }) {
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const el = dialogRef.current;
    if (!attachment || !el) return;
    el.showModal();
    return () => {
      if (el.open) el.close();
    };
  }, [attachment]);

  if (!attachment) return null;

  // SSR-safe: the portal only renders in the browser, after a click.
  if (typeof document === "undefined") return null;

  return createPortal(
    <dialog
      ref={dialogRef}
      onClose={onClose}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      aria-label={attachment.name ? `Preview: ${attachment.name}` : "Attachment preview"}
      className="m-auto max-h-[92dvh] max-w-[min(92vw,64rem)] overflow-visible bg-transparent p-0 text-text-1 backdrop:bg-ink-0/85 backdrop:backdrop-blur-md open:animate-rise"
    >
      <div className="relative">
        <button
          type="button"
          onClick={onClose}
          autoFocus
          aria-label="Close preview"
          className="absolute -right-2 -top-2 z-10 grid size-9 place-items-center rounded-full border border-line-strong bg-ink-1/90 text-text-2 shadow-[var(--shadow-lift)] transition-colors hover:text-text-1 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          <X className="size-4" aria-hidden />
        </button>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={attachment.url}
          alt={attachment.name ?? (attachment.type === "gif" ? "Sticker" : "Attached image")}
          className={cn(
            "max-h-[86dvh] w-auto max-w-full rounded-2xl border border-line-strong object-contain shadow-[var(--shadow-float)]",
            attachment.type === "gif" ? "bg-ink-0/40 p-2" : "bg-ink-0",
          )}
        />
      </div>
    </dialog>,
    document.body,
  );
}
