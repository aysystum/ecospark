"use client";

import { useEffect, useState } from "react";
import { motion, useReducedMotion } from "motion/react";
import { Check, Clock, Pencil, Reply, Trash2 } from "lucide-react";
import { cn } from "@/lib/cn";
import type { ChatMessage } from "@/lib/data/messages";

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

/** Today / Yesterday / "3 Dec" (+ year when it isn't this one). */
export function dayLabel(d: Date): string {
  const now = new Date();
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
              pending && "opacity-60",
            )}
          >
            {message.replyTo && (
              <div className="mb-1.5 rounded-lg border-l-2 border-accent/60 bg-ink-0/40 px-2.5 py-1.5">
                <p className="truncate text-[0.6875rem] font-semibold text-accent">{message.replyTo.senderName}</p>
                <p className="truncate text-xs text-text-3">{message.replyTo.deleted || message.replyTo.body == null ? "Message deleted" : message.replyTo.body}</p>
              </div>
            )}
            {message.body?.split("\n").map((line, i) => (
              <p key={i} className={cn("whitespace-pre-wrap break-words", i > 0 && "mt-1")}>
                {line || "\u00A0"}
              </p>
            ))}
            <p className={cn("mt-1 flex items-center justify-end gap-1.5 text-[0.625rem] tabular text-text-3", mine && "text-right")}>
              {pending && <Clock className="size-3" aria-hidden />}
              {message.editedAt && !pending && <span>edited</span>}
              {formatTime(message.createdAt)}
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
    </motion.div>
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
