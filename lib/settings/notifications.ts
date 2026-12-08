import { dayKey, dayLabel } from "./time";

/**
 * Notification inbox helpers (§5.6, §8). Pure, so the grouping a user sees
 * after a filter or delete is exactly what the tests cover.
 */

/** Every kind the `notifications.kind` CHECK constraint allows. */
export const NOTIFICATION_KINDS = ["task", "streak", "leaderboard", "social", "system", "arena", "reward", "event"] as const;
export type NotificationKind = (typeof NOTIFICATION_KINDS)[number];

export interface NotificationEntry {
  id: string;
  kind: NotificationKind;
  title: string;
  body: string;
  createdAt: string;
  read: boolean;
  /** Same-origin path the notice points at, if any. */
  href: string | null;
}

/** The filter chips. Reward and world-event notices sit under System. */
export const NOTIFICATION_FILTERS = [
  { id: "all", label: "All", kinds: NOTIFICATION_KINDS },
  { id: "task", label: "Tasks", kinds: ["task"] },
  { id: "streak", label: "Streaks", kinds: ["streak"] },
  { id: "leaderboard", label: "Leaderboard", kinds: ["leaderboard"] },
  { id: "social", label: "Social", kinds: ["social"] },
  { id: "arena", label: "Arena", kinds: ["arena"] },
  { id: "system", label: "System", kinds: ["system", "reward", "event"] },
] as const satisfies readonly { id: string; label: string; kinds: readonly NotificationKind[] }[];

export type NotificationFilterId = (typeof NOTIFICATION_FILTERS)[number]["id"];

export function isNotificationKind(v: unknown): v is NotificationKind {
  return typeof v === "string" && (NOTIFICATION_KINDS as readonly string[]).includes(v);
}

export function matchesFilter(kind: NotificationKind, filter: NotificationFilterId): boolean {
  const f = NOTIFICATION_FILTERS.find((x) => x.id === filter) ?? NOTIFICATION_FILTERS[0];
  return (f.kinds as readonly NotificationKind[]).includes(kind);
}

export interface DayGroup<T> {
  key: string;
  label: string;
  items: T[];
}

/**
 * Newest first, bucketed by calendar day in the viewer's timezone — a notice
 * from 23:50 belongs to the day it happened for them, not for the server.
 */
export function groupByDay<T extends { createdAt: string }>(items: readonly T[], timeZone: string, now: number): DayGroup<T>[] {
  const today = dayKey(now, timeZone);
  const sorted = [...items].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  const groups: DayGroup<T>[] = [];
  for (const item of sorted) {
    const key = dayKey(Date.parse(item.createdAt), timeZone);
    const last = groups[groups.length - 1];
    if (last && last.key === key) last.items.push(item);
    else groups.push({ key, label: dayLabel(key, today), items: [item] });
  }
  return groups;
}

export function countUnread(items: readonly { read: boolean }[]): number {
  return items.reduce((n, i) => n + (i.read ? 0 : 1), 0);
}

const DEFAULT_HREF: Record<NotificationKind, string | null> = {
  task: "/tasks",
  streak: "/tasks",
  leaderboard: "/leaderboard",
  social: null,
  system: null,
  arena: "/arena",
  reward: "/wallet",
  event: "/dashboard",
};

/**
 * Where a notice leads. A `data.href` is honoured only if it is a same-origin
 * relative path; `data.username` links to that profile. Anything else falls
 * back to the kind's home section.
 */
export function notificationHref(kind: NotificationKind, data: unknown): string | null {
  const d = typeof data === "object" && data !== null ? (data as Record<string, unknown>) : {};
  const href = typeof d.href === "string" ? d.href : null;
  if (href && /^\/(?![/\\])[\w\-./?=&#%~]*$/.test(href)) return href;
  const username = typeof d.username === "string" ? d.username : null;
  if (username && /^[a-z][a-z0-9_]{2,19}$/.test(username)) return `/u/${username}`;
  return DEFAULT_HREF[kind];
}

/** Unread count per filter chip. */
export function unreadByFilter(items: readonly { kind: NotificationKind; read: boolean }[]): Record<NotificationFilterId, number> {
  const out = Object.fromEntries(NOTIFICATION_FILTERS.map((f) => [f.id, 0])) as Record<NotificationFilterId, number>;
  for (const item of items) {
    if (item.read) continue;
    for (const f of NOTIFICATION_FILTERS) if ((f.kinds as readonly NotificationKind[]).includes(item.kind)) out[f.id]++;
  }
  return out;
}

/* ── Optimistic inbox operations ────────────────────────────────────────── */

/**
 * The inbox shows server state with in-flight operations layered on top.
 * Each operation is pure and idempotent, so applying it again after the
 * server confirms (or after a refresh already includes it) changes nothing,
 * and a failed operation rolls back by simply being dropped.
 */
export type InboxOp = { type: "read"; ids: readonly string[] } | { type: "delete"; id: string };

export function applyInboxOp<T extends { id: string; read: boolean }>(items: readonly T[], op: InboxOp): T[] {
  if (op.type === "delete") return items.filter((i) => i.id !== op.id);
  const ids = new Set(op.ids);
  return items.map((i) => (!i.read && ids.has(i.id) ? { ...i, read: true } : i));
}

/** A `notifications` row as PostgREST and Realtime deliver it. */
export interface NotificationRow {
  id: string;
  kind: string;
  title: string;
  body: string | null;
  data?: unknown;
  read_at: string | null;
  created_at: string;
}

export function notificationFromRow(n: NotificationRow): NotificationEntry {
  const kind = isNotificationKind(n.kind) ? n.kind : "system";
  return { id: n.id, kind, title: n.title, body: n.body ?? "", createdAt: n.created_at, read: Boolean(n.read_at), href: notificationHref(kind, n.data) };
}
