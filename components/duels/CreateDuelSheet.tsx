"use client";

import { useEffect, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { Check, Loader2, Sparkles, Swords, X } from "lucide-react";
import { createLobbyDuelAction } from "@/app/(app)/duels/actions";
import { DUEL_SKILLS, DURATION_LABEL, LOBBY_DURATIONS, type LobbyDuelInput } from "@/lib/duels/lobby";
import { Button } from "@/components/ui/Button";
import { SparkIcon } from "@/components/ui/SparkIcon";
import { formatSpark } from "@/lib/economy/format";
import { cn } from "@/lib/cn";

/**
 * The custom-duel composer (§23.2). A member defines the duel in their own
 * words — a title, an objective, a skill tag, a difficulty and a window —
 * and posts it to the public lobby. The stake locks on post and is matched
 * by whoever accepts; the first verified task settles it.
 */

const CATEGORIES = [
  { id: "any", label: "Anything" },
  { id: "energy", label: "Energy" },
  { id: "water", label: "Water" },
  { id: "waste", label: "Waste" },
  { id: "transport", label: "Transport" },
  { id: "food", label: "Food" },
  { id: "nature", label: "Nature" },
  { id: "community", label: "Community" },
  { id: "learning", label: "Learning" },
] as const;

const DIFFICULTY: { id: 1 | 2 | 3; label: string; hint: string }[] = [
  { id: 1, label: "Easy", hint: "Anything counts" },
  { id: 2, label: "Skilled", hint: "A real effort" },
  { id: 3, label: "Expert", hint: "All in" },
];

const STAKES = [0, 100, 250, 500];

export function CreateDuelSheet({
  live,
  balance,
  onClose,
  onCreated,
}: {
  live: boolean;
  balance: number;
  onClose: () => void;
  onCreated: (r: Awaited<ReturnType<typeof createLobbyDuelAction>>) => void;
}) {
  const reduce = useReducedMotion();
  const [title, setTitle] = useState("");
  const [objective, setObjective] = useState("");
  const [skill, setSkill] = useState<string>("sorting");
  const [difficulty, setDifficulty] = useState<1 | 2 | 3>(2);
  const [category, setCategory] = useState<(typeof CATEGORIES)[number]["id"]>("any");
  const [hours, setHours] = useState<number>(24);
  const [stake, setStake] = useState(live ? 250 : 250);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !pending && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, pending]);

  const validTitle = title.trim().length >= 4 && title.trim().length <= 80;
  const validObjective = objective.trim().length >= 10 && objective.trim().length <= 280;
  const validStake = stake === 0 || stake <= balance;
  const ready = validTitle && validObjective && validStake;

  async function post() {
    if (!ready) return;
    setPending(true);
    setError(null);
    const input: LobbyDuelInput = {
      title: title.trim(),
      objective: objective.trim(),
      skill,
      difficulty,
      category,
      hours,
      stake,
    };
    const r = await createLobbyDuelAction(input);
    setPending(false);
    if (!r.ok) return setError(r.error ?? "The duel couldn't be posted.");
    setDone(true);
    onCreated(r);
    window.setTimeout(onClose, 1400);
  }

  return (
    <motion.div
      className="fixed inset-0 z-[60] flex items-end justify-center bg-ink-0/70 backdrop-blur-md sm:items-center sm:p-4"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      onClick={(e) => e.target === e.currentTarget && !pending && onClose()}
    >
      <motion.div
        role="dialog"
        aria-modal="true"
        aria-labelledby="create-duel-title"
        initial={reduce ? false : { y: 60, opacity: 0, scale: 0.98 }}
        animate={{ y: 0, opacity: 1, scale: 1 }}
        exit={reduce ? undefined : { y: 40, opacity: 0 }}
        transition={{ type: "spring", stiffness: 300, damping: 30 }}
        className="relative max-h-[92dvh] w-full max-w-xl overflow-y-auto rounded-t-[28px] border border-line-strong bg-ink-1 shadow-[var(--shadow-float)] sm:rounded-[28px]"
      >
        <div aria-hidden className="absolute inset-x-0 top-0 h-1 bg-accent shadow-[0_0_24px_var(--accent-glow)]" />

        <header className="flex items-start gap-3 p-5 pb-0">
          <div className="min-w-0 flex-1">
            <p className="text-[0.6875rem] font-semibold uppercase tracking-[0.16em] text-accent">Custom duel</p>
            <h2 id="create-duel-title" className="mt-1 font-display text-xl font-semibold leading-tight">
              Post a skilled duel
            </h2>
            <p className="mt-1.5 text-sm text-text-2">
              Write the challenge, set the stake, and post it to the lobby. The first person to verify a task wins — no
              waiting for the clock.
            </p>
          </div>
          <button
            onClick={onClose}
            disabled={pending}
            className="grid size-9 shrink-0 place-items-center rounded-xl text-text-3 hover:bg-white/[0.06] hover:text-text-1"
            aria-label="Close"
          >
            <X className="size-4" />
          </button>
        </header>

        <div className="space-y-4 p-5">
          {done ? (
            <div className="py-10 text-center">
              <span className="mx-auto grid size-14 place-items-center rounded-full bg-accent text-accent-ink">
                <Check className="size-7" strokeWidth={3} aria-hidden />
              </span>
              <p className="mt-4 font-display text-xl font-semibold">Posted to the lobby</p>
              <p className="mx-auto mt-1.5 max-w-sm text-sm text-text-2">
                Your stake is locked. The moment someone accepts, the clock starts — and the first verified task takes
                the pot.
              </p>
            </div>
          ) : (
            <>
              <label className="block">
                <span className="text-xs font-semibold uppercase tracking-[0.14em] text-text-3">Title</span>
                <input
                  value={title}
                  onChange={(e) => setTitle(e.target.value.slice(0, 80))}
                  placeholder="e.g. Zero-waste kitchen sprint"
                  className="mt-1.5 w-full rounded-xl border border-line-strong bg-ink-2 px-4 py-3 text-sm outline-none placeholder:text-text-3 focus:border-accent/50"
                  aria-invalid={title.length > 0 && !validTitle}
                />
                <span className="tabular mt-1 block text-right text-[0.625rem] text-text-3">{title.trim().length}/80</span>
              </label>

              <label className="block">
                <span className="text-xs font-semibold uppercase tracking-[0.14em] text-text-3">The objective</span>
                <textarea
                  value={objective}
                  onChange={(e) => setObjective(e.target.value.slice(0, 280))}
                  rows={3}
                  placeholder="Be precise: what counts as done, and how will the proof show it?"
                  className="mt-1.5 w-full resize-none rounded-xl border border-line-strong bg-ink-2 px-4 py-3 text-sm leading-relaxed outline-none placeholder:text-text-3 focus:border-accent/50"
                  aria-invalid={objective.length > 0 && !validObjective}
                />
                <span className="tabular mt-1 block text-right text-[0.625rem] text-text-3">{objective.trim().length}/280</span>
              </label>

              <fieldset>
                <legend className="text-xs font-semibold uppercase tracking-[0.14em] text-text-3">Skill</legend>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {DUEL_SKILLS.map((s) => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => setSkill(s)}
                      className={cn(
                        "rounded-full border px-3 py-1.5 text-xs font-semibold capitalize transition-colors",
                        skill === s ? "border-accent/60 bg-accent/10 text-accent" : "border-line text-text-2 hover:border-line-strong",
                      )}
                    >
                      {s.replace(/-/g, " ")}
                    </button>
                  ))}
                </div>
              </fieldset>

              <div className="grid grid-cols-2 gap-4">
                <fieldset>
                  <legend className="text-xs font-semibold uppercase tracking-[0.14em] text-text-3">Difficulty</legend>
                  <div className="mt-2 flex gap-1.5" role="radiogroup" aria-label="Difficulty">
                    {DIFFICULTY.map((d) => (
                      <button
                        key={d.id}
                        type="button"
                        role="radio"
                        aria-checked={difficulty === d.id}
                        onClick={() => setDifficulty(d.id)}
                        title={d.hint}
                        className={cn(
                          "flex-1 rounded-lg border px-1 py-2 text-xs font-semibold transition-colors",
                          difficulty === d.id ? "border-accent/60 bg-accent/10 text-accent" : "border-line text-text-3 hover:border-line-strong",
                        )}
                      >
                        {d.label}
                      </button>
                    ))}
                  </div>
                </fieldset>

                <fieldset>
                  <legend className="text-xs font-semibold uppercase tracking-[0.14em] text-text-3">Window</legend>
                  <div className="mt-2 grid grid-cols-4 gap-1.5">
                    {LOBBY_DURATIONS.map((h) => (
                      <button
                        key={h}
                        type="button"
                        onClick={() => setHours(h)}
                        className={cn(
                          "rounded-lg border px-1 py-2 text-[0.6875rem] font-semibold transition-colors",
                          hours === h ? "border-accent/60 bg-accent/10 text-accent" : "border-line text-text-3 hover:border-line-strong",
                        )}
                      >
                        {DURATION_LABEL[h]}
                      </button>
                    ))}
                  </div>
                </fieldset>
              </div>

              <fieldset>
                <legend className="text-xs font-semibold uppercase tracking-[0.14em] text-text-3">Category</legend>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {CATEGORIES.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => setCategory(c.id)}
                      className={cn(
                        "rounded-full border px-3 py-1.5 text-xs font-semibold transition-colors",
                        category === c.id ? "border-accent/60 bg-accent/10 text-accent" : "border-line text-text-2 hover:border-line-strong",
                      )}
                    >
                      {c.label}
                    </button>
                  ))}
                </div>
                <p className="mt-1.5 text-[0.625rem] text-text-3">Anything means any verified task counts — the purest race.</p>
              </fieldset>

              <fieldset>
                <legend className="text-xs font-semibold uppercase tracking-[0.14em] text-text-3">Stake · per side</legend>
                <div className="mt-2 flex items-center gap-1.5">
                  {(live ? STAKES : STAKES.filter((v) => v >= 100)).map((v) => (
                    <button
                      key={v}
                      type="button"
                      onClick={() => setStake(v)}
                      className={cn(
                        "tabular flex-1 rounded-lg border py-2 text-xs font-semibold transition-colors",
                        stake === v ? "border-accent/50 bg-accent/15 text-accent" : "border-line bg-ink-2 text-text-2 hover:text-text-1",
                      )}
                    >
                      {v === 0 ? "Free" : formatSpark(v)}
                    </button>
                  ))}
                </div>
                <p className="mt-2 flex items-center gap-1 text-xs text-text-3">
                  <SparkIcon className="size-3" aria-hidden />
                  {formatSpark(balance)} spendable · winner takes {formatSpark(Math.floor(stake * 2 * 0.95))}
                </p>
              </fieldset>

              <AnimatePresence>
                {error && (
                  <motion.p
                    role="alert"
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0 }}
                    className="rounded-xl border border-danger/30 bg-danger/10 px-3 py-2 text-sm text-danger"
                  >
                    {error}
                  </motion.p>
                )}
              </AnimatePresence>

              <div className="flex items-center justify-between gap-3 border-t border-line pt-4">
                <p className="flex items-center gap-1.5 text-xs text-text-3">
                  <Sparkles className="size-3.5 text-accent" aria-hidden />
                  Public — anyone can accept
                </p>
                <Button onClick={post} disabled={!ready || pending} className="font-semibold">
                  {pending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Swords className="size-4" aria-hidden />}
                  Post to lobby
                </Button>
              </div>
            </>
          )}
        </div>
      </motion.div>
    </motion.div>
  );
}
