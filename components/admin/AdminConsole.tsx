"use client";

import Link from "next/link";
import { useEffect, useRef, useState, useTransition, type ReactNode } from "react";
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
  History,
  Layers,
  Loader2,
  LogOut,
  RefreshCw,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Users,
  X,
} from "lucide-react";
import {
  adjustSparkAction,
  adminSignOutAction,
  getAdminData,
  reconcileLedgerAction,
  resolveReportAction,
  reviewSubmissionAction,
  searchUsersAction,
  setBanAction,
  updateConfigAction,
  updateGameAction,
  type AdminAuditRow,
  type AdminConfigRow,
  type AdminData,
  type AdminGameRow,
  type AdminUserRow,
} from "@/app/admin/actions";
import { generatePoolAction, getTaskPoolAction, removeDuplicatesAction, type TaskPoolData } from "@/app/admin/task-pool-actions";
import { formatSpark } from "@/lib/economy/format";
import { cn } from "@/lib/cn";

/**
 * The staff console. Seven rooms, one rail. Everything rendered here was
 * returned by getAdminData(), which only runs for an account whose app_role
 * cleared the gate — and every mutation below re-checks the same role in the
 * database before it lands.
 */

type Tab = "overview" | "users" | "pool" | "submissions" | "reports" | "economy" | "games" | "audit";

const TABS: { id: Tab; label: string; icon: typeof Gauge; min?: "owner" | "moderator" }[] = [
  { id: "overview", label: "Overview", icon: Gauge },
  { id: "users", label: "People", icon: Users },
  { id: "pool", label: "Task pool", icon: Layers, min: "owner" },
  { id: "submissions", label: "Reviews", icon: ClipboardList },
  { id: "reports", label: "Reports", icon: Flag },
  { id: "economy", label: "Economy", icon: Coins, min: "owner" },
  { id: "games", label: "Tables", icon: Gamepad2, min: "owner" },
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
              const locked = t.id === "economy" || t.id === "games" ? !can("owner") : false;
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
              {tab === "users" && "Search any grower, adjust their Spark, suspend or restore the account."}
              {tab === "pool" && "The shared curriculum: what is in line, what AI just wrote, and what repeats itself."}
              {tab === "submissions" && "Proofs waiting on a human. Approving pays exactly on the player path."}
              {tab === "reports" && "Community reports, oldest first."}
              {tab === "economy" && "Every faucet and sink constant, live-editable and versioned."}
              {tab === "games" && "Open or close a table and move its limits, without a deploy."}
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
            {tab === "users" && <People onSay={say} onRefresh={refresh} canModerate={can("moderator")} canGrant={can("owner")} />}
            {tab === "pool" && <TaskPool onSay={say} />}
            {tab === "submissions" && <Reviews data={data} onSay={say} onRefresh={refresh} />}
            {tab === "reports" && <Reports data={data} onSay={say} onRefresh={refresh} />}
            {tab === "economy" && <Economy data={data} onSay={say} onRefresh={refresh} />}
            {tab === "games" && <Tables data={data} onSay={say} onRefresh={refresh} />}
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
    </div>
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

/* ── People ─────────────────────────────────────────────────────────────── */

function People({ onSay, onRefresh, canModerate, canGrant }: { onSay: (t: "ok" | "bad", s: string) => void; onRefresh: () => void; canModerate: boolean; canGrant: boolean }) {
  const [query, setQuery] = useState("");
  const [rows, setRows] = useState<AdminUserRow[] | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const search = () =>
    start(async () => {
      const r = await searchUsersAction(query.trim());
      if (!r.ok) return onSay("bad", r.error);
      setRows(r.rows);
    });

  return (
    <div className="space-y-4">
      <div className="flex gap-2">
        <label className="flex min-w-0 flex-1 items-center gap-2 rounded-xl border border-line-strong bg-ink-1 px-3 focus-within:border-accent/50">
          <Search className="size-4 shrink-0 text-text-3" aria-hidden />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && search()}
            placeholder="Search by username…"
            className="w-full bg-transparent py-3 text-sm text-text-1 outline-none placeholder:text-text-3"
          />
        </label>
        <button type="button" onClick={search} disabled={pending} className="rounded-xl bg-accent px-5 text-sm font-bold text-[var(--accent-ink)] hover:brightness-110 disabled:opacity-50">
          Search
        </button>
      </div>

      {!rows && <Empty icon={Users} title="Find someone" body="Two characters of a username is enough. Balances and moderation state load with the row." />}
      {rows?.length === 0 && <Empty icon={Search} title="No match" body={`Nobody matches “${query}”.`} />}

      <ul className="space-y-2">
        {rows?.map((u) => (
          <li key={u.id} className={cn("rounded-2xl border p-4", u.bannedUntil ? "border-danger/40 bg-danger/[0.06]" : "border-line bg-ink-1/60")}>
            <div className="flex flex-wrap items-center gap-3">
              <Link href={`/u/${u.username}`} className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold">
                  {u.displayName} <span className="text-xs font-normal text-text-3">@{u.username}</span>
                </p>
                <p className="tabular mt-0.5 text-xs text-text-3">
                  tier {u.tier} · {formatSpark(u.lifetime)} lifetime · {formatSpark(u.balance)} balance · {u.streak}d streak
                  {u.bannedUntil && <span className="ml-1 font-semibold text-danger"> · suspended to {new Date(u.bannedUntil).toLocaleDateString()}</span>}
                </p>
              </Link>
              <button type="button" onClick={() => setOpen(open === u.id ? null : u.id)} className="rounded-xl border border-line bg-ink-2 px-3 py-1.5 text-xs font-semibold text-text-2 hover:text-text-1">
                {open === u.id ? "Close" : "Actions"}
              </button>
            </div>
            <AnimatePresence>
              {open === u.id && <UserActions user={u} onSay={onSay} onRefresh={onRefresh} canModerate={canModerate} canGrant={canGrant} />}
            </AnimatePresence>
          </li>
        ))}
      </ul>
    </div>
  );
}

function UserActions({ user, onSay, onRefresh, canModerate, canGrant }: { user: AdminUserRow; onSay: (t: "ok" | "bad", s: string) => void; onRefresh: () => void; canModerate: boolean; canGrant: boolean }) {
  const [amount, setAmount] = useState("100");
  const [note, setNote] = useState("");
  const [days, setDays] = useState("7");
  const [reason, setReason] = useState("");
  const [pending, start] = useTransition();

  const adjust = (sign: 1 | -1) =>
    start(async () => {
      const r = await adjustSparkAction({ userId: user.id, amount: sign * Math.abs(Number(amount) || 0), note });
      if (!r.ok) return onSay("bad", r.error);
      onSay("ok", `${sign > 0 ? "Granted" : "Revoked"} ${Math.abs(Number(amount) || 0)} Spark.`);
      onRefresh();
    });

  const ban = (n: number) =>
    start(async () => {
      const r = await setBanAction({ userId: user.id, days: n, reason: reason || undefined });
      if (!r.ok) return onSay("bad", r.error);
      onSay("ok", n === 0 ? "Account restored." : `Suspended for ${n} days.`);
      onRefresh();
    });

  return (
    <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} className="overflow-hidden">
      <div className="mt-3 space-y-3 border-t border-line pt-3">
        <div className="flex flex-wrap items-center gap-2">
          <input value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="numeric" aria-label="Spark amount" className="tabular w-24 rounded-lg border border-line bg-ink-1 px-2.5 py-2 text-sm outline-none focus:border-accent/50" />
          <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Reason (5+ characters, on the ledger)" className="min-w-0 flex-1 rounded-lg border border-line bg-ink-1 px-2.5 py-2 text-sm outline-none placeholder:text-text-3 focus:border-accent/50" />
          <button type="button" disabled={pending || !canGrant} onClick={() => adjust(1)} title={canGrant ? undefined : "Owner only"} className="rounded-lg bg-accent/15 px-3 py-2 text-xs font-bold text-accent hover:bg-accent/25 disabled:opacity-40">
            <Sparkles className="mr-1 inline size-3" aria-hidden /> Grant
          </button>
          <button type="button" disabled={pending || !canGrant} onClick={() => adjust(-1)} className="rounded-lg bg-danger/10 px-3 py-2 text-xs font-bold text-danger hover:bg-danger/20 disabled:opacity-40">
            Revoke
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input value={days} onChange={(e) => setDays(e.target.value)} inputMode="numeric" aria-label="Suspension days" className="tabular w-24 rounded-lg border border-line bg-ink-1 px-2.5 py-2 text-sm outline-none focus:border-accent/50" />
          <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Suspension reason" className="min-w-0 flex-1 rounded-lg border border-line bg-ink-1 px-2.5 py-2 text-sm outline-none placeholder:text-text-3 focus:border-accent/50" />
          {user.bannedUntil ? (
            <button type="button" disabled={pending || !canModerate} onClick={() => ban(0)} className="rounded-lg border border-line px-3 py-2 text-xs font-semibold text-text-2 hover:text-text-1 disabled:opacity-40">
              <Ban className="mr-1 inline size-3" aria-hidden /> Restore
            </button>
          ) : (
            <button type="button" disabled={pending || !canModerate} onClick={() => ban(Math.max(1, Number(days) || 7))} className="rounded-lg border border-danger/40 px-3 py-2 text-xs font-semibold text-danger hover:bg-danger/10 disabled:opacity-40">
              Suspend {days || 7}d
            </button>
          )}
        </div>
        <p className="text-[0.625rem] text-text-3">
          Grants and revokes land on the append-only ledger and the audit log. Suspension blocks earning and the Arena immediately.
        </p>
      </div>
    </motion.div>
  );
}

/* ── Reviews ────────────────────────────────────────────────────────────── */

function Reviews({ data, onSay, onRefresh }: { data: AdminData; onSay: (t: "ok" | "bad", s: string) => void; onRefresh: () => void }) {
  const [note, setNote] = useState("");
  const [pending, start] = useTransition();

  const review = (taskId: string, approve: boolean) =>
    start(async () => {
      const r = await reviewSubmissionAction({ taskId, approve, note: note || undefined });
      if (!r.ok) return onSay("bad", r.error);
      onSay("ok", approve ? "Approved — Spark credited." : "Rejected — the grower was notified.");
      onRefresh();
    });

  if (!data.submissions?.length) return <Empty icon={ClipboardList} title="Nothing awaiting review" body="Auto-verified proofs never appear here. Only flags and manual-review submissions do." />;

  return (
    <div className="space-y-3">
      <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Review note (optional, attached to the decision)" className="w-full rounded-xl border border-line-strong bg-ink-1 px-4 py-3 text-sm outline-none placeholder:text-text-3 focus:border-accent/50" />
      <AnimatePresence initial={false}>
        {data.submissions.map((s) => (
          <motion.div key={s.id} layout exit={{ opacity: 0, x: -16 }} className="rounded-2xl border border-line bg-ink-1/60 p-4">
            <div className="flex flex-wrap items-center gap-3">
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold">
                  {s.taskTitle} <span className="font-normal text-text-3">by @{s.username}</span>
                </p>
                <p className="text-xs text-text-3">
                  {new Date(s.submittedAt).toLocaleString()}
                  {s.aiVerdict && <span className="ml-1.5 rounded bg-warn/10 px-1.5 py-0.5 font-semibold text-warn">AI: {s.aiVerdict}</span>}
                </p>
              </div>
              {s.proofUrl && (
                <a href={s.proofUrl} target="_blank" rel="noreferrer" className="rounded-lg border border-line bg-ink-2 px-3 py-1.5 text-xs font-semibold text-text-2 hover:text-text-1">
                  Open proof
                </a>
              )}
              <button type="button" disabled={pending} onClick={() => review(s.id, true)} className="inline-flex items-center gap-1 rounded-xl bg-accent px-3.5 py-2 text-xs font-bold text-[var(--accent-ink)] hover:brightness-110 disabled:opacity-40">
                <Check className="size-3.5" aria-hidden /> Approve
              </button>
              <button type="button" disabled={pending} onClick={() => review(s.id, false)} className="inline-flex items-center gap-1 rounded-xl border border-danger/40 bg-danger/10 px-3.5 py-2 text-xs font-bold text-danger hover:bg-danger/20 disabled:opacity-40">
                <X className="size-3.5" aria-hidden /> Reject
              </button>
            </div>
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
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

/* ── Audit ──────────────────────────────────────────────────────────────── */

/* ── Task pool ──────────────────────────────────────────────────────────── */

function TaskPool({ onSay }: { onSay: (t: "ok" | "bad", s: string) => void }) {
  const [data, setData] = useState<TaskPoolData | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, start] = useTransition();
  const [count, setCount] = useState(8);
  const say = useRef(onSay);

  useEffect(() => {
    say.current = onSay;
  });

  const load = async () => {
    const r = await getTaskPoolAction();
    if (r.ok) setData(r.data);
    else say.current("bad", r.error);
    setLoading(false);
  };

  useEffect(() => {
    let alive = true;
    void (async () => {
      const r = await getTaskPoolAction();
      if (!alive) return;
      if (r.ok) setData(r.data);
      else say.current("bad", r.error);
      setLoading(false);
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
          New tasks join the end of the line, so someone who joins tomorrow meets them in the same order as everyone else. Repeats are caught before they are ever written.
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 rounded-xl border border-line bg-ink-2/40 p-1">
            {[4, 8, 12].map((n) => (
              <button
                key={n}
                type="button"
                onClick={() => setCount(n)}
                className={cn(
                  "tabular rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors",
                  count === n ? "bg-accent text-[var(--accent-ink)]" : "text-text-3 hover:text-text-1",
                )}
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

function Audit({ data }: { data: AdminData }) {
  if (!data.audit?.length) return <Empty icon={History} title="No entries yet" body="Every staff action appends a row here with before and after snapshots." />;
  return (
    <div className="overflow-hidden rounded-2xl border border-line">
      <table className="w-full text-left text-xs">
        <thead className="bg-ink-2/60 text-[0.5625rem] uppercase tracking-[0.14em] text-text-3">
          <tr>
            <th className="px-4 py-2.5 font-semibold">When</th>
            <th className="px-4 py-2.5 font-semibold">Action</th>
            <th className="px-4 py-2.5 font-semibold">Target</th>
            <th className="px-4 py-2.5 font-semibold">By</th>
          </tr>
        </thead>
        <tbody>
          {(data.audit as AdminAuditRow[]).map((a) => (
            <tr key={a.id} className="border-t border-line/70">
              <td className="whitespace-nowrap px-4 py-2.5 text-text-3">{new Date(a.createdAt).toLocaleString()}</td>
              <td className="px-4 py-2.5 font-medium text-text-1">{a.action}</td>
              <td className="px-4 py-2.5 text-text-2">
                {a.targetType ?? "—"}
                {a.targetId && <span className="text-text-3"> · {a.targetId.slice(0, 10)}…</span>}
              </td>
              <td className="px-4 py-2.5 text-text-3">{a.adminId ? `${a.adminId.slice(0, 8)}…` : "system"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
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
