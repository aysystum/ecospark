"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { motion, useReducedMotion } from "motion/react";
import { BellOff, Check, MessageCircleOff, MessagesSquare, Pin, Plus, Search, Users, X } from "lucide-react";
import { cn } from "@/lib/cn";
import type { ConversationSummary } from "@/lib/data/messages";
import { previewText } from "@/lib/messages/attachments";
import { searchPeopleAction, startConversationAction, type PersonResult } from "@/app/(app)/messages/actions";
import { formatTime } from "./MessageBubble";

/**
 * The conversation rail (§17): pinned first, unread bold with a dot, message
 * requests collapsed at the bottom, and a "New chat" sheet that searches
 * people. All filtering is client-side — the server already ordered and
 * counted everything get_my_conversations() decided.
 */

export function sortConversations(list: ConversationSummary[]): ConversationSummary[] {
  return [...list].sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    const ta = a.lastMessage ? Date.parse(a.lastMessage.createdAt) : 0;
    const tb = b.lastMessage ? Date.parse(b.lastMessage.createdAt) : 0;
    return tb - ta;
  });
}

/** HH:MM today, then Yesterday, weekday, date. */
function railStamp(iso: string, now: Date): string {
  const d = new Date(iso);
  const startOf = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diffDays = Math.round((startOf(now) - startOf(d)) / 86_400_000);
  if (diffDays <= 0) return formatTime(iso);
  if (diffDays === 1) return "Yesterday";
  if (diffDays < 7) return d.toLocaleDateString(undefined, { weekday: "short" });
  const opts: Intl.DateTimeFormatOptions = { month: "short", day: "numeric" };
  if (d.getFullYear() !== now.getFullYear()) opts.year = "numeric";
  return d.toLocaleDateString(undefined, opts);
}

/**
 * Relative timestamps are browser-local and clock-dependent, which makes them
 * a hydration landmine: the server's "now" and locale differ from the
 * browser's, and React reports the text mismatch as error #418. Rendering the
 * stamp only after mount keeps the first client paint identical to the server
 * markup (a fixed-width placeholder) and then fills in the real value.
 */
function RailStamp({ iso }: { iso: string }) {
  const [stamp, setStamp] = useState<string | null>(null);
  useEffect(() => {
    const id = window.setTimeout(() => setStamp(railStamp(iso, new Date())), 0);
    return () => window.clearTimeout(id);
  }, [iso]);
  return <span className="tabular shrink-0 text-[0.625rem] text-text-3">{stamp ?? "…"}</span>;
}

export function ConversationRail({
  conversations,
  activeId,
  onSelect,
  onRespond,
  onStarted,
}: {
  conversations: ConversationSummary[];
  activeId: string | null;
  onSelect: (id: string) => void;
  onRespond: (id: string, accept: boolean) => void;
  onStarted: (conversationId: string) => void;
}) {
  const [query, setQuery] = useState("");
  const [requestsOpen, setRequestsOpen] = useState(false);
  const [dialogOpen, setDialogOpen] = useState(false);

  const sorted = useMemo(() => sortConversations(conversations), [conversations]);
  const q = query.trim().toLowerCase();
  const main = sorted.filter(
    (c) =>
      !c.isRequest &&
      (!q || c.title.toLowerCase().includes(q) || (c.otherUsername ?? "").toLowerCase().includes(q) || (c.lastMessage?.body ?? "").toLowerCase().includes(q)),
  );
  const requests = sorted.filter(
    (c) => c.isRequest && (!q || c.title.toLowerCase().includes(q) || (c.otherUsername ?? "").toLowerCase().includes(q)),
  );
  const empty = main.length === 0 && requests.length === 0;

  return (
    <aside className="glass grain flex min-h-0 flex-col overflow-hidden rounded-3xl">
      <div className="shrink-0 px-4 pt-5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-3">
            <span className="grid size-10 place-items-center rounded-2xl border border-line-strong bg-ink-2 text-accent shadow-[0_0_30px_-10px_var(--accent-glow)]">
              <MessagesSquare className="size-5" aria-hidden />
            </span>
            <div>
              <h1 className="font-display text-lg font-semibold tracking-tight">Messages</h1>
              <p className="text-[0.625rem] uppercase tracking-[0.14em] text-text-3">Directs &amp; Groves</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setDialogOpen(true)}
            aria-label="New chat"
            className="grid size-9 place-items-center rounded-xl border border-accent/40 bg-accent/15 text-accent transition-colors hover:bg-accent/25"
          >
            <Plus className="size-4.5" aria-hidden />
          </button>
        </div>
        <label className="mt-4 flex items-center gap-2 rounded-xl border border-line bg-ink-1/70 px-3 focus-within:border-accent/50">
          <Search className="size-4 shrink-0 text-text-3" aria-hidden />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search conversations…"
            aria-label="Search conversations"
            className="w-full bg-transparent py-2.5 text-sm text-text-1 outline-none placeholder:text-text-3"
          />
          {query && (
            <button type="button" onClick={() => setQuery("")} aria-label="Clear search" className="text-text-3 hover:text-text-1">
              <X className="size-3.5" aria-hidden />
            </button>
          )}
        </label>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
        {empty && <RailEmpty searched={q.length > 0} onNewChat={() => setDialogOpen(true)} />}

        <ul className="mt-2 space-y-0.5">
          {main.map((c, i) => (
            <RailRow key={c.id} conversation={c} active={c.id === activeId} index={i} onSelect={onSelect} />
          ))}
        </ul>

        {requests.length > 0 && (
          <div className="mt-3 border-t border-line px-1 pt-2">
            <button
              type="button"
              onClick={() => setRequestsOpen((v) => !v)}
              aria-expanded={requestsOpen}
              className="flex w-full items-center gap-2 rounded-xl px-2 py-2 text-left text-xs font-semibold text-text-2 transition-colors hover:text-text-1"
            >
              <MessagesSquare className="size-3.5 text-text-3" aria-hidden />
              Message requests
              <span className="tabular rounded-full bg-accent/15 px-1.5 text-[0.625rem] font-bold text-accent">{requests.length}</span>
              <span className={cn("ml-auto text-text-3 transition-transform", requestsOpen && "rotate-180")}>▾</span>
            </button>
            {requestsOpen && (
              <ul className="space-y-0.5 pb-1">
                {requests.map((c, i) => (
                  <RequestRow key={c.id} conversation={c} active={c.id === activeId} index={i} onSelect={onSelect} onRespond={onRespond} />
                ))}
              </ul>
            )}
          </div>
        )}

        {!empty && main.length === 0 && q && (
          <p className="px-3 py-6 text-center text-sm text-text-3">No conversations match “{query.trim()}”.</p>
        )}
      </div>

      {dialogOpen && <NewChatDialog onClose={() => setDialogOpen(false)} onStarted={onStarted} />}
    </aside>
  );
}

function RailRow({
  conversation,
  active,
  index,
  onSelect,
}: {
  conversation: ConversationSummary;
  active: boolean;
  index: number;
  onSelect: (id: string) => void;
}) {
  const reduce = useReducedMotion();
  const unread = conversation.unread > 0;
  return (
    <motion.li
      initial={reduce ? false : { opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: Math.min(index * 0.03, 0.24), duration: 0.25 }}
    >
      <button
        type="button"
        onClick={() => onSelect(conversation.id)}
        aria-current={active}
        className={cn(
          "flex w-full items-center gap-3 rounded-2xl border px-3 py-2.5 text-left transition-colors",
          active ? "border-accent/50 bg-accent/10" : "border-transparent hover:bg-white/[0.04]",
        )}
      >
        <Avatar name={conversation.title} url={conversation.otherAvatar} guild={conversation.kind === "guild"} unread={unread} />
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1.5">
            <span className={cn("min-w-0 flex-1 truncate text-sm", unread ? "font-bold text-text-1" : "font-semibold text-text-1")}>
              {conversation.title}
            </span>
            {conversation.pinned && <PinGlyph />}
            {conversation.muted && <BellGlyph />}
            {conversation.lastMessage && (
              <RailStamp iso={conversation.lastMessage.createdAt} />
            )}
          </span>
          <span className="mt-0.5 flex items-center gap-1.5">
            <span className={cn("min-w-0 flex-1 truncate text-xs", unread ? "text-text-1" : "text-text-3")}>
              {conversation.isRequest
                ? "wants to message you"
                : conversation.lastMessage
                  ? `${conversation.lastMessage.mine ? "You: " : ""}${previewText(conversation.lastMessage.body, conversation.lastMessage.attachmentType, false)}`
                  : "Say hello"}
            </span>
            {unread && <span aria-label={`${conversation.unread} unread`} className="size-2 shrink-0 rounded-full bg-accent" />}
          </span>
        </span>
      </button>
    </motion.li>
  );
}

function RequestRow({
  conversation,
  active,
  index,
  onSelect,
  onRespond,
}: {
  conversation: ConversationSummary;
  active: boolean;
  index: number;
  onSelect: (id: string) => void;
  onRespond: (id: string, accept: boolean) => void;
}) {
  const reduce = useReducedMotion();
  return (
    <motion.li
      initial={reduce ? false : { opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: Math.min(index * 0.03, 0.2), duration: 0.25 }}
      className={cn(
        "flex items-center gap-2 rounded-2xl border px-3 py-2.5",
        active ? "border-accent/50 bg-accent/10" : "border-transparent hover:bg-white/[0.04]",
      )}
    >
      <button type="button" onClick={() => onSelect(conversation.id)} className="flex min-w-0 flex-1 items-center gap-3 text-left">
        <Avatar name={conversation.title} url={conversation.otherAvatar} guild={false} unread={conversation.unread > 0} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-semibold text-text-1">{conversation.title}</span>
          <span className="block truncate text-xs text-text-3">
            {conversation.lastMessage ? previewText(conversation.lastMessage.body, conversation.lastMessage.attachmentType, false) : "wants to message you"}
          </span>
        </span>
      </button>
      <button
        type="button"
        onClick={() => onRespond(conversation.id, true)}
        aria-label={`Accept ${conversation.title}'s request`}
        className="grid size-8 shrink-0 place-items-center rounded-lg border border-accent/40 bg-accent/15 text-accent transition-colors hover:bg-accent/25"
      >
        <Check className="size-4" aria-hidden />
      </button>
      <button
        type="button"
        onClick={() => onRespond(conversation.id, false)}
        aria-label={`Decline ${conversation.title}'s request`}
        className="grid size-8 shrink-0 place-items-center rounded-lg border border-line bg-ink-2 text-text-3 transition-colors hover:border-danger/40 hover:text-danger"
      >
        <X className="size-4" aria-hidden />
      </button>
    </motion.li>
  );
}

function RailEmpty({ searched, onNewChat }: { searched: boolean; onNewChat: () => void }) {
  return (
    <div className="flex flex-col items-center gap-3 px-6 py-12 text-center">
      <span className="grid size-14 place-items-center rounded-2xl border border-line bg-ink-2 text-text-3">
        <MessageCircleOff className="size-6" aria-hidden />
      </span>
      <p className="text-sm font-semibold text-text-1">{searched ? "Nothing matches that" : "No conversations yet"}</p>
      <p className="text-xs leading-relaxed text-text-3">
        {searched
          ? "Try another name or a word from the thread."
          : "Say hello to someone you follow — their first reply starts a thread."}
      </p>
      {!searched && (
        <button
          type="button"
          onClick={onNewChat}
          className="mt-1 flex items-center gap-1.5 rounded-xl border border-accent/40 bg-accent/15 px-3.5 py-2 text-xs font-semibold text-accent transition-colors hover:bg-accent/25"
        >
          <Plus className="size-3.5" aria-hidden /> Find people
        </button>
      )}
    </div>
  );
}

/* ── New chat ─────────────────────────────────────────────────────────────── */

function NewChatDialog({ onClose, onStarted }: { onClose: () => void; onStarted: (conversationId: string) => void }) {
  const [query, setQuery] = useState("");
  const [people, setPeople] = useState<PersonResult[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState<string | null>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => dialogRef.current?.showModal(), []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  // Debounced people search through the server action. The empty-query case
  // is derived in render, so the effect only ever sets state asynchronously.
  const q = query.trim();
  useEffect(() => {
    if (q.length < 1) return;
    let cancelled = false;
    const t = setTimeout(() => {
      void (async () => {
        const r = await searchPeopleAction(q);
        if (cancelled) return;
        if (r.ok) {
          setPeople(r.people);
          setError(null);
        } else {
          setPeople([]);
          setError(r.error);
        }
      })();
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [q]);

  const shown: PersonResult[] | null = q.length < 1 ? [] : people;

  const start = useCallback(
    async (person: PersonResult) => {
      setStarting(person.id);
      setError(null);
      const r = await startConversationAction(person.username);
      setStarting(null);
      if (r.ok) {
        onStarted(r.conversationId);
        onClose();
      } else {
        setError(r.error);
      }
    },
    [onClose, onStarted],
  );

  return (
    <dialog
      ref={dialogRef}
      onClose={onClose}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      aria-label="Start a new chat"
      className="m-auto w-[min(24rem,calc(100vw-2rem))] overflow-visible bg-transparent p-0 text-text-1 backdrop:bg-ink-0/80 backdrop:backdrop-blur-md open:animate-rise"
    >
      <div className="glass grain relative overflow-hidden rounded-3xl shadow-[var(--shadow-float)]">
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="absolute right-4 top-4 z-10 grid size-8 place-items-center rounded-lg bg-ink-0/60 text-text-2 transition-colors hover:bg-white/[0.08] hover:text-text-1"
        >
          <X className="size-4" />
        </button>

        <div className="border-b border-line px-6 pb-4 pt-6">
          <p className="flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.16em] text-accent">
            <Plus className="size-3.5" aria-hidden /> New chat
          </p>
          <label className="mt-3 flex items-center gap-2 rounded-xl border border-line-strong bg-ink-1 px-3 focus-within:border-accent/50">
            <Search className="size-4 shrink-0 text-text-3" aria-hidden />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search people…"
              autoFocus
              className="w-full bg-transparent py-2.5 text-sm text-text-1 outline-none placeholder:text-text-3"
            />
          </label>
        </div>

        <div className="max-h-[50vh] min-h-[8rem] overflow-y-auto p-3">
          {error && <p className="px-3 py-6 text-center text-sm text-danger">{error}</p>}
          {!error && shown === null && (
            <ul className="space-y-2" aria-busy>
              {Array.from({ length: 4 }, (_, i) => (
                <li key={i} className="flex items-center gap-3 rounded-xl border border-line bg-ink-2/50 px-3 py-2.5">
                  <span className="size-9 animate-pulse rounded-full bg-ink-3" />
                  <span className="h-3 w-24 animate-pulse rounded bg-ink-3" />
                </li>
              ))}
            </ul>
          )}
          {!error && shown !== null && shown.length === 0 && (
            <p className="px-3 py-10 text-center text-sm text-text-3">
              {q ? "No one matches that name yet." : "Type a name to find someone."}
            </p>
          )}
          <ul className="space-y-1">
            {(shown ?? []).map((p) => (
              <li key={p.id}>
                <button
                  type="button"
                  onClick={() => void start(p)}
                  disabled={starting !== null}
                  className="group flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left transition-colors hover:bg-white/[0.04] disabled:opacity-60"
                >
                  <Avatar name={p.displayName} url={p.avatarUrl} guild={false} unread={false} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-semibold text-text-1">{p.displayName}</span>
                    <span className="block truncate text-xs text-text-3">@{p.username}</span>
                  </span>
                  <span className={cn("text-xs font-semibold text-accent", starting === p.id ? "animate-pulse" : "opacity-0 group-hover:opacity-100")}>
                    {starting === p.id ? "Opening…" : "Message"}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </dialog>
  );
}

/* ── Shared bits ─────────────────────────────────────────────────────────── */

function Avatar({ name, url, guild, unread }: { name: string; url: string | null; guild: boolean; unread: boolean }) {
  if (guild) {
    return (
      <span
        className={cn(
          "grid size-10 shrink-0 place-items-center rounded-full border bg-gradient-to-br from-ink-3 to-ink-2 text-accent",
          unread ? "border-accent/50" : "border-line-strong",
        )}
      >
        <Users className="size-4.5" aria-hidden />
      </span>
    );
  }
  if (url) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={url} alt="" className={cn("size-10 shrink-0 rounded-full border object-cover", unread ? "border-accent/50" : "border-line-strong")} />;
  }
  return (
    <span
      className={cn(
        "grid size-10 shrink-0 place-items-center rounded-full border bg-gradient-to-br from-ink-3 to-ink-2 text-xs font-bold uppercase text-accent",
        unread ? "border-accent/50" : "border-line-strong",
      )}
    >
      {name.slice(0, 2)}
    </span>
  );
}

function PinGlyph() {
  return <Pin className="size-3 shrink-0 text-text-3" aria-label="Pinned" />;
}

function BellGlyph() {
  return <BellOff className="size-3 shrink-0 text-text-3" aria-label="Muted" />;
}
