"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { AnimatePresence, motion } from "motion/react";
import { Flame, X } from "lucide-react";

/**
 * The streak rescue banner (V1's StreakRiskBanner). After 20:00 local time, a
 * live streak with nothing verified today is one midnight away from dying —
 * say so, once, at the top of the app, with the shortest possible path to
 * fixing it. Dismissal is per-day and per-streak so a new risk re-arms it.
 */

export function StreakRiskBanner({ streak, lastVerifiedDate }: { streak: number; lastVerifiedDate: string | null }) {
  const [show, setShow] = useState(false);

  // Deferred by one frame, not synchronous in the effect: the decision needs
  // the local clock and sessionStorage, neither of which exists during the
  // server render, and a synchronous set here would cascade a second render
  // before the first paint.
  useEffect(() => {
    const id = requestAnimationFrame(() => {
      const now = new Date();
      const hour = now.getHours();
      const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
      const risk = streak > 0 && lastVerifiedDate !== today && hour >= 20;
      const dismissed = sessionStorage.getItem(`streak-banner:${today}:${streak}`) === "1";
      setShow(risk && !dismissed);
    });
    return () => cancelAnimationFrame(id);
  }, [streak, lastVerifiedDate]);

  const dismiss = () => {
    const now = new Date();
    const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
    sessionStorage.setItem(`streak-banner:${today}:${streak}`, "1");
    setShow(false);
  };

  return (
    <AnimatePresence>
      {show && (
        <motion.div
          initial={{ opacity: 0, y: -18 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -12 }}
          transition={{ type: "spring", stiffness: 320, damping: 30 }}
          role="alert"
          className="fixed inset-x-0 top-14 z-40 flex justify-center px-4"
        >
          <div className="flex w-full max-w-xl items-center gap-3 rounded-2xl border border-[var(--warn)]/40 bg-[linear-gradient(120deg,rgb(255_181_71/0.16),rgb(255_138_76/0.10)_60%,transparent)] px-4 py-3 shadow-[0_16px_48px_-12px_rgb(0_0_0/0.7)] backdrop-blur-xl">
            <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-[var(--warn)]/15 text-[var(--warn)]">
              <Flame className="size-5 es-flicker" style={{ animation: "es-flicker 2.6s infinite" }} aria-hidden />
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold text-text-1">
                Your {streak}-day streak dies at midnight
              </p>
              <p className="text-xs text-text-2">Log one verified task tonight and it lives to see tomorrow.</p>
            </div>
            <Link
              href="/tasks"
              className="shrink-0 rounded-xl bg-[var(--warn)] px-3.5 py-2 text-xs font-bold text-[#221102] transition-[filter] hover:brightness-110"
            >
              Save it
            </Link>
            <button
              type="button"
              onClick={dismiss}
              aria-label="Dismiss the streak warning for today"
              className="grid size-7 shrink-0 place-items-center rounded-lg text-text-3 transition-colors hover:bg-white/5 hover:text-text-1"
            >
              <X className="size-4" />
            </button>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
