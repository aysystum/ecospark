"use client";

import { useEffect, useState } from "react";
import { motion, useReducedMotion } from "motion/react";
import { Check, Clock, Download, FileText, Pencil, Reply, Trash2 } from "lucide-react";
import { cn } from "@/lib/cn";
import type { ChatMessage, MessageAttachment } from "@/lib/data/messages";
import { attachmentNoun, formatBytes, previewText } from "@/lib/messages/attachments";
import { resolveMedia } from "@/lib/media";
import { AttachmentLightbox } from "./AttachmentLightbox";

/**
 * One message (§17). Own messages sit right in an accent bubble, everyone
 * else's left on ink-2. A hover/press action bar offers reactions, reply and
 * — for your own words, within an hour — edit and a two-tap delete.
 * Deleted messages keep a placeholder, exactly as message_json() reports them.
 */

/** The set react_message() accepts, ordered for the picker strip. */
export const MESSAGE_REACTIONS = ["💚", "🔥", "👏", "🌱", "😂", "😮"] as const;

/** Messages can be edited for an hour; edit_message() itself allows 24. */
export const EDIT_WINDOW_MS = 60 * 60_000;

export interface BubbleCallbacks {
  onReply: (m: ChatMessage) => void;
  onEdit: (m: ChatMessage) => void;
  onDelete: (m: ChatMessage) => void;
  onReact: (m: ChatMessage, emoji: string) => void;
}

/** HH:MM in the viewer's locale, tabular-friendly. */
export function formatTime(iso: string): string {
  return new Date(iso).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
}

/**
 * The timestamp in the viewer's own locale, resolved after mount. Formatting
 * during SSR uses the *server's* locale, which is a hydration mismatch (React
 * #418) whenever the two disagree — so the first paint shows a stable
 * placeholder and the real time fills in immediately after.
 */
function Stamp({ iso }: { iso: string }) {
  const [text, setText] = useState<string | null>(null);
  useEffect(() => {
    const id = window.setTimeout(() => setText(formatTime(iso)), 0);
    return () => window.clearTimeout(id);
  }, [iso]);
  return <>{text ?? "--:--"}</>;
}

/**
 * Today / Yesterday / "3 Dec" (+ year when it isn't this one). `now` is an
 * argument, not a call: reading the clock inside a render is impure and makes
 * server and client disagree across a midnight boundary or a locale change.
 */
export function dayLabel(d: Date, now: Date): string {
  const startOf = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diffDays = Math.round((startOf(now) - startOf(d)) / 86_400_000);
  if (diffDays === 0) return "Today";
  if (diffDays === 1) return "Yesterday";
  const opts: Intl.DateTimeFormatOptions = { month: "short", day: "numeric" };
  if (d.getFullYear() !== now.getFullYear()) opts.year = "numeric";
  return d.toLocaleDateString(undefined, opts);
}

export function MessageBubble({
  message,
  myId,
  pending,
  entranceDelay,
  callbacks,
}: {
  message: ChatMessage;
  myId: string;
  pending: boolean;
  entranceDelay: number;
  callbacks: BubbleCallbacks;
}) {
  const reduce = useReducedMotion();
  const mine = message.mine;
  const deleted = message.deleted && !pending;
  const reactions = Object.entries(message.reactions).filter(([, ids]) => ids.length > 0);
  const [preview, setPreview] = useState<MessageAttachment | null>(null);
  const hasText = Boolean(message.body && message.body.trim().length > 0);

  return (
    <motion.div
      initial={reduce ? false : { opacity: 0, y: 10, scale: 0.985 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={
        entranceDelay > 0
          ? { delay: entranceDelay, duration: 0.3, ease: "easeOut" }
          : { type: "spring", stiffness: 460, damping: 32 }
      }
      className={cn("group/msg flex w-full items-end gap-1.5", mine ? "justify-end" : "justify-start")}
    >
      {mine && <ActionBar message={message} pending={pending} callbacks={callbacks} align="end" />}

      <div className={cn("flex min-w-0 max-w-[78%] flex-col", mine ? "items-end" : "items-start")}>
        {deleted ? (
          <div className="rounded-2xl border border-dashed border-line bg-ink-2/40 px-4 py-2.5">
            <p className="text-sm italic text-text-3">Message deleted</p>
          </div>
        ) : (
          <div
            className={cn(
              "rounded-2xl border px-4 py-2.5 text-sm leading-relaxed",
              mine ? "rounded-br-md border-accent/30 bg-accent/15 text-text-1" : "rounded-bl-md border-line bg-ink-2 text-text-1",
              // A bare attachment gets the padding of a photo card, not a paragraph.
              !hasText && message.attachment && "px-2 py-2",
              pending && "opacity-60",
            )}
          >
            {message.replyTo && (
              <div className={cn("rounded-lg border-l-2 border-accent/60 bg-ink-0/40 px-2.5 py-1.5", (hasText || message.attachment) && "mb-1.5")}>
                <p className="truncate text-[0.6875rem] font-semibold text-accent">{message.replyTo.senderName}</p>
                <p className="truncate text-xs text-text-3">
                  {previewText(message.replyTo.body, message.replyTo.attachmentType, message.replyTo.deleted)}
                </p>
              </div>
            )}

            {message.attachment && (
              <AttachmentView attachment={message.attachment} onOpen={setPreview} pending={pending} />
            )}

            {message.body?.split("\n").map((line, i) => (
              <p key={i} className={cn("whitespace-pre-wrap break-words", (i > 0 || message.attachment) && "mt-1", message.attachment && "px-1.5")}>
                {line || "\u00A0"}
              </p>
            ))}
            <p className={cn("mt-1 flex items-center justify-end gap-1.5 text-[0.625rem] tabular text-text-3", mine && "text-right", message.attachment && "px-1.5")}>
              {pending && <Clock className="size-3" aria-hidden />}
              {message.editedAt && !pending && <span>edited</span>}
              <Stamp iso={message.createdAt} />
            </p>
          </div>
        )}

        {reactions.length > 0 && (
          <div className={cn("mt-1 flex flex-wrap gap-1", mine ? "justify-end" : "justify-start")}>
            {reactions.map(([emoji, ids]) => {
              const isMine = ids.includes(myId);
              return (
                <button
                  key={emoji}
                  type="button"
                  onClick={() => !pending && callbacks.onReact(message, emoji)}
                  aria-pressed={isMine}
                  aria-label={`${emoji} ${ids.length}`}
                  className={cn(
                    "flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs transition-colors",
                    isMine ? "border-accent/50 bg-accent/15 text-text-1" : "border-line bg-ink-2 text-text-2 hover:text-text-1",
                  )}
                >
                  <span aria-hidden>{emoji}</span>
                  <span className="tabular">{ids.length}</span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {!mine && <ActionBar message={message} pending={pending} callbacks={callbacks} align="start" />}
      <AttachmentLightbox attachment={preview} onClose={() => setPreview(null)} />
    </motion.div>
  );
}

/* ── Attachments ─────────────────────────────────────────────────────────── */

/** The bucket path (or sticker URL) turned into something an <img> can load. */
function srcFor(attachment: MessageAttachment): string {
  const direct = resolveMedia(attachment.url);
  return direct ?? attachment.url;
}

/**
 * One attachment inside a bubble. Images and stickers render as a rounded
 * preview that opens the lightbox; videos play inline with native controls;
 * documents become a download row with an icon, filename and size. Every
 * interactive element is a real button or link with an aria-label, and the
 * preview itself is a button so the lightbox opens from the keyboard too.
 */
function AttachmentView({ attachment, onOpen, pending }: { attachment: MessageAttachment; onOpen: (a: MessageAttachment) => void; pending: boolean }) {
  const src = srcFor(attachment);
  const name = attachment.name ?? attachmentNoun(attachment.type);

  if (attachment.type === "video") {
    return (
      <div className="overflow-hidden rounded-xl border border-line bg-ink-0/60">
        {/* eslint-disable-next-line jsx-a11y/media-has-caption */}
        <video src={src} controls preload="metadata" className="block max-h-72 w-full max-w-sm bg-ink-0" aria-label={name}>
          <a href={src} download={attachment.name ?? undefined} className="text-accent underline">
            Download {name}
          </a>
        </video>
      </div>
    );
  }

  if (attachment.type === "file") {
    return (
      <a
        href={src}
        download={attachment.name ?? undefined}
        target="_blank"
        rel="noreferrer noopener"
        className="flex w-56 max-w-full items-center gap-2.5 rounded-xl border border-line bg-ink-0/40 px-2.5 py-2 text-left transition-colors hover:border-accent/40 hover:bg-ink-0/60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
      >
        <span className="grid size-9 shrink-0 place-items-center rounded-lg border border-line bg-ink-2 text-accent" aria-hidden>
          <FileText className="size-4" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-xs font-semibold text-text-1">{attachment.name ?? "Document"}</span>
          <span className="block text-[0.625rem] text-text-3">{attachment.size != null ? formatBytes(attachment.size) : "Document"}</span>
        </span>
        <Download className="size-3.5 shrink-0 text-text-3" aria-hidden />
      </a>
    );
  }

  // image + gif
  return (
    <button
      type="button"
      onClick={() => !pending && onOpen(attachment)}
      disabled={pending}
      aria-label={`Open ${attachment.type === "gif" ? "sticker" : "photo"}${attachment.name ? `: ${attachment.name}` : ""}`}
      className={cn(
        "group/img relative block overflow-hidden rounded-xl border border-line-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent",
        attachment.type === "gif" ? "bg-ink-0/40 p-1.5" : "bg-ink-0",
      )}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={src}
        alt={attachment.name ?? (attachment.type === "gif" ? "Sticker" : "Attached photo")}
        loading="lazy"
        className={cn("block max-h-72 w-auto max-w-full object-contain", attachment.type === "gif" ? "max-h-44" : "")}
      />
      <span className="pointer-events-none absolute inset-0 bg-gradient-to-t from-ink-0/50 via-transparent to-transparent opacity-0 transition-opacity group-hover/img:opacity-100" aria-hidden />
    </button>
  );
}

/** Reactions, reply, and — for your own messages — edit and a two-tap delete. */
function ActionBar({
  message,
  pending,
  callbacks,
  align,
}: {
  message: ChatMessage;
  pending: boolean;
  callbacks: BubbleCallbacks;
  align: "start" | "end";
}) {
  const [picker, setPicker] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const reduce = useReducedMotion();

  useEffect(() => {
    if (!confirming) return;
    const t = setTimeout(() => setConfirming(false), 2600);
    return () => clearTimeout(t);
  }, [confirming]);

  if (message.deleted && !pending) return null;

  const btn =
    "grid size-7 place-items-center rounded-lg bg-ink-2/80 text-text-3 transition-colors hover:bg-ink-3 hover:text-text-1 disabled:pointer-events-none disabled:opacity-40";

  return (
    <div className={cn("relative flex flex-col items-center gap-1", align === "end" ? "order-first items-end" : "items-start")}>
      {picker && (
        <motion.div
          initial={reduce ? false : { opacity: 0, y: 4, scale: 0.95 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          transition={{ duration: 0.15 }}
          className="glass grain z-10 flex gap-0.5 rounded-2xl p-1.5 shadow-[var(--shadow-lift)]"
          role="menu"
          aria-label="Pick a reaction"
        >
          {MESSAGE_REACTIONS.map((emoji) => (
            <button
              key={emoji}
              type="button"
              role="menuitem"
              onClick={() => {
                setPicker(false);
                callbacks.onReact(message, emoji);
              }}
              className="grid size-8 place-items-center rounded-xl text-base transition-transform hover:scale-125 hover:bg-white/[0.06]"
            >
              <span aria-hidden>{emoji}</span>
            </button>
          ))}
        </motion.div>
      )}
      <div className="flex items-center gap-0.5 opacity-0 transition-opacity focus-within:opacity-100 group-hover/msg:opacity-100 max-md:opacity-100">
        <button type="button" onClick={() => setPicker((v) => !v)} disabled={pending} aria-label="React" aria-expanded={picker} className={btn}>
          <span aria-hidden className="text-sm leading-none">💚</span>
        </button>
        <button type="button" onClick={() => callbacks.onReply(message)} disabled={pending} aria-label="Reply" className={btn}>
          <Reply className="size-3.5" aria-hidden />
        </button>
        {message.mine && (
          <button type="button" onClick={() => callbacks.onEdit(message)} disabled={pending} aria-label="Edit" className={btn}>
            <Pencil className="size-3.5" aria-hidden />
          </button>
        )}
        {message.mine && !pending && (
          <button
            type="button"
            onClick={() => {
              if (confirming) {
                setConfirming(false);
                callbacks.onDelete(message);
              } else {
                setConfirming(true);
              }
            }}
            onBlur={() => setConfirming(false)}
            aria-label={confirming ? "Confirm delete" : "Delete message"}
            className={cn(btn, confirming && "bg-danger/20 text-danger hover:bg-danger/30 hover:text-danger")}
          >
            {confirming ? <Check className="size-3.5" aria-hidden /> : <Trash2 className="size-3.5" aria-hidden />}
          </button>
        )}
      </div>
    </div>
  );
}
