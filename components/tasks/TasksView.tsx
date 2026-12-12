"use client";

import Image from "next/image";
import { usePathname, useSearchParams } from "next/navigation";
import { AnimatePresence, LayoutGroup, motion, useReducedMotion } from "motion/react";
import { useEffect, useMemo, useState } from "react";
import { BookOpen, Camera, Check, Clock, Globe, Hand, Leaf, Lightbulb, Plus, Receipt, ScanLine, ShieldCheck, Sparkles, Timer, X } from "lucide-react";
import { myProposalsAction, proposeTaskAction, type ProofVerdict } from "@/app/(app)/tasks/actions";
import { TaskCountdown } from "@/components/tasks/Countdown";
import { useViewerStore } from "@/components/shell/viewerStore";
import { Chip } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { SparkIcon } from "@/components/ui/SparkIcon";
import type { TasksPageData } from "@/lib/data/tasks";
import type { ProofType, TaskCategory, TodayTask } from "@/lib/data/types";
import type { CompletedTask } from "@/lib/demo/tasks";
import { formatCo2, formatSpark } from "@/lib/economy/format";
import { resolveMedia } from "@/lib/media";
import { cn } from "@/lib/cn";
import { ProofSheet } from "./ProofSheet";
import { ProposeSheet } from "./ProposeSheet";

type Tab = "active" | "completed";

const PROOF_ICON: Record<ProofType, typeof Camera> = { photo: Camera, receipt: Receipt, checkbox: Hand, timer: Timer, quiz: BookOpen, geo: Globe, none: Sparkles };
const PROOF_LABEL: Record<ProofType, string> = { photo: "Photo", receipt: "Receipt", checkbox: "Self-declared", timer: "Timer", quiz: "Quiz", geo: "Check-in", none: "Instant" };

/** Category-tinted placeholder artwork shown before (or without) a hero image. */
function HeroArt({ category }: { category: TaskCategory }) {
  const Icon = { energy: Lightbulb, water: Leaf, waste: Leaf, transport: Globe, food: Leaf, nature: Leaf, community: Hand, learning: BookOpen }[category] ?? Leaf;
  return (
    <span className="grid size-full place-items-center" style={{ background: `color-mix(in oklab, var(--cat-${category}) 16%, transparent)` }}>
      <Icon className="size-10 opacity-70" style={{ color: `var(--cat-${category})` }} aria-hidden />
    </span>
  );
}

/**
 * The hero (§1.4). A full-bleed ambient layer behind the card's top half,
 * feathered into the panel on every edge so it never reads as a pasted
 * rectangle and never steals room from the copy. The mask is a soft ellipse
 * anchored right, which keeps the image visible while the text stays crisp.
 */
function TaskHero({ task }: { task: TodayTask }) {
  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden>
      <div className="absolute inset-0">
        {task.imageUrl ? (
          <Image
            src={resolveMedia(task.imageUrl) ?? ""}
            alt=""
            fill
            sizes="(min-width: 768px) 45vw, 100vw"
            className="object-cover object-right opacity-[0.55] transition-[opacity,transform] duration-700 ease-[var(--ease-spring)] group-hover:scale-[1.04] group-hover:opacity-[0.72]"
            loading="lazy"
          />
        ) : (
          <HeroArt category={task.category} />
        )}
      </div>
      {/* Feathering: panel on the left, fading to transparent toward the image's heart. */}
      <span className="absolute inset-0 bg-[linear-gradient(to_right,var(--panel)_0%,color-mix(in_oklab,var(--panel)_92%,transparent)_28%,color-mix(in_oklab,var(--panel)_45%,transparent)_58%,transparent_100%)]" />
      {/* Feathering top/bottom so the art dissolves rather than ending on a hard edge. */}
      <span className="absolute inset-0 bg-[linear-gradient(to_bottom,color-mix(in_oklab,var(--panel)_10%,transparent)_0%,transparent_38%,color-mix(in_oklab,var(--panel)_72%,transparent)_100%)]" />
      {/* A whisper of the category colour ties the art to the card's accent. */}
      <span className="absolute inset-0 opacity-[0.14] mix-blend-soft-light" style={{ background: `radial-gradient(120% 90% at 100% 0%, ${`var(--cat-${task.category})`} 0%, transparent 62%)` }} />
    </div>
  );
}

export function TasksView({ data }: { data: TasksPageData }) {
  const params = useSearchParams();
  const pathname = usePathname();
  const requestedTab = (["active", "completed"].includes(params.get("tab") ?? "") ? params.get("tab") : "active") as Tab;
  const [tab, setTabState] = useState<Tab>(requestedTab);
  const mineOpen = params.get("mine") === "1";

  const [active, setActive] = useState<TodayTask[]>(data.active);
  const [completed, setCompleted] = useState<CompletedTask[]>(data.completed);
  const [proofFor, setProofFor] = useState<TodayTask | null>(null);
  const [proposing, setProposing] = useState(false);
  // The empty state's call-to-action opens the same sheet (one source of truth).
  useEffect(() => {
    const onPropose = () => setProposing(true);
    window.addEventListener("ecospark:propose", onPropose);
    return () => window.removeEventListener("ecospark:propose", onPropose);
  }, []);
  const balance = useViewerStore((s) => s.balance);
  const locked = useViewerStore((s) => s.locked);
  const applyWallet = useViewerStore((s) => s.applyWallet);

  const open = active.filter((t) => t.state === "active" || t.state === "submitted" || t.state === "rejected");
  const doneToday = active.filter((t) => t.state === "verified");

  function setTab(t: Tab) {
    setTabState(t);
    window.history.replaceState(null, "", t === "active" ? pathname : `${pathname}?tab=${t}`);
  }

  function resolved(task: TodayTask, v: ProofVerdict) {
    if (v.outcome === "verified") {
      // Let the success state play, then dissolve the card out of Active.
      window.setTimeout(() => {
        setActive((xs) => xs.map((x) => (x.id === task.id ? { ...x, state: "verified" } : x)));
        setCompleted((xs) => [
          { id: `${task.id}-done`, title: task.title, category: task.category, spark: v.spark, co2Grams: task.co2Grams, proof: task.proof, verifiedAt: new Date().toISOString(), confidence: v.confidence },
          ...xs,
        ]);
        // Live mode: the authoritative balance arrives over Realtime. Demo
        // mode has no server, so the fixture wallet is advanced locally.
        if (v.wallet) applyWallet(v.wallet);
        else if (v.demo) applyWallet({ balance: balance + v.spark, locked });
      }, 1400);
    } else if (v.outcome === "review") {
      setActive((xs) => xs.map((x) => (x.id === task.id ? { ...x, state: "submitted" } : x)));
    }
  }

  const tabs: { id: Tab; label: string; count?: number }[] = [
    { id: "active", label: "Active", count: open.filter((t) => t.state !== "submitted").length },
    { id: "completed", label: "Completed" },
  ];
  void mineOpen;

  return (
    <div>
      <header className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
        <div>
          <h1 className="font-display text-3xl font-semibold tracking-tight md:text-[2.4rem]">Tasks</h1>
          <p className="mt-1 text-sm text-text-3">
            {doneToday.length} of {active.length} verified today · one verified task keeps your {data.viewer.streakCurrent}-day streak alive
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="secondary" size="sm" data-propose onClick={() => setProposing(true)}>
            <Plus className="size-4" aria-hidden /> Propose a task
          </Button>
          <div role="tablist" aria-label="Task views" className="glass inline-flex rounded-2xl p-1">
            <LayoutGroup id="task-tabs">
              {tabs.map((t) => (
                <button
                  key={t.id}
                  role="tab"
                  aria-selected={tab === t.id}
                  onClick={() => setTab(t.id)}
                  className={cn("relative rounded-xl px-4 py-2 text-sm font-medium transition-colors", tab === t.id ? "text-text-1" : "text-text-3 hover:text-text-1")}
                >
                  {tab === t.id && <motion.span layoutId="tab-pill" className="absolute inset-0 rounded-xl bg-white/[0.08] ring-1 ring-line-strong" transition={{ type: "spring", stiffness: 420, damping: 34 }} />}
                  <span className="relative flex items-center gap-2">
                    {t.label}
                    {t.count !== undefined && t.count > 0 && <span className="grid min-w-5 place-items-center rounded-full bg-accent px-1.5 text-[0.6875rem] font-bold text-accent-ink">{t.count}</span>}
                  </span>
                </button>
              ))}
            </LayoutGroup>
          </div>
        </div>
      </header>

      {mineOpen !== false && <ProposalsStrip />}

      <div className="mt-6">
        {tab === "active" && <ActiveList tasks={open} onComplete={setProofFor} />}
        {tab === "completed" && <CompletedList items={completed} />}
      </div>

      <AnimatePresence>
        {proofFor && (
          <ProofSheet
            key={proofFor.id}
            task={proofFor}
            demo={data.viewer.mode === "demo"}
            onClose={() => setProofFor(null)}
            onResolved={(v) => resolved(proofFor, v)}
          />
        )}
        {proposing && <ProposeSheet demo={data.viewer.mode === "demo"} onClose={() => setProposing(false)} />}
      </AnimatePresence>
    </div>
  );
}

/* ── Your proposals (§1.6) ─────────────────────────────────────────────── */

interface MyProposal {
  id: string;
  title: string;
  state: string;
  createdAt: string;
}

function ProposalsStrip() {
  const [proposals, setProposals] = useState<MyProposal[] | null>(null);
  useEffect(() => {
    void myProposalsAction().then((r) => setProposals(r.ok ? r.proposals : []));
  }, []);
  if (proposals === null || proposals.length === 0) return null;
  return (
    <section aria-label="Your task proposals" className="glass mt-5 flex flex-wrap items-center gap-3 rounded-2xl px-4 py-3 text-xs">
      <span className="inline-flex items-center gap-1.5 font-semibold uppercase tracking-[0.14em] text-text-3">
        <Lightbulb className="size-3.5 text-accent" aria-hidden /> Your proposals
      </span>
      {proposals.map((p) => (
        <span key={p.id} className="inline-flex items-center gap-2 rounded-full border border-line bg-ink-2/60 px-3 py-1.5">
          <span className="max-w-52 truncate font-medium text-text-1">{p.title}</span>
          {p.state === "pending_review" ? (
            <span className="inline-flex items-center gap-1 text-info">
              <ScanLine className="size-3" aria-hidden /> in review
            </span>
          ) : p.state === "rejected" ? (
            <span className="inline-flex items-center gap-1 text-danger">
              <X className="size-3" aria-hidden /> declined
            </span>
          ) : null}
        </span>
      ))}
    </section>
  );
}

/* ── Active ────────────────────────────────────────────────────────────── */

function ActiveList({ tasks, onComplete }: { tasks: TodayTask[]; onComplete: (t: TodayTask) => void }) {
  const reduce = useReducedMotion();
  if (tasks.length === 0) {
    return (
      <div className="glass grain rounded-[var(--radius-xl)] px-6 py-16 text-center">
        <span className="mx-auto grid size-14 place-items-center rounded-2xl bg-accent/12 text-accent">
          <Check className="size-7" aria-hidden />
        </span>
        <p className="mt-5 font-display text-2xl font-semibold">All clear for today</p>
        <p className="mx-auto mt-2 max-w-sm text-sm text-text-2">Every assigned task is done. Propose your own task — if it passes review, everyone can take it on.</p>
        <Button variant="secondary" size="sm" className="mt-5" onClick={() => window.dispatchEvent(new CustomEvent("ecospark:propose"))}>
          <Plus className="size-4" aria-hidden /> Propose a task
        </Button>
      </div>
    );
  }
  return (
    <ul className="grid gap-4 md:grid-cols-2 2xl:grid-cols-3">
      <AnimatePresence initial={false}>
        {tasks.map((t, i) => (
          <motion.li
            key={t.id}
            layout={!reduce}
            initial={reduce ? false : { opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0, transition: { delay: i * 0.05 } }}
            exit={reduce ? { opacity: 0 } : { opacity: 0, y: -30, scale: 1.04, filter: "blur(10px)", transition: { duration: 0.6 } }}
          >
            <TaskCard task={t} onComplete={() => onComplete(t)} />
          </motion.li>
        ))}
      </AnimatePresence>
    </ul>
  );
}

function TaskCard({ task, onComplete }: { task: TodayTask; onComplete: () => void }) {
  const Icon = PROOF_ICON[task.proof];
  const color = `var(--cat-${task.category})`;
  const review = task.state === "submitted";
  return (
    <article className={cn("panel group relative flex h-full flex-col overflow-hidden rounded-[var(--radius-xl)] transition-transform duration-500 ease-[var(--ease-spring)]", !review && "hover:-translate-y-1")}>
      <div aria-hidden className="absolute -left-12 -top-12 size-40 rounded-full opacity-20 blur-3xl transition-opacity duration-500 group-hover:opacity-35" style={{ background: color }} />
      <div aria-hidden className="absolute inset-y-0 left-0 w-1" style={{ background: color, boxShadow: `0 0 18px ${color}` }} />
      <TaskHero task={task} />
      <div className="relative flex-1 p-5">
        <div className="flex items-start gap-2 pr-16">
          <span className="text-[0.6875rem] font-semibold uppercase tracking-[0.16em]" style={{ color }}>
            {task.category}
          </span>
          {task.isDailyBonus && <Chip tone="spark">1.5×</Chip>}
        </div>
        <h3 className="mt-2 max-w-[92%] text-[1.0625rem] font-semibold leading-snug tracking-[-0.01em] text-text-1 [text-shadow:0_1px_12px_rgb(0_0_0/0.45)]">
          {task.title}
        </h3>
        <p className="mt-1.5 line-clamp-3 max-w-[94%] text-[0.8125rem] leading-relaxed text-text-2">{task.description}</p>
      </div>

      {task.state === "rejected" && task.reviewNote && (
        <p className="relative mx-5 mt-3 rounded-xl border border-danger/25 bg-danger/[0.07] px-3 py-2 text-xs leading-relaxed text-danger">
          <X className="mr-1.5 inline size-3.5" aria-hidden />
          <span className="font-semibold">Not accepted:</span> {task.reviewNote}
        </p>
      )}
      {task.state === "verified" && task.approveNote && (
        <p className="relative mx-5 mt-3 rounded-xl border border-success/25 bg-success/[0.07] px-3 py-2 text-xs leading-relaxed text-success">
          <ShieldCheck className="mr-1.5 inline size-3.5" aria-hidden />
          <span className="font-semibold">Approved:</span> {task.approveNote}
        </p>
      )}

      <dl className="relative mt-4 grid grid-cols-2 gap-x-4 gap-y-2 px-5 text-xs text-text-3">
        <div className="flex items-center gap-1.5">
          <dt className="sr-only">Difficulty</dt>
          <dd className="flex gap-0.5" aria-label={`Difficulty ${task.difficulty} of 5`}>
            {[1, 2, 3, 4, 5].map((d) => (
              <span key={d} className="h-1.5 w-3.5 rounded-full" style={{ background: d <= task.difficulty ? color : "var(--line-strong)" }} />
            ))}
          </dd>
        </div>
        <div className="flex items-center gap-1.5">
          <dt className="sr-only">Proof</dt>
          <Icon className="size-3.5" aria-hidden />
          <dd>{PROOF_LABEL[task.proof]}</dd>
        </div>
        {task.co2Grams > 0 && (
          <div className="flex items-center gap-1.5">
            <dt className="sr-only">Impact</dt>
            <Leaf className="size-3.5" aria-hidden />
            <dd>{formatCo2(task.co2Grams)} CO₂e</dd>
          </div>
        )}
        <div className="flex items-center gap-1.5">
          <dt className="sr-only">Expires</dt>
          {/* Urgency is TaskCountdown's job: it owns the shared clock, so the
              card never reads Date.now() during render. */}
          <Clock className="size-3.5" aria-hidden />
          <dd>
            {task.state === "verified" ? (
              <span className="text-success">Verified</span>
            ) : task.isDailyBonus && task.expiresAt ? (
              // Only the daily bonus races the clock. The ordinary line has no
              // deadline — it refills as it is worked — so a countdown there
              // would be inventing pressure the rules don't apply.
              <TaskCountdown expiresAt={task.expiresAt} />
            ) : (
              <span className="text-text-3">Any time today</span>
            )}
          </dd>
        </div>
      </dl>

      <div className="relative mt-auto flex items-center justify-between gap-3 px-5 pb-5 pt-4">
        {review ? (
          <Chip className="border-info/30 bg-info/10 text-info">
            <ScanLine className="size-3" aria-hidden /> Under review
          </Chip>
        ) : (
          <span className="flex items-center gap-1.5 font-display text-2xl font-semibold text-spark tabular">
            +{task.spark}
            <SparkIcon className="size-5" />
          </span>
        )}
        {task.state !== "verified" && (
          <Button size="sm" variant={review ? "secondary" : "primary"} disabled={review} onClick={onComplete}>
            {review ? "Awaiting review" : task.state === "rejected" ? "Resubmit" : "Complete"}
          </Button>
        )}
      </div>
    </article>
  );
}

/* ── Completed ─────────────────────────────────────────────────────────── */

function CompletedList({ items }: { items: CompletedTask[] }) {
  const groups = useMemo(() => {
    const map = new Map<string, CompletedTask[]>();
    for (const t of items) {
      const key = new Date(t.verifiedAt).toLocaleDateString([], { weekday: "long", month: "short", day: "numeric" });
      map.set(key, [...(map.get(key) ?? []), t]);
    }
    return [...map.entries()];
  }, [items]);
  const totalSpark = items.reduce((a, t) => a + t.spark, 0);
  const totalCo2 = items.reduce((a, t) => a + t.co2Grams, 0);

  return (
    <div className="space-y-6">
      <div className="grid gap-3 sm:grid-cols-3">
        {[
          { label: "Verified (30 days)", value: formatSpark(items.length) },
          { label: "Spark earned", value: formatSpark(totalSpark), spark: true },
          { label: "CO₂e averted", value: formatCo2(totalCo2) },
        ].map((s) => (
          <div key={s.label} className="glass rounded-[var(--radius-lg)] p-4">
            <p className="text-xs uppercase tracking-[0.14em] text-text-3">{s.label}</p>
            <p className={cn("mt-1 flex items-center gap-1.5 font-display text-2xl font-semibold tabular", s.spark && "text-spark")}>
              {s.spark && <SparkIcon className="size-5" />}
              {s.value}
            </p>
          </div>
        ))}
      </div>
      <p className="text-xs text-text-3">CO₂e figures are estimates from published lifecycle data, applied to self-reported actions. Treat them as directional, not audited.</p>
      {groups.map(([day, rows]) => (
        <section key={day} aria-label={day}>
          <h2 className="mb-2 text-sm font-medium text-text-2">{day}</h2>
          <ul className="panel divide-y divide-line overflow-hidden rounded-[var(--radius-lg)]">
            {rows.map((t) => {
              const Icon = PROOF_ICON[t.proof];
              return (
                <li key={t.id} className="flex items-center gap-3 px-4 py-3">
                  <span className="grid size-9 shrink-0 place-items-center rounded-xl" style={{ background: `color-mix(in oklab, var(--cat-${t.category}) 14%, transparent)`, color: `var(--cat-${t.category})` }}>
                    <Icon className="size-4" aria-hidden />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm">{t.title}</p>
                    <p className="text-xs text-text-3">
                      {new Date(t.verifiedAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}
                      {t.confidence !== null && ` · AI ${t.confidence.toFixed(2)}`}
                      {t.co2Grams > 0 && ` · ${formatCo2(t.co2Grams)} CO₂e`}
                    </p>
                  </div>
                  <span className="flex items-center gap-1 text-sm font-semibold text-spark tabular">
                    +{t.spark}
                    <SparkIcon className="size-3" />
                  </span>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}
