"use client";

import Image from "next/image";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useCallback, useEffect, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { FileText, Loader2, MessageSquarePlus, Paperclip, Send, Trash2, X } from "lucide-react";
import { useViewerStore } from "@/components/shell/viewerStore";
import { Companion, COMPANIONS } from "@/components/companions/Companion";
import { cn } from "@/lib/cn";

interface Msg {
  id: number;
  role: "user" | "agent";
  text: string;
  attachment?: { name: string; kind: "image" | "file"; url?: string } | null;
  streaming?: boolean;
}

interface Convo {
  id: string;
  title: string;
  preview: string;
  updatedAt: string;
}

const SUGGESTIONS = ["What should I do next?", "Can I afford 12,000?", "How's my streak?", "How close is my next tier?"];
const LESSON_SUGGESTIONS = ["Explain this simply", "Give me a real-world example", "Quiz me on this", "Why does this matter?"];

/**
 * The agent dock (§21.2, Phase-1 §6): parked at the lower-left corner so it
 * never crosses the Arena's left-edge P&L tracker zone (§6.1), with a
 * conversation rail (new / switch / delete), file attachments with previews,
 * and the same streamed replies.
 */
export function AgentDock() {
  const [open, setOpen] = useState(false);
  const [railOpen, setRailOpen] = useState(false);
  const [convos, setConvos] = useState<Convo[] | null>(null);
  const [convoId, setConvoId] = useState<string | null>(null);
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [input, setInput] = useState("");
  const [attachment, setAttachment] = useState<{ file: File; url: string | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const viewer = useViewerStore((s) => s.viewer);
  const reduce = useReducedMotion();
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const nextId = useRef(1);
  const companion = viewer?.companion ?? "fern";
  const name = COMPANIONS[companion].name;

  useEffect(() => {
    if (open) inputRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (railOpen) setRailOpen(false);
        else setOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, railOpen]);

  const loadThread = useCallback(async (id: string) => {
    const d = (await fetch(`/api/agent/history?id=${id}`).then((r) => (r.ok ? r.json() : null)).catch(() => null)) as { messages?: { id: string; role: string; text: string }[] } | null;
    setMsgs((d?.messages ?? []).slice(-30).map((m) => ({ id: nextId.current++, role: m.role === "user" ? "user" : "agent", text: m.text })));
  }, []);

  const loadList = useCallback(async () => {
    const d = (await fetch("/api/agent/history").then((r) => (r.ok ? r.json() : null)).catch(() => null)) as { conversations?: Convo[] } | null;
    setConvos(d?.conversations ?? []);
    return d?.conversations ?? [];
  }, []);

  // On first open: list threads; open the newest (or none).
  const [hydrated, setHydrated] = useState(false);
  useEffect(() => {
    if (!open || hydrated) return;
    setHydrated(true);
    void (async () => {
      const list = await loadList();
      if (list.length > 0) {
        setConvoId(list[0].id);
        await loadThread(list[0].id);
      }
    })();
  }, [open, hydrated, loadList, loadThread]);

  // Lesson-tutor mode: on a lesson page the dock coaches instead of plans.
  const [onLesson, setOnLesson] = useState(false);
  useEffect(() => {
    const update = () => setOnLesson(window.location.pathname.startsWith("/learn/"));
    update();
    window.addEventListener("popstate", update);
    return () => window.removeEventListener("popstate", update);
  }, []);
  const suggestions = onLesson ? LESSON_SUGGESTIONS : SUGGESTIONS;

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: reduce ? "auto" : "smooth" });
  }, [msgs, reduce]);

  function pickAttachment(e: ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    if (!f) return;
    if (f.size > 4 * 1024 * 1024) return;
    const isImage = f.type.startsWith("image/");
    setAttachment({ file: f, url: isImage ? URL.createObjectURL(f) : null });
    e.target.value = "";
  }

  const send = useCallback(
    async (text: string) => {
      if ((!text.trim() && !attachment) || busy) return;
      setInput("");
      setBusy(true);
      const att = attachment!;
      setAttachment(null);
      const userMsg: Msg = {
        id: nextId.current++,
        role: "user",
        text: text.trim() || `(${att.file.name})`,
        attachment: att ? { name: att.file.name, kind: att.file.type.startsWith("image/") ? "image" : "file", url: att.url ?? undefined } : null,
      };
      const agentId = nextId.current++;
      setMsgs((m) => [...m, userMsg, { id: agentId, role: "agent", text: "", streaming: true }]);
      try {
        const fd = new FormData();
        fd.set("message", text.trim() || "(see attachment)");
        if (convoId) fd.set("conversationId", convoId);
        if (att) fd.set("file_0", att.file, att.file.name);
        const res = await fetch("/api/agent/chat", { method: "POST", body: fd });
        if (!res.ok || !res.body) {
          const err = (await res.json().catch(() => ({}))) as { error?: string };
          throw new Error(err.error ?? "I couldn't reach my brain just now.");
        }
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let first = true;
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          const chunk = decoder.decode(value, { stream: true });
          if (first && chunk.startsWith("{")) {
            // The first line carries the resolved conversation id.
            try {
              const parsed = JSON.parse(chunk.split("\n")[0]) as { conversationId?: string };
              if (parsed.conversationId) {
                setConvoId(parsed.conversationId);
                void loadList();
              }
              const rest = chunk.slice(chunk.indexOf("\n") + 1);
              first = false;
              if (rest) setMsgs((m) => m.map((x) => (x.id === agentId ? { ...x, text: x.text + rest } : x)));
              continue;
            } catch {
              /* plain text after all */
            }
          }
          first = false;
          setMsgs((m) => m.map((x) => (x.id === agentId ? { ...x, text: x.text + chunk } : x)));
        }
      } catch (e) {
        setMsgs((m) => m.map((x) => (x.id === agentId ? { ...x, text: (e as Error).message } : x)));
      } finally {
        setMsgs((m) => m.map((x) => (x.id === agentId ? { ...x, streaming: false } : x)));
        setBusy(false);
      }
    },
    [busy, attachment, convoId, loadList],
  );

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    void send(input);
  }

  async function newChat() {
    // The greeting stays local; "new" is resolved by the server on the next
    // real message, and the thread list refreshes when it comes back.
    setConvoId("new");
    setMsgs([{ id: nextId.current++, role: "agent", text: "Fresh start. What are we working on?" }]);
    setRailOpen(false);
    inputRef.current?.focus();
  }

  async function deleteConvo(id: string) {
    setConvos((xs) => (xs ?? []).filter((c) => c.id !== id));
    await fetch(`/api/agent/history?id=${id}`, { method: "DELETE" }).catch(() => {});
    if (convoId === id || convoId === "new") {
      const rest = (convos ?? []).filter((c) => c.id !== id);
      if (rest.length > 0) {
        setConvoId(rest[0].id);
        void loadThread(rest[0].id);
      } else {
        setConvoId(null);
        setMsgs([]);
      }
    }
  }

  return (
    <div className="fixed bottom-24 right-4 z-50 md:bottom-6 md:right-6">
      <AnimatePresence>
        {open && (
          <motion.section
            role="dialog"
            aria-label={`${name}, your EcoSpark agent`}
            initial={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.85, y: 20 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.9, y: 16 }}
            transition={{ type: "spring", stiffness: 380, damping: 30 }}
            style={{ transformOrigin: "bottom right" }}
            className="absolute bottom-[72px] right-0 flex h-[min(560px,calc(100dvh-140px))] w-[min(400px,calc(100vw-32px))] flex-col overflow-hidden rounded-[24px] border border-line-strong bg-ink-1/95 shadow-[var(--shadow-float)] backdrop-blur-2xl"
          >
            <header className="flex items-center gap-2 border-b border-line px-3 py-2.5">
              <button
                type="button"
                onClick={() => setRailOpen((v) => !v)}
                className="grid size-8 place-items-center rounded-lg text-text-3 hover:bg-white/[0.06] hover:text-text-1"
                aria-label={railOpen ? "Close conversations" : "Open conversations"}
                aria-expanded={railOpen}
              >
                {railOpen ? <X className="size-4" /> : <MessageSquarePlus className="size-4" />}
              </button>
              <span className="relative grid size-9 place-items-center">
                <Companion id={companion} size={38} />
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold">{name}</p>
                <p className="truncate text-[0.625rem] text-text-3">Knows your numbers · can never move Spark</p>
              </div>
              <button
                type="button"
                onClick={() => void newChat()}
                className="inline-flex items-center gap-1.5 rounded-xl border border-line px-2.5 py-1.5 text-xs font-semibold text-text-2 transition-colors hover:border-accent/40 hover:text-text-1"
                aria-label="Start a new chat"
              >
                <MessageSquarePlus className="size-3.5" aria-hidden /> New
              </button>
              <button onClick={() => setOpen(false)} className="grid size-8 place-items-center rounded-lg text-text-3 hover:bg-white/[0.06] hover:text-text-1" aria-label="Close agent">
                <X className="size-4" />
              </button>
            </header>

            {/* Conversation rail */}
            <AnimatePresence>
              {railOpen && (
                <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} className="overflow-hidden border-b border-line bg-ink-2/60">
                  <div className="max-h-52 space-y-1 overflow-y-auto p-2">
                    {(convos ?? []).length === 0 && <p className="px-2 py-3 text-center text-xs text-text-3">No past chats yet.</p>}
                    {(convos ?? []).map((c) => (
                      <div key={c.id} className={cn("group flex items-center gap-2 rounded-xl px-2.5 py-2", convoId === c.id ? "bg-accent/10" : "hover:bg-white/[0.05]")}>
                        <button
                          type="button"
                          onClick={() => {
                            setConvoId(c.id);
                            setRailOpen(false);
                            void loadThread(c.id);
                          }}
                          className="min-w-0 flex-1 text-left"
                        >
                          <p className="truncate text-xs font-semibold text-text-1">{c.title}</p>
                          <p className="truncate text-[0.625rem] text-text-3">{c.preview || "…"}</p>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            if (window.confirm("Delete this chat? This can't be undone.")) void deleteConvo(c.id);
                          }}
                          className="grid size-7 shrink-0 place-items-center rounded-lg text-text-3 opacity-0 transition-opacity hover:text-danger group-hover:opacity-100"
                          aria-label={`Delete chat: ${c.title}`}
                        >
                          <Trash2 className="size-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>

            <div ref={listRef} className="flex-1 space-y-3 overflow-y-auto px-4 py-4" aria-live="polite">
              {msgs.length === 0 && (
                <div className="py-6 text-center">
                  <p className="font-display text-lg font-semibold">Hey {viewer?.displayName ?? "there"} 👋</p>
                  <p className="mx-auto mt-1.5 max-w-[16rem] text-sm text-text-2">Ask me anything about your tasks, streak, balance or progress — or drop in a photo.</p>
                </div>
              )}
              {msgs.map((m) => (
                <div key={m.id} className={cn("flex flex-col", m.role === "user" ? "items-end" : "items-start")}>
                  {m.attachment && (
                    <div className={cn("mb-1 max-w-[85%] overflow-hidden rounded-2xl border border-line", m.attachment.kind === "image" ? "" : "flex items-center gap-2 px-3 py-2")}>
                      {m.attachment.kind === "image" && m.attachment.url ? (
                        <Image src={m.attachment.url} alt={m.attachment.name} width={220} height={160} unoptimized className="max-h-40 w-auto rounded-2xl object-cover" />
                      ) : (
                        <>
                          <FileText className="size-4 text-accent" aria-hidden />
                          <span className="truncate text-xs text-text-2">{m.attachment.name}</span>
                        </>
                      )}
                    </div>
                  )}
                  <div
                    className={cn(
                      "max-w-[85%] rounded-2xl px-3.5 py-2.5 text-sm leading-relaxed",
                      m.role === "user" ? "rounded-br-md bg-accent text-accent-ink" : "panel rounded-tl-md text-text-1",
                    )}
                  >
                    {m.text || (m.streaming && <TypingDots />)}
                    {m.streaming && m.text && <span className="ml-0.5 inline-block h-3.5 w-0.5 translate-y-0.5 animate-pulse bg-accent" />}
                  </div>
                </div>
              ))}
            </div>

            {msgs.length === 0 && (
              <div className="flex flex-wrap gap-1.5 px-4 pb-2">
                {suggestions.map((s) => (
                  <button key={s} onClick={() => send(s)} className="rounded-full border border-line px-3 py-1.5 text-xs text-text-2 transition-colors hover:border-accent/40 hover:text-text-1">
                    {s}
                  </button>
                ))}
              </div>
            )}

            {attachment && (
              <div className="mx-3 mb-1 flex items-center gap-2 rounded-xl border border-line bg-ink-2/60 px-2.5 py-2">
                {attachment.url ? (
                  <Image src={attachment.url} alt="" width={40} height={40} unoptimized className="size-10 rounded-lg object-cover" />
                ) : (
                  <FileText className="size-5 text-accent" aria-hidden />
                )}
                <span className="min-w-0 flex-1 truncate text-xs text-text-2">{attachment.file.name}</span>
                <button type="button" onClick={() => setAttachment(null)} className="text-text-3 hover:text-danger" aria-label="Remove attachment">
                  <X className="size-3.5" />
                </button>
              </div>
            )}

            <form onSubmit={onSubmit} className="flex items-center gap-2 border-t border-line p-3">
              <input ref={fileRef} type="file" accept="image/*,.pdf,.txt,.md,.csv,.json" className="sr-only" onChange={pickAttachment} aria-label="Attach a file" />
              <button type="button" onClick={() => fileRef.current?.click()} disabled={busy} className="grid size-10 shrink-0 place-items-center rounded-xl border border-line text-text-3 transition-colors hover:border-accent/40 hover:text-text-1 disabled:opacity-40" aria-label="Attach a file">
                <Paperclip className="size-4" />
              </button>
              <input
                ref={inputRef}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder={`Message ${name}…`}
                maxLength={2000}
                aria-label="Message"
                className="h-10 min-w-0 flex-1 rounded-xl border border-line bg-ink-1/70 px-3 text-sm outline-none placeholder:text-text-3 focus:border-accent/50"
              />
              <button type="submit" disabled={(!input.trim() && !attachment) || busy} className="grid size-10 place-items-center rounded-xl bg-accent text-accent-ink transition-opacity disabled:opacity-40" aria-label="Send">
                {busy ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />}
              </button>
            </form>
            {viewer?.mode === "demo" && <p className="px-4 pb-2 text-center text-[0.625rem] text-text-3">Offline responder — answers from your real numbers. Full AI arrives with a provider.</p>}
          </motion.section>
        )}
      </AnimatePresence>

      <motion.button
        onClick={() => setOpen((o) => !o)}
        whileHover={reduce ? undefined : { scale: 1.06 }}
        whileTap={{ scale: 0.94 }}
        aria-expanded={open}
        aria-label={open ? "Close agent" : `Open ${name}, your agent`}
        className="relative grid size-14 place-items-center overflow-hidden rounded-full border border-line-strong bg-ink-2 shadow-[0_12px_40px_-8px_var(--accent-glow)]"
      >
        <span aria-hidden className="absolute inset-0 animate-[spin_8s_linear_infinite] rounded-full bg-[conic-gradient(from_0deg,transparent,var(--accent),transparent_40%)] opacity-60" />
        <span className="absolute inset-[2px] rounded-full bg-ink-2" />
        <span className="relative">
          <Companion id={companion} size={50} still={open} />
        </span>
      </motion.button>
    </div>
  );
}

function TypingDots() {
  return (
    <span className="inline-flex gap-1 py-1" aria-label="Typing">
      {[0, 1, 2].map((i) => (
        <span key={i} className="size-1.5 animate-bounce rounded-full bg-text-3" style={{ animationDelay: `${i * 120}ms` }} />
      ))}
    </span>
  );
}
