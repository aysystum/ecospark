"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { ArrowLeft, Ban, Check, FileText, Loader2, MessagesSquare, Paperclip, SendHorizontal, Sticker, X } from "lucide-react";
import { cn } from "@/lib/cn";
import {
  type ChatMessage,
  type ConversationSummary,
  type ConversationLastMessage,
  type MessageAttachment,
  type MessagesData,
  type ThreadMember,
} from "@/lib/data/messages";
import {
  asAttachmentType,
  ATTACHMENT_ACCEPT,
  ATTACHMENT_LIMITS,
  classifyAttachment,
  formatBytes,
  previewText,
  tooLargeMessage,
} from "@/lib/messages/attachments";
import {
  deleteMessageAction,
  editMessageAction,
  loadThreadAction,
  markReadAction,
  reactMessageAction,
  respondRequestAction,
  sendMessageAction,
  uploadMessageAttachmentAction,
} from "@/app/(app)/messages/actions";
import { getBrowserSupabase } from "@/lib/supabase/client";
import { ConversationRail, sortConversations } from "./ConversationRail";
import { GifPicker } from "./GifPicker";
import { dayLabel, EDIT_WINDOW_MS, MessageBubble, type BubbleCallbacks } from "./MessageBubble";

/**
 * The inbox (§17). Rail + thread; on mobile the thread slides over the rail.
 * New messages arrive over postgres_changes on public.messages (the table has
 * been in the supabase_realtime publication since 1100, and the messages_read
 * policy filters what each member receives). When realtime is unavailable a
 * 15-second poll keeps the open thread from going stale.
 *
 * The rail is derived: `initial.conversations` is the base and a small local
 * overlay carries what happened since the last server render (read receipts,
 * newer last messages, accepted/declined requests). The open thread lives in
 * a ThreadPane keyed by conversation id, so switching conversations remounts
 * it with fresh state instead of resetting it in effects.
 */

type RtState = "off" | "connecting" | "live";
type ThreadState = "loading" | "ready" | "error";

/** postgres_changes INSERT payload: one raw row of public.messages. */
interface MessageEventRow {
  id: string;
  conversation_id: string;
  sender_id: string;
  body: string | null;
  reply_to: string | null;
  reactions: Record<string, string[]> | null;
  attachment_url: string | null;
  attachment_type: string | null;
  attachment_name: string | null;
  attachment_size: number | null;
  created_at: string;
  edited_at: string | null;
  deleted_at: string | null;
}

function mergeMessages(current: ChatMessage[], incoming: ChatMessage[]): ChatMessage[] {
  const byId = new Map<string, ChatMessage>();
  for (const m of current) byId.set(m.id, m);
  for (const m of incoming) byId.set(m.id, m);
  return [...byId.values()].sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt) || a.id.localeCompare(b.id));
}

/** What changed locally since the last server render, per conversation. */
interface RailOverlay {
  /** Conversations whose unread count is locally cleared (read receipts). */
  read: Set<string>;
  /** Newer last messages than the server render carries. */
  lastMessage: Map<string, ConversationLastMessage>;
  /** Requests accepted in this visit (is_request → false). */
  accepted: Set<string>;
  /** Requests declined in this visit (row gone). */
  declined: Set<string>;
}

const EMPTY_OVERLAY: RailOverlay = { read: new Set(), lastMessage: new Map(), accepted: new Set(), declined: new Set() };

function applyOverlay(rows: ConversationSummary[], overlay: RailOverlay) {
  return sortConversations(
    rows
      .filter((c) => !overlay.declined.has(c.id))
      .map((c) => ({
        ...c,
        unread: overlay.read.has(c.id) ? 0 : c.unread,
        isRequest: overlay.accepted.has(c.id) ? false : c.isRequest,
        lastMessage: overlay.lastMessage.get(c.id) ?? c.lastMessage,
      })),
  );
}

export function MessagesView({ initial }: { initial: MessagesData }) {
  const router = useRouter();
  const reduce = useReducedMotion();
  const me = initial.me;

  const [activeId, setActiveId] = useState<string | null>(null);
  const [overlay, setOverlay] = useState<RailOverlay>(EMPTY_OVERLAY);
  const [toast, setToast] = useState<string | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showToast = useCallback((text: string) => {
    setToast(text);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 4200);
  }, []);

  const conversations = useMemo(() => applyOverlay(initial.conversations, overlay), [initial.conversations, overlay]);
  const activeConv = useMemo(() => conversations.find((c) => c.id === activeId) ?? null, [conversations, activeId]);

  /* Rail patches — all called from event handlers and async callbacks. */
  const markRead = useCallback((conversationId: string) => {
    setOverlay((o) => {
      if (o.read.has(conversationId)) return o;
      const read = new Set(o.read);
      read.add(conversationId);
      return { ...o, read };
    });
    void markReadAction(conversationId);
  }, []);

  const patchLastMessage = useCallback((conversationId: string, lastMessage: ConversationLastMessage) => {
    setOverlay((o) => ({ ...o, lastMessage: new Map(o.lastMessage).set(conversationId, lastMessage) }));
  }, []);

  const handleRespond = useCallback(
    (conversationId: string, accept: boolean) => {
      void (async () => {
        const r = await respondRequestAction(conversationId, accept);
        if (!r.ok) {
          showToast(r.error);
          return;
        }
        setOverlay((o) =>
          accept
            ? { ...o, accepted: new Set(o.accepted).add(conversationId), read: new Set(o.read).add(conversationId) }
            : { ...o, declined: new Set(o.declined).add(conversationId) },
        );
        if (accept) void markReadAction(conversationId);
        else if (activeId === conversationId) setActiveId(null);
        router.refresh();
      })();
    },
    [activeId, router, showToast],
  );

  const handleStarted = useCallback(
    (conversationId: string) => {
      setActiveId(conversationId);
      router.refresh();
    },
    [router],
  );

  return (
    /* The rest of the app lays out at 1480px; messages was pinned to 1280 and
       read as a narrow column on a wide screen. Same ceiling now, a slightly
       slimmer rail, and the thread takes everything that is left. */
    <div className="mx-auto grid h-[calc(100dvh-14rem)] min-h-[520px] w-full max-w-[1480px] gap-4 md:h-[calc(100dvh-9rem)] md:grid-cols-[minmax(260px,300px)_minmax(0,1fr)] 2xl:grid-cols-[320px_minmax(0,1fr)]">
      <div className={cn("h-full min-h-0 md:flex", activeId ? "hidden" : "flex")}>
        <ConversationRail
          conversations={conversations}
          activeId={activeId}
          onSelect={setActiveId}
          onRespond={handleRespond}
          onStarted={handleStarted}
        />
      </div>

      {/* h-full so the thread fills its grid row: without it the composer
          floated up under the last bubble and left ~400px of dead space. */}
      <section className={cn("h-full min-h-0 md:flex", activeId ? "flex" : "hidden")} aria-label="Conversation">
        {activeConv ? (
          <ThreadPane
            key={activeConv.id}
            conv={activeConv}
            me={me}
            mode={initial.mode}
            onBack={() => setActiveId(null)}
            onRead={markRead}
            onLastMessage={patchLastMessage}
            onAccept={handleRespond}
            showToast={showToast}
          />
        ) : (
          <EmptyThread />
        )}
      </section>

      <AnimatePresence>
        {toast && (
          <motion.div
            initial={reduce ? false : { opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 8 }}
            role="alert"
            className="glass grain fixed bottom-24 left-1/2 z-50 -translate-x-1/2 rounded-2xl px-4 py-2.5 text-xs text-text-1 shadow-[var(--shadow-float)] md:bottom-8"
          >
            {toast}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

/* ── The open thread ────────────────────────────────────────────────────────
 * Keyed by conversation id: a fresh mount per conversation replaces reset
 * effects. Own messages ride out optimistically; remote messages arrive over
 * postgres_changes INSERT (skipping own echos) with the poll as the floor.
 */
function ThreadPane({
  conv,
  me,
  mode,
  onBack,
  onRead,
  onLastMessage,
  onAccept,
  showToast,
}: {
  conv: ConversationSummary;
  me: MessagesData["me"];
  mode: MessagesData["mode"];
  onBack: () => void;
  onRead: (conversationId: string) => void;
  onLastMessage: (conversationId: string, lastMessage: ConversationLastMessage) => void;
  onAccept: (conversationId: string, accept: boolean) => void;
  showToast: (text: string) => void;
}) {
  const router = useRouter();
  const reduce = useReducedMotion();

  const [thread, setThread] = useState<ChatMessage[]>([]);
  const [members, setMembers] = useState<ThreadMember[]>([]);
  const [initialIds, setInitialIds] = useState<Set<string>>(() => new Set());
  const [hasMore, setHasMore] = useState(false);
  const [threadState, setThreadState] = useState<ThreadState>("loading");
  const [threadError, setThreadError] = useState<string | null>(null);
  const [loadingEarlier, setLoadingEarlier] = useState(false);
  const [pending, setPending] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [replyTo, setReplyTo] = useState<ChatMessage | null>(null);
  const [editing, setEditing] = useState<ChatMessage | null>(null);
  const [sending, setSending] = useState(false);
  const [composerError, setComposerError] = useState<string | null>(null);
  const [blockedNote, setBlockedNote] = useState<string | null>(null);
  /** Uploaded-but-unsent attachment, shown as a preview strip above the input. */
  const [attachment, setAttachment] = useState<MessageAttachment | null>(null);
  /** The local object URL behind the preview strip's thumbnail. */
  const [attachmentPreview, setAttachmentPreview] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [gifOpen, setGifOpen] = useState(false);
  const [rt, setRt] = useState<RtState>(() => (mode === "demo" || !getBrowserSupabase() ? "off" : "connecting"));

  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  // Object URLs for the preview strip are revoked when replaced or unmounted.
  useEffect(() => {
    return () => {
      if (attachmentPreview) URL.revokeObjectURL(attachmentPreview);
    };
  }, [attachmentPreview]);

  // Live values for the realtime handler and polls, synced after commit.
  const threadRef = useRef<ChatMessage[]>([]);
  const membersRef = useRef<ThreadMember[]>([]);
  const pendingRef = useRef<ChatMessage[]>([]);
  useEffect(() => {
    threadRef.current = thread;
    membersRef.current = members;
    pendingRef.current = pending;
  }, [thread, members, pending]);

  const reload = useCallback(async () => {
    setThreadState("loading");
    setThreadError(null);
    const r = await loadThreadAction(conv.id);
    if (!r.ok) {
      setThreadState("error");
      setThreadError(r.error);
      return;
    }
    setThread((t) => mergeMessages(t, r.messages));
    if (r.members.length > 0) setMembers(r.members);
    setInitialIds((prev) => (prev.size > 0 ? prev : new Set(r.messages.map((m) => m.id))));
    setHasMore(r.hasMore);
    setThreadState("ready");
    onRead(conv.id);
  }, [conv.id, onRead]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const r = await loadThreadAction(conv.id);
      if (cancelled) return;
      if (!r.ok) {
        setThreadState("error");
        setThreadError(r.error);
        return;
      }
      setThread(r.messages);
      setMembers(r.members);
      setInitialIds(new Set(r.messages.map((m) => m.id)));
      setHasMore(r.hasMore);
      setThreadState("ready");
      onRead(conv.id);
    })();
    return () => {
      cancelled = true;
    };
  }, [conv.id, onRead]);

  /* Realtime: postgres_changes INSERT filtered to this conversation. */
  const refetch = useCallback(
    async (conversationId: string) => {
      const r = await loadThreadAction(conversationId);
      if (!r.ok) return;
      setThread((t) => mergeMessages(t, r.messages));
      if (r.members.length > 0) setMembers(r.members);
      onRead(conversationId);
    },
    [onRead],
  );

  const handleRemoteInsert = useCallback(
    (row: Record<string, unknown>) => {
      const m = row as unknown as MessageEventRow;
      if (!m?.id || !m.conversation_id || m.conversation_id !== conv.id) return;
      if (m.sender_id === me.id) return; // own echo: the RPC response already landed
      const id = String(m.id);
      if (threadRef.current.some((x) => x.id === id) || pendingRef.current.some((x) => x.id === id)) return;

      const sender = membersRef.current.find((x) => x.id === m.sender_id);
      const replyTarget = m.reply_to ? threadRef.current.find((x) => x.id === m.reply_to) : undefined;
      // Defensive: if the sender or the replied-to message isn't in the loaded
      // window, refetch the thread instead of guessing at names.
      if (!sender || (m.reply_to && !replyTarget)) {
        void refetch(conv.id);
        return;
      }
      const body = m.deleted_at ? null : (m.body ?? null);
      const attachmentType = m.deleted_at ? null : asAttachmentType(m.attachment_type);
      const msg: ChatMessage = {
        id,
        conversationId: conv.id,
        senderId: sender.id,
        senderName: sender.displayName,
        senderUsername: sender.username,
        body,
        attachment:
          !m.deleted_at && attachmentType && m.attachment_url
            ? { url: m.attachment_url, type: attachmentType, name: m.attachment_name ?? null, size: m.attachment_size ?? null }
            : null,
        createdAt: String(m.created_at),
        editedAt: m.edited_at ? String(m.edited_at) : null,
        deleted: Boolean(m.deleted_at),
        reactions: m.reactions ?? {},
        replyTo: replyTarget
          ? {
              id: replyTarget.id,
              senderName: replyTarget.senderName,
              body: replyTarget.body,
              attachmentType: replyTarget.attachment?.type ?? null,
              deleted: replyTarget.deleted,
            }
          : null,
        mine: false,
      };
      setThread((t) => mergeMessages(t, [msg]));
      onLastMessage(conv.id, { body, attachmentType, createdAt: msg.createdAt, mine: false });
      onRead(conv.id);
    },
    [conv.id, me.id, onLastMessage, onRead, refetch],
  );

  useEffect(() => {
    const supabase = mode === "demo" ? null : getBrowserSupabase();
    if (!supabase) return;
    const channel = supabase
      .channel(`messages:conv:${conv.id}`)
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "messages", filter: `conversation_id=eq.${conv.id}` },
        (payload) => handleRemoteInsert(payload.new as Record<string, unknown>),
      )
      .subscribe((status) => {
        if (status === "SUBSCRIBED") setRt("live");
        else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") setRt("off");
        else setRt("connecting");
      });
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [conv.id, handleRemoteInsert, mode]);

  /* Fallback floor: catch up once, then poll every 15s while realtime is down. */
  useEffect(() => {
    if (rt === "live" || mode === "demo") return;
    const tick = setTimeout(() => void refetch(conv.id), 0);
    const poll = setInterval(() => void refetch(conv.id), 15_000);
    return () => {
      clearTimeout(tick);
      clearInterval(poll);
    };
  }, [conv.id, mode, refetch, rt]);

  /* Auto-scroll: jump on mount, glide when a message lands near the bottom. */
  const rowCount = thread.length + pending.length;
  const prevCountRef = useRef<number | null>(null);
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const first = prevCountRef.current === null;
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 240;
    if (first || nearBottom) el.scrollTo({ top: el.scrollHeight, behavior: first || reduce ? "auto" : "smooth" });
    prevCountRef.current = rowCount;
  }, [rowCount, reduce, threadState]);

  /* Composer */
  const autosize = useCallback(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 132)}px`;
  }, []);

  useEffect(() => {
    autosize();
  }, [draft, autosize]);

  const clearAttachment = useCallback(() => {
    setAttachment(null);
    setAttachmentPreview(null);
  }, []);

  /* Pick a file: validate locally, then upload through the server action. */
  const pickFile = useCallback(
    async (file: File | null | undefined) => {
      if (!file) return;
      setComposerError(null);
      const kind = classifyAttachment(file);
      if (!kind) {
        setComposerError("That file type isn't supported. Try an image, a short video, a PDF or a document.");
        return;
      }
      if (file.size > ATTACHMENT_LIMITS[kind]) {
        setComposerError(tooLargeMessage(kind));
        return;
      }
      setUploading(true);
      clearAttachment();
      if (kind === "image") setAttachmentPreview(URL.createObjectURL(file));
      const fd = new FormData();
      fd.set("file", file, file.name || "attachment");
      const r = await uploadMessageAttachmentAction(fd);
      setUploading(false);
      if (!r.ok) {
        clearAttachment();
        setComposerError(r.error);
        return;
      }
      setAttachment(r.attachment);
      inputRef.current?.focus();
    },
    [clearAttachment],
  );

  /* A sticker from the curated picker goes out with the next send. */
  const pickSticker = useCallback((sticker: MessageAttachment) => {
    setComposerError(null);
    setAttachmentPreview(null);
    setAttachment(sticker);
    inputRef.current?.focus();
  }, []);

  const send = useCallback(async () => {
    const body = draft.trim();
    const att = attachment;
    if ((!body && !att) || sending || uploading) return;
    const reply = replyTo;
    const tempId = `pending-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const optimistic: ChatMessage = {
      id: tempId,
      conversationId: conv.id,
      senderId: me.id,
      senderName: me.displayName,
      senderUsername: me.username,
      body: body || null,
      attachment: att,
      createdAt: new Date().toISOString(),
      editedAt: null,
      deleted: false,
      reactions: {},
      replyTo: reply
        ? {
            id: reply.id,
            senderName: reply.senderName,
            body: reply.body,
            attachmentType: reply.attachment?.type ?? null,
            deleted: reply.deleted,
          }
        : null,
      mine: true,
    };
    setPending((p) => [...p, optimistic]);
    setDraft("");
    setReplyTo(null);
    clearAttachment();
    setComposerError(null);
    setBlockedNote(null);
    setSending(true);
    const r = await sendMessageAction(conv.id, body, reply?.id ?? null, att);
    setSending(false);
    if (!r.ok) {
      setPending((p) => p.filter((m) => m.id !== tempId));
      setDraft(body);
      setReplyTo(reply);
      setAttachment(att);
      setComposerError(r.error);
      if (r.blocked) setBlockedNote(r.error);
      return;
    }
    setPending((p) => p.filter((m) => m.id !== tempId));
    setThread((t) => mergeMessages(t, [r.message]));
    onLastMessage(conv.id, { body: body || null, attachmentType: att?.type ?? null, createdAt: r.message.createdAt, mine: true });
    onRead(conv.id); // send_message() stamps last_read_at server-side; keep the rail in step
    router.refresh();
  }, [attachment, clearAttachment, conv.id, draft, me.displayName, me.id, me.username, onLastMessage, onRead, replyTo, router, sending, uploading]);

  const submitEdit = useCallback(async () => {
    if (!editing) return;
    const body = draft.trim();
    if (!body) return;
    setSending(true);
    setComposerError(null);
    const r = await editMessageAction(editing.id, body);
    setSending(false);
    if (!r.ok) {
      setComposerError(r.error);
      return;
    }
    setThread((t) => t.map((m) => (m.id === editing.id ? r.message : m)));
    setEditing(null);
    setDraft("");
    router.refresh();
  }, [draft, editing, router]);

  const onSubmit = useCallback(
    (e: React.FormEvent) => {
      e.preventDefault();
      if (editing) void submitEdit();
      else void send();
    },
    [editing, send, submitEdit],
  );

  const onKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
      if (e.key === "Escape") {
        if (editing) {
          setEditing(null);
          setDraft("");
        }
        return;
      }
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        if (editing) void submitEdit();
        else void send();
      }
    },
    [editing, send, submitEdit],
  );

  /* Bubble callbacks */
  const callbacks: BubbleCallbacks = useMemo(
    () => ({
      onReply: (m) => {
        setReplyTo(m.deleted ? null : m);
        inputRef.current?.focus();
      },
      onEdit: (m) => {
        if (Date.now() - Date.parse(m.createdAt) > EDIT_WINDOW_MS) {
          showToast("Messages can be edited for an hour after they're sent.");
          return;
        }
        setEditing(m);
        setDraft(m.body ?? "");
        inputRef.current?.focus();
      },
      onDelete: (m) => {
        void (async () => {
          const r = await deleteMessageAction(m.id);
          if (!r.ok) {
            showToast(r.error);
            return;
          }
          setThread((t) => t.map((x) => (x.id === m.id ? { ...x, deleted: true, body: null, reactions: {} } : x)));
          router.refresh();
        })();
      },
      onReact: (m, emoji) => {
        if (mode === "demo") {
          showToast("Messages land when a backend is connected.");
          return;
        }
        // Optimistic toggle, then reconcile with the server's answer.
        setThread((t) =>
          t.map((x) => {
            if (x.id !== m.id) return x;
            const ids = new Set(x.reactions[emoji] ?? []);
            if (ids.has(me.id)) ids.delete(me.id);
            else ids.add(me.id);
            const next = { ...x.reactions, [emoji]: [...ids] };
            if (ids.size === 0) delete next[emoji];
            return { ...x, reactions: next };
          }),
        );
        void (async () => {
          const r = await reactMessageAction(m.id, emoji);
          if (!r.ok) {
            showToast(r.error);
            return;
          }
          setThread((t) => t.map((x) => (x.id === m.id ? { ...x, reactions: r.reactions } : x)));
        })();
      },
    }),
    [me.id, mode, router, showToast],
  );

  const loadEarlier = useCallback(async () => {
    if (!hasMore || threadRef.current.length === 0 || loadingEarlier) return;
    setLoadingEarlier(true);
    const el = scrollRef.current;
    const preserve = el ? el.scrollHeight - el.scrollTop : 0;
    const r = await loadThreadAction(conv.id, threadRef.current[0]?.createdAt ?? null);
    setLoadingEarlier(false);
    if (!r.ok) {
      showToast(r.error);
      return;
    }
    setHasMore(r.hasMore);
    setThread((t) => mergeMessages(t, r.messages));
    requestAnimationFrame(() => {
      const el2 = scrollRef.current;
      if (el2) el2.scrollTop = el2.scrollHeight - preserve;
    });
  }, [conv.id, hasMore, loadingEarlier, showToast]);

  /* "Today"/"Yesterday" is a browser-local judgement, so it is resolved after
     mount. Before that the separator shows the calendar date, which is
     identical on the server and the client and therefore hydration-safe. */
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    const id = window.setTimeout(() => setNow(new Date()), 0);
    return () => window.clearTimeout(id);
  }, []);

  /* Rendered rows: day separators + messages. */
  const rows = useMemo(() => {
    const all = [...thread, ...pending];
    all.sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
    const out: ({ kind: "day"; key: string; label: string } | { kind: "msg"; key: string; msg: ChatMessage; pending: boolean })[] = [];
    let lastDay = "";
    for (const m of all) {
      const d = new Date(m.createdAt);
      const key = d.toDateString();
      if (key !== lastDay) {
        out.push({ kind: "day", key: `day-${key}`, label: now ? dayLabel(d, now) : d.toLocaleDateString("en-GB", { day: "numeric", month: "short" }) });
        lastDay = key;
      }
      out.push({ kind: "msg", key: m.id, msg: m, pending: m.id.startsWith("pending-") });
    }
    return out;
  }, [thread, pending, now]);

  let msgIndex = 0;

  return (
    <motion.div
      initial={reduce ? false : { opacity: 0, x: 18 }}
      animate={{ opacity: 1, x: 0 }}
      transition={{ type: "spring", stiffness: 320, damping: 34 }}
      className="glass grain flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-3xl"
    >
      {/* Header */}
      <div className="flex shrink-0 items-center gap-3 border-b border-line px-4 py-3 md:px-5">
        <button
          type="button"
          onClick={onBack}
          aria-label="Back to conversations"
          className="grid size-8 shrink-0 place-items-center rounded-lg bg-ink-2 text-text-2 transition-colors hover:text-text-1 md:hidden"
        >
          <ArrowLeft className="size-4" aria-hidden />
        </button>
        <span className="grid size-10 shrink-0 place-items-center rounded-full border border-line-strong bg-gradient-to-br from-ink-3 to-ink-2 text-xs font-bold uppercase text-accent">
          {conv.kind === "guild" ? <MessagesSquare className="size-4" aria-hidden /> : conv.title.slice(0, 2)}
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold text-text-1">{conv.title}</p>
          <p className="truncate text-xs text-text-3">{conv.kind === "guild" ? "Grove channel" : `@${conv.otherUsername ?? ""}`}</p>
        </div>
        <RtBadge state={rt} />
      </div>

      {/* Messages */}
      {/* A chat anchors to the bottom: `justify-end` on an inner flex column
          keeps the newest message next to the composer instead of leaving a
          void under three short lines, while still allowing scroll when the
          transcript overflows. */}
      <div ref={scrollRef} className="flex min-h-0 flex-1 flex-col overflow-y-auto px-4 py-3 md:px-5">
        {conv.isRequest && (
          <div className="mb-4 flex items-center gap-3 rounded-2xl border border-warn/40 bg-warn/10 px-4 py-3">
            <MessagesSquare className="size-4 shrink-0 text-warn" aria-hidden />
            <p className="flex-1 text-xs leading-relaxed text-text-2">
              {conv.title} wants to message you. Accepting moves it into your inbox — replying does too.
            </p>
            <button
              type="button"
              onClick={() => onAccept(conv.id, true)}
              className="flex shrink-0 items-center gap-1 rounded-lg border border-accent/40 bg-accent/15 px-3 py-1.5 text-xs font-semibold text-accent transition-colors hover:bg-accent/25"
            >
              <Check className="size-3.5" aria-hidden /> Accept
            </button>
          </div>
        )}

        {threadState === "loading" && <ThreadSkeleton />}

        {threadState === "error" && (
          <div className="flex h-full flex-col items-center justify-center gap-3 text-center">
            <p className="text-sm text-danger">{threadError}</p>
            <button
              type="button"
              onClick={() => void reload()}
              className="rounded-xl border border-line bg-ink-2 px-3.5 py-2 text-xs font-semibold text-text-2 hover:text-text-1"
            >
              Try again
            </button>
          </div>
        )}

        {threadState === "ready" && (
          <div className="mt-auto">
            {hasMore && (
              <div className="flex justify-center pb-3">
                <button
                  type="button"
                  onClick={() => void loadEarlier()}
                  disabled={loadingEarlier}
                  className="rounded-full border border-line bg-ink-2/70 px-3.5 py-1.5 text-xs text-text-3 transition-colors hover:text-text-1 disabled:opacity-50"
                >
                  {loadingEarlier ? "Loading…" : "Load earlier messages"}
                </button>
              </div>
            )}
            <div className="space-y-1">
              {rows.map((row) => {
                if (row.kind === "day") {
                  return (
                    <div key={row.key} className="flex items-center gap-3 py-2.5">
                      <span className="hairline-x flex-1" aria-hidden />
                      <span className="text-[0.625rem] font-semibold uppercase tracking-[0.14em] text-text-3">{row.label}</span>
                      <span className="hairline-x flex-1" aria-hidden />
                    </div>
                  );
                }
                const existed = initialIds.has(row.msg.id);
                const delay = existed ? Math.min(msgIndex++ * 0.018, 0.3) : 0;
                if (!existed) msgIndex++;
                return <MessageBubble key={row.key} message={row.msg} myId={me.id} pending={row.pending} entranceDelay={delay} callbacks={callbacks} />;
              })}
              {rows.length === 0 && (
                <p className="py-10 text-center text-sm text-text-3">No messages yet. Say hello — writes follow the message rules, so blocks and requests hold.</p>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Composer */}
      <div className="shrink-0 border-t border-line p-3 md:p-4">
        {blockedNote && (
          <div className="mb-2 flex items-center gap-2.5 rounded-xl border border-danger/40 bg-danger/10 px-3.5 py-2.5" role="alert">
            <Ban className="size-4 shrink-0 text-danger" aria-hidden />
            <p className="flex-1 text-xs leading-relaxed text-text-2">{blockedNote}</p>
            <button type="button" onClick={() => setBlockedNote(null)} aria-label="Dismiss" className="text-text-3 hover:text-text-1">
              <X className="size-3.5" aria-hidden />
            </button>
          </div>
        )}
        {editing && (
          <div className="mb-2 flex items-center gap-2.5 rounded-xl border border-accent/40 bg-accent/10 px-3.5 py-2">
            <p className="flex-1 text-xs text-text-2">
              Editing your message from{" "}
              {new Date(editing.createdAt).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}
            </p>
            <button
              type="button"
              onClick={() => {
                setEditing(null);
                setDraft("");
              }}
              aria-label="Cancel edit"
              className="text-text-3 hover:text-text-1"
            >
              <X className="size-3.5" aria-hidden />
            </button>
          </div>
        )}
        {replyTo && !editing && (
          <div className="mb-2 flex items-center gap-2.5 rounded-xl border border-line bg-ink-2/70 px-3.5 py-2">
            <div className="min-w-0 flex-1 border-l-2 border-accent/60 pl-2.5">
              <p className="truncate text-[0.6875rem] font-semibold text-accent">{replyTo.senderName}</p>
              <p className="truncate text-xs text-text-3">
                {previewText(replyTo.body, replyTo.attachment?.type, replyTo.deleted)}
              </p>
            </div>
            <button type="button" onClick={() => setReplyTo(null)} aria-label="Cancel reply" className="text-text-3 hover:text-text-1">
              <X className="size-3.5" aria-hidden />
            </button>
          </div>
        )}

        {/* Attachment preview strip: uploaded file (or sticker) before send. */}
        {(attachment || uploading) && !editing && (
          <div className="mb-2 flex items-center gap-2.5 rounded-xl border border-line bg-ink-2/70 px-2.5 py-2">
            {uploading ? (
              <span className="grid size-12 shrink-0 place-items-center rounded-lg border border-line bg-ink-1">
                <Loader2 className="size-4 animate-spin text-accent" aria-hidden />
              </span>
            ) : attachment?.type === "image" || attachment?.type === "gif" ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={attachmentPreview ?? attachment.url}
                alt=""
                className="size-12 shrink-0 rounded-lg border border-line object-cover"
              />
            ) : (
              <span className="grid size-12 shrink-0 place-items-center rounded-lg border border-line bg-ink-1 text-accent" aria-hidden>
                <FileText className="size-4" />
              </span>
            )}
            <div className="min-w-0 flex-1">
              <p className="truncate text-xs font-semibold text-text-1">
                {uploading ? "Uploading…" : (attachment?.name ?? "Attachment")}
              </p>
              <p className="text-[0.625rem] text-text-3">
                {uploading
                  ? "Sending once the upload lands"
                  : attachment?.size != null
                    ? formatBytes(attachment.size)
                    : attachment?.type === "gif"
                      ? "Sticker"
                      : ""}
              </p>
            </div>
            <button
              type="button"
              onClick={clearAttachment}
              disabled={uploading}
              aria-label="Remove attachment"
              className="grid size-7 shrink-0 place-items-center rounded-lg text-text-3 transition-colors hover:bg-white/[0.06] hover:text-text-1 disabled:opacity-40"
            >
              <X className="size-3.5" aria-hidden />
            </button>
          </div>
        )}

        <form onSubmit={onSubmit} className="relative flex items-end gap-2">
          <input
            ref={fileRef}
            type="file"
            accept={ATTACHMENT_ACCEPT}
            className="sr-only"
            onChange={(e) => {
              const f = e.target.files?.[0];
              void pickFile(f);
              e.target.value = "";
            }}
            aria-label="Attach a photo, video or document"
          />
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            disabled={uploading || sending || Boolean(blockedNote)}
            aria-label="Attach a file"
            className="grid size-11 shrink-0 place-items-center rounded-2xl border border-line bg-ink-1/70 text-text-2 transition-colors hover:border-accent/40 hover:text-accent disabled:pointer-events-none disabled:opacity-40"
          >
            {uploading ? <Loader2 className="size-4.5 animate-spin" aria-hidden /> : <Paperclip className="size-4.5" aria-hidden />}
          </button>
          <div className="relative shrink-0">
            <button
              type="button"
              onClick={() => setGifOpen((v) => !v)}
              disabled={sending || Boolean(blockedNote)}
              aria-label="Send a GIF or sticker"
              aria-expanded={gifOpen}
              aria-haspopup="dialog"
              className={cn(
                "grid size-11 shrink-0 place-items-center rounded-2xl border transition-colors disabled:pointer-events-none disabled:opacity-40",
                gifOpen
                  ? "border-accent/50 bg-accent/15 text-accent"
                  : "border-line bg-ink-1/70 text-text-2 hover:border-accent/40 hover:text-accent",
              )}
            >
              <Sticker className="size-4.5" aria-hidden />
            </button>
            {gifOpen && (
              <GifPicker onPick={pickSticker} onClose={() => setGifOpen(false)} disabled={Boolean(blockedNote)} />
            )}
          </div>
          <textarea
            ref={inputRef}
            rows={1}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={onKeyDown}
            placeholder={attachment ? "Add a caption…  (Enter sends)" : "Write a message…  (Enter sends, Shift+Enter breaks a line)"}
            aria-label="Write a message"
            disabled={Boolean(blockedNote)}
            className="max-h-[132px] min-h-[44px] w-full resize-none rounded-2xl border border-line bg-ink-1/70 px-4 py-3 text-sm leading-relaxed text-text-1 outline-none transition-colors placeholder:text-text-3 focus:border-accent/50 disabled:opacity-60"
          />
          <button
            type="submit"
            disabled={(!draft.trim() && !attachment) || sending || uploading || Boolean(blockedNote)}
            aria-label={editing ? "Save edit" : attachment ? "Send attachment" : "Send message"}
            className="grid size-11 shrink-0 place-items-center rounded-2xl border border-accent/40 bg-accent/15 text-accent shadow-[0_0_24px_-8px_var(--accent-glow)] transition-colors hover:bg-accent/25 disabled:pointer-events-none disabled:border-line disabled:bg-ink-2 disabled:text-text-3 disabled:shadow-none"
          >
            <SendHorizontal className={cn("size-4.5", sending && "animate-pulse")} aria-hidden />
          </button>
        </form>
        <AnimatePresence>
          {composerError && (
            <motion.p
              initial={reduce ? false : { opacity: 0, y: -4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              role="alert"
              className="mt-1.5 text-xs text-danger"
            >
              {composerError}
            </motion.p>
          )}
        </AnimatePresence>
      </div>
    </motion.div>
  );
}

/* ── Pieces ──────────────────────────────────────────────────────────────── */

function RtBadge({ state }: { state: RtState }) {
  if (state === "live") {
    return (
      <span className="flex shrink-0 items-center gap-1.5 text-[0.625rem] font-semibold uppercase tracking-wider text-text-3">
        <span className="size-1.5 animate-breathe rounded-full bg-accent" aria-hidden /> Live
      </span>
    );
  }
  return (
    <span className="shrink-0 text-[0.625rem] uppercase tracking-wider text-text-3">
      {state === "connecting" ? "connecting…" : "reconnecting…"}
    </span>
  );
}

function EmptyThread() {
  return (
    <div className="glass grain flex h-full w-full flex-col items-center justify-center gap-3 rounded-3xl px-8 text-center">
      <span className="grid size-16 place-items-center rounded-3xl border border-line bg-ink-2 text-text-3 shadow-[0_0_40px_-14px_var(--accent-glow)]">
        <MessagesSquare className="size-7" aria-hidden />
      </span>
      <p className="font-display text-lg font-semibold text-text-1">Pick a conversation</p>
      <p className="max-w-xs text-xs leading-relaxed text-text-3">
        Your directs and Grove channels live here. Requests wait at the bottom of the rail until you let someone in.
      </p>
    </div>
  );
}

function ThreadSkeleton() {
  return (
    <div className="space-y-3 py-2" aria-busy>
      <div className="h-3 w-20 rounded-full bg-white/[0.04] sheen" />
      <div className="h-10 w-2/5 rounded-2xl bg-white/[0.04] sheen" />
      <div className="ml-auto h-12 w-1/2 rounded-2xl bg-white/[0.04] sheen" />
      <div className="h-14 w-3/5 rounded-2xl bg-white/[0.04] sheen" />
    </div>
  );
}
