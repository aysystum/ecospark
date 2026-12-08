"use client";

import Link from "next/link";
import { AnimatePresence, MotionConfig, motion } from "motion/react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { BellOff, CheckCheck, Inbox, Settings2, Trash2 } from "lucide-react";
import { deleteNotificationAction, markNotificationsReadAction, type InboxResult } from "@/app/(app)/notifications/actions";
import { Companion, COMPANIONS } from "@/components/companions/Companion";
import { Note, Switch } from "@/components/settings/controls";
import { ToastProvider, useToast } from "@/components/settings/Toaster";
import { useReducedMotionPref } from "@/components/settings/useReducedMotionPref";
import { Button } from "@/components/ui/Button";
import { useNow } from "@/lib/hooks/useNow";
import { cn } from "@/lib/cn";
import {
  applyInboxOp,
  countUnread,
  groupByDay,
  matchesFilter,
  NOTIFICATION_FILTERS,
  notificationFromRow,
  unreadByFilter,
  type InboxOp,
  type NotificationEntry,
  type NotificationFilterId,
  type NotificationRow,
} from "@/lib/settings/notifications";
import { formatClock } from "@/lib/settings/time";
import type { NotificationsPageData } from "@/lib/settings/types";
import { getBrowserSupabase } from "@/lib/supabase/client";
import { FILTER_EMPTY, FILTER_ICON, KIND_META } from "./kinds";

const HOUR = 3_600_000;
const NETWORK_ERROR = "We couldn't reach the server, so nothing changed. Check your connection and try again.";

let opSeq = 0;

export function NotificationsView({ data }: { data: NotificationsPageData }) {
  return (
    <ToastProvider>
      <InboxScreen data={data} />
    </ToastProvider>
  );
}

function InboxScreen({ data }: { data: NotificationsPageData }) {
  const toast = useToast();
  const reduced = useReducedMotionPref();
  const now = useNow(60_000);
  const groupNow = now ?? data.now;

  /* ── Server state plus in-flight operations ──
     `base` is what the server last told us (refreshed props, Realtime);
     pending operations are layered on top, so a failure rolls back by
     dropping the operation, and a success folds it into `base`. */
  const [base, setBase] = useState(data.items);
  const [seen, setSeen] = useState(data.items);
  if (data.items !== seen) {
    // A server refresh (after an action revalidates) is authoritative.
    setSeen(data.items);
    setBase(data.items);
  }
  const [ops, setOps] = useState<{ id: number; op: InboxOp }[]>([]);
  const items = useMemo(() => ops.reduce((acc, o) => applyInboxOp(acc, o.op), base), [base, ops]);

  const [filter, setFilter] = useState<NotificationFilterId>("all");
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [fresh, setFresh] = useState<ReadonlySet<string>>(() => new Set());

  const run = useCallback(
    (op: InboxOp, action: () => Promise<InboxResult>, success?: string) => {
      const id = ++opSeq;
      setOps((o) => [...o, { id, op }]);
      action()
        .then((res) => {
          if (res.ok) {
            setBase((b) => applyInboxOp(b, op));
            if (success) toast({ message: success });
          } else {
            toast({ tone: "error", message: res.error });
          }
        })
        .catch(() => toast({ tone: "error", message: NETWORK_ERROR }))
        .finally(() => setOps((o) => o.filter((x) => x.id !== id)));
    },
    [toast],
  );

  const markRead = useCallback((ids: string[]) => run({ type: "read", ids }, () => markNotificationsReadAction({ ids })), [run]);
  const remove = useCallback((id: string) => run({ type: "delete", id }, () => deleteNotificationAction({ id })), [run]);

  /* ── Live: new notices arrive over Realtime CDC on the user's own rows (§8) ── */
  useEffect(() => {
    if (data.mode !== "live") return;
    const supabase = getBrowserSupabase();
    if (!supabase) return;
    const channel = supabase
      .channel(`inbox:${data.viewerId}`)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "notifications", filter: `user_id=eq.${data.viewerId}` }, (payload) => {
        const entry = notificationFromRow(payload.new as NotificationRow);
        setBase((b) => (b.some((x) => x.id === entry.id) ? b : [entry, ...b]));
        setFresh((s) => new Set(s).add(entry.id));
      })
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "notifications", filter: `user_id=eq.${data.viewerId}` }, (payload) => {
        const entry = notificationFromRow(payload.new as NotificationRow);
        setBase((b) => b.map((x) => (x.id === entry.id ? entry : x)));
      })
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [data.mode, data.viewerId]);

  /* ── Derived views ── */
  const unread = countUnread(items);
  const unreadCounts = useMemo(() => unreadByFilter(items), [items]);
  const inFilter = useMemo(() => items.filter((i) => matchesFilter(i.kind, filter)), [items, filter]);
  const visible = useMemo(() => (unreadOnly ? inFilter.filter((i) => !i.read) : inFilter), [inFilter, unreadOnly]);
  const groups = useMemo(() => groupByDay(visible, data.timeZone, groupNow), [visible, data.timeZone, groupNow]);
  const visibleUnread = useMemo(() => visible.filter((i) => !i.read).map((i) => i.id), [visible]);

  // Keep the tab title's unread count honest as notices are read.
  useEffect(() => {
    const title = document.title.replace(/^\(\d+\)\s*/, "");
    document.title = unread ? `(${unread}) ${title}` : title;
  }, [unread]);

  function markAllRead() {
    if (visibleUnread.length === 0) return;
    const scopeAll = filter === "all";
    const label = scopeAll ? "Everything's marked as read." : `All ${NOTIFICATION_FILTERS.find((f) => f.id === filter)?.label.toLowerCase()} notices marked as read.`;
    // "All" also reaches notices older than this page; a filter marks exactly what's shown.
    run(
      { type: "read", ids: scopeAll ? items.filter((i) => !i.read).map((i) => i.id) : visibleUnread },
      () => markNotificationsReadAction(scopeAll ? { all: true } : { ids: visibleUnread }),
      label,
    );
  }

  const filterLabel = NOTIFICATION_FILTERS.find((f) => f.id === filter)?.label ?? "All";

  return (
    <MotionConfig reducedMotion={reduced ? "always" : "user"}>
      <div className="relative">
        <header className="flex flex-wrap items-end justify-between gap-4">
          <div className="min-w-0">
            <h1 className="font-display text-3xl font-semibold tracking-tight md:text-4xl">Notifications</h1>
            <p className="mt-1.5 text-text-2" aria-live="polite">
              {items.length === 0 ? "Nothing yet. Your first updates arrive as soon as you start." : unread === 0 ? "You're all caught up." : `${unread} unread`}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="secondary" onClick={markAllRead} disabled={visibleUnread.length === 0}>
              <CheckCheck className="size-4" aria-hidden />
              {filter === "all" ? "Mark all read" : `Mark ${filterLabel.toLowerCase()} read`}
            </Button>
            <Button asChild variant="ghost">
              <Link href="/settings#notifications">
                <Settings2 className="size-4" aria-hidden /> Preferences
              </Link>
            </Button>
          </div>
        </header>

        {items.length === 0 ? (
          <EmptyInbox companion={data.companion} reduced={reduced} />
        ) : (
          <div className="mt-6 xl:grid xl:grid-cols-[minmax(0,1fr)_19rem] xl:items-start xl:gap-8">
            <div className="min-w-0">
              <Toolbar
                filter={filter}
                onFilter={setFilter}
                counts={unreadCounts}
                unreadOnly={unreadOnly}
                onUnreadOnly={setUnreadOnly}
              />

              {groups.length === 0 ? (
                <FilteredEmpty
                  filter={filter}
                  unreadOnly={unreadOnly}
                  onShowAll={() => {
                    setFilter("all");
                    setUnreadOnly(false);
                  }}
                  onShowRead={() => setUnreadOnly(false)}
                />
              ) : (
                <div className="mt-5 space-y-6">
                  {groups.map((g) => (
                    <section key={g.key} aria-labelledby={`day-${g.key}`}>
                      <h2 id={`day-${g.key}`} className="mb-2.5 flex items-baseline gap-2 px-1 text-sm font-medium text-text-2">
                        {g.label}
                        <span className="text-xs font-normal text-text-3">
                          {g.items.length} {g.items.length === 1 ? "notice" : "notices"}
                        </span>
                      </h2>
                      <ul className="panel overflow-hidden rounded-[var(--radius-xl)] p-1.5">
                        <AnimatePresence initial={false}>
                          {g.items.map((n) => (
                            <NotificationRowItem
                              key={n.id}
                              n={n}
                              now={now}
                              timeZone={data.timeZone}
                              fresh={fresh.has(n.id)}
                              reduced={reduced}
                              onRead={() => markRead([n.id])}
                              onDelete={() => remove(n.id)}
                            />
                          ))}
                        </AnimatePresence>
                      </ul>
                    </section>
                  ))}
                </div>
              )}

              {data.truncated && (
                <Note tone="info" className="mt-6">
                  Showing your 200 most recent notifications. Older ones are kept with your account and included when you{" "}
                  <Link href="/settings#data" className="font-medium text-accent underline-offset-4 hover:underline">
                    download your data
                  </Link>
                  .
                </Note>
              )}
            </div>

            <Summary items={items} unread={unread} now={groupNow} companion={data.companion} />
          </div>
        )}
      </div>
    </MotionConfig>
  );
}

/* ── Filters ─────────────────────────────────────────────────────────────── */

function Toolbar({
  filter,
  onFilter,
  counts,
  unreadOnly,
  onUnreadOnly,
}: {
  filter: NotificationFilterId;
  onFilter: (f: NotificationFilterId) => void;
  counts: Record<NotificationFilterId, number>;
  unreadOnly: boolean;
  onUnreadOnly: (v: boolean) => void;
}) {
  return (
    <div className="sticky top-16 z-20 -mx-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-line bg-ink-0/75 px-4 py-2.5 backdrop-blur-xl md:-mx-6 md:px-6 lg:-mx-8 lg:px-8 xl:mx-0 xl:rounded-2xl xl:border xl:px-2">
      <fieldset className="min-w-0 max-w-full">
        <legend className="sr-only">Show notifications about</legend>
        <div className="-my-1 flex gap-1 overflow-x-auto py-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {NOTIFICATION_FILTERS.map((f) => {
            const on = filter === f.id;
            const Icon = FILTER_ICON[f.id];
            const n = counts[f.id];
            return (
              <label
                key={f.id}
                className={cn(
                  "relative flex shrink-0 cursor-pointer items-center gap-2 rounded-xl px-3 py-2 text-sm font-medium transition-colors",
                  "has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-1 has-[:focus-visible]:outline-accent",
                  on ? "text-text-1" : "text-text-3 hover:text-text-1",
                )}
              >
                <input type="radio" name="notification-filter" value={f.id} checked={on} onChange={() => onFilter(f.id)} className="sr-only" />
                {on && (
                  <motion.span
                    layoutId="notification-filter-active"
                    transition={{ type: "spring", stiffness: 420, damping: 36 }}
                    aria-hidden
                    className="absolute inset-0 rounded-xl border border-line-strong bg-white/[0.07]"
                  />
                )}
                <Icon className={cn("relative size-4", on && "text-accent")} aria-hidden />
                <span className="relative">{f.label}</span>
                {n > 0 && (
                  <span className="relative min-w-5 rounded-full bg-accent/15 px-1.5 text-center text-[0.6875rem] font-semibold text-accent tabular">
                    {n}
                    <span className="sr-only"> unread</span>
                  </span>
                )}
              </label>
            );
          })}
        </div>
      </fieldset>
      <label className="flex shrink-0 cursor-pointer items-center gap-2.5 text-sm text-text-2">
        <Switch size="sm" checked={unreadOnly} onCheckedChange={onUnreadOnly} label="Unread only" />
        <span aria-hidden>Unread only</span>
      </label>
    </div>
  );
}

/* ── One notice ──────────────────────────────────────────────────────────── */

function relativeLabel(ms: number, now: number | null, timeZone: string): string {
  if (now !== null) {
    const diff = now - ms;
    if (diff < 60_000) return "Just now";
    if (diff < HOUR) return `${Math.floor(diff / 60_000)} min ago`;
  }
  return formatClock(ms, timeZone);
}

function NotificationRowItem({
  n,
  now,
  timeZone,
  fresh,
  reduced,
  onRead,
  onDelete,
}: {
  n: NotificationEntry;
  now: number | null;
  timeZone: string;
  fresh: boolean;
  reduced: boolean;
  onRead: () => void;
  onDelete: () => void;
}) {
  const meta = KIND_META[n.kind];
  const Icon = meta.icon;
  const created = Date.parse(n.createdAt);

  return (
    <motion.li
      layout="position"
      initial={fresh ? { opacity: 0, y: -8 } : false}
      animate={{ opacity: 1, y: 0 }}
      exit={reduced ? { opacity: 0, transition: { duration: 0 } } : { opacity: 0, height: 0, paddingTop: 0, paddingBottom: 0, transition: { duration: 0.22 } }}
      transition={{ type: "spring", stiffness: 420, damping: 34 }}
      className={cn(
        "group relative flex gap-3.5 overflow-hidden rounded-[18px] px-3.5 py-3.5 transition-colors sm:px-4",
        "has-[a:focus-visible]:outline-2 has-[a:focus-visible]:-outline-offset-2 has-[a:focus-visible]:outline-accent",
        n.read ? "hover:bg-white/[0.025]" : "bg-accent/[0.045] hover:bg-accent/[0.07]",
      )}
    >
      {!n.read && <span aria-hidden className="absolute inset-y-3 left-0 w-[3px] rounded-r-full bg-accent shadow-[0_0_10px_var(--accent)]" />}
      <span
        aria-hidden
        className="mt-0.5 grid size-10 shrink-0 place-items-center rounded-xl border"
        style={{
          color: meta.color,
          background: `color-mix(in oklab, ${meta.color} 13%, transparent)`,
          borderColor: `color-mix(in oklab, ${meta.color} 24%, transparent)`,
        }}
      >
        <Icon className="size-[18px]" />
      </span>

      <div className="min-w-0 flex-1">
        <div className="flex items-start justify-between gap-3">
          <p className={cn("min-w-0 text-[0.9375rem] leading-snug", n.read ? "text-text-1" : "font-semibold text-text-1")}>
            {!n.read && <span className="sr-only">Unread: </span>}
            {n.href ? (
              <Link
                href={n.href}
                onClick={() => {
                  if (!n.read) onRead();
                }}
                className="outline-none after:absolute after:inset-0 after:content-['']"
              >
                {n.title}
              </Link>
            ) : (
              n.title
            )}
          </p>
          <time dateTime={n.createdAt} className="shrink-0 pt-0.5 text-xs text-text-3 tabular">
            {relativeLabel(created, now, timeZone)}
          </time>
        </div>
        {n.body && <p className="mt-1 text-sm leading-relaxed text-text-2">{n.body}</p>}
        <div className="mt-2 flex items-center justify-between gap-2">
          <span className="text-xs font-medium" style={{ color: meta.color }}>
            {meta.label}
          </span>
          <div className="relative z-10 flex items-center gap-0.5">
            {!n.read && (
              <button
                type="button"
                onClick={onRead}
                className="flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-text-2 transition-colors hover:bg-white/[0.06] hover:text-text-1"
              >
                <CheckCheck className="size-3.5" aria-hidden /> Mark read
              </button>
            )}
            <button
              type="button"
              onClick={onDelete}
              aria-label={`Delete "${n.title}"`}
              className="grid size-8 place-items-center rounded-lg text-text-3 transition-colors hover:bg-danger/10 hover:text-danger"
            >
              <Trash2 className="size-3.5" aria-hidden />
            </button>
          </div>
        </div>
      </div>
    </motion.li>
  );
}

/* ── Side summary (wide screens) ─────────────────────────────────────────── */

function Summary({ items, unread, now, companion }: { items: NotificationEntry[]; unread: number; now: number; companion: NotificationsPageData["companion"] }) {
  const week = items.filter((i) => now - Date.parse(i.createdAt) < 7 * 24 * HOUR).length;
  const name = companion ? COMPANIONS[companion].name : null;
  return (
    <aside className="hidden xl:block">
      <div className="sticky top-24 space-y-4">
        <div className="panel grain relative overflow-hidden rounded-[var(--radius-xl)] p-5">
          <div aria-hidden className="pointer-events-none absolute -right-12 -top-16 size-44 rounded-full bg-accent/10 blur-3xl" />
          <div className="relative flex items-end gap-3">
            <p className="font-display text-5xl font-semibold leading-none tracking-tight tabular">{unread}</p>
            <p className="pb-1 text-sm text-text-2">{unread === 1 ? "unread notice" : "unread notices"}</p>
          </div>
          <p className="relative mt-3 text-sm text-text-3">
            {week} {week === 1 ? "notice" : "notices"} in the last 7 days.
          </p>
          {companion && (
            <div className="relative mt-5 flex items-center gap-3 border-t border-line pt-4">
              <Companion id={companion} size={56} still />
              <p className="text-sm leading-relaxed text-text-2">
                {name} only taps you on the shoulder when something needs you: proof reviews, streak risks and prizes.
              </p>
            </div>
          )}
        </div>
        <Link
          href="/settings#notifications"
          className="panel group flex items-center gap-3 rounded-[var(--radius-xl)] p-4 transition-colors hover:border-line-strong"
        >
          <span className="grid size-10 shrink-0 place-items-center rounded-xl border border-line bg-ink-2 text-text-2 transition-colors group-hover:text-accent">
            <Settings2 className="size-[18px]" aria-hidden />
          </span>
          <span className="min-w-0">
            <span className="block text-sm font-medium">Choose what reaches you</span>
            <span className="block text-xs text-text-3">In-app, email and push, topic by topic</span>
          </span>
        </Link>
      </div>
    </aside>
  );
}

/* ── Empty states ────────────────────────────────────────────────────────── */

function EmptyInbox({ companion, reduced }: { companion: NotificationsPageData["companion"]; reduced: boolean }) {
  return (
    <div className="panel grain relative mt-6 overflow-hidden rounded-[var(--radius-xl)] px-6 py-12 text-center md:py-16">
      <div aria-hidden className="pointer-events-none absolute left-1/2 top-0 size-80 -translate-x-1/2 -translate-y-1/3 rounded-full bg-accent/10 blur-3xl" />
      <div className="relative mx-auto grid w-fit place-items-center">
        {companion ? <Companion id={companion} size={132} still={reduced} /> : <Inbox className="size-16 text-text-3" aria-hidden />}
      </div>
      <h2 className="relative mt-5 font-display text-2xl font-semibold tracking-tight">Your inbox is quiet</h2>
      <p className="relative mx-auto mt-2 max-w-md text-text-2">
        Verify your first task and you&apos;ll hear back here in seconds, along with streak alerts, rank changes and new followers.
      </p>
      <div className="relative mt-7 flex flex-col justify-center gap-2 sm:flex-row">
        <Button asChild>
          <Link href="/tasks">Start today&apos;s tasks</Link>
        </Button>
        <Button asChild variant="secondary">
          <Link href="/settings#notifications">Choose what you hear about</Link>
        </Button>
      </div>
    </div>
  );
}

function FilteredEmpty({
  filter,
  unreadOnly,
  onShowAll,
  onShowRead,
}: {
  filter: NotificationFilterId;
  unreadOnly: boolean;
  onShowAll: () => void;
  onShowRead: () => void;
}) {
  const copy = filter === "all" ? null : FILTER_EMPTY[filter];
  const caughtUp = unreadOnly;
  return (
    <div className="panel relative mt-5 overflow-hidden rounded-[var(--radius-xl)] px-6 py-10 text-center">
      <span className="mx-auto grid size-14 place-items-center rounded-2xl border border-line bg-ink-2 text-text-2">
        {caughtUp ? <CheckCheck className="size-6 text-accent" aria-hidden /> : <BellOff className="size-6" aria-hidden />}
      </span>
      <h2 className="mt-4 font-display text-xl font-semibold tracking-tight">{caughtUp ? "You're all caught up" : copy?.title}</h2>
      <p className="mx-auto mt-2 max-w-sm text-sm text-text-2">
        {caughtUp ? "Nothing unread here. Older notices are still one tap away." : copy?.body}
      </p>
      <div className="mt-6 flex flex-col justify-center gap-2 sm:flex-row">
        {caughtUp ? (
          <Button variant="secondary" onClick={onShowRead}>
            Show read notices
          </Button>
        ) : (
          copy && (
            <Button asChild variant="secondary">
              <Link href={copy.href}>{copy.cta}</Link>
            </Button>
          )
        )}
        <Button variant="ghost" onClick={onShowAll}>
          Show everything
        </Button>
      </div>
    </div>
  );
}
