"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { AnimatePresence, motion } from "motion/react";
import { Check, Hourglass, ListChecks, Plus, Swords, Timer, Trophy, Users, X } from "lucide-react";
import { acceptDuelAction, cancelDuelAction, createDuelAction, syncDuelsAction, type DuelActionResult, type DuelsPageData, type DuelView } from "@/app/(app)/duels/actions";
import type { DuelCategory, DuelDuration } from "@/lib/duels/demo";
import { useViewerStore } from "@/components/shell/viewerStore";
import { CreateDuelSheet } from "@/components/duels/CreateDuelSheet";
import { SkillDuels } from "@/components/duels/skill/SkillDuels";
import { Button } from "@/components/ui/Button";
import { SparkIcon } from "@/components/ui/SparkIcon";
import { formatSpark } from "@/lib/economy/format";
import { useNow } from "@/lib/hooks/useNow";
import { cn } from "@/lib/cn";

/**
 * Duels (§23.2) — pick a rival, pick a window, stake Spark, and out-do them
 * in real verified action. Your score is counted from the ledger, so the
 * only way to win is to go do tasks — which is the entire idea.
 */

const CATEGORIES: { id: DuelCategory; label: string; color: string }[] = [
  { id: "any", label: "Anything", color: "#eaf6ef" },
  { id: "transport", label: "Transport", color: "#7aa7ff" },
  { id: "energy", label: "Energy", color: "#ffc24b" },
  { id: "water", label: "Water", color: "#4fc3f7" },
  { id: "waste", label: "Waste", color: "#a3e635" },
  { id: "food", label: "Food", color: "#fb923c" },
  { id: "nature", label: "Nature", color: "#34d399" },
];

const DURATIONS: { id: DuelDuration; label: string; hint: string }[] = [
  { id: "10m", label: "Sprint", hint: "10 minutes" },
  { id: "1h", label: "Blitz", hint: "1 hour" },
  { id: "24h", label: "A day", hint: "24 hours" },
  { id: "7d", label: "A week", hint: "7 days" },
];

export function DuelsView({ initial }: { initial: DuelsPageData }) {
  const [data, setData] = useState(initial);
  const [composing, setComposing] = useState(false);
  // useNow is null until hydration; the countdowns just start from zero.
  const now = useNow(1000) ?? 0;
  const applyWallet = useViewerStore((s) => s.applyWallet);

  // The heartbeat: scores are counted server-side from the ledger, and the
  // rivals' pace advances with real elapsed time.
  useEffect(() => {
    const id = window.setInterval(async () => {
      const r = await syncDuelsAction();
      if (r.ok) {
        setData((cur) => pageOf(r, cur));
        if (r.balance) applyWallet(r.balance);
      }
    }, 20_000);
    return () => window.clearInterval(id);
  }, [applyWallet]);

  const record = data.record;

  return (
    <div className="mx-auto max-w-5xl px-4 pb-16 pt-6">
      {/* Header */}
      <div className="glass grain relative overflow-hidden rounded-3xl p-6">
        <div aria-hidden className="absolute -right-24 -top-24 size-72 rounded-full bg-accent/10 blur-3xl" />
        <div className="relative flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <span className="grid size-12 place-items-center rounded-2xl border border-line-strong bg-ink-2 text-accent shadow-[0_0_36px_-10px_var(--accent-glow)]">
              <Swords className="size-6" aria-hidden />
            </span>
            <div>
              <h1 className="font-display text-2xl font-semibold tracking-tight">Duels</h1>
              <p className="text-xs text-text-3">Both sides stake Spark · the higher verified score takes the pot, minus 5%.</p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <RecordPill label="Won" value={record.won} tone="up" />
            <RecordPill label="Lost" value={record.lost} tone="down" />
            <RecordPill label="Tied" value={record.tie} tone="flat" />
            <Button onClick={() => setComposing(true)} className="ml-1 font-semibold">
              <Plus className="size-4" aria-hidden /> Create duel
            </Button>
          </div>
        </div>
      </div>

      {/* Skill duels — the arcade the task duels sit above */}
      <SkillDuels />

      {/* Create */}
      <CreatePanel live={data.mode === "live"} options={data.options} balance={data.balance.balance} onCreate={async (input) => {
        const r = await createDuelAction(input);
        if (r.ok) {
          setData((cur) => pageOf(r, cur));
          if (r.balance) applyWallet(r.balance);
        }
        return r.ok ? null : r.error ?? "Something went wrong.";
      }} />

      {/* Live */}
      <Section icon={<Timer className="size-4" aria-hidden />} title="Live duels" count={data.live.length}>
        {data.live.map((d) => (
          <DuelCard key={d.id} duel={d} now={now} />
        ))}
        {data.live.length === 0 && <Empty text="No live duels. Start one above — a sprint settles in ten minutes." />}
      </Section>

      {/* Lobby */}
      <Section icon={<Users className="size-4" aria-hidden />} title="Open challenges" count={data.lobby.length}>
        {data.lobby.map((d) => (
          <LobbyCard
            key={d.id}
            duel={d}
            onAccept={async () => {
              const r = await acceptDuelAction({ duelId: d.id });
              if (r.ok) {
                setData((cur) => pageOf(r, cur));
                if (r.balance) applyWallet(r.balance);
              }
              return r.ok ? null : r.error ?? "Someone beat you to it.";
            }}
            onCancel={
              d.mine
                ? async () => {
                    const r = await cancelDuelAction({ duelId: d.id });
                    if (r.ok) setData((cur) => pageOf(r, cur));
                    return r.ok ? null : r.error ?? "Couldn't withdraw that.";
                  }
                : null
            }
          />
        ))}
        {data.lobby.length === 0 && <Empty text="The lobby is quiet. Post a challenge and see who bites." />}
      </Section>

      {/* History */}
      <Section icon={<Trophy className="size-4" aria-hidden />} title="Settled" count={data.history.length}>
        {data.history.slice(0, 6).map((d) => (
          <DuelCard key={d.id} duel={d} now={now} />
        ))}
        {data.history.length === 0 && <Empty text="Nothing settled yet. Your record starts at the first whistle." />}
      </Section>

      <AnimatePresence>
        {composing && (
          <CreateDuelSheet
            live={data.mode === "live"}
            balance={data.balance.balance}
            onClose={() => setComposing(false)}
            onCreated={(r) => {
              setData((cur) => pageOf(r, cur));
              if (r.balance) applyWallet(r.balance);
            }}
          />
        )}
      </AnimatePresence>
    </div>
  );
}

function pageOf(r: DuelActionResult, previous?: DuelsPageData): DuelsPageData {
  return {
    mode: previous?.mode ?? "demo",
    balance: r.balance ?? { balance: 0, locked: 0 },
    live: r.live ?? [],
    lobby: r.lobby ?? [],
    history: r.history ?? [],
    record: r.record ?? { won: 0, lost: 0, tie: 0 },
    options: previous?.options ?? { durations: ["10m", "1h", "24h", "7d"], anyCategory: true },
  };
}

/* ── Create panel ───────────────────────────────────────────────────────── */

function CreatePanel({ live, options, balance, onCreate }: { live: boolean; options: DuelsPageData["options"]; balance: number; onCreate: (input: { category: string; stake: number; duration: string; mode: string }) => Promise<string | null> }) {
  const categories = CATEGORIES.filter((c) => options.anyCategory || c.id !== "any");
  const windows = DURATIONS.filter((d) => options.durations.includes(d.id));
  const [category, setCategory] = useState<DuelCategory>(live ? "transport" : "any");
  const [stake, setStake] = useState(250);
  const [duration, setDuration] = useState<DuelDuration>(live ? "24h" : "10m");
  const [busy, setBusy] = useState<"direct" | "lobby" | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function go(mode: "direct" | "lobby") {
    setBusy(mode);
    setError(null);
    const e = await onCreate({ category, stake, duration, mode });
    if (e) setError(e);
    setBusy(null);
  }

  return (
    <div className="glass grain mt-5 rounded-3xl p-6">
      <div className="flex items-center gap-2 text-sm font-semibold text-text-1">
        <ListChecks className="size-4 text-accent" aria-hidden /> Start a duel
      </div>
      <p className="mt-1 text-xs text-text-3">Every verified task, bonus and streak milestone during the window counts toward your score — straight from the ledger.</p>

      <div className="mt-5 space-y-4">
        <div>
          <p className="text-[0.5625rem] font-medium uppercase tracking-[0.16em] text-text-3">Category</p>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {categories.map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => setCategory(c.id)}
                className={cn("rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition-colors", category === c.id ? "border-accent/50 bg-accent/15 text-accent" : "border-line bg-ink-2 text-text-2 hover:text-text-1")}
              >
                {c.label}
              </button>
            ))}
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <p className="text-[0.5625rem] font-medium uppercase tracking-[0.16em] text-text-3">Stake · per side</p>
            <div className="mt-2 flex items-center gap-1.5">
              {(live ? [0, 100, 250, 500] : [100, 250, 500, 1000]).map((v) => (
                <button
                  key={v}
                  type="button"
                  onClick={() => setStake(v)}
                  className={cn("tabular flex-1 rounded-lg border py-2 text-xs font-semibold transition-colors", stake === v ? "border-accent/50 bg-accent/15 text-accent" : "border-line bg-ink-2 text-text-2 hover:text-text-1")}
                >
                  {formatSpark(v)}
                </button>
              ))}
            </div>
          </div>
          <div>
            <p className="text-[0.5625rem] font-medium uppercase tracking-[0.16em] text-text-3">Window</p>
            <div className="mt-2 grid grid-cols-4 gap-1.5">
              {windows.map((d) => (
                <button
                  key={d.id}
                  type="button"
                  onClick={() => setDuration(d.id)}
                  className={cn("rounded-lg border px-1 py-2 text-xs font-semibold transition-colors", duration === d.id ? "border-accent/50 bg-accent/15 text-accent" : "border-line bg-ink-2 text-text-2 hover:text-text-1")}
                >
                  {d.label}
                  <span className="mt-0.5 block text-[0.5rem] font-normal text-text-3">{d.hint}</span>
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          {live ? (
            <Button onClick={() => go("lobby")} disabled={busy != null} className="font-semibold">
              {busy === "lobby" ? "Posting…" : `Post to the lobby · ${formatSpark(stake)}`}
            </Button>
          ) : (
            <>
              <Button onClick={() => go("direct")} disabled={busy != null} className="font-semibold">
                {busy === "direct" ? "Finding a rival…" : `Challenge a rival · ${formatSpark(stake)}`}
              </Button>
              <Button variant="secondary" onClick={() => go("lobby")} disabled={busy != null} className="font-semibold">
                {busy === "lobby" ? "Posting…" : "Post to the lobby"}
              </Button>
            </>
          )}
          <span className="tabular self-center text-xs text-text-3">
            <SparkIcon className="mr-1 inline size-3" aria-hidden />
            {formatSpark(balance)} spendable · winner takes {formatSpark(Math.floor(stake * 2 * 0.95))}
          </span>
        </div>
        <AnimatePresence>
          {error && (
            <motion.p initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="text-xs text-danger">
              {error}
            </motion.p>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}

/* ── Cards ─────────────────────────────────────────────────────────────── */

function Section({ icon, title, count, children }: { icon: React.ReactNode; title: string; count: number; children: React.ReactNode }) {
  return (
    <section className="mt-6">
      <h2 className="flex items-center gap-2 text-sm font-semibold text-text-2">
        {icon}
        {title}
        <span className="tabular rounded-full bg-white/5 px-1.5 text-[0.625rem] text-text-3">{count}</span>
      </h2>
      <div className="mt-3 space-y-3">{children}</div>
    </section>
  );
}

function Empty({ text }: { text: string }) {
  return <p className="rounded-2xl border border-dashed border-line px-4 py-6 text-center text-xs text-text-3">{text}</p>;
}

const CATEGORY_COLOR: Record<string, string> = {
  any: "#eaf6ef", energy: "#ffc24b", water: "#4fc3f7", waste: "#a3e635", transport: "#7aa7ff",
  food: "#fb923c", nature: "#34d399", community: "#f472b6", learning: "#a78bfa",
};

function DuelCard({ duel, now }: { duel: DuelView; now: number }) {
  const catColor = CATEGORY_COLOR[duel.category] ?? "#eaf6ef";
  const settled = duel.status === "settled";
  const total = Math.max(1, duel.myScore + duel.theirScore);
  const myShare = (duel.myScore / total) * 100;
  const endsIn = Date.parse(duel.endsAt) - now;
  const winning = duel.myScore > duel.theirScore;
  const losing = duel.myScore < duel.theirScore;
  const rival = duel.opponent;

  return (
    <motion.div layout initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="glass rounded-3xl p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <span className="size-2.5 rounded-full" style={{ background: catColor, boxShadow: `0 0 10px ${catColor}66` }} aria-hidden />
          <div>
            <p className="text-sm font-semibold text-text-1">
              {duel.title ?? (duel.category === "any" ? "Anything goes" : <span className="capitalize">{duel.category}</span>)}
            </p>
            <p className="tabular text-[0.625rem] text-text-3">
              {duel.isPublic && duel.skill && <span className="mr-1.5 capitalize">{duel.skill.replace(/-/g, " ")} ·</span>}
              {duel.stake === 0 ? "bragging rights" : <>pot {formatSpark(duel.pot)} · stake {formatSpark(duel.stake)}</>}
              {settled && duel.settledBy === "finish" && <span className="ml-1.5 text-accent">· settled on first finish</span>}
            </p>
          </div>
        </div>
        {settled ? (
          <span
            className={cn(
              "rounded-full px-3 py-1 text-xs font-bold uppercase tracking-wider",
              duel.result === "won" && "bg-accent/15 text-accent",
              duel.result === "lost" && "bg-danger/10 text-danger",
              duel.result === "tie" && "bg-white/10 text-text-2",
            )}
          >
            {duel.result === "won" ? `Won ${formatSpark(duel.payout)}` : duel.result === "lost" ? "Lost" : "Tied — refunded"}
          </span>
        ) : (
          <span className={cn("tabular flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold", endsIn < 36e5 ? "border-warn/40 bg-warn/10 text-warn" : "border-line bg-ink-2 text-text-2")}>
            <Hourglass className="size-3" aria-hidden /> {formatCountdown(endsIn)}
          </span>
        )}
      </div>

      {/* Score bars */}
      <div className="mt-4">
        <div className="flex items-baseline justify-between text-xs">
          <span className={cn("tabular font-semibold", winning && !settled ? "text-accent" : "text-text-2")}>
            You <span className="font-display text-lg">{duel.myScore}</span>
          </span>
          {rival && (
            <span className={cn("tabular font-semibold", losing && !settled ? "text-accent" : "text-text-2")}>
              <span className="font-display text-lg">{duel.theirScore}</span> {rival.displayName}
            </span>
          )}
        </div>
        <div className="mt-1.5 flex h-2.5 overflow-hidden rounded-full bg-ink-3">
          <motion.div className="bg-accent" animate={{ width: `${myShare}%` }} transition={{ type: "spring", stiffness: 120, damping: 22 }} />
          <div className="flex-1 bg-text-3/30" />
        </div>
        {duel.objective && (
          <p className="mt-2 rounded-xl border border-line bg-ink-2/60 px-3 py-2 text-[0.6875rem] leading-relaxed text-text-2">
            <span className="font-semibold text-text-1">Objective.</span> {duel.objective}
          </p>
        )}
        {rival && !settled && (
          <p className="mt-2 text-[0.625rem] text-text-3">
            {rival.displayName} · @{rival.username} — {rival.blurb} Their pace is estimated; yours is real.
          </p>
        )}
        {!settled && (
          <Link href="/tasks" className="mt-2 inline-flex items-center gap-1.5 text-xs font-semibold text-accent hover:underline">
            <Check className="size-3.5" aria-hidden /> Verify a task to score
          </Link>
        )}
      </div>
    </motion.div>
  );
}

function LobbyCard({ duel, onAccept, onCancel }: { duel: DuelView; onAccept: () => Promise<string | null>; onCancel: (() => Promise<string | null>) | null }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const poster = duel.challenger === "you" ? null : duel.challenger;
  const catColor = CATEGORY_COLOR[duel.category] ?? "#eaf6ef";

  async function accept() {
    setBusy(true);
    setError(await onAccept());
    setBusy(false);
  }
  async function cancel() {
    if (!onCancel) return;
    setBusy(true);
    setError(await onCancel());
    setBusy(false);
  }

  return (
    <motion.div layout initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="glass rounded-3xl p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <span className="size-2.5 rounded-full" style={{ background: catColor, boxShadow: `0 0 10px ${catColor}66` }} aria-hidden />
          <div>
            <p className="text-sm font-semibold text-text-1">
              {duel.title ?? (duel.category === "any" ? "Anything goes" : <span className="capitalize">{duel.category}</span>)}
            </p>
            <p className="tabular text-[0.625rem] text-text-3">
              {poster ? (
                <>
                  {poster.displayName} · @{poster.username} — {poster.blurb}
                </>
              ) : (
                "Your challenge — waiting for a taker"
              )}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <span className="tabular rounded-full border border-line bg-ink-2 px-3 py-1 text-xs font-semibold text-text-2">
            pot {formatSpark(duel.pot)}
          </span>
          {poster ? (
            <Button onClick={accept} disabled={busy} className="px-4 py-1.5 text-sm font-semibold">
              {busy ? "Staking…" : "Accept"}
            </Button>
          ) : (
            <Button variant="secondary" onClick={cancel} disabled={busy} className="px-4 py-1.5 text-sm font-semibold">
              {busy ? "…" : "Withdraw"}
            </Button>
          )}
        </div>
      </div>
      {duel.objective && (
        <p className="mt-3 rounded-xl border border-line bg-ink-2/60 px-3 py-2 text-[0.6875rem] leading-relaxed text-text-2">
          <span className="font-semibold text-text-1">Objective.</span> {duel.objective}
        </p>
      )}
      <AnimatePresence>
        {error && (
          <motion.p initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="mt-2 flex items-center gap-1 text-xs text-danger">
            <X className="size-3" aria-hidden /> {error}
          </motion.p>
        )}
      </AnimatePresence>
    </motion.div>
  );
}

function RecordPill({ label, value, tone }: { label: string; value: number; tone: "up" | "down" | "flat" }) {
  return (
    <span className={cn("tabular rounded-xl border px-2.5 py-1.5 text-center", tone === "up" && "border-accent/30 bg-accent/10", tone === "down" && "border-danger/25 bg-danger/5", tone === "flat" && "border-line bg-ink-2")}>
      <span className={cn("block font-display text-base font-bold", tone === "up" && "text-accent", tone === "down" && "text-danger", tone === "flat" && "text-text-1")}>{value}</span>
      <span className="block text-[0.5625rem] uppercase tracking-wider text-text-3">{label}</span>
    </span>
  );
}

function formatCountdown(ms: number): string {
  if (ms > 400 * 864e5) return "…"; // pre-hydration frame
  if (ms <= 0) return "settling…";
  const s = Math.floor(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${s % 60}s`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ${m % 60}m`;
  return `${Math.floor(h / 24)}d ${h % 24}h`;
}
