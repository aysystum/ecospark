"use client";

import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { AlertTriangle, Check, Info, X } from "lucide-react";
import { cn } from "@/lib/cn";

/**
 * Lightweight toasts for Settings and the inbox. Successes and info are
 * announced politely; errors interrupt (role="alert") and linger longer,
 * because they tell the user what to do next.
 */

export type ToastTone = "success" | "error" | "info";
export interface ToastInput {
  tone?: ToastTone;
  message: string;
}
interface Toast {
  id: number;
  tone: ToastTone;
  message: string;
}

const ToastContext = createContext<(t: ToastInput) => void>(() => {});

export function useToast() {
  return useContext(ToastContext);
}

let seq = 0;

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const timers = useRef(new Map<number, number>());
  const reduce = useReducedMotion();

  const dismiss = useCallback((id: number) => {
    setToasts((xs) => xs.filter((t) => t.id !== id));
    const timer = timers.current.get(id);
    if (timer) window.clearTimeout(timer);
    timers.current.delete(id);
  }, []);

  const push = useCallback(
    (input: ToastInput) => {
      const toast: Toast = { id: ++seq, tone: input.tone ?? "success", message: input.message };
      // The same message twice in a row replaces itself rather than stacking.
      setToasts((xs) => [...xs.filter((x) => x.message !== toast.message).slice(-2), toast]);
      timers.current.set(toast.id, window.setTimeout(() => dismiss(toast.id), toast.tone === "error" ? 8000 : 3800));
    },
    [dismiss],
  );

  useEffect(() => {
    const map = timers.current;
    return () => map.forEach((t) => window.clearTimeout(t));
  }, []);

  const polite = toasts.filter((t) => t.tone !== "error");
  const urgent = toasts.filter((t) => t.tone === "error");

  return (
    <ToastContext value={push}>
      {children}
      <div className="pointer-events-none fixed inset-x-0 bottom-24 z-[70] flex flex-col items-center gap-2 px-4 md:bottom-6">
        <div aria-live="polite" className="flex flex-col items-center gap-2">
          <AnimatePresence initial={false}>
            {polite.map((t) => (
              <ToastPill key={t.id} toast={t} reduce={!!reduce} onDismiss={() => dismiss(t.id)} />
            ))}
          </AnimatePresence>
        </div>
        <div role="alert" className="flex flex-col items-center gap-2">
          <AnimatePresence initial={false}>
            {urgent.map((t) => (
              <ToastPill key={t.id} toast={t} reduce={!!reduce} onDismiss={() => dismiss(t.id)} />
            ))}
          </AnimatePresence>
        </div>
      </div>
    </ToastContext>
  );
}

const ICON = { success: Check, error: AlertTriangle, info: Info } as const;

function ToastPill({ toast, reduce, onDismiss }: { toast: Toast; reduce: boolean; onDismiss: () => void }) {
  const Icon = ICON[toast.tone];
  return (
    <motion.div
      layout={!reduce}
      initial={reduce ? { opacity: 0 } : { opacity: 0, y: 16, scale: 0.96 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={reduce ? { opacity: 0 } : { opacity: 0, y: 8, scale: 0.98, transition: { duration: 0.18 } }}
      transition={{ type: "spring", stiffness: 420, damping: 32 }}
      className={cn(
        "glass pointer-events-auto flex max-w-[min(34rem,calc(100vw-2rem))] items-start gap-3 rounded-2xl py-2.5 pl-3 pr-2 text-sm shadow-[var(--shadow-float)]",
        toast.tone === "error" && "border-danger/40",
      )}
    >
      <span
        className={cn(
          "mt-0.5 grid size-5 shrink-0 place-items-center rounded-full",
          toast.tone === "success" && "bg-accent/15 text-accent",
          toast.tone === "error" && "bg-danger/15 text-danger",
          toast.tone === "info" && "bg-info/15 text-info",
        )}
      >
        <Icon className="size-3" aria-hidden />
      </span>
      <p className="min-w-0 flex-1 leading-snug text-text-1">{toast.message}</p>
      <button
        type="button"
        onClick={onDismiss}
        className="grid size-6 shrink-0 place-items-center rounded-lg text-text-3 transition-colors hover:bg-white/[0.06] hover:text-text-1"
        aria-label="Dismiss"
      >
        <X className="size-3.5" aria-hidden />
      </button>
    </motion.div>
  );
}
