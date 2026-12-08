"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useState, useTransition } from "react";
import { BookOpen, Droplets, Footprints, Heart, Recycle, Sprout, Utensils, Zap } from "lucide-react";
import { completeOnboardingAction } from "@/app/(app)/actions";
import { Button } from "@/components/ui/Button";
import { SparkIcon } from "@/components/ui/SparkIcon";
import { Companion, COMPANIONS, COMPANION_IDS } from "@/components/companions/Companion";
import { useViewerStore } from "@/components/shell/viewerStore";
import type { CompanionId, TaskCategory, Viewer } from "@/lib/data/types";
import { cn } from "@/lib/cn";

const INTERESTS: { id: TaskCategory; label: string; icon: typeof Zap }[] = [
  { id: "energy", label: "Energy", icon: Zap },
  { id: "water", label: "Water", icon: Droplets },
  { id: "waste", label: "Waste", icon: Recycle },
  { id: "transport", label: "Transport", icon: Footprints },
  { id: "food", label: "Food", icon: Utensils },
  { id: "nature", label: "Nature", icon: Sprout },
  { id: "community", label: "Community", icon: Heart },
  { id: "learning", label: "Learning", icon: BookOpen },
];

const GOALS = [
  { value: 1 as const, label: "Gentle", body: "1 task a day — keep the streak, build the habit." },
  { value: 3 as const, label: "Steady", body: "3 tasks a day — the sweet spot for most people." },
  { value: 6 as const, label: "All in", body: "All 6 — chase the leaderboard." },
];


/** Three-step first run (§10.5). Opens on ?welcome=1 or for any live user not yet onboarded. */
export function Onboarding({ viewer }: { viewer: Viewer }) {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const reduce = useReducedMotion();
  const applyWallet = useViewerStore((s) => s.applyWallet);
  const locked = useViewerStore((s) => s.locked);
  const [dismissed, setDismissed] = useState(false);
  const [step, setStep] = useState(0);
  const [interests, setInterests] = useState<TaskCategory[]>([]);
  const [goal, setGoal] = useState<1 | 3 | 6>(3);
  const [companion, setCompanion] = useState<CompanionId>("fern");
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ demo: boolean } | null>(null);
  const [pending, start] = useTransition();

  const open = !dismissed && (params.get("welcome") === "1" || (viewer.mode === "live" && !viewer.onboarded));

  function close() {
    setDismissed(true);
    router.replace(pathname, { scroll: false });
  }

  function finish() {
    setError(null);
    start(async () => {
      const res = await completeOnboardingAction({ interests, dailyGoal: goal, companion });
      if (!res.ok) return setError(res.error);
      if (res.balance !== null) applyWallet({ balance: res.balance, locked });
      setDone({ demo: res.demo });
    });
  }

  const steps = ["What do you care about?", "How much per day?", "Choose your companion"];

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          className="fixed inset-0 z-[60] grid place-items-center bg-ink-0/70 p-4 backdrop-blur-md"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          role="dialog"
          aria-modal="true"
          aria-labelledby="onb-title"
        >
          <motion.div
            initial={reduce ? false : { scale: 0.92, y: 24 }}
            animate={{ scale: 1, y: 0 }}
            exit={reduce ? undefined : { scale: 0.95, y: 12 }}
            transition={{ type: "spring", stiffness: 260, damping: 26 }}
            className="glass grain relative w-full max-w-xl overflow-hidden rounded-[28px] p-6 md:p-8"
          >
            {done ? (
              <Celebration demo={done.demo} companion={companion} onClose={close} />
            ) : (
              <>
                <div className="flex items-center gap-2" aria-hidden>
                  {steps.map((_, i) => (
                    <span key={i} className={cn("h-1 flex-1 rounded-full transition-colors duration-500", i <= step ? "bg-accent" : "bg-line")} />
                  ))}
                </div>
                <p className="mt-6 text-xs font-medium uppercase tracking-[0.16em] text-text-3">
                  Step {step + 1} of 3
                </p>
                <h2 id="onb-title" className="mt-1 font-display text-2xl font-semibold">
                  {steps[step]}
                </h2>

                <AnimatePresence mode="wait">
                  <motion.div
                    key={step}
                    initial={reduce ? false : { opacity: 0, x: 24 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={reduce ? undefined : { opacity: 0, x: -24 }}
                    transition={{ type: "spring", stiffness: 300, damping: 30 }}
                    className="mt-6"
                  >
                    {step === 0 && (
                      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                        {INTERESTS.map((it) => {
                          const on = interests.includes(it.id);
                          return (
                            <button
                              key={it.id}
                              type="button"
                              aria-pressed={on}
                              onClick={() => setInterests((xs) => (on ? xs.filter((x) => x !== it.id) : [...xs, it.id]))}
                              className={cn(
                                "flex flex-col items-center gap-2 rounded-2xl border p-4 text-sm transition-all duration-300 ease-[var(--ease-spring)]",
                                on ? "scale-[1.03] border-transparent text-text-1" : "border-line text-text-2 hover:border-line-strong",
                              )}
                              style={on ? { background: `color-mix(in oklab, var(--cat-${it.id}) 16%, transparent)`, boxShadow: `inset 0 0 0 1.5px var(--cat-${it.id})` } : undefined}
                            >
                              <it.icon className="size-5" style={{ color: `var(--cat-${it.id})` }} aria-hidden />
                              {it.label}
                            </button>
                          );
                        })}
                      </div>
                    )}
                    {step === 1 && (
                      <div className="space-y-2">
                        {GOALS.map((g) => (
                          <button
                            key={g.value}
                            type="button"
                            aria-pressed={goal === g.value}
                            onClick={() => setGoal(g.value)}
                            className={cn(
                              "flex w-full items-center gap-4 rounded-2xl border p-4 text-left transition-colors",
                              goal === g.value ? "border-accent/60 bg-accent/10" : "border-line hover:border-line-strong",
                            )}
                          >
                            <span className="grid size-10 place-items-center rounded-xl bg-white/[0.04] font-display text-lg font-semibold tabular">{g.value}</span>
                            <span>
                              <span className="block font-medium">{g.label}</span>
                              <span className="block text-sm text-text-2">{g.body}</span>
                            </span>
                          </button>
                        ))}
                      </div>
                    )}
                    {step === 2 && (
                      <div className="grid grid-cols-2 gap-3">
                        {COMPANION_IDS.map((cid) => ({ id: cid, ...COMPANIONS[cid] })).map((c) => (
                          <button
                            key={c.id}
                            type="button"
                            aria-pressed={companion === c.id}
                            onClick={() => setCompanion(c.id)}
                            className={cn(
                              "group flex flex-col items-center rounded-2xl border p-3 text-center transition-all duration-300",
                              companion === c.id ? "border-accent/60 bg-accent/10" : "border-line hover:border-line-strong",
                            )}
                          >
                            <span className={cn("transition-transform duration-500 ease-[var(--ease-spring)]", companion === c.id ? "scale-110" : "group-hover:scale-105")}>
                              <Companion id={c.id} size={92} mood={companion === c.id ? "happy" : "idle"} />
                            </span>
                            <span className="mt-1 font-medium">
                              {c.name} <span className="text-xs font-normal text-text-3">· {c.element}</span>
                            </span>
                            <span className="text-xs text-text-3">{c.perk}</span>
                          </button>
                        ))}
                      </div>
                    )}
                  </motion.div>
                </AnimatePresence>

                {error && <p role="alert" className="mt-4 text-sm text-danger">{error}</p>}

                <div className="mt-8 flex items-center justify-between">
                  <Button variant="ghost" onClick={() => (step === 0 ? close() : setStep((s) => s - 1))}>
                    {step === 0 ? "Later" : "Back"}
                  </Button>
                  {step < 2 ? (
                    <Button onClick={() => setStep((s) => s + 1)} disabled={step === 0 && interests.length === 0}>
                      Continue
                    </Button>
                  ) : (
                    <Button variant="spark" onClick={finish} loading={pending}>
                      Claim 200 Spark
                    </Button>
                  )}
                </div>
              </>
            )}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

function Celebration({ demo, companion, onClose }: { demo: boolean; companion: CompanionId; onClose: () => void }) {
  const reduce = useReducedMotion();
  return (
    <div className="relative py-4 text-center">
      {!reduce &&
        Array.from({ length: 18 }, (_, i) => (
          <motion.span
            key={i}
            aria-hidden
            className="absolute left-1/2 top-1/3"
            initial={{ x: 0, y: 0, opacity: 1, scale: 0.6 }}
            animate={{ x: Math.cos((i / 18) * Math.PI * 2) * 180, y: Math.sin((i / 18) * Math.PI * 2) * 120, opacity: 0, scale: 1 }}
            transition={{ duration: 1.4, ease: [0.16, 1, 0.3, 1] }}
          >
            <SparkIcon className="size-4" />
          </motion.span>
        ))}
      <motion.div initial={reduce ? false : { scale: 0.4, rotate: -10 }} animate={{ scale: 1, rotate: 0 }} transition={{ type: "spring", stiffness: 200, damping: 12 }}>
        <Companion id={companion} size={150} mood="happy" className="mx-auto" />
      </motion.div>
      <h2 className="mt-4 font-display text-3xl font-semibold">
        <span className="text-spark">+200</span> Spark
      </h2>
      <p className="mx-auto mt-2 max-w-sm text-sm text-text-2">
        {demo ? "In the live app this lands in your wallet now. " : "It's in your wallet. "}
        Your first six tasks are waiting — and your companion is watching.
      </p>
      <Button className="mt-7" onClick={onClose}>
        Let&apos;s grow
      </Button>
    </div>
  );
}
