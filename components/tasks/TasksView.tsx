"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { AnimatePresence, LayoutGroup, motion, useReducedMotion } from "motion/react";
import { useMemo, useState } from "react";
import { BookOpen, Camera, Check, Clock, Globe, Hand, Leaf, Receipt, ScanLine, Sparkles, Timer } from "lucide-react";
import { selfAssignAction, type ProofVerdict } from "@/app/(app)/tasks/actions";
import { formatCountdown, useMidnightCountdown } from "@/components/shell/StreakFlame";
import { useViewerStore } from "@/components/shell/viewerStore";
import { Chip } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { SparkIcon } from "@/components/ui/SparkIcon";
import type { TasksPageData } from "@/lib/data/tasks";
import type { ProofType, TaskCategory, TodayTask } from "@/lib/data/types";
import type { CompletedTask, PoolTemplate } from "@/lib/demo/tasks";
import { formatCo2, formatSpark } from "@/lib/economy/format";
import { cn } from "@/lib/cn";
import { ProofSheet } from "./ProofSheet";

type Tab = "active" | "completed" | "pool";

const PROOF_ICON: Record<ProofType, typeof Camera> = { photo: Camera, receipt: Receipt, checkbox: Hand, timer: Timer, quiz: BookOpen, geo: Globe, none: Sparkles };
const PROOF_LABEL: Record<ProofType, string> = { photo: "Photo", receipt: "Receipt", checkbox: "Self-declared", timer: "Timer", quiz: "Quiz", geo: "Check-in", none: "Instant" };
const CATEGORIES: TaskCategory[] = ["energy", "water", "waste", "transport", "food", "nature", "community", "learning"];

export function TasksView({ data }: { data: TasksPageData }) {
  const params = useSearchParams();
  const pathname = usePathname();
  const initialTab = (["active", "completed", "pool"].includes(params.get("tab") ?? "") ? params.get("tab") : "active") as Tab;
  // Local state so switching is instant; the URL is kept in sync for sharing
  // and back/forward via the native History API (no server round-trip).
  const [tab, setTabState] = useState<Tab>(initialTab);

  const [active, setActive] = useState<TodayTask[]>(data.active);
  const [completed, setCompleted] = useState<CompletedTask[]>(data.completed);
  const [proofFor, setProofFor] = useState<TodayTask | null>(null);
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
    { id: "pool", label: "Pool" },
  ];

  return (
    <div>
      <header className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
        <div>
          <h1 className="font-display text-3xl font-semibold tracking-tight md:text-[2.4rem]">Tasks</h1>
          <p className="mt-1 text-sm text-text-3">
            {doneToday.length} of {active.length} verified today · one verified task keeps your {data.viewer.streakCurrent}-day streak alive
          </p>
        </div>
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
      </header>

      <div className="mt-6">
        {tab === "active" && <ActiveList tasks={open} timezone={data.viewer.timezone} onComplete={setProofFor} />}
        {tab === "completed" && <CompletedList items={completed} />}
        {tab === "pool" && <PoolBrowser pool={data.pool} demo={data.viewer.mode === "demo"} />}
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
      </AnimatePresence>
    </div>
  );
}

/* ── Active ────────────────────────────────────────────────────────────── */

function ActiveList({ tasks, timezone, onComplete }: { tasks: TodayTask[]; timezone: string; onComplete: (t: TodayTask) => void }) {
  const left = useMidnightCountdown(timezone);
  const reduce = useReducedMotion();
  if (tasks.length === 0) {
    return (
      <div className="glass grain rounded-[var(--radius-xl)] px-6 py-16 text-center">
        <span className="mx-auto grid size-14 place-items-center rounded-2xl bg-accent/12 text-accent">
          <Check className="size-7" aria-hidden />
        </span>
        <p className="mt-5 font-display text-2xl font-semibold">All clear for today</p>
        <p className="mx-auto mt-2 max-w-sm text-sm text-text-2">Every assigned task is done. The Pool has more — they pay at the daily taper rate past 1,200 Spark.</p>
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
            <TaskCard task={t} left={left} onComplete={() => onComplete(t)} />
          </motion.li>
        ))}
      </AnimatePresence>
    </ul>
  );
}

function TaskCard({ task, left, onComplete }: { task: TodayTask; left: number | null; onComplete: () => void }) {
  const Icon = PROOF_ICON[task.proof];
  const color = `var(--cat-${task.category})`;
  const review = task.state === "submitted";
  return (
    <article className={cn("panel group relative flex h-full flex-col overflow-hidden rounded-[var(--radius-xl)] p-5 transition-transform duration-500 ease-[var(--ease-spring)]", !review && "hover:-translate-y-1")}>
      <div aria-hidden className="absolute -right-12 -top-12 size-40 rounded-full opacity-20 blur-3xl transition-opacity duration-500 group-hover:opacity-35" style={{ background: color }} />
      <div aria-hidden className="absolute inset-y-0 left-0 w-1" style={{ background: color, boxShadow: `0 0 18px ${color}` }} />
      <div className="relative flex items-start justify-between gap-3">
        <span className="text-[0.6875rem] font-semibold uppercase tracking-[0.16em]" style={{ color }}>
          {task.category}
        </span>
        {task.isDailyBonus && <Chip tone="spark">1.5× Daily bonus</Chip>}
        {review && (
          <Chip className="border-info/30 bg-info/10 text-info">
            <ScanLine className="size-3" aria-hidden /> Under review
          </Chip>
        )}
      </div>
      <h3 className="relative mt-2 text-lg font-semibold leading-snug">{task.title}</h3>
      <p className="relative mt-1.5 text-sm leading-relaxed text-text-2">{task.description}</p>

      <dl className="relative mt-4 grid grid-cols-2 gap-x-4 gap-y-2 text-xs text-text-3">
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
          <Clock className="size-3.5" aria-hidden />
          <dd className="tabular">{left !== null ? `${formatCountdown(left)} left` : "Today"}</dd>
        </div>
      </dl>

      <div className="relative mt-auto flex items-center justify-between gap-3 pt-5">
        <span className="flex items-center gap-1.5 font-display text-2xl font-semibold text-spark tabular">
          +{task.spark}
          <SparkIcon className="size-5" />
        </span>
        <Button size="sm" variant={review ? "secondary" : "primary"} disabled={review} onClick={onComplete}>
          {review ? "Awaiting review" : task.state === "rejected" ? "Resubmit" : "Complete"}
        </Button>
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

/* ── Pool ──────────────────────────────────────────────────────────────── */

function PoolBrowser({ pool, demo }: { pool: PoolTemplate[]; demo: boolean }) {
  const [cats, setCats] = useState<TaskCategory[]>([]);
  const [added, setAdded] = useState<Record<string, string>>({});
  async function add(id: string) {
    setAdded((a) => ({ ...a, [id]: "…" }));
    const r = await selfAssignAction(id);
    setAdded((a) => ({ ...a, [id]: r.ok ? "Added ✓" : (r.message ?? "Couldn't add") }));
  }
  const [maxDiff, setMaxDiff] = useState(5);
  const [proof, setProof] = useState<ProofType | "all">("all");
  const filtered = pool.filter((p) => (cats.length === 0 || cats.includes(p.category)) && p.difficulty <= maxDiff && (proof === "all" || p.proof === proof));

  return (
    <div>
      <div className="glass flex flex-col gap-4 rounded-[var(--radius-lg)] p-4 lg:flex-row lg:items-center">
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter by category">
          {CATEGORIES.map((c) => {
            const on = cats.includes(c);
            return (
              <button
                key={c}
                aria-pressed={on}
                onClick={() => setCats((xs) => (on ? xs.filter((x) => x !== c) : [...xs, c]))}
                className={cn("rounded-full border px-3 py-1 text-xs font-medium capitalize transition-colors", on ? "border-transparent text-text-1" : "border-line text-text-3 hover:text-text-1")}
                style={on ? { background: `color-mix(in oklab, var(--cat-${c}) 18%, transparent)`, boxShadow: `inset 0 0 0 1px var(--cat-${c})` } : undefined}
              >
                {c}
              </button>
            );
          })}
        </div>
        <div className="flex flex-wrap items-center gap-4 lg:ml-auto">
          <label className="flex items-center gap-2 text-xs text-text-3">
            Max difficulty
            <input type="range" min={1} max={5} value={maxDiff} onChange={(e) => setMaxDiff(Number(e.target.value))} className="w-24 accent-[var(--accent)]" />
            <span className="w-3 tabular text-text-1">{maxDiff}</span>
          </label>
          <select value={proof} onChange={(e) => setProof(e.target.value as ProofType | "all")} aria-label="Filter by proof type" className="h-8 rounded-lg border border-line bg-ink-1 px-2 text-xs text-text-2">
            <option value="all">Any proof</option>
            {(Object.keys(PROOF_LABEL) as ProofType[]).map((p) => (
              <option key={p} value={p}>
                {PROOF_LABEL[p]}
              </option>
            ))}
          </select>
        </div>
      </div>

      <p className="mt-4 text-xs text-text-3" aria-live="polite">
        {filtered.length} task{filtered.length === 1 ? "" : "s"} · self-assigned tasks count toward the daily taper
      </p>
      <ul className="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {filtered.map((p) => {
          const Icon = PROOF_ICON[p.proof];
          const color = `var(--cat-${p.category})`;
          return (
            <li key={p.id} className="panel flex flex-col rounded-[var(--radius-lg)] p-4">
              <div className="flex items-center justify-between">
                <span className="text-[0.6875rem] font-semibold uppercase tracking-[0.14em]" style={{ color }}>
                  {p.category}
                </span>
                {p.origin !== "curated" && <span className="text-[0.625rem] uppercase tracking-wider text-text-3">{p.origin === "ai" ? "Agent-written" : "Community"}</span>}
              </div>
              <p className="mt-1.5 font-medium leading-snug">{p.title}</p>
              <p className="mt-1 line-clamp-2 text-xs text-text-3">{p.description}</p>
              <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-text-3">
                <span className="flex gap-0.5" aria-label={`Difficulty ${p.difficulty} of 5`}>
                  {[1, 2, 3, 4, 5].map((d) => (
                    <span key={d} className="h-1.5 w-2.5 rounded-full" style={{ background: d <= p.difficulty ? color : "var(--line-strong)" }} />
                  ))}
                </span>
                <span className="flex items-center gap-1">
                  <Icon className="size-3" aria-hidden />
                  {PROOF_LABEL[p.proof]}
                </span>
                {p.co2Grams > 0 && <span>{formatCo2(p.co2Grams)}</span>}
                <span>{formatSpark(p.timesCompleted)} done</span>
              </div>
              <div className="mt-auto flex items-center justify-between pt-4">
                <span className="flex items-center gap-1 font-semibold text-spark tabular">
                  +{p.spark}
                  <SparkIcon className="size-3.5" />
                </span>
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={demo || !!added[p.id]}
                  title={demo ? "Self-assignment needs the live backend" : undefined}
                  onClick={() => add(p.id)}
                >
                  {added[p.id] ?? "Add to today"}
                </Button>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
