"use client";

import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Send, X } from "lucide-react";
import { useViewerStore } from "@/components/shell/viewerStore";
import { Companion, COMPANIONS } from "@/components/companions/Companion";
import { cn } from "@/lib/cn";

interface Msg {
  id: number;
  role: "user" | "agent";
  text: string;
  streaming?: boolean;
}

const SUGGESTIONS = ["What should I do next?", "Can I afford 12,000?", "How's my streak?", "How close is my next tier?"];
const LESSON_SUGGESTIONS = ["Explain this simply", "Give me a real-world example", "Quiz me on this", "Why does this matter?"];

/**
 * The agent dock (§21.2): persistent at the lower-right across the whole
 * authenticated app, collapsed by default. Speaks through the user's chosen
 * companion.
 */
export function AgentDock() {
  const [open, setOpen] = useState(false);
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const viewer = useViewerStore((s) => s.viewer);
  const reduce = useReducedMotion();
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const nextId = useRef(1);
  const companion = viewer?.companion ?? "fern";
  const name = COMPANIONS[companion].name;

  useEffect(() => {
    if (open) inputRef.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  // Memory: on first open, reload the tail of the user's conversation.
  const [hydrated, setHydrated] = useState(false);
  useEffect(() => {
    if (!open || hydrated) return;
    setHydrated(true);
    void fetch("/api/agent/history")
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { messages?: { id: number | string; role: string; text: string }[] } | null) => {
        const history = d?.messages;
        if (!history?.length) return;
        setMsgs((m) => {
          if (m.length > 0) return m; // a live exchange beats a stale transcript
          nextId.current = Math.max(1, ...history.map((x) => Number(x.id) + 1));
          return history.slice(-20).map((x) => ({ id: nextId.current++, role: x.role === "user" ? "user" : "agent", text: x.text }));
        });
      })
      .catch(() => {}); // memory is a garnish
  }, [open, hydrated]);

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

  const send = useCallback(
    async (text: string) => {
      const message = text.trim();
      if (!message || busy) return;
      setInput("");
      setBusy(true);
      const userMsg: Msg = { id: nextId.current++, role: "user", text: message };
      const agentId = nextId.current++;
      setMsgs((m) => [...m, userMsg, { id: agentId, role: "agent", text: "", streaming: true }]);
      try {
        const res = await fetch("/api/agent/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ message }),
        });
        if (!res.ok || !res.body) {
          const err = (await res.json().catch(() => ({}))) as { error?: string };
          throw new Error(err.error ?? "I couldn't reach my brain just now.");
        }
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          const chunk = decoder.decode(value, { stream: true });
          setMsgs((m) => m.map((x) => (x.id === agentId ? { ...x, text: x.text + chunk } : x)));
        }
      } catch (e) {
        setMsgs((m) => m.map((x) => (x.id === agentId ? { ...x, text: (e as Error).message } : x)));
      } finally {
        setMsgs((m) => m.map((x) => (x.id === agentId ? { ...x, streaming: false } : x)));
        setBusy(false);
      }
    },
    [busy],
  );

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    void send(input);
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
            className="absolute bottom-[72px] right-0 flex h-[min(560px,calc(100dvh-140px))] w-[min(380px,calc(100vw-32px))] flex-col overflow-hidden rounded-[24px] border border-line-strong bg-ink-1/95 shadow-[var(--shadow-float)] backdrop-blur-2xl"
          >
            <header className="flex items-center gap-3 border-b border-line px-4 py-3">
              <span className="relative grid size-11 place-items-center">
                <Companion id={companion} size={46} />
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold">{name}</p>
                <p className="truncate text-[0.6875rem] text-text-3">Knows your numbers · can never move Spark</p>
              </div>
              <button onClick={() => setOpen(false)} className="grid size-8 place-items-center rounded-lg text-text-3 hover:bg-white/[0.06] hover:text-text-1" aria-label="Close agent">
                <X className="size-4" />
              </button>
            </header>

            <div ref={listRef} className="flex-1 space-y-3 overflow-y-auto px-4 py-4" aria-live="polite">
              {msgs.length === 0 && (
                <div className="py-6 text-center">
                  <p className="font-display text-lg font-semibold">Hey {viewer?.displayName ?? "there"} 👋</p>
                  <p className="mx-auto mt-1.5 max-w-[16rem] text-sm text-text-2">Ask me anything about your tasks, streak, balance or progress.</p>
                </div>
              )}
              {msgs.map((m) => (
                <div key={m.id} className={cn("flex", m.role === "user" ? "justify-end" : "justify-start")}>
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

            <form onSubmit={onSubmit} className="flex items-center gap-2 border-t border-line p-3">
              <input
                ref={inputRef}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder={`Message ${name}…`}
                maxLength={2000}
                aria-label="Message"
                className="h-10 min-w-0 flex-1 rounded-xl border border-line bg-ink-1/70 px-3 text-sm outline-none placeholder:text-text-3 focus:border-accent/50"
              />
              <button type="submit" disabled={!input.trim() || busy} className="grid size-10 place-items-center rounded-xl bg-accent text-accent-ink transition-opacity disabled:opacity-40" aria-label="Send">
                <Send className="size-4" />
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
