"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, useTransition, type ReactNode } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  Ban,
  Check,
  ClipboardList,
  Coins,
  Flag,
  Gauge,
  Gamepad2,
  Gift,
  History,
  ImagePlay,
  Layers,
  Lightbulb,
  Loader2,
  LogOut,
  Plus,
  Megaphone,
  RefreshCw,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Timer,
  Users,
  X,
} from "lucide-react";
import {
  adjustSparkAction,
  adminSignOutAction,
  broadcastAction,
  deleteGifStickerAction,
  getAdminData,
  listGifPacksAction,
  saveGifPackAction,
  saveGifStickerAction,
  uploadGifAction,
  listCatalogAction,
  listUsersAction,
  reconcileLedgerAction,
  resolveReportAction,
  reviewSubmissionAction,
  setBanAction,
  updateConfigAction,
  updateGameAction,
  updateLootTableAction,
  updateRewardItemAction,
  type AdminAuditRow,
  type GifPack,
  type AdminConfigRow,
  type AdminData,
  type AdminGameRow,
  type AdminItemRow,
  type AdminUserFull,
  type RosterResult,
  userOverviewAction,
  type UserOverview,
} from "@/app/admin/actions";
import {
  clearTodayTasksAction,
  forceAssignTaskAction,
  generatePoolAction,
  getTaskPoolAction,
  grantItemAction,
  removeDuplicatesAction,
  setSelfExclusionAction,
  setStreakAction,
  updateTemplateAction,
  type TaskPoolData,
} from "@/app/admin/task-pool-actions";
import NextImage, { type ImageProps } from "next/image";
import { formatSpark } from "@/lib/economy/format";
import { resolveMedia } from "@/lib/media";
import type { PoolTemplateRow } from "@/lib/tasks/dedupe";
import { cn } from "@/lib/cn";
import { Avatar } from "@/components/ui/Avatar";
import { Skeleton } from "@/components/ui/Skeleton";
import { bulkSuspendAction, listAuditAction, listPendingProposalsAction, moderateProposalAction, setUserRoleAction, type AdminProposal } from "@/app/admin/actions";
import { REVIEW_PRESETS } from "@/lib/moderation/presets";

/**
 * The staff console. Nine rooms, one rail. Everything rendered here was
 * returned by getAdminData() or the roster/catalog loaders, which only run
 * for an account whose app_role cleared the gate — and every mutation below
 * re-checks the same role in the database before it lands.
 */

type Tab = "overview" | "users" | "pool" | "submissions" | "proposals" | "reports" | "economy" | "games" | "rewards" | "gifs" | "audit";

const TABS: { id: Tab; label: string; icon: typeof Gauge; min?: "owner" | "moderator" }[] = [
  { id: "overview", label: "Overview", icon: Gauge },
  { id: "users", label: "People", icon: Users },
  { id: "pool", label: "Task pool", icon: Layers, min: "owner" },
  { id: "submissions", label: "Reviews", icon: ClipboardList },
  { id: "proposals", label: "Proposals", icon: Lightbulb },
  { id: "reports", label: "Reports", icon: Flag },
  { id: "economy", label: "Economy", icon: Coins, min: "owner" },
  { id: "games", label: "Tables", icon: Gamepad2, min: "owner" },
  { id: "rewards", label: "Rewards", icon: Gift, min: "owner" },
  { id: "gifs", label: "GIF packs", icon: ImagePlay, min: "moderator" },
  { id: "audit", label: "Audit", icon: History },
];

const RANK = { support: 1, moderator: 2, owner: 3 } as const;



export function AdminConsole({ initial }: { initial: AdminData }) {
  const [tab, setTab] = useState<Tab>("overview");
  const [data, setData] = useState(initial);
  const [refreshing, startRefresh] = useTransition();
  const [toast, setToast] = useState<{ tone: "ok" | "bad"; text: string } | null>(null);

  const role = data.role ?? "support";
  const can = (min: "owner" | "moderator") => RANK[role] >= RANK[min];

  const say = (tone: "ok" | "bad", text: string) => {
    setToast({ tone, text });
    window.setTimeout(() => setToast((t) => (t?.text === text ? null : t)), 3600);
  };

  const refresh = () =>
    startRefresh(async () => {
      const next = await getAdminData();
      if (next.allowed) setData(next);
    });

  const pending = (data.submissions?.length ?? 0) + (data.reports?.length ?? 0);

  return (
    <div className="mx-auto flex max-w-[1500px] flex-col gap-6 px-4 py-6 lg:flex-row lg:px-6 lg:py-8">
      {/* Rail */}
      <aside className="lg:sticky lg:top-8 lg:h-[calc(100dvh-4rem)] lg:w-60 lg:shrink-0">
        <div className="flex h-full flex-col gap-4 rounded-3xl border border-line bg-ink-1/70 p-4 backdrop-blur-xl">
          <div className="flex items-center gap-2.5 px-1 pt-1">
            <span className="grid size-9 place-items-center rounded-xl border border-accent/30 bg-accent/10 text-accent">
              <ShieldCheck className="size-4" aria-hidden />
            </span>
            <div className="min-w-0">
              <p className="truncate font-display text-sm font-semibold">Staff console</p>
              <p className="truncate text-[0.625rem] uppercase tracking-[0.16em] text-text-3">{role}</p>
            </div>
          </div>

          <nav aria-label="Console sections" className="grid grid-cols-2 gap-1.5 sm:grid-cols-4 lg:grid-cols-1">
            {TABS.filter((t) => !t.min || can(t.min)).map((t) => {
              const locked = (t.id === "economy" || t.id === "games" || t.id === "rewards") && !can("owner");
              const count = t.id === "submissions" ? data.submissions?.length : t.id === "reports" ? data.reports?.length : undefined;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setTab(t.id)}
                  disabled={locked}
                  aria-current={tab === t.id}
                  className={cn(
                    "group flex items-center gap-2 rounded-xl px-3 py-2.5 text-left text-xs font-semibold transition-colors",
                    tab === t.id ? "bg-accent/15 text-accent" : "text-text-2 hover:bg-white/5 hover:text-text-1",
                    locked && "cursor-not-allowed opacity-40",
                  )}
                >
                  <t.icon className="size-4 shrink-0" aria-hidden />
                  <span className="flex-1 truncate">{t.label}</span>
                  {count ? <span className="rounded-full bg-warn/15 px-1.5 py-0.5 text-[0.5625rem] font-bold text-warn">{count}</span> : null}
                </button>
              );
            })}
          </nav>

          <div className="mt-auto space-y-2">
            <button
              type="button"
              onClick={refresh}
              disabled={refreshing}
              className="flex w-full items-center gap-2 rounded-xl border border-line px-3 py-2 text-xs font-semibold text-text-2 transition-colors hover:text-text-1 disabled:opacity-50"
            >
              {refreshing ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <RefreshCw className="size-3.5" aria-hidden />}
              Refresh
            </button>
            <form action={adminSignOutAction}>
              <button type="submit" className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-xs font-semibold text-text-3 transition-colors hover:text-danger">
                <LogOut className="size-3.5" aria-hidden /> Sign out
              </button>
            </form>
          </div>
        </div>
      </aside>

      {/* Room */}
      <main className="min-w-0 flex-1">
        <header className="flex flex-wrap items-end justify-between gap-3 pb-5">
          <div>
            <h1 className="font-display text-3xl font-semibold tracking-tight">{TABS.find((t) => t.id === tab)?.label}</h1>
            <p className="mt-1 text-xs text-text-3">
              {tab === "overview" && "The whole world in one page — circulation, flow, queues and integrity."}
              {tab === "users" && "Every grower on one page: balances, streaks, moderation state and direct controls."}
              {tab === "pool" && "The shared curriculum: what is in line, what AI just wrote, and what repeats itself."}
              {tab === "submissions" && "Proofs waiting on a human, with the model's own verdict attached."}
            {tab === "proposals" && "Member-drafted tasks waiting on a moderator. Approval admits them to the shared line."}
              {tab === "reports" && "Community reports, oldest first."}
              {tab === "economy" && "Every faucet and sink constant, live-editable and versioned."}
              {tab === "games" && "Open or close a table and move its limits, without a deploy."}
              {tab === "rewards" && "Prices, tier gates, supplies and case odds — live, audited, versioned."}
              {tab === "gifs" && "Curated sticker packs. Members pick them straight from the message composer."}
              {tab === "audit" && "Append-only. Nothing here can be edited or deleted."}
            </p>
          </div>
          {pending > 0 && (
            <span className="inline-flex items-center gap-2 rounded-full border border-warn/30 bg-warn/10 px-3 py-1.5 text-xs font-semibold text-warn">
              <AlertTriangle className="size-3.5" aria-hidden /> {pending} waiting
            </span>
          )}
        </header>

        <AnimatePresence mode="wait">
          <motion.div key={tab} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -4 }} transition={{ duration: 0.2 }}>
            {tab === "overview" && <Overview data={data} onJump={setTab} onSay={say} onRefresh={refresh} />}
            {tab === "users" && <People say={say} refresh={refresh} canModerate={can("moderator")} canGrant={can("owner")} isOwner={can("owner")} />}
            {tab === "pool" && <TaskPool onSay={say} canModerate={can("moderator")} />}
            {tab === "submissions" && <Reviews data={data} onSay={say} onRefresh={refresh} />}
            {tab === "proposals" && <Proposals onSay={say} onRefresh={refresh} />}
            {tab === "reports" && <Reports data={data} onSay={say} onRefresh={refresh} />}
            {tab === "economy" && <Economy data={data} onSay={say} onRefresh={refresh} />}
            {tab === "games" && <Tables data={data} onSay={say} onRefresh={refresh} />}
            {tab === "rewards" && <Rewards onSay={say} onRefresh={refresh} />}
            {tab === "gifs" && <GifPacks say={say} />}
            {tab === "audit" && <Audit data={data} />}
          </motion.div>
        </AnimatePresence>
      </main>

      <AnimatePresence>
        {toast && (
          <motion.div
            initial={{ opacity: 0, y: 14 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 10 }}
            role="status"
            className={cn(
              "fixed bottom-5 left-1/2 z-50 -translate-x-1/2 rounded-full border px-4 py-2.5 text-sm font-medium shadow-2xl backdrop-blur-xl",
              toast.tone === "ok" ? "border-accent/40 bg-accent/15 text-accent" : "border-danger/40 bg-danger/15 text-danger",
            )}
          >
            {toast.text}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

/* ── Overview ───────────────────────────────────────────────────────────── */

function Overview({ data, onJump, onSay, onRefresh }: { data: AdminData; onJump: (t: Tab) => void; onSay: (t: "ok" | "bad", s: string) => void; onRefresh: () => void }) {
  const m = data.metrics;
  if (!m) return null;
  const supply = m.totalBalance + m.totalLocked;
  const integrity = m.ledgerSum === supply;
  const flow = m.minted24h + m.burned24h;
  const burnShare = flow > 0 ? (m.burned24h / flow) * 100 : 0;
  // Not memoised on purpose: `m` changes on every poll, so a cache key would
  // miss anyway — and a hook after the `if (!m) return null` above is a
  // conditional hook call, which React forbids.
  const tiers = ["Seedling", "Sapling", "Grove", "Canopy", "Heartwood", "Old Growth"].map((name, i) => ({
    name,
    n: Number(m.tiers[String(i)] ?? 0),
  }));
  const tierMax = Math.max(1, ...tiers.map((t) => t.n));

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <Kpi label="Growers" value={m.users.toLocaleString()} note={`+${m.newUsers24h} today`} icon={Users} />
        <Kpi label="Spark in circulation" value={formatSpark(supply)} note={`${formatSpark(m.totalLocked)} locked`} icon={Coins} />
        <Kpi label="Minted · 24h" value={formatSpark(m.minted24h)} note={`${m.entries24h} ledger lines`} icon={Sparkles} tone="up" />
        <Kpi label="Burned · 24h" value={formatSpark(m.burned24h)} note={`${burnShare.toFixed(0)}% of flow`} icon={Activity} tone="flat" />
      </div>

      <div className="grid gap-4 lg:grid-cols-[1.25fr_0.75fr]">
        <Panel title="Faucets and sinks" hint="Last 24 hours">
          <div className="mt-4 h-3 overflow-hidden rounded-full bg-ink-2">
            <div className="flex h-full">
              <div className="h-full bg-accent" style={{ width: `${flow > 0 ? ((flow - m.burned24h) / flow) * 100 : 0}%` }} />
              <div className="h-full bg-warn/70" style={{ width: `${burnShare}%` }} />
            </div>
          </div>
          <div className="mt-3 flex justify-between text-xs">
            <span className="flex items-center gap-1.5 text-accent">
              <span className="size-1.5 rounded-full bg-accent" /> Minted {formatSpark(m.minted24h)}
            </span>
            <span className="flex items-center gap-1.5 text-warn">
              Burned {formatSpark(m.burned24h)} <span className="size-1.5 rounded-full bg-warn/70" />
            </span>
          </div>

          <div className="mt-6 grid grid-cols-3 gap-3">
            <Mini label="Wagered" value={formatSpark(m.wager24h)} />
            <Mini label="Returned" value={formatSpark(m.payout24h)} />
            <Mini label="Rounds" value={m.settledBets24h.toLocaleString()} />
          </div>

          <div className="mt-5 flex items-start gap-2.5 rounded-xl border border-line bg-ink-2/50 p-3">
            <span className={cn("mt-0.5 grid size-5 place-items-center rounded-full", integrity ? "bg-accent/20 text-accent" : "bg-danger/20 text-danger")}>
              {integrity ? <Check className="size-3" aria-hidden /> : <X className="size-3" aria-hidden />}
            </span>
            <div className="flex-1">
              <p className="text-xs leading-relaxed text-text-2">
                <span className="font-semibold text-text-1">Ledger integrity: {integrity ? "holds" : "drifted"}.</span>{" "}
                Σ ledger {formatSpark(m.ledgerSum)} vs wallets {formatSpark(supply)}.
                {!integrity && " A wallet was changed outside post_ledger. Review, then append a correction."}
              </p>
              {!integrity && <ReconcileButton onSay={onSay} onRefresh={onRefresh} />}
            </div>
          </div>
        </Panel>

        <Panel title="Queues" hint="Needs a person">
          <div className="mt-3 space-y-2">
            <QueueRow label="Proofs awaiting review" n={data.overview?.flaggedSubmissions ?? 0} onClick={() => onJump("submissions")} />
            <QueueRow label="Open reports" n={data.overview?.openReports ?? 0} onClick={() => onJump("reports")} />
            <QueueRow label="Total verified tasks" n={data.overview?.verifiedTasks ?? 0} />
            <QueueRow label="Posts · 24h" n={data.overview?.posts24h ?? 0} />
          </div>

          <p className="mt-6 text-[0.625rem] font-semibold uppercase tracking-[0.16em] text-text-3">Tier distribution</p>
          <ul className="mt-2 space-y-1.5">
            {tiers.map((t) => (
              <li key={t.name} className="flex items-center gap-2 text-xs">
                <span className="w-16 shrink-0 text-text-3">{t.name}</span>
                <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-ink-2">
                  <span className="block h-full rounded-full bg-accent/70" style={{ width: `${(t.n / tierMax) * 100}%` }} />
                </span>
                <span className="tabular w-6 text-right text-text-2">{t.n}</span>
              </li>
            ))}
          </ul>
        </Panel>
      </div>

      <BroadcastCard onSay={onSay} />
    </div>
  );
}

function BroadcastCard({ onSay }: { onSay: (t: "ok" | "bad", s: string) => void }) {
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [pending, start] = useTransition();
  const [confirming, setConfirming] = useState(false);

  const send = () =>
    start(async () => {
      const r = await broadcastAction({ title, body, kind: "system" });
      if (!r.ok) return onSay("bad", r.error);
      onSay("ok", `Sent to ${r.recipients} grower${r.recipients === 1 ? "" : "s"}.`);
      setTitle("");
      setBody("");
      setConfirming(false);
    });

  return (
    <Panel title="Broadcast" hint="Owner · every member sees it">
      <div className="mt-3 grid gap-2">
        <input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          maxLength={120}
          placeholder="Title — e.g. Double-Spark weekend starts Friday"
          className="rounded-xl border border-line bg-ink-1 px-3.5 py-2.5 text-sm outline-none placeholder:text-text-3 focus:border-accent/50"
        />
        <textarea
          value={body}
          onChange={(e) => setBody(e.target.value)}
          maxLength={600}
          rows={3}
          placeholder="What should everyone know? It lands in their notifications."
          className="resize-y rounded-xl border border-line bg-ink-1 px-3.5 py-2.5 text-sm outline-none placeholder:text-text-3 focus:border-accent/50"
        />
        <div className="flex items-center justify-between gap-3">
          <p className="text-[0.625rem] text-text-3">The send is audited with its recipient count.</p>
          {confirming ? (
            <span className="flex items-center gap-2">
              <button type="button" disabled={pending || !title || !body} onClick={send} className="rounded-xl bg-accent px-4 py-2 text-xs font-bold text-[var(--accent-ink)] hover:brightness-110 disabled:opacity-40">
                {pending ? "Sending…" : "Send to everyone"}
              </button>
              <button type="button" onClick={() => setConfirming(false)} className="px-2 text-xs text-text-3 hover:text-text-1">Cancel</button>
            </span>
          ) : (
            <button
              type="button"
              disabled={!title || !body}
              onClick={() => setConfirming(true)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-accent/15 px-4 py-2 text-xs font-bold text-accent hover:bg-accent/25 disabled:opacity-40"
            >
              <Megaphone className="size-3.5" aria-hidden /> Broadcast
            </button>
          )}
        </div>
      </div>
    </Panel>
  );
}

function ReconcileButton({ onSay, onRefresh }: { onSay: (t: "ok" | "bad", s: string) => void; onRefresh: () => void }) {
  const [confirming, setConfirming] = useState(false);
  const [pending, start] = useTransition();

  const run = (apply: boolean) =>
    start(async () => {
      const r = await reconcileLedgerAction(apply);
      if (!r.ok) return onSay("bad", r.error);
      onSay("ok", apply ? `${r.fixed} correction ${r.fixed === 1 ? "entry" : "entries"} appended to the ledger.` : `${r.drifted} drifted ${r.drifted === 1 ? "account" : "accounts"} found.`);
      setConfirming(false);
      onRefresh();
    });

  if (!confirming) {
    return (
      <button type="button" disabled={pending} onClick={() => setConfirming(true)} className="mt-2 rounded-lg border border-warn/40 bg-warn/10 px-3 py-1.5 text-[0.6875rem] font-semibold text-warn hover:bg-warn/20 disabled:opacity-40">
        Review and correct…
      </button>
    );
  }
  return (
    <div className="mt-2 flex flex-wrap items-center gap-2">
      <button type="button" disabled={pending} onClick={() => run(true)} className="rounded-lg bg-warn px-3 py-1.5 text-[0.6875rem] font-bold text-[#1a1206] hover:brightness-110 disabled:opacity-40">
        {pending ? "Writing…" : "Append correction entry"}
      </button>
      <button type="button" disabled={pending} onClick={() => run(false)} className="rounded-lg border border-line px-3 py-1.5 text-[0.6875rem] font-semibold text-text-2 hover:text-text-1 disabled:opacity-40">
        Inspect only
      </button>
      <button type="button" disabled={pending} onClick={() => setConfirming(false)} className="px-1 text-[0.6875rem] text-text-3 hover:text-text-1">
        Cancel
      </button>
    </div>
  );
}

function Kpi({ label, value, note, icon: Icon, tone = "flat" }: { label: string; value: string; note: string; icon: typeof Users; tone?: "up" | "flat" }) {
  return (
    <div className="relative overflow-hidden rounded-2xl border border-line bg-ink-1/60 p-4">
      <div aria-hidden className="absolute -right-8 -top-8 size-24 rounded-full bg-accent/[0.06] blur-2xl" />
      <div className="relative flex items-center justify-between">
        <p className="text-[0.625rem] font-semibold uppercase tracking-[0.16em] text-text-3">{label}</p>
        <Icon className={cn("size-4", tone === "up" ? "text-accent" : "text-text-3")} aria-hidden />
      </div>
      <p className="tabular relative mt-2 font-display text-2xl font-semibold">{value}</p>
      <p className="relative mt-0.5 text-[0.6875rem] text-text-3">{note}</p>
    </div>
  );
}

function Panel({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <section className="rounded-3xl border border-line bg-ink-1/60 p-5">
      <div className="flex items-baseline justify-between">
        <h2 className="text-sm font-semibold text-text-1">{title}</h2>
        {hint && <span className="text-[0.625rem] uppercase tracking-[0.14em] text-text-3">{hint}</span>}
      </div>
      {children}
    </section>
  );
}

function Mini({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-line bg-ink-2/40 px-3 py-2">
      <p className="text-[0.5625rem] uppercase tracking-[0.14em] text-text-3">{label}</p>
      <p className="tabular mt-0.5 text-sm font-semibold">{value}</p>
    </div>
  );
}

function QueueRow({ label, n, onClick }: { label: string; n: number; onClick?: () => void }) {
  const Comp = onClick ? "button" : "div";
  return (
    <Comp
      {...(onClick ? { type: "button" as const, onClick } : {})}
      className={cn("flex w-full items-center justify-between rounded-xl border border-line bg-ink-2/40 px-3 py-2.5 text-left", onClick && "transition-colors hover:border-accent/30 hover:bg-ink-2")}
    >
      <span className="text-xs text-text-2">{label}</span>
      <span className="flex items-center gap-1.5">
        <span className={cn("tabular text-sm font-semibold", n > 0 ? "text-warn" : "text-text-1")}>{n.toLocaleString()}</span>
        {onClick && <ArrowUpRight className="size-3.5 text-text-3" aria-hidden />}
      </span>
    </Comp>
  );
}

/* ── People: the roster ─────────────────────────────────────────────────── */

type SortKey = "newest" | "oldest" | "balance" | "lifetime" | "streak" | "banned";

const SORTS: { id: SortKey; label: string }[] = [
  { id: "newest", label: "Newest" },
  { id: "oldest", label: "Oldest" },
  { id: "balance", label: "Balance" },
  { id: "lifetime", label: "Lifetime" },
  { id: "streak", label: "Streak" },
  { id: "banned", label: "Suspended" },
];

function People({ say, refresh, canModerate, canGrant, isOwner }: { say: (t: "ok" | "bad", s: string) => void; refresh: () => void; canModerate: boolean; canGrant: boolean; isOwner: boolean }) {
  const [roster, setRoster] = useState<RosterResult | null>(null);
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<SortKey>("newest");
  const [loading, setLoading] = useState(true);
  const [offset, setOffset] = useState(0);
  const [open, setOpen] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulkDays, setBulkDays] = useState(7);
  const [bulkNote, setBulkNote] = useState("");
  const [bulkBusy, setBulkBusy] = useState(false);
  const limit = 25;
  const sayRef = useRef(say);
  useEffect(() => {
    sayRef.current = say;
  });

  const load = async (o: number, s: SortKey, q: string) => {
    setLoading(true);
    const r = await listUsersAction({ query: q || undefined, sort: s, limit, offset: o });
    if (r.ok) setRoster(r.data);
    else sayRef.current("bad", r.error);
    setLoading(false);
  };

  useEffect(() => {
    // Mount read: every setState happens after an await, so the effect body
    // itself never cascades.
    let alive = true;
    void (async () => {
      const r = await listUsersAction({ sort: "newest", limit, offset: 0 });
      if (!alive) return;
      if (r.ok) setRoster(r.data);
      else sayRef.current("bad", r.error);
      setLoading(false);
    })();
    return () => {
      alive = false;
    };
  }, []);

  const applySort = (s: SortKey) => {
    setSort(s);
    setOffset(0);
    void load(0, s, query);
  };
  const applySearch = () => {
    setOffset(0);
    void load(0, sort, query);
  };
  const goto = (o: number) => {
    setOffset(o);
    void load(o, sort, query);
  };

  const total = roster?.total ?? 0;
  const page = Math.floor(offset / limit) + 1;
  const pages = Math.max(1, Math.ceil(total / limit));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex min-w-52 flex-1 items-center gap-2 rounded-xl border border-line-strong bg-ink-1 px-3 focus-within:border-accent/50">
          <Search className="size-4 shrink-0 text-text-3" aria-hidden />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && applySearch()}
            placeholder="Search by name or username…"
            className="w-full bg-transparent py-2.5 text-sm text-text-1 outline-none placeholder:text-text-3"
          />
        </label>
        <button type="button" onClick={applySearch} disabled={loading} className="rounded-xl bg-accent px-4 py-2.5 text-sm font-bold text-[var(--accent-ink)] hover:brightness-110 disabled:opacity-50">
          Search
        </button>
        <div className="flex items-center gap-1 rounded-xl border border-line bg-ink-2/40 p-1" role="group" aria-label="Sort">
          {SORTS.map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() => applySort(s.id)}
              className={cn("rounded-lg px-2.5 py-1.5 text-[0.6875rem] font-semibold transition-colors", sort === s.id ? "bg-accent text-[var(--accent-ink)]" : "text-text-3 hover:text-text-1")}
            >
              {s.label}
            </button>
          ))}
        </div>
      </div>

      <p className="text-xs text-text-3" aria-live="polite">
        {loading ? "Loading…" : `${total.toLocaleString()} member${total === 1 ? "" : "s"} · page ${page} of ${pages}`}
      </p>

      {selected.size > 0 && canModerate && (
        <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-warn/30 bg-warn/[0.06] p-3" role="form" aria-label="Bulk suspension">
          <span className="text-xs font-semibold text-warn">{selected.size} selected</span>
          <label className="flex items-center gap-1.5 text-xs text-text-2">
            suspend
            <input type="number" min={1} max={365} value={bulkDays} onChange={(e) => setBulkDays(Number(e.target.value))} className="w-16 rounded-lg border border-line bg-ink-1 px-2 py-1.5 text-xs tabular" aria-label="Days" />
            days
          </label>
          <input
            value={bulkNote}
            onChange={(e) => setBulkNote(e.target.value)}
            placeholder="Reason (they see it on login)"
            className="min-w-48 flex-1 rounded-lg border border-line bg-ink-1 px-3 py-1.5 text-xs"
            aria-label="Bulk suspension reason"
          />
          <button
            type="button"
            disabled={bulkBusy || bulkNote.trim().length < 4}
            onClick={() => {
              if (!window.confirm(`Suspend ${selected.size} account${selected.size === 1 ? "" : "s"} for ${bulkDays} days?`)) return;
              setBulkBusy(true);
              void bulkSuspendAction({ userIds: [...selected], days: bulkDays, note: bulkNote.trim() }).then((r) => {
                setBulkBusy(false);
                if (!r.ok) return say("bad", r.error);
                say("ok", `${r.affected} account${r.affected === 1 ? "" : "s"} suspended.`);
                setSelected(new Set());
                setBulkNote("");
                void load(offset, sort, query);
              });
            }}
            className="rounded-xl border border-danger/40 bg-danger/10 px-3.5 py-1.5 text-xs font-bold text-danger hover:bg-danger/20 disabled:opacity-40"
          >
            {bulkBusy ? "Working…" : "Suspend selected"}
          </button>
          <button type="button" onClick={() => setSelected(new Set())} className="px-2 text-xs text-text-3 hover:text-text-1">
            Clear
          </button>
        </div>
      )}

      <ul className="space-y-2">
        {(roster?.rows ?? []).map((u) => (
          <li key={u.id} className={cn("rounded-2xl border p-4", u.bannedUntil ? "border-danger/40 bg-danger/[0.06]" : "border-line bg-ink-1/60")}>
            <div className="flex flex-wrap items-center gap-3">
              <input
                type="checkbox"
                checked={selected.has(u.id)}
                onChange={() =>
                  setSelected((prev) => {
                    const next = new Set(prev);
                    if (next.has(u.id)) next.delete(u.id);
                    else next.add(u.id);
                    return next;
                  })
                }
                className="size-4 shrink-0 accent-[var(--accent)]"
                aria-label={`Select ${u.displayName}`}
              />
              <Link href={`/u/${u.username}`} className="flex min-w-0 flex-1 items-center gap-2.5">
                <Avatar username={u.username} displayName={u.displayName} avatarUrl={u.avatarUrl} size="sm" />
                <span className="min-w-0">
                <p className="truncate text-sm font-semibold">
                  {u.displayName} <span className="text-xs font-normal text-text-3">@{u.username}</span>
                  {u.shadowBanned && <span className="ml-1.5 rounded bg-warn/10 px-1.5 py-0.5 text-[0.5625rem] font-bold uppercase text-warn">shadow</span>}
                </p>
                <p className="tabular mt-0.5 text-xs text-text-3">
                  tier {u.tier + 1} · {formatSpark(u.balance)} balance · {formatSpark(u.lifetimePoints)} lifetime · {u.streakCurrent}d streak · {u.verifiedTasks} verified
                  {u.bannedUntil && <span className="ml-1 font-semibold text-danger"> · suspended to {new Date(u.bannedUntil).toLocaleDateString()}</span>}
                </p>
                </span>
              </Link>
              <button
                type="button"
                onClick={() => setOpen(open === u.id ? null : u.id)}
                className="rounded-xl border border-line bg-ink-2 px-3 py-1.5 text-xs font-semibold text-text-2 hover:text-text-1"
              >
                {open === u.id ? "Close" : "Manage"}
              </button>
            </div>
            <AnimatePresence>
              {open === u.id && (
                <UserPanel
                  userId={u.id}
                  say={say}
                  refresh={refresh}
                  reload={() => void load(offset, sort, query)}
                  canModerate={canModerate}
                  canGrant={canGrant}
                  isOwner={isOwner}
                />
              )}
            </AnimatePresence>
          </li>
        ))}
      </ul>

      {pages > 1 && (
        <div className="flex items-center justify-center gap-3 pt-2">
          <button type="button" disabled={offset === 0 || loading} onClick={() => goto(Math.max(0, offset - limit))} className="rounded-xl border border-line px-4 py-2 text-xs font-semibold text-text-2 hover:text-text-1 disabled:opacity-40">
            ← Previous
          </button>
          <span className="tabular text-xs text-text-3">{page} / {pages}</span>
          <button type="button" disabled={offset + limit >= total || loading} onClick={() => goto(offset + limit)} className="rounded-xl border border-line px-4 py-2 text-xs font-semibold text-text-2 hover:text-text-1 disabled:opacity-40">
            Next →
          </button>
        </div>
      )}
    </div>
  );
}

function UserPanel({
  userId,
  say,
  refresh,
  reload,
  canModerate,
  canGrant,
  isOwner,
}: {
  userId: string;
  say: (t: "ok" | "bad", s: string) => void;
  refresh: () => void;
  reload: () => void;
  canModerate: boolean;
  canGrant: boolean;
  isOwner: boolean;
}) {
  const [ov, setOv] = useState<UserOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [amount, setAmount] = useState("100");
  const [note, setNote] = useState("");
  const [days, setDays] = useState("7");
  const [banReason, setBanReason] = useState("");
  const [streak, setStreak] = useState("");
  const [catalog, setCatalog] = useState<AdminItemRow[] | null>(null);
  const [itemId, setItemId] = useState("");
  const [itemQty, setItemQty] = useState("1");
  const [pending, start] = useTransition();

  useEffect(() => {
    let alive = true;
    void (async () => {
      const [o, c] = await Promise.all([userOverviewAction(userId), listCatalogAction()]);
      if (!alive) return;
      if (o.ok) {
        setOv(o.data);
        if (o.data.profile) setStreak(String(o.data.profile.streakCurrent));
      } else say("bad", o.error);
      if (c.ok) {
        const sellable = c.items.filter((i) => i.type !== "loot_box");
        setCatalog(sellable);
        setItemId(sellable[0]?.id ?? "");
      }
      setLoading(false);
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId]);

  const adjust = (sign: 1 | -1) =>
    start(async () => {
      const r = await adjustSparkAction({ userId, amount: sign * Math.abs(Number(amount) || 0), note: note || (sign > 0 ? "Support grant by staff" : "Correction by staff") });
      if (!r.ok) return say("bad", r.error);
      say("ok", `${sign > 0 ? "Granted" : "Revoked"} ${Math.abs(Number(amount) || 0)} — the ledger records it as an adjustment by staff.`);
      void loadAll();
    });

  const ban = (n: number) =>
    start(async () => {
      const r = await setBanAction({ userId, days: n, reason: banReason || undefined });
      if (!r.ok) return say("bad", r.error);
      say("ok", n === 0 ? "Account restored." : `Suspended for ${n} days.`);
      void loadAll();
    });

  const setStreakNow = () =>
    start(async () => {
      const r = await setStreakAction({ userId, streak: Number(streak) || 0 });
      if (!r.ok) return say("bad", r.error);
      say("ok", `Streak set to ${Number(streak) || 0}.`);
      void loadAll();
    });

  const clearDay = () =>
    start(async () => {
      const r = await clearTodayTasksAction({ userId });
      if (!r.ok) return say("bad", r.error);
      say("ok", `${r.expired} unfinished task${r.expired === 1 ? "" : "s"} expired.`);
      void loadAll();
    });

  const grant = () =>
    start(async () => {
      if (!itemId) return say("bad", "Pick an item first.");
      const r = await grantItemAction({ userId, itemId, quantity: Number(itemQty) || 1 });
      if (!r.ok) return say("bad", r.error);
      say("ok", "Item granted — they'll see a gift notification.");
      void loadAll();
    });

  const exclude = (n: number) =>
    start(async () => {
      const r = await setSelfExclusionAction({ userId, days: n });
      if (!r.ok) return say("bad", r.error);
      say("ok", n === 0 ? "Self-exclusion lifted." : `Arena locked for ${n} days.`);
      void loadAll();
    });

  function loadAll() {
    void (async () => {
      const o = await userOverviewAction(userId);
      if (o.ok) setOv(o.data);
      reload();
      refresh();
    })();
  }

  const t = ov?.tasks ?? {};
  const taskSummary = Object.entries(t)
    .map(([k, n]) => `${k} ${n}`)
    .join(" · ");

  return (
    <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} className="overflow-hidden">
      <div className="mt-3 space-y-4 border-t border-line pt-3">
        {loading || !ov ? (
          <div className="flex items-center gap-2 py-4 text-xs text-text-3">
            <Loader2 className="size-3.5 animate-spin" aria-hidden /> Loading profile…
          </div>
        ) : (
          <>
            {/* Snapshot */}
            <div className="grid gap-2 text-xs sm:grid-cols-3 lg:grid-cols-6">
              <Snap label="Balance" value={formatSpark(ov.wallet?.balance ?? 0)} />
              <Snap label="Locked" value={formatSpark(ov.wallet?.locked ?? 0)} />
              <Snap label="Lifetime" value={formatSpark(ov.profile?.lifetimePoints ?? 0)} />
              <Snap label="Streak (best)" value={`${ov.profile?.streakCurrent ?? 0} (${ov.profile?.streakBest ?? 0})`} />
              <Snap label="Arena 24h" value={`${formatSpark(ov.arena24h?.stake ?? 0)} / ${formatSpark(ov.arena24h?.payout ?? 0)}`} />
              <Snap label="Posts" value={String(ov.posts)} />
            </div>
            <p className="text-[0.625rem] text-text-3">
              Tasks — {taskSummary || "none yet"}
              {ov.profile?.selfExcludedUntil && new Date(ov.profile.selfExcludedUntil) > new Date() && ` · arena excluded to ${new Date(ov.profile.selfExcludedUntil).toLocaleDateString()}`}
            </p>

            {/* Spark */}
            <Section title="Spark" note="Owner only. The ledger records it as an adjustment from staff, with your reason attached.">
              <input value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="numeric" aria-label="Spark amount" className="tabular w-20 rounded-lg border border-line bg-ink-1 px-2.5 py-2 text-sm outline-none focus:border-accent/50" />
              <input
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Reason (shown on their ledger)"
                className="min-w-36 flex-1 rounded-lg border border-line bg-ink-1 px-2.5 py-2 text-sm outline-none placeholder:text-text-3 focus:border-accent/50"
              />
              <button type="button" disabled={pending || !canGrant} onClick={() => adjust(1)} title={canGrant ? undefined : "Owner only"} className="rounded-lg bg-accent/15 px-3 py-2 text-xs font-bold text-accent hover:bg-accent/25 disabled:opacity-40">
                <Sparkles className="mr-1 inline size-3" aria-hidden /> Grant
              </button>
              <button type="button" disabled={pending || !canGrant} onClick={() => adjust(-1)} title={canGrant ? undefined : "Owner only"} className="rounded-lg bg-danger/10 px-3 py-2 text-xs font-bold text-danger hover:bg-danger/20 disabled:opacity-40">
                Revoke
              </button>
            </Section>

            {/* Moderation */}
            <Section title="Moderation" note="Suspension blocks earning and the Arena immediately.">
              {ov.profile?.bannedUntil ? (
                <button type="button" disabled={pending || !canModerate} onClick={() => ban(0)} className="rounded-lg border border-line px-3 py-2 text-xs font-semibold text-text-2 hover:text-text-1 disabled:opacity-40">
                  <Ban className="mr-1 inline size-3" aria-hidden /> Restore account
                </button>
              ) : (
                <>
                  <input value={days} onChange={(e) => setDays(e.target.value)} inputMode="numeric" aria-label="Suspension days" className="tabular w-16 rounded-lg border border-line bg-ink-1 px-2.5 py-2 text-sm outline-none focus:border-accent/50" />
                  <input value={banReason} onChange={(e) => setBanReason(e.target.value)} placeholder="Reason" className="min-w-36 flex-1 rounded-lg border border-line bg-ink-1 px-2.5 py-2 text-sm outline-none placeholder:text-text-3 focus:border-accent/50" />
                  <button type="button" disabled={pending || !canModerate} onClick={() => ban(Math.max(1, Number(days) || 7))} className="rounded-lg border border-danger/40 px-3 py-2 text-xs font-semibold text-danger hover:bg-danger/10 disabled:opacity-40">
                    Suspend {days || 7}d
                  </button>
                </>
              )}
              <span className="mx-1 text-text-3">·</span>
              <button type="button" disabled={pending || !canModerate} onClick={() => exclude((ov.profile?.selfExcludedUntil && new Date(ov.profile.selfExcludedUntil) > new Date() ? 0 : 30))} className="rounded-lg border border-line px-3 py-2 text-xs font-semibold text-text-2 hover:text-text-1 disabled:opacity-40" title={canModerate ? undefined : "Moderator+"}>
                {ov.profile?.selfExcludedUntil && new Date(ov.profile.selfExcludedUntil) > new Date() ? "Lift arena exclusion" : "Exclude from Arena 30d"}
              </button>
            </Section>

            {/* Streak + tasks */}
            <Section title="Streak & line" note="Setting a streak also marks today active. Clearing expires their open day.">
              <input value={streak} onChange={(e) => setStreak(e.target.value)} inputMode="numeric" aria-label="Streak value" className="tabular w-16 rounded-lg border border-line bg-ink-1 px-2.5 py-2 text-sm outline-none focus:border-accent/50" />
              <button type="button" disabled={pending || !canModerate} onClick={setStreakNow} className="rounded-lg border border-line px-3 py-2 text-xs font-semibold text-text-2 hover:text-text-1 disabled:opacity-40">
                <Timer className="mr-1 inline size-3" aria-hidden /> Set streak
              </button>
              <button type="button" disabled={pending || !canModerate} onClick={clearDay} className="rounded-lg border border-line px-3 py-2 text-xs font-semibold text-text-2 hover:text-text-1 disabled:opacity-40">
                Clear today&apos;s tasks
              </button>
            </Section>

            {/* Grant item */}
            <Section title="Grant a cosmetic" note="Lands in their locker with a gift notification. No Spark moves.">
              <select value={itemId} onChange={(e) => setItemId(e.target.value)} className="max-w-52 flex-1 rounded-lg border border-line bg-ink-1 px-2.5 py-2 text-xs outline-none focus:border-accent/50" aria-label="Item">
                {(catalog ?? []).map((i) => (
                  <option key={i.id} value={i.id}>
                    {i.name} · {i.rarity}
                  </option>
                ))}
              </select>
              <input value={itemQty} onChange={(e) => setItemQty(e.target.value)} inputMode="numeric" aria-label="Quantity" className="tabular w-12 rounded-lg border border-line bg-ink-1 px-2 py-2 text-sm outline-none focus:border-accent/50" />
              <button type="button" disabled={pending || !canModerate} onClick={grant} className="rounded-lg bg-accent/15 px-3 py-2 text-xs font-bold text-accent hover:bg-accent/25 disabled:opacity-40">
                <Gift className="mr-1 inline size-3" aria-hidden /> Grant
              </button>
            </Section>

            {/* Recent ledger */}
            {ov.ledger.length > 0 && (
              <details className="rounded-xl border border-line bg-ink-2/30 px-3 py-2">
                <summary className="cursor-pointer text-xs font-semibold text-text-2">Recent ledger ({ov.ledger.length})</summary>
                <ul className="mt-2 space-y-1">
                  {ov.ledger.map((l) => (
                    <li key={l.id} className="flex items-center justify-between gap-2 text-[0.6875rem] text-text-3">
                      <span className="min-w-0 flex-1 truncate">
                        {new Date(l.createdAt).toLocaleString()} · {l.reason}
                        {typeof l.metadata?.note === "string" && l.metadata.note ? ` — “${l.metadata.note}”` : ""}
                      </span>
                      <span className={cn("tabular font-semibold", l.amount >= 0 ? "text-accent" : "text-danger")}>
                        {l.amount >= 0 ? "+" : ""}
                        {formatSpark(l.amount)}
                      </span>
                    </li>
                  ))}
                </ul>
              </details>
            )}

            {ov.inventory.length > 0 && (
              <details className="rounded-xl border border-line bg-ink-2/30 px-3 py-2">
                <summary className="cursor-pointer text-xs font-semibold text-text-2">Locker ({ov.inventory.length})</summary>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {ov.inventory.map((i) => (
                    <span key={i.id} className="rounded-lg border border-line bg-ink-1 px-2 py-1 text-[0.625rem] text-text-2">
                      {i.name} ×{i.quantity} <span className="text-text-3">({i.acquiredVia})</span>
                    </span>
                  ))}
                </div>
              </details>
            )}

            <p className="text-[0.625rem] text-text-3">
              Every action here is written to the append-only audit log. {isOwner ? "You hold the owner role — economy and catalog rooms are open to you." : "Owner-only rooms stay locked for your role."}
            </p>
          </>
        )}
      </div>
    </motion.div>
  );
}

function Snap({ label, value }: { label: string; value: string }) {
  return (
    <span className="rounded-xl border border-line bg-ink-2/40 px-2.5 py-1.5">
      <span className="block text-[0.5625rem] uppercase tracking-[0.12em] text-text-3">{label}</span>
      <span className="tabular text-sm font-semibold text-text-1">{value}</span>
    </span>
  );
}

function Section({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return (
    <div>
      <p className="text-[0.5625rem] font-semibold uppercase tracking-[0.16em] text-text-3">{title}</p>
      <div className="mt-1.5 flex flex-wrap items-center gap-2">{children}</div>
      {note && <p className="mt-1 text-[0.625rem] text-text-3">{note}</p>}
    </div>
  );
}

/* ── Reviews ────────────────────────────────────────────────────────────── */

function Reviews({ data, onSay, onRefresh }: { data: AdminData; onSay: (t: "ok" | "bad", s: string) => void; onRefresh: () => void }) {
  const [note, setNote] = useState("");
  const [pending, start] = useTransition();
  const [zoom, setZoom] = useState<string | null>(null);

  const review = (taskId: string, approve: boolean) =>
    start(async () => {
      // Moderators must say why: the reason reaches the grower (§1.2).
      const r = await reviewSubmissionAction({ taskId, approve, note: note || REVIEW_PRESETS.approve[0] });
      if (!r.ok) return onSay("bad", r.error);
      onSay("ok", approve ? "Approved — Spark credited, reason sent." : "Rejected — the grower was notified with your note.");
      setNote("");
      onRefresh();
    });

  if (!data.submissions?.length) return <Empty icon={ClipboardList} title="Nothing awaiting review" body="Auto-verified proofs never appear here. Only flags and manual-review submissions do." />;

  return (
    <div className="space-y-3">
      <div>
        <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Review note — delivered to the grower with the decision" className="w-full rounded-xl border border-line-strong bg-ink-1 px-4 py-3 text-sm outline-none placeholder:text-text-3 focus:border-accent/50" />
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          <span className="text-[0.625rem] font-semibold uppercase tracking-[0.14em] text-text-3">Quick reasons:</span>
          {(note
            ? (REVIEW_PRESETS.reject)
            : ([...REVIEW_PRESETS.approve, ...REVIEW_PRESETS.reject])
          ).map((r) => (
            <button key={r} type="button" onClick={() => setNote(r)} className="rounded-full border border-line px-2.5 py-1 text-[0.6875rem] text-text-2 transition-colors hover:border-accent/40 hover:text-text-1">
              {r.length > 52 ? `${r.slice(0, 52)}…` : r}
            </button>
          ))}
        </div>
      </div>
      <AnimatePresence initial={false}>
        {data.submissions.map((s) => (
          <motion.div key={s.id} layout exit={{ opacity: 0, x: -16 }} className="rounded-2xl border border-line bg-ink-1/60 p-4">
            <div className="flex flex-wrap items-center gap-4">
              {/* The proof photo IS the card (§3.1): visible inline, zoomable, zero round trips. */}
              {s.proofUrl && (
                <button
                  type="button"
                  onClick={() => setZoom(apiProofUrl(s.proofUrl!))}
                  className="relative size-24 shrink-0 overflow-hidden rounded-xl border border-line"
                  aria-label="View the proof photo full size"
                >
                  <NextImage src={apiProofUrl(s.proofUrl)} alt={`Proof for ${s.taskTitle}`} fill unoptimized className="object-cover transition-transform duration-300 hover:scale-105" />
                </button>
              )}
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <Link href={`/u/${s.username}`} className="flex items-center gap-2 rounded-full py-0.5 pr-2 transition-colors hover:bg-white/[0.05]">
                    <Avatar username={s.username} displayName={s.displayName} avatarUrl={s.avatarUrl} size="xs" />
                    <span className="text-xs font-semibold text-text-1">{s.displayName}</span>
                  </Link>
                  <span className="text-xs text-text-3">submitted {new Date(s.submittedAt).toLocaleString()}</span>
                </div>
                <p className="mt-1 truncate text-sm font-semibold">{s.taskTitle}</p>
                {s.aiVerdict && <p className="mt-0.5 inline-block rounded bg-warn/10 px-1.5 py-0.5 text-[0.625rem] font-semibold text-warn">AI verdict on file</p>}
                {note && <p className="mt-1 text-[0.6875rem] text-text-3">Decision note: “{note}”</p>}
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <button type="button" disabled={pending} onClick={() => review(s.id, true)} className="inline-flex items-center gap-1 rounded-xl bg-accent px-3.5 py-2 text-xs font-bold text-[var(--accent-ink)] hover:brightness-110 disabled:opacity-40">
                  <Check className="size-3.5" aria-hidden /> Approve
                </button>
                <button type="button" disabled={pending} onClick={() => review(s.id, false)} className="inline-flex items-center gap-1 rounded-xl border border-danger/40 bg-danger/10 px-3.5 py-2 text-xs font-bold text-danger hover:bg-danger/20 disabled:opacity-40">
                  <X className="size-3.5" aria-hidden /> Reject
                </button>
              </div>
            </div>
          </motion.div>
        ))}
      </AnimatePresence>
      <AnimatePresence>
        {zoom && (
          <motion.div className="fixed inset-0 z-[80] grid place-items-center bg-ink-0/95 p-6 backdrop-blur-sm" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={() => setZoom(null)} role="dialog" aria-modal="true" aria-label="Proof viewer">
            <button onClick={() => setZoom(null)} className="absolute right-4 top-4 grid size-10 place-items-center rounded-full bg-white/5 hover:bg-white/10" aria-label="Close"><X className="size-5" /></button>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={zoom} alt="Proof photo" className="max-h-[86dvh] max-w-[92vw] rounded-2xl object-contain" />
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

/** Proof paths are bucket paths; the console signs them on demand. */
function apiProofUrl(path: string): string {
  if (path.startsWith("http") || path.startsWith("/")) return path;
  const [bucket, ...rest] = path.split("/");
  return `/api/admin/proof?bucket=${encodeURIComponent(bucket)}&path=${encodeURIComponent(rest.join("/"))}`;
}

/* ── Reports ────────────────────────────────────────────────────────────── */

function Reports({ data, onSay, onRefresh }: { data: AdminData; onSay: (t: "ok" | "bad", s: string) => void; onRefresh: () => void }) {
  const [pending, start] = useTransition();

  const resolve = (reportId: string, action: "actioned" | "dismissed") =>
    start(async () => {
      const r = await resolveReportAction({ reportId, action });
      if (!r.ok) return onSay("bad", r.error);
      onSay("ok", action === "actioned" ? "Report actioned." : "Report dismissed.");
      onRefresh();
    });

  if (!data.reports?.length) return <Empty icon={Flag} title="No open reports" body="Reports land here with their reason, reporter and target." />;

  return (
    <ul className="space-y-2.5">
      {data.reports.map((r) => (
        <li key={r.id} className="flex flex-wrap items-center gap-3 rounded-2xl border border-line bg-ink-1/60 p-4">
          <span className="rounded-lg bg-warn/10 px-2 py-1 text-[0.625rem] font-bold uppercase tracking-wider text-warn">{r.targetType}</span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm">{r.reason}</p>
            <p className="text-[0.625rem] text-text-3">
              {r.reporter ? `@${r.reporter} · ` : ""}
              {new Date(r.createdAt).toLocaleString()} · target {r.targetId.slice(0, 8)}…
            </p>
          </div>
          <button type="button" disabled={pending} onClick={() => resolve(r.id, "actioned")} className="rounded-xl border border-line bg-ink-2 px-3 py-1.5 text-xs font-semibold text-text-2 hover:text-text-1 disabled:opacity-40">
            Actioned
          </button>
          <button type="button" disabled={pending} onClick={() => resolve(r.id, "dismissed")} className="rounded-xl border border-line bg-ink-2 px-3 py-1.5 text-xs font-semibold text-text-2 hover:text-text-1 disabled:opacity-40">
            Dismiss
          </button>
        </li>
      ))}
    </ul>
  );
}

/* ── Economy ────────────────────────────────────────────────────────────── */

function Economy({ data, onSay, onRefresh }: { data: AdminData; onSay: (t: "ok" | "bad", s: string) => void; onRefresh: () => void }) {
  const [filter, setFilter] = useState("");
  const rows = (data.config ?? []).filter((c) => c.key.includes(filter.toLowerCase()));

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2 rounded-xl border border-line-strong bg-ink-1 px-3">
        <SlidersHorizontal className="size-4 text-text-3" aria-hidden />
        <input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Filter constants…" className="w-full bg-transparent py-3 text-sm outline-none placeholder:text-text-3" />
        <span className="text-[0.625rem] text-text-3">{rows.length} rows</span>
      </div>
      {data.config?.length === 0 && <Empty icon={Coins} title="No constants" body="Seed app_config to tune the economy from here." />}
      <ul className="space-y-2">
        {rows.map((c) => (
          <ConfigRow key={c.key} row={c} onSay={onSay} onRefresh={onRefresh} />
        ))}
      </ul>
    </div>
  );
}

function ConfigRow({ row, onSay, onRefresh }: { row: AdminConfigRow; onSay: (t: "ok" | "bad", s: string) => void; onRefresh: () => void }) {
  const [text, setText] = useState(() => JSON.stringify(row.value, null, 2));
  const [pending, start] = useTransition();
  const dirty = text !== JSON.stringify(row.value, null, 2);

  const save = () =>
    start(async () => {
      const r = await updateConfigAction({ key: row.key, value: text });
      if (!r.ok) return onSay("bad", r.error);
      onSay("ok", `${row.key} saved and versioned.`);
      onRefresh();
    });

  return (
    <li className="rounded-2xl border border-line bg-ink-1/60 p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <code className="text-xs font-semibold text-accent">{row.key}</code>
        <span className="text-[0.625rem] text-text-3">{row.updatedAt ? `updated ${new Date(row.updatedAt).toLocaleDateString()}` : "default"}</span>
      </div>
      {row.description && <p className="mt-1 text-xs text-text-3">{row.description}</p>}
      <div className="mt-2 flex items-start gap-2">
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          spellCheck={false}
          rows={JSON.stringify(row.value).length > 60 ? 5 : 1}
          className="tabular min-w-0 flex-1 resize-y rounded-xl border border-line bg-ink-1 px-3 py-2 text-xs leading-relaxed outline-none focus:border-accent/50"
        />
        <button type="button" disabled={pending || !dirty} onClick={save} className="rounded-xl bg-accent px-3 py-2 text-xs font-bold text-[var(--accent-ink)] hover:brightness-110 disabled:opacity-30">
          Save
        </button>
      </div>
    </li>
  );
}

/* ── Tables ─────────────────────────────────────────────────────────────── */

function Tables({ data, onSay, onRefresh }: { data: AdminData; onSay: (t: "ok" | "bad", s: string) => void; onRefresh: () => void }) {
  if (!data.games?.length) return <Empty icon={Gamepad2} title="No tables" body="casino_games is empty — seed it to manage limits here." />;
  return (
    <ul className="grid gap-2.5 md:grid-cols-2">
      {data.games.map((g) => (
        <GameRow key={g.slug} row={g} onSay={onSay} onRefresh={onRefresh} />
      ))}
    </ul>
  );
}

function GameRow({ row, onSay, onRefresh }: { row: AdminGameRow; onSay: (t: "ok" | "bad", s: string) => void; onRefresh: () => void }) {
  const [enabled, setEnabled] = useState(row.enabled);
  const [minBet, setMinBet] = useState(String(row.minBet));
  const [maxBet, setMaxBet] = useState(String(row.maxBet));
  const [pending, start] = useTransition();

  const save = () =>
    start(async () => {
      const r = await updateGameAction({ slug: row.slug, enabled, minBet: Number(minBet) || 0, maxBet: Number(maxBet) || 0 });
      if (!r.ok) return onSay("bad", r.error);
      onSay("ok", `${row.name} saved.`);
      onRefresh();
    });

  return (
    <li className="rounded-2xl border border-line bg-ink-1/60 p-4">
      <div className="flex items-center justify-between">
        <p className="text-sm font-semibold">{row.name}</p>
        <button
          type="button"
          onClick={() => setEnabled((v) => !v)}
          role="switch"
          aria-checked={enabled}
          aria-label={`${row.name} ${enabled ? "open" : "closed"}`}
          className={cn("relative h-6 w-11 rounded-full transition-colors", enabled ? "bg-accent/80" : "bg-ink-2 border border-line")}
        >
          <span className={cn("absolute left-0.5 top-0.5 size-5 rounded-full bg-white transition-transform", enabled ? "translate-x-[18px]" : "translate-x-0")} />
        </button>
      </div>
      <div className="mt-3 flex items-center gap-2">
        <label className="flex-1">
          <span className="text-[0.5625rem] uppercase tracking-[0.14em] text-text-3">Min</span>
          <input value={minBet} onChange={(e) => setMinBet(e.target.value)} inputMode="numeric" className="tabular mt-1 w-full rounded-lg border border-line bg-ink-1 px-2.5 py-1.5 text-sm outline-none focus:border-accent/50" />
        </label>
        <label className="flex-1">
          <span className="text-[0.5625rem] uppercase tracking-[0.14em] text-text-3">Max</span>
          <input value={maxBet} onChange={(e) => setMaxBet(e.target.value)} inputMode="numeric" className="tabular mt-1 w-full rounded-lg border border-line bg-ink-1 px-2.5 py-1.5 text-sm outline-none focus:border-accent/50" />
        </label>
        <button type="button" disabled={pending} onClick={save} className="mt-4 rounded-lg bg-accent px-3 py-1.5 text-xs font-bold text-[var(--accent-ink)] hover:brightness-110 disabled:opacity-40">
          Save
        </button>
      </div>
      <p className="mt-1.5 text-[0.625rem] text-text-3">{enabled ? "Open for play." : "Closed — the client greys it out."}</p>
    </li>
  );
}

/* ── Rewards ────────────────────────────────────────────────────────────── */

function Rewards({ onSay, onRefresh }: { onSay: (t: "ok" | "bad", s: string) => void; onRefresh: () => void }) {
  const [items, setItems] = useState<AdminItemRow[] | null>(null);
  const [boxes, setBoxes] = useState<(AdminItemRow & { entries: { item_id: string; weight: number; rarity: string }[] })[]>([]);
  const [loading, setLoading] = useState(true);
  const sayRef = useRef(onSay);
  useEffect(() => {
    sayRef.current = onSay;
  });

  const load = async () => {
    setLoading(true);
    const r = await listCatalogAction();
    if (r.ok) {
      setItems(r.items);
      setBoxes(r.boxes);
    } else sayRef.current("bad", r.error);
    setLoading(false);
  };

  useEffect(() => {
    let alive = true;
    void (async () => {
      const r = await listCatalogAction();
      if (!alive) return;
      if (r.ok) {
        setItems(r.items);
        setBoxes(r.boxes);
      } else sayRef.current("bad", r.error);
      setLoading(false);
    })();
    return () => {
      alive = false;
    };
  }, []);

  if (loading && !items) {
    return (
      <div className="space-y-3">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="h-20 animate-pulse rounded-2xl border border-line bg-ink-1/60" />
        ))}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <Panel title="Catalog" hint={`${items?.length ?? 0} items · owner controls`}>
        <ul className="mt-3 space-y-2">
          {(items ?? []).map((i) => (
            <ItemRow key={i.id} row={i} onSay={onSay} reload={load} onRefresh={onRefresh} />
          ))}
        </ul>
      </Panel>

      <Panel title="Case odds" hint={`${boxes.length} cases`}>
        <ul className="mt-3 space-y-2">
          {boxes.map((b) => (
            <BoxRow key={b.id} row={b} onSay={onSay} reload={load} onRefresh={onRefresh} items={items ?? []} />
          ))}
        </ul>
      </Panel>
    </div>
  );
}

function ItemRow({ row, onSay, onRefresh, reload }: { row: AdminItemRow; onSay: (t: "ok" | "bad", s: string) => void; onRefresh: () => void; reload: () => Promise<void> | void }) {
  const [open, setOpen] = useState(false);
  const [price, setPrice] = useState(String(row.price ?? ""));
  const [purchasable, setPurchasable] = useState(row.purchasable);
  const [requireTier, setRequireTier] = useState(String(row.requiresTier));
  const [supply, setSupply] = useState(row.supply === null ? "" : String(row.supply));
  const [pending, start] = useTransition();
  void onRefresh;

  const save = () =>
    start(async () => {
      const patch: Record<string, unknown> = {};
      if (Number(price) !== row.price) patch.price = Number(price) || 0;
      if (purchasable !== row.purchasable) patch.purchasable = purchasable;
      if (Number(requireTier) !== row.requiresTier) patch.requiresTier = Number(requireTier) || 0;
      if (row.supply !== null && Number(supply) !== row.supply) patch.supply = Number(supply) || 0;
      if (Object.keys(patch).length === 0) return onSay("ok", "Nothing changed.");
      const r = await updateRewardItemAction({ itemId: row.id, ...patch });
      if (!r.ok) return onSay("bad", r.error);
      onSay("ok", `${row.name} saved.`);
      await reload();
      onRefresh();
    });

  return (
    <li className="rounded-2xl border border-line bg-ink-1/60 p-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold">
            {row.name} <span className="text-[0.625rem] uppercase tracking-wide text-text-3">{row.type} · {row.rarity}</span>
          </p>
          <p className="tabular text-[0.6875rem] text-text-3">
            {row.price === null ? "Not for sale" : `${formatSpark(row.price)} Spark`} · tier {row.requiresTier + 1} gate{row.supply !== null ? ` · ${row.sold}/${row.supply} sold` : ""}
          </p>
        </div>
        <button type="button" onClick={() => setOpen(!open)} className="rounded-xl border border-line bg-ink-2 px-3 py-1.5 text-xs font-semibold text-text-2 hover:text-text-1">
          {open ? "Close" : "Edit"}
        </button>
      </div>
      <AnimatePresence>
        {open && (
          <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} className="overflow-hidden">
            <div className="mt-3 flex flex-wrap items-end gap-3 border-t border-line pt-3">
              <label>
                <span className="block text-[0.5625rem] uppercase tracking-[0.14em] text-text-3">Price (Spark)</span>
                <input value={price} onChange={(e) => setPrice(e.target.value)} inputMode="numeric" className="tabular mt-1 w-28 rounded-lg border border-line bg-ink-1 px-2.5 py-1.5 text-sm outline-none focus:border-accent/50" />
              </label>
              <label>
                <span className="block text-[0.5625rem] uppercase tracking-[0.14em] text-text-3">Tier gate (0–5)</span>
                <input value={requireTier} onChange={(e) => setRequireTier(e.target.value)} inputMode="numeric" className="tabular mt-1 w-16 rounded-lg border border-line bg-ink-1 px-2.5 py-1.5 text-sm outline-none focus:border-accent/50" />
              </label>
              {row.supply !== null && (
                <label>
                  <span className="block text-[0.5625rem] uppercase tracking-[0.14em] text-text-3">Supply</span>
                  <input value={supply} onChange={(e) => setSupply(e.target.value)} inputMode="numeric" className="tabular mt-1 w-20 rounded-lg border border-line bg-ink-1 px-2.5 py-1.5 text-sm outline-none focus:border-accent/50" />
                </label>
              )}
              <label className="flex items-center gap-1.5 pb-1.5 text-xs text-text-2">
                <input type="checkbox" checked={purchasable} onChange={(e) => setPurchasable(e.target.checked)} className="size-4 accent-[var(--accent)]" />
                Buyable
              </label>
              <button type="button" disabled={pending} onClick={save} className="ml-auto rounded-lg bg-accent px-3.5 py-2 text-xs font-bold text-[var(--accent-ink)] hover:brightness-110 disabled:opacity-40">
                {pending ? "Saving…" : "Save"}
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </li>
  );
}

function BoxRow({
  row,
  onSay,
  onRefresh,
  reload,
  items,
}: {
  row: AdminItemRow & { entries: { item_id: string; weight: number; rarity: string }[] };
  onSay: (t: "ok" | "bad", s: string) => void;
  onRefresh: () => void;
  reload: () => Promise<void> | void;
  items: AdminItemRow[];
}) {
  const [rows, setRows] = useState(row.entries.map((e) => ({ ...e })));
  const [pending, start] = useTransition();
  const addRow = () => {
    if (items.length === 0) return;
    setRows((xs) => [...xs, { item_id: items[0].id, weight: 10, rarity: "common" }]);
  };
  const total = rows.reduce((a, r) => a + r.weight, 0);

  const save = () =>
    start(async () => {
      const r = await updateLootTableAction({ boxId: row.id, entries: rows });
      if (!r.ok) return onSay("bad", r.error);
      onSay("ok", `${row.name} odds saved — ${r.entries} entries.`);
      await reload();
      onRefresh();
    });

  return (
    <li className="rounded-2xl border border-line bg-ink-1/60 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-semibold">
          {row.name} <span className="text-[0.625rem] uppercase tracking-wide text-text-3">{row.price === null ? "—" : formatSpark(row.price)} Spark</span>
        </p>
        <button
          type="button"
          disabled={pending}
          onClick={save}
          className="rounded-lg bg-accent px-3 py-1.5 text-xs font-bold text-[var(--accent-ink)] hover:brightness-110 disabled:opacity-40"
        >
          {pending ? "Saving…" : "Save odds"}
        </button>
      </div>
      <div className="mt-3 space-y-1.5">
        {rows.map((r, idx) => (
          <div key={idx} className="flex items-center gap-2">
            <select
              value={r.item_id}
              onChange={(e) => setRows((xs) => xs.map((x, i) => (i === idx ? { ...x, item_id: e.target.value } : x)))}
              className="min-w-0 flex-1 rounded-lg border border-line bg-ink-1 px-2 py-1.5 text-[0.6875rem] outline-none focus:border-accent/50"
              aria-label={`Entry ${idx + 1} item`}
            >
              {items.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.name} · {i.rarity}
                </option>
              ))}
            </select>
            <select
              value={r.rarity}
              onChange={(e) => setRows((xs) => xs.map((x, i) => (i === idx ? { ...x, rarity: e.target.value } : x)))}
              className="w-24 rounded-lg border border-line bg-ink-1 px-2 py-1.5 text-[0.6875rem] outline-none focus:border-accent/50"
              aria-label={`Entry ${idx + 1} rarity`}
            >
              {["common", "uncommon", "rare", "epic", "legendary", "mythic"].map((rr) => (
                <option key={rr} value={rr}>
                  {rr}
                </option>
              ))}
            </select>
            <input
              value={String(r.weight)}
              onChange={(e) => setRows((xs) => xs.map((x, i) => (i === idx ? { ...x, weight: Number(e.target.value) || 0 } : x)))}
              inputMode="numeric"
              aria-label={`Entry ${idx + 1} weight`}
              className="tabular w-14 rounded-lg border border-line bg-ink-1 px-2 py-1.5 text-[0.6875rem] outline-none focus:border-accent/50"
            />
            <span className="tabular w-9 text-right text-[0.625rem] text-text-3">{total > 0 ? `${Math.round((r.weight / total) * 100)}%` : "—"}</span>
            <button type="button" onClick={() => setRows((xs) => xs.filter((_, i) => i !== idx))} className="text-text-3 hover:text-danger" aria-label={`Remove entry ${idx + 1}`}>
              <X className="size-3.5" />
            </button>
          </div>
        ))}
      </div>
      <button type="button" onClick={addRow} className="mt-2 rounded-lg border border-line px-2.5 py-1 text-[0.625rem] font-semibold text-text-3 hover:text-text-1">
        + Add entry
      </button>
    </li>
  );
}

/* ── Task pool ──────────────────────────────────────────────────────────── */

function TaskPool({ onSay, canModerate }: { onSay: (t: "ok" | "bad", s: string) => void; canModerate: boolean }) {
  const [data, setData] = useState<TaskPoolData | null>(null);
  const [users, setUsers] = useState<AdminUserFull[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, start] = useTransition();
  const [count, setCount] = useState(8);
  const say = useRef(onSay);

  useEffect(() => {
    say.current = onSay;
  });

  const load = async () => {
    const [r, roster] = await Promise.all([getTaskPoolAction(), listUsersAction({ limit: 30, sort: "newest" })]);
    if (r.ok) setData(r.data);
    else say.current("bad", r.error);
    if (roster.ok) setUsers(roster.data.rows);
    setLoading(false);
  };

  useEffect(() => {
    let alive = true;
    void (async () => {
      await load();
      if (!alive) return;
    })();
    return () => {
      alive = false;
    };
  }, []);

  const generate = () =>
    start(async () => {
      const r = await generatePoolAction({ count });
      if (!r.ok) return onSay("bad", r.error);
      const skipped = r.skipped > 0 ? ` · ${r.skipped} near-duplicates skipped` : "";
      const by = r.provider ? ` · ${r.provider}` : "";
      onSay("ok", r.added > 0 ? `${r.added} tasks joined the line${skipped}${by}` : (r.message ?? "Nothing new — the pool already covers those ideas."));
      await load();
    });

  const remove = (pairs: { templateId: string; keepId: string }[]) =>
    start(async () => {
      const r = await removeDuplicatesAction({ pairs });
      if (!r.ok) return onSay("bad", r.error);
      onSay("ok", `${r.removed} deleted, ${r.flagged} taken out of the line (their history kept).`);
      await load();
    });

  if (loading) {
    return (
      <div className="space-y-3">
        {[0, 1, 2].map((i) => (
          <div key={i} className="h-24 animate-pulse rounded-2xl border border-line bg-ink-1/60" />
        ))}
      </div>
    );
  }

  const stats = data?.stats;
  const dupeCount = (data?.duplicates ?? []).reduce((n, g) => n + g.duplicates.length, 0);

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Kpi label="In the line" value={(stats?.active ?? 0).toLocaleString()} note="active tasks" icon={Layers} />
        <Kpi label="AI-written" value={(stats?.ai ?? 0).toLocaleString()} note="generated, deduped" icon={Sparkles} tone="up" />
        <Kpi label="Duplicates" value={dupeCount.toLocaleString()} note={dupeCount > 0 ? "to clear" : "pool is clean"} icon={AlertTriangle} />
        <Kpi label="Waiting review" value={(stats?.waiting ?? 0).toLocaleString()} note="photos a human must see" icon={ClipboardList} />
      </div>

      <Panel title="Grow the pool" hint="AI · deduped">
        <p className="mt-1 text-xs text-text-3">
          New tasks join the end of the line, so someone who joins tomorrow meets them in the same order as everyone else. Repeats are caught before they are ever written. Assignments top the pool up
          automatically as people verify.
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 rounded-xl border border-line bg-ink-2/40 p-1">
            {[4, 8, 12].map((n) => (
              <button
                key={n}
                type="button"
                onClick={() => setCount(n)}
                className={cn("tabular rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors", count === n ? "bg-accent text-[var(--accent-ink)]" : "text-text-3 hover:text-text-1")}
              >
                {n}
              </button>
            ))}
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={generate}
            className="inline-flex items-center gap-1.5 rounded-xl bg-accent px-3.5 py-2 text-xs font-bold text-[var(--accent-ink)] hover:brightness-110 disabled:opacity-40"
          >
            {busy ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <Sparkles className="size-3.5" aria-hidden />}
            Generate {count}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => start(load)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-line px-3.5 py-2 text-xs font-semibold text-text-2 transition-colors hover:text-text-1 disabled:opacity-40"
          >
            <RefreshCw className="size-3.5" aria-hidden /> Check duplicates
          </button>
        </div>
      </Panel>

      <Panel title="Duplicates" hint={dupeCount > 0 ? `${dupeCount} found` : "clean"}>
        {dupeCount === 0 ? (
          <p className="mt-1 text-xs text-text-2">No two active tasks are close enough to be the same task.</p>
        ) : (
          <div className="mt-3 space-y-2">
            {(data?.duplicates ?? []).map((g) => (
              <div key={g.keep.id} className="rounded-xl border border-line bg-ink-2/40 p-3">
                <p className="text-[0.5625rem] uppercase tracking-[0.14em] text-text-3">Keep</p>
                <p className="truncate text-sm font-semibold">{g.keep.title}</p>
                <ul className="mt-2 space-y-1.5">
                  {g.duplicates.map((d) => (
                    <li key={d.id} className="flex items-center gap-2">
                      <span className="min-w-0 flex-1 truncate text-xs text-text-2">{d.title}</span>
                      <span className="tabular rounded bg-warn/10 px-1.5 py-0.5 text-[0.625rem] font-semibold text-warn">{Math.round(d.score * 100)}%</span>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => remove([{ templateId: d.id, keepId: g.keep.id }])}
                        className="rounded-lg border border-danger/40 bg-danger/10 px-2 py-1 text-[0.625rem] font-bold text-danger hover:bg-danger/20 disabled:opacity-40"
                      >
                        Remove
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
            <button
              type="button"
              disabled={busy}
              onClick={() => remove((data?.duplicates ?? []).flatMap((g) => g.duplicates.map((d) => ({ templateId: d.id, keepId: g.keep.id }))))}
              className="w-full rounded-xl border border-danger/40 bg-danger/10 px-3 py-2 text-xs font-bold text-danger hover:bg-danger/20 disabled:opacity-40"
            >
              Remove all {dupeCount}
            </button>
          </div>
        )}
      </Panel>

      <TemplateEditor templates={data?.recent ?? []} canModerate={canModerate} users={users ?? []} onSay={onSay} reload={load} />

      <Panel title="Newest in the line" hint={`${stats?.active ?? 0} active`}>
        <div className="mt-3 space-y-1.5">
          {(data?.recent ?? []).map((t) => (
            <div key={t.id} className="flex items-center gap-2 rounded-xl border border-line bg-ink-2/40 px-3 py-2">
              <span className="tabular w-10 shrink-0 text-[0.625rem] text-text-3">#{t.pool_seq}</span>
              <span className="min-w-0 flex-1 truncate text-xs text-text-2">{t.title}</span>
              <span className="shrink-0 rounded bg-ink-1 px-1.5 py-0.5 text-[0.625rem] font-semibold uppercase tracking-wide text-text-3">{t.category}</span>
              <span className="tabular shrink-0 text-[0.625rem] text-text-3">{t.base_points} Spark</span>
              {t.origin === "ai" && <span className="shrink-0 rounded bg-accent/10 px-1.5 py-0.5 text-[0.625rem] font-bold text-accent">AI</span>}
              {t.status !== "active" && <span className="shrink-0 rounded bg-warn/10 px-1.5 py-0.5 text-[0.625rem] font-bold text-warn">{t.status}</span>}
            </div>
          ))}
        </div>
      </Panel>
    </div>
  );
}

function TemplateEditor({
  templates,
  canModerate,
  users,
  onSay,
  reload,
}: {
  templates: PoolTemplateRow[];
  canModerate: boolean;
  users: AdminUserFull[];
  onSay: (t: "ok" | "bad", s: string) => void;
  reload: () => Promise<void> | void;
}) {
  const [openId, setOpenId] = useState<string | null>(null);
  const [assignUser, setAssignUser] = useState("");
  const [pending, start] = useTransition();
  const items = useMemo(() => templates, [templates]);

  return (
    <Panel title="Task editor" hint="Recent 14 · moderator+">
      <div className="mt-3 space-y-1.5">
        {items.map((t) => (
          <div key={t.id} className="rounded-xl border border-line bg-ink-2/40">
            <div className="flex items-center gap-2 px-3 py-2">
              <span className="tabular w-10 shrink-0 text-[0.625rem] text-text-3">#{t.pool_seq}</span>
              <span className="min-w-0 flex-1 truncate text-xs text-text-2">{t.title}</span>
              <span className="tabular shrink-0 text-[0.625rem] text-text-3">{t.base_points}sp</span>
              {t.status !== "active" ? (
                <button
                  type="button"
                  disabled={pending || !canModerate}
                  onClick={() =>
                    start(async () => {
                      const r = await updateTemplateAction({ templateId: t.id, status: "active" });
                      if (!r.ok) return onSay("bad", r.error);
                      onSay("ok", "Back in the line.");
                      await reload();
                    })
                  }
                  className="shrink-0 rounded bg-accent/10 px-1.5 py-0.5 text-[0.625rem] font-bold text-accent disabled:opacity-40"
                  title="Revive into the line"
                >
                  {t.status} · revive
                </button>
              ) : (
                <button
                  type="button"
                  disabled={pending || !canModerate}
                  onClick={() =>
                    start(async () => {
                      const r = await updateTemplateAction({ templateId: t.id, status: "retired" });
                      if (!r.ok) return onSay("bad", r.error);
                      onSay("ok", "Retired — no one new sees it.");
                      await reload();
                    })
                  }
                  className="shrink-0 rounded border border-line px-1.5 py-0.5 text-[0.625rem] font-semibold text-text-3 hover:text-danger disabled:opacity-40"
                >
                  retire
                </button>
              )}
              <button type="button" onClick={() => setOpenId(openId === t.id ? null : t.id)} className="shrink-0 rounded border border-line px-1.5 py-0.5 text-[0.625rem] font-semibold text-text-3 hover:text-text-1">
                {openId === t.id ? "close" : "edit"}
              </button>
            </div>
            <AnimatePresence>
              {openId === t.id && (
                <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} className="overflow-hidden">
                  <TemplateFields template={t} onSay={onSay} reload={reload} canModerate={canModerate} />
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        ))}
      </div>

      {canModerate && (
        <div className="mt-4 border-t border-line pt-3">
          <p className="text-[0.5625rem] font-semibold uppercase tracking-[0.16em] text-text-3">Force-assign to a member</p>
          <div className="mt-1.5 flex flex-wrap items-center gap-2">
            <select value={assignUser} onChange={(e) => setAssignUser(e.target.value)} className="rounded-lg border border-line bg-ink-1 px-2.5 py-2 text-xs outline-none focus:border-accent/50" aria-label="Member">
              <option value="">Pick a member…</option>
              {users.map((u) => (
                <option key={u.id} value={u.id}>
                  @{u.username}
                </option>
              ))}
            </select>
            <AssignButton
              assignUser={assignUser}
              items={items}
              onSay={onSay}
              reload={reload}
              pending={pending}
              start={start}
            />
          </div>
        </div>
      )}
    </Panel>
  );
}

function AssignButton({
  assignUser,
  items,
  onSay,
  reload,
  pending,
  start,
}: {
  assignUser: string;
  items: { id: string; title: string; status: string }[];
  onSay: (t: "ok" | "bad", s: string) => void;
  reload: () => Promise<void> | void;
  pending: boolean;
  start: (fn: () => Promise<void>) => void;
}) {
  const [tpl, setTpl] = useState("");
  const active = items.filter((i) => i.status === "active");
  return (
    <>
      <select value={tpl} onChange={(e) => setTpl(e.target.value)} className="min-w-0 flex-1 rounded-lg border border-line bg-ink-1 px-2.5 py-2 text-xs outline-none focus:border-accent/50" aria-label="Task">
        <option value="">Pick a task…</option>
        {active.map((i) => (
          <option key={i.id} value={i.id}>
            {i.title}
          </option>
        ))}
      </select>
      <button
        type="button"
        disabled={pending || !assignUser || !tpl}
        onClick={() =>
          start(async () => {
            const r = await forceAssignTaskAction({ userId: assignUser, templateId: tpl });
            if (!r.ok) return onSay("bad", r.error);
            onSay("ok", r.alreadyToday ? "Already on their line today." : "Assigned — they'll see it in Tasks.");
            await reload();
          })
        }
        className="rounded-lg bg-accent/15 px-3 py-2 text-xs font-bold text-accent hover:bg-accent/25 disabled:opacity-40"
      >
        Assign
      </button>
    </>
  );
}

function TemplateFields({
  template,
  onSay,
  reload,
  canModerate,
}: {
  template: { id: string; title: string; description: string; proof_hint: string | null; base_points: number; difficulty: number; cooldown_hours: number; co2_grams: number };
  onSay: (t: "ok" | "bad", s: string) => void;
  reload: () => Promise<void> | void;
  canModerate: boolean;
}) {
  const [title, setTitle] = useState(template.title);
  const [description, setDescription] = useState(template.description);
  const [hint, setHint] = useState(template.proof_hint ?? "");
  const [points, setPoints] = useState(String(template.base_points));
  const [difficulty, setDifficulty] = useState(String(template.difficulty));
  const [cooldown, setCooldown] = useState(String(template.cooldown_hours));
  const [co2, setCo2] = useState(String(template.co2_grams));
  const [pending, start] = useTransition();

  const save = () =>
    start(async () => {
      const r = await updateTemplateAction({
        templateId: template.id,
        title,
        description,
        proofHint: hint || undefined,
        basePoints: Number(points) || undefined,
        difficulty: Number(difficulty) || undefined,
        cooldownHours: Number(cooldown) || undefined,
        co2Grams: Number(co2) || undefined,
      });
      if (!r.ok) return onSay("bad", r.error);
      onSay("ok", "Task saved.");
      await reload();
    });

  return (
    <div className="grid gap-2 px-3 pb-3">
      <input value={title} onChange={(e) => setTitle(e.target.value)} className="rounded-lg border border-line bg-ink-1 px-2.5 py-2 text-xs outline-none focus:border-accent/50" aria-label="Title" />
      <textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={2} className="resize-y rounded-lg border border-line bg-ink-1 px-2.5 py-2 text-xs outline-none focus:border-accent/50" aria-label="Description" />
      <input value={hint} onChange={(e) => setHint(e.target.value)} placeholder="Proof hint" className="rounded-lg border border-line bg-ink-1 px-2.5 py-2 text-xs outline-none placeholder:text-text-3 focus:border-accent/50" />
      <div className="flex flex-wrap gap-2">
        <label className="text-[0.5625rem] uppercase tracking-[0.14em] text-text-3">
          Points
          <input value={points} onChange={(e) => setPoints(e.target.value)} inputMode="numeric" className="tabular mt-0.5 block w-16 rounded-lg border border-line bg-ink-1 px-2 py-1.5 text-xs text-text-1 outline-none focus:border-accent/50" />
        </label>
        <label className="text-[0.5625rem] uppercase tracking-[0.14em] text-text-3">
          Difficulty
          <input value={difficulty} onChange={(e) => setDifficulty(e.target.value)} inputMode="numeric" className="tabular mt-0.5 block w-12 rounded-lg border border-line bg-ink-1 px-2 py-1.5 text-xs text-text-1 outline-none focus:border-accent/50" />
        </label>
        <label className="text-[0.5625rem] uppercase tracking-[0.14em] text-text-3">
          Cooldown h
          <input value={cooldown} onChange={(e) => setCooldown(e.target.value)} inputMode="numeric" className="tabular mt-0.5 block w-16 rounded-lg border border-line bg-ink-1 px-2 py-1.5 text-xs text-text-1 outline-none focus:border-accent/50" />
        </label>
        <label className="text-[0.5625rem] uppercase tracking-[0.14em] text-text-3">
          CO₂ g
          <input value={co2} onChange={(e) => setCo2(e.target.value)} inputMode="numeric" className="tabular mt-0.5 block w-20 rounded-lg border border-line bg-ink-1 px-2 py-1.5 text-xs text-text-1 outline-none focus:border-accent/50" />
        </label>
        <button type="button" disabled={pending || !canModerate} onClick={save} className="ml-auto self-end rounded-lg bg-accent px-3 py-1.5 text-xs font-bold text-[var(--accent-ink)] hover:brightness-110 disabled:opacity-40">
          {pending ? "Saving…" : "Save task"}
        </button>
      </div>
    </div>
  );
}

/* ── Audit ──────────────────────────────────────────────────────────────── */

function Audit({ data }: { data: AdminData }) {
  const [rows, setRows] = useState<AuditRowFull[] | null>(null);
  const [filter, setFilter] = useState("");
  const [loading, setLoading] = useState(false);

  const load = useCallback(async (f: string) => {
    const r = await listAuditAction({ action: f || undefined, limit: 60 });
    setRows(r.ok ? r.rows : []);
    setLoading(false);
  }, []);

  // Every state write lands after the await inside `load`, never during the
  // render pass that the effect belongs to.
  useEffect(() => {
    let alive = true;
    void (async () => {
      setLoading(true);
      const r = await listAuditAction({ action: filter || undefined, limit: 60 });
      if (!alive) return;
      setRows(r.ok ? r.rows : []);
      setLoading(false);
    })();
    return () => { alive = false; };
  }, [filter]);

  const filters = ["", "task.", "user.", "custom_task.", "spark.", "config.", "report_"];

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter the audit log">
        {filters.map((f) => (
          <button
            key={f || "all"}
            type="button"
            onClick={() => setFilter(f)}
            className={cn("rounded-full border px-3 py-1.5 text-[0.6875rem] font-semibold transition-colors", filter === f ? "border-accent/60 bg-accent/10 text-accent" : "border-line text-text-3 hover:text-text-1")}
          >
            {f === "" ? "All" : f.replace(/[._]$/, "")}
          </button>
        ))}
        {loading && <Loader2 className="size-3.5 animate-spin text-text-3" aria-hidden />}
      </div>

      {rows !== null && rows.length === 0 && !loading ? (
        <Empty icon={History} title="No entries here" body="Every staff action appends a row with before and after snapshots. Nothing in this filter yet." />
      ) : (
        <div className="overflow-hidden rounded-2xl border border-line">
          <table className="w-full text-left text-xs">
            <thead className="bg-ink-2/60 text-[0.5625rem] uppercase tracking-[0.14em] text-text-3">
              <tr>
                <th className="px-4 py-2.5 font-semibold">When</th>
                <th className="px-4 py-2.5 font-semibold">Action</th>
                <th className="px-4 py-2.5 font-semibold">Target</th>
                <th className="px-4 py-2.5 font-semibold">By</th>
                <th className="px-4 py-2.5 font-semibold">After</th>
              </tr>
            </thead>
            <tbody>
              {(rows ?? (data.audit as AdminAuditRow[]).map((a) => ({ ...a, before: null, after: null }))).map((a) => (
                <tr key={a.id} className="border-t border-line/70">
                  <td className="whitespace-nowrap px-4 py-2.5 text-text-3">{new Date(a.createdAt).toLocaleString()}</td>
                  <td className="px-4 py-2.5 font-medium text-text-1">{a.action}</td>
                  <td className="px-4 py-2.5 text-text-2">
                    {a.targetType ?? "—"}
                    {a.targetId && <span className="text-text-3"> · {a.targetId.slice(0, 10)}…</span>}
                  </td>
                  <td className="px-4 py-2.5 text-text-3">{a.adminId ? `${a.adminId.slice(0, 8)}…` : "system"}</td>
                  <td className="max-w-72 truncate px-4 py-2.5 text-text-3" title={safeJson(a.after)}>
                    {safeJson(a.after)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

type AuditRowFull = AdminAuditRow & { before?: unknown; after?: unknown };

function safeJson(v: unknown): string {
  if (v == null) return "—";
  try {
    return JSON.stringify(v).slice(0, 120);
  } catch {
    return "—";
  }
}

/* ── Empty ──────────────────────────────────────────────────────────────── */

function Empty({ icon: Icon, title, body }: { icon: typeof Users; title: string; body: string }) {
  return (
    <div className="rounded-3xl border border-dashed border-line px-6 py-14 text-center">
      <span className="mx-auto grid size-12 place-items-center rounded-2xl bg-white/5 text-text-3">
        <Icon className="size-6" aria-hidden />
      </span>
      <p className="mt-3 font-display text-lg font-semibold">{title}</p>
      <p className="mx-auto mt-1 max-w-sm text-sm text-text-3">{body}</p>
    </div>
  );
}

/* ── Proposals (custom tasks, §1.6) ────────────────────────────────────── */

function Proposals({ onSay, onRefresh }: { onSay: (t: "ok" | "bad", s: string) => void; onRefresh: () => void }) {
  const [rows, setRows] = useState<AdminProposal[] | null>(null);
  const [note, setNote] = useState("");
  const [pending, start] = useTransition();

  const load = () => void listPendingProposalsAction().then((r) => setRows(r.ok ? r.proposals : []));
  useEffect(load, []);

  const decide = (id: string, approve: boolean) =>
    start(async () => {
      const r = await moderateProposalAction({ proposalId: id, approve, note: note || (approve ? REVIEW_PRESETS.approve[0] : REVIEW_PRESETS.proposal[0]) });
      if (!r.ok) return onSay("bad", r.error);
      onSay("ok", approve ? "Approved — it joined the shared pool." : "Declined — the author was told why.");
      setNote("");
      load();
      onRefresh();
    });

  if (rows === null) {
    return (
      <div className="space-y-2">
        {Array.from({ length: 3 }, (_, i) => <Skeleton key={i} className="h-24 rounded-2xl" />)}
      </div>
    );
  }
  if (rows.length === 0) return <Empty icon={Lightbulb} title="No proposals waiting" body="When members draft their own tasks, they queue here for a moderator." />;

  return (
    <div className="space-y-3">
      <div>
        <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Decision note — delivered to the author with the verdict" className="w-full rounded-xl border border-line-strong bg-ink-1 px-4 py-3 text-sm outline-none placeholder:text-text-3 focus:border-accent/50" />
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          <span className="text-[0.625rem] font-semibold uppercase tracking-[0.14em] text-text-3">Quick reasons:</span>
          {REVIEW_PRESETS.proposal.map((r) => (
            <button key={r} type="button" onClick={() => setNote(r)} className="rounded-full border border-line px-2.5 py-1 text-[0.6875rem] text-text-2 transition-colors hover:border-accent/40 hover:text-text-1">
              {r.length > 52 ? `${r.slice(0, 52)}…` : r}
            </button>
          ))}
        </div>
      </div>
      <AnimatePresence initial={false}>
        {rows.map((p) => (
          <motion.article key={p.id} layout exit={{ opacity: 0, x: -16 }} className="flex flex-wrap items-start gap-4 rounded-2xl border border-line bg-ink-1/60 p-4">
            {p.imageUrl ? (
              <div className="relative size-24 shrink-0 overflow-hidden rounded-xl border border-line">
                <NextImage src={resolveMedia(p.imageUrl) ?? ""} alt="" fill unoptimized className="object-cover" />
              </div>
            ) : (
              <span className="grid size-24 shrink-0 place-items-center rounded-xl border border-line bg-ink-2 text-text-3">
                <Lightbulb className="size-8" aria-hidden />
              </span>
            )}
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold">{p.title}</p>
              <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-text-2">{p.description}</p>
              <p className="mt-1.5 text-xs text-text-3">
                by <Link href={`/u/${p.authorUsername}`} className="font-semibold text-text-2 hover:text-text-1">@{p.authorUsername}</Link>
                {" · "}{p.category} · difficulty {p.difficulty} · +{formatSpark(p.basePoints)} spark · {p.proofType} proof
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-2 pt-1">
              <button type="button" disabled={pending} onClick={() => decide(p.id, true)} className="inline-flex items-center gap-1 rounded-xl bg-accent px-3.5 py-2 text-xs font-bold text-[var(--accent-ink)] hover:brightness-110 disabled:opacity-40">
                <Check className="size-3.5" aria-hidden /> Approve
              </button>
              <button type="button" disabled={pending} onClick={() => decide(p.id, false)} className="inline-flex items-center gap-1 rounded-xl border border-danger/40 bg-danger/10 px-3.5 py-2 text-xs font-bold text-danger hover:bg-danger/20 disabled:opacity-40">
                <X className="size-3.5" aria-hidden /> Decline
              </button>
            </div>
          </motion.article>
        ))}
      </AnimatePresence>
    </div>
  );
}

/* ── GIF packs ─────────────────────────────────────────────────────────── */

/**
 * The sticker library the message composer reads. One card per pack; add,
 * edit or retire a pack, and manage its stickers inline. Everything routes
 * through the audited RPCs in app/admin/actions.ts.
 */
function GifPacks({ say }: { say: (tone: "ok" | "bad", text: string) => void }) {
  const [packs, setPacks] = useState<GifPack[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<GifPack | "new" | null>(null);

  const load = useCallback(async () => {
    const r = await listGifPacksAction();
    if (r.ok) setPacks(r.packs);
    else { setPacks([]); say("bad", r.error); }
  }, [say]);

  // Load once on mount. The state update happens after the await inside
  // `load`, never synchronously during the effect.
  useEffect(() => {
    let alive = true;
    void listGifPacksAction().then((r) => {
      if (!alive) return;
      if (r.ok) setPacks(r.packs);
      else { setPacks([]); say("bad", r.error); }
    });
    return () => { alive = false; };
  }, [say]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-xl text-xs leading-relaxed text-text-3">
          Packs appear in the message composer in this order. Retiring a pack hides it from the picker but leaves stickers already sent in place.
        </p>
        <button
          type="button"
          onClick={() => setEditing("new")}
          className="rounded-xl bg-accent px-3.5 py-2 text-xs font-bold text-accent-ink transition-opacity hover:opacity-90"
        >
          New pack
        </button>
      </div>

      {packs === null ? (
        <div className="grid gap-3 md:grid-cols-2">
          {Array.from({ length: 2 }, (_, i) => <div key={i} className="h-40 animate-pulse rounded-2xl bg-ink-2/60" />)}
        </div>
      ) : packs.length === 0 ? (
        <div className="rounded-2xl border border-line bg-ink-1/60 px-6 py-14 text-center">
          <ImagePlay className="mx-auto size-7 text-text-3" aria-hidden />
          <p className="mt-3 font-display text-lg font-semibold">No packs yet</p>
          <p className="mx-auto mt-1 max-w-xs text-sm text-text-2">Create the first pack, then add stickers to it — GIF, WebP or PNG.</p>
        </div>
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          {packs.map((p) => (
            <PackCard key={p.id} pack={p} say={say} onChanged={load} onEdit={() => setEditing(p)} />
          ))}
        </div>
      )}

      <AnimatePresence>
        {editing && (
          <PackEditor
            key={editing === "new" ? "new" : editing.id}
            pack={editing === "new" ? null : editing}
            busy={busy}
            onClose={() => setEditing(null)}
            onSave={async (input) => {
              setBusy(true);
              const r = await saveGifPackAction(input);
              setBusy(false);
              if (!r.ok) { say("bad", r.error ?? "That didn't save."); return; }
              say("ok", input.id ? "Pack updated." : "Pack created.");
              setEditing(null);
              await load();
            }}
          />
        )}
      </AnimatePresence>
    </div>
  );
}

function PackCard({ pack, say, onChanged, onEdit }: { pack: GifPack; say: (tone: "ok" | "bad", text: string) => void; onChanged: () => Promise<void>; onEdit: () => void }) {
  const [adding, setAdding] = useState(false);
  const [label, setLabel] = useState("");
  const [url, setUrl] = useState("");
  const [tags, setTags] = useState("");
  const [working, setWorking] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  async function upload(file: File) {
    const fd = new FormData();
    fd.set("file", file);
    setWorking(true);
    const r = await uploadGifAction(fd);
    setWorking(false);
    if (!r.ok) { say("bad", r.error); return; }
    setUrl(r.url);
    if (!label) setLabel(file.name.replace(/\.[a-z0-9]+$/i, "").slice(0, 40));
  }

  async function addSticker() {
    if (!label.trim() || !url.trim()) { say("bad", "Give it a label and an image."); return; }
    setWorking(true);
    const r = await saveGifStickerAction({ id: null, pack: pack.id, label: label.trim(), url: url.trim(), tags, position: (pack.stickers.at(-1)?.position ?? 0) + 10 });
    setWorking(false);
    if (!r.ok) { say("bad", r.error ?? "That didn't save."); return; }
    say("ok", "Sticker added.");
    setLabel(""); setUrl(""); setTags(""); setAdding(false);
    await onChanged();
  }

  async function removeSticker(id: string) {
    setWorking(true);
    const r = await deleteGifStickerAction(id);
    setWorking(false);
    if (!r.ok) { say("bad", r.error ?? "That didn't delete."); return; }
    say("ok", "Sticker removed.");
    await onChanged();
  }

  return (
    <section className="rounded-2xl border border-line bg-ink-1/60 p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold">{pack.name}</p>
          <p className="truncate text-[0.6875rem] text-text-3">
            /{pack.slug} · {pack.stickers.length} sticker{pack.stickers.length === 1 ? "" : "s"}
            {pack.description ? ` · ${pack.description}` : ""}
          </p>
        </div>
        <button type="button" onClick={onEdit} className="shrink-0 rounded-lg border border-line px-2.5 py-1 text-[0.6875rem] font-semibold text-text-2 hover:text-text-1">
          Edit
        </button>
      </div>

      <div className="mt-3 flex flex-wrap gap-1.5">
        {pack.stickers.map((s) => (
          <span key={s.id} className="group relative">
            {/* eslint-disable-next-line @next/next/no-img-element -- admin-only thumbnail; arbitrary remote URLs */}
            <img src={s.url} alt={s.label} className="size-14 rounded-lg border border-line object-cover" />
            <button
              type="button"
              onClick={() => void removeSticker(s.id)}
              disabled={working}
              aria-label={`Remove ${s.label}`}
              className="absolute -right-1 -top-1 grid size-5 place-items-center rounded-full border border-line bg-ink-3 text-text-2 opacity-0 transition-opacity hover:text-danger group-hover:opacity-100 focus-visible:opacity-100"
            >
              <X className="size-3" aria-hidden />
            </button>
          </span>
        ))}
        <button
          type="button"
          onClick={() => setAdding((v) => !v)}
          className="grid size-14 place-items-center rounded-lg border border-dashed border-line-strong text-text-3 transition-colors hover:border-accent/50 hover:text-accent"
          aria-label="Add a sticker"
        >
          <Plus className="size-4" aria-hidden />
        </button>
      </div>

      {adding && (
        <div className="mt-3 space-y-2 rounded-xl border border-line bg-ink-2/60 p-3">
          <div className="flex gap-2">
            <input
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="Label"
              className="min-w-0 flex-1 rounded-lg border border-line bg-ink-1 px-2.5 py-1.5 text-xs outline-none focus:border-accent/50"
            />
            <input
              value={tags}
              onChange={(e) => setTags(e.target.value)}
              placeholder="tags"
              className="w-28 rounded-lg border border-line bg-ink-1 px-2.5 py-1.5 text-xs outline-none focus:border-accent/50"
            />
          </div>
          <input
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://… or upload"
            className="w-full rounded-lg border border-line bg-ink-1 px-2.5 py-1.5 text-xs outline-none focus:border-accent/50"
          />
          <div className="flex items-center justify-between gap-2">
            <input
              ref={fileRef}
              type="file"
              accept="image/gif,image/webp,image/png,image/jpeg"
              className="hidden"
              onChange={(e) => { const f = e.target.files?.[0]; if (f) void upload(f); e.target.value = ""; }}
            />
            <button type="button" onClick={() => fileRef.current?.click()} disabled={working} className="rounded-lg border border-line px-2.5 py-1.5 text-[0.6875rem] font-semibold text-text-2 hover:text-text-1 disabled:opacity-50">
              {working ? "Uploading…" : "Upload file"}
            </button>
            <button type="button" onClick={() => void addSticker()} disabled={working} className="rounded-lg bg-accent px-3 py-1.5 text-[0.6875rem] font-bold text-accent-ink disabled:opacity-50">
              Add
            </button>
          </div>
        </div>
      )}
    </section>
  );
}

function PackEditor({ pack, busy, onClose, onSave }: {
  pack: GifPack | null;
  busy: boolean;
  onClose: () => void;
  onSave: (input: { id: string | null; slug: string; name: string; description: string | null; position: number; active: boolean }) => Promise<void>;
}) {
  const [name, setName] = useState(pack?.name ?? "");
  const [slug, setSlug] = useState(pack?.slug ?? "");
  const [description, setDescription] = useState(pack?.description ?? "");
  const [position, setPosition] = useState(pack?.position ?? 100);
  const [active, setActive] = useState(true);

  return (
    <div className="fixed inset-0 z-[80] grid place-items-center p-4" role="dialog" aria-modal="true" aria-labelledby="pack-editor-title">
      <button type="button" className="absolute inset-0 bg-black/70 backdrop-blur-sm" onClick={onClose} aria-label="Close" />
      <motion.div initial={{ opacity: 0, y: 12, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} className="panel relative w-full max-w-md rounded-3xl p-5">
        <h2 id="pack-editor-title" className="font-display text-lg font-semibold">{pack ? "Edit pack" : "New pack"}</h2>
        <div className="mt-4 space-y-3">
          <label className="block">
            <span className="text-[0.6875rem] font-semibold uppercase tracking-wider text-text-3">Name</span>
            <input value={name} onChange={(e) => { setName(e.target.value); if (!pack) setSlug(e.target.value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40)); }} className="mt-1 w-full rounded-lg border border-line bg-ink-1 px-3 py-2 text-sm outline-none focus:border-accent/50" />
          </label>
          <label className="block">
            <span className="text-[0.6875rem] font-semibold uppercase tracking-wider text-text-3">Slug</span>
            <input value={slug} onChange={(e) => setSlug(e.target.value)} className="mt-1 w-full rounded-lg border border-line bg-ink-1 px-3 py-2 font-mono text-sm outline-none focus:border-accent/50" />
          </label>
          <label className="block">
            <span className="text-[0.6875rem] font-semibold uppercase tracking-wider text-text-3">Description</span>
            <input value={description} onChange={(e) => setDescription(e.target.value)} className="mt-1 w-full rounded-lg border border-line bg-ink-1 px-3 py-2 text-sm outline-none focus:border-accent/50" />
          </label>
          <div className="flex gap-3">
            <label className="block flex-1">
              <span className="text-[0.6875rem] font-semibold uppercase tracking-wider text-text-3">Order</span>
              <input type="number" value={position} onChange={(e) => setPosition(Number(e.target.value))} className="mt-1 w-full rounded-lg border border-line bg-ink-1 px-3 py-2 text-sm outline-none focus:border-accent/50" />
            </label>
            <label className="flex items-end gap-2 pb-2">
              <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} className="size-4 accent-[var(--accent)]" />
              <span className="text-xs text-text-2">Live</span>
            </label>
          </div>
        </div>
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" onClick={onClose} className="rounded-xl border border-line px-3.5 py-2 text-xs font-semibold text-text-2 hover:text-text-1">Cancel</button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void onSave({ id: pack?.id ?? null, slug, name, description: description || null, position, active })}
            className="rounded-xl bg-accent px-3.5 py-2 text-xs font-bold text-accent-ink disabled:opacity-50"
          >
            {busy ? "Saving…" : "Save pack"}
          </button>
        </div>
      </motion.div>
    </div>
  );
}
