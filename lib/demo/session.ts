import "server-only";

import { cookies } from "next/headers";
import { DEMO_VIEWER } from "@/lib/demo/fixtures";
import { demoLedgerHistory, type DemoLedgerEntry } from "@/lib/demo/ledger-history";
import { applyDailyTaper } from "@/lib/economy/earning";
import { isFaucetReason, isTaperedReason, type LedgerReason } from "@/lib/economy/ledger";
import { tierForPoints, type TierId } from "@/lib/economy/tiers";

/**
 * The demo visitor's server-side session: one wallet and ledger shared by
 * every feature, plus a slice per feature (settings, Learn, Arena, rewards,
 * community…). It is the in-memory stand-in for the database when the app
 * runs without Supabase, so a Spark won in the Arena shows up in the wallet,
 * the top bar and the shop alike.
 *
 * Money moves only through postDemoLedger / creditDemo / lockDemoFunds /
 * releaseDemoFunds, which mirror post_ledger(), credit_user(), lock_funds()
 * and release_funds() in 20261202000300_economy.sql: balances never go
 * negative, idempotency keys never pay twice, tapered faucets pass through
 * the daily taper and faucets raise lifetime points (and so tier).
 *
 * Each visitor gets their own session, keyed by an opaque httpOnly cookie set
 * on their first change; visitors who never change anything see pristine
 * fixtures and never get a cookie. State lives in process memory, resets on
 * restart and is per-instance — the honest scope of a demo.
 */

export interface DemoWallet {
  balance: number;
  locked: number;
  lifetime: number;
  /** Newest first. */
  ledger: DemoLedgerEntry[];
  /** idempotency key → ledger entry id */
  keys: Map<string, string>;
}

export interface DemoSession {
  id: string | null;
  touchedAt: number;
  wallet: DemoWallet;
  slices: Map<string, unknown>;
}

export class DemoLedgerError extends Error {
  constructor(public code: "insufficient_funds" | "insufficient_locked" | "invalid_amount") {
    super(code);
  }
}

const COOKIE = "es_demo_session";
const MAX_SESSIONS = 500;
const TTL_MS = 7 * 24 * 3_600_000;
const SID = /^[0-9a-f-]{36}$/;

// On globalThis so server actions, pages and route handlers — which can be
// bundled separately — share one map within a process.
const g = globalThis as typeof globalThis & { __esDemoSessions?: Map<string, DemoSession> };
const sessions = (g.__esDemoSessions ??= new Map<string, DemoSession>());

function fresh(now: number, id: string | null): DemoSession {
  return {
    id,
    touchedAt: now,
    wallet: {
      balance: DEMO_VIEWER.balance,
      locked: DEMO_VIEWER.locked,
      lifetime: DEMO_VIEWER.lifetimePoints,
      ledger: demoLedgerHistory(now),
      keys: new Map(),
    },
    slices: new Map(),
  };
}

function evict(now: number) {
  for (const [sid, s] of sessions) if (now - s.touchedAt > TTL_MS) sessions.delete(sid);
  while (sessions.size > MAX_SESSIONS) {
    const oldest = sessions.keys().next().value;
    if (oldest === undefined) break;
    sessions.delete(oldest);
  }
}

/** The visitor's session, or pristine fixtures if they haven't changed anything. Treat as read-only. */
export async function readDemoSession(): Promise<DemoSession> {
  const sid = (await cookies()).get(COOKIE)?.value;
  const existing = sid && SID.test(sid) ? sessions.get(sid) : undefined;
  return existing ?? fresh(Date.now(), null);
}

/**
 * Mutate the visitor's session. Call only from Server Actions or Route
 * Handlers — the first call sets the session cookie. If `fn` throws, nothing
 * it changed before throwing is rolled back, so validate before moving Spark.
 */
export async function mutateDemoSession<T>(fn: (s: DemoSession) => T | Promise<T>): Promise<T> {
  const jar = await cookies();
  const now = Date.now();
  let sid = jar.get(COOKIE)?.value;
  if (!sid || !SID.test(sid)) {
    sid = crypto.randomUUID();
    jar.set(COOKIE, sid, {
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      maxAge: TTL_MS / 1000,
      secure: process.env.NODE_ENV === "production",
    });
  }
  const s = sessions.get(sid) ?? fresh(now, sid);
  sessions.delete(sid);
  s.touchedAt = now;
  sessions.set(sid, s);
  evict(now);
  return fn(s);
}

/** A feature's state inside the session, created on first use. */
export function demoSlice<T>(s: DemoSession, key: string, init: () => T): T {
  if (!s.slices.has(key)) s.slices.set(key, init());
  return s.slices.get(key) as T;
}

/** Read a slice without creating it in a live session (pristine sessions get the initial value). */
export function peekDemoSlice<T>(s: DemoSession, key: string, init: () => T): T {
  return (s.slices.get(key) as T | undefined) ?? init();
}

export interface DemoWalletView {
  balance: number;
  locked: number;
  lifetime: number;
  tier: TierId;
}

export function walletView(s: DemoSession): DemoWalletView {
  return { balance: s.wallet.balance, locked: s.wallet.locked, lifetime: s.wallet.lifetime, tier: tierForPoints(s.wallet.lifetime) };
}

export interface DemoPosting {
  amount: number;
  lockedDelta?: number;
  reason: LedgerReason;
  memo: string;
  refType?: string | null;
  refHref?: string | null;
  metadata?: Record<string, unknown>;
  idempotencyKey?: string | null;
}

let seq = 0;
function entryId(): string {
  seq = (seq + 1) % 1_000_000;
  return `dx${Date.now().toString(36)}${seq.toString(36)}`;
}

/** post_ledger(): one line, balance and locked never negative, idempotent by key. */
export function postDemoLedger(s: DemoSession, p: DemoPosting): DemoLedgerEntry {
  const w = s.wallet;
  if (p.idempotencyKey) {
    const id = w.keys.get(p.idempotencyKey);
    const prior = id ? w.ledger.find((e) => e.id === id) : undefined;
    if (prior) return prior;
  }
  if (!Number.isInteger(p.amount) || !Number.isInteger(p.lockedDelta ?? 0)) throw new DemoLedgerError("invalid_amount");
  const lockedDelta = p.lockedDelta ?? 0;
  const newLocked = w.locked + lockedDelta;
  const newBalance = w.balance + p.amount - lockedDelta;
  if (newBalance < 0) throw new DemoLedgerError("insufficient_funds");
  if (newLocked < 0) throw new DemoLedgerError("insufficient_locked");
  const entry: DemoLedgerEntry = {
    id: entryId(),
    amount: p.amount,
    lockedDelta,
    balanceAfter: newBalance,
    lockedAfter: newLocked,
    reason: p.reason,
    refType: p.refType ?? null,
    refHref: p.refHref ?? null,
    memo: p.memo,
    createdAt: new Date().toISOString(),
    metadata: p.metadata ?? {},
  };
  w.balance = newBalance;
  w.locked = newLocked;
  w.ledger.unshift(entry);
  if (p.idempotencyKey) w.keys.set(p.idempotencyKey, entry.id);
  return entry;
}

function localDay(ms: number, timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(ms);
}

/** Tapered Spark already paid today in the viewer's timezone (the taper's input). */
export function demoEarnedToday(s: DemoSession, timeZone = DEMO_VIEWER.timezone): number {
  const today = localDay(Date.now(), timeZone);
  let sum = 0;
  for (const e of s.wallet.ledger) {
    if (localDay(Date.parse(e.createdAt), timeZone) !== today) break; // newest first
    if (e.amount > 0 && isTaperedReason(e.reason)) sum += e.amount;
  }
  return sum;
}

/**
 * credit_user(): applies the daily taper to tapered faucets (a verified action
 * always pays at least 1), raises lifetime points for faucets, then posts.
 * Negative amounts are sinks and must be covered by the balance.
 */
export function creditDemo(s: DemoSession, p: DemoPosting): DemoLedgerEntry {
  if (p.amount === 0) throw new DemoLedgerError("invalid_amount");
  if (p.idempotencyKey && s.wallet.keys.has(p.idempotencyKey)) return postDemoLedger(s, p);
  let paid = p.amount;
  let metadata = p.metadata ?? {};
  if (p.amount > 0 && isTaperedReason(p.reason)) {
    const earned = demoEarnedToday(s);
    const t = applyDailyTaper(earned, p.amount);
    paid = Math.max(1, t.paid);
    if (paid !== p.amount) metadata = { ...metadata, raw_amount: p.amount, tapered: true, earned_today_before: earned };
  }
  const entry = postDemoLedger(s, { ...p, amount: paid, lockedDelta: 0, metadata });
  if (paid > 0 && isFaucetReason(p.reason)) s.wallet.lifetime += paid;
  return entry;
}

/** lock_funds(): spendable → locked (prediction stakes, perp margin). */
export function lockDemoFunds(s: DemoSession, amount: number, p: Omit<DemoPosting, "amount" | "lockedDelta">): DemoLedgerEntry {
  if (!Number.isInteger(amount) || amount <= 0) throw new DemoLedgerError("invalid_amount");
  return postDemoLedger(s, { ...p, amount: 0, lockedDelta: amount });
}

/** release_funds(): `returned` goes back to spendable; the rest of `locked` is destroyed. */
export function releaseDemoFunds(s: DemoSession, locked: number, returned: number, p: Omit<DemoPosting, "amount" | "lockedDelta">): DemoLedgerEntry {
  if (!Number.isInteger(locked) || !Number.isInteger(returned) || locked <= 0 || returned < 0 || returned > locked) {
    throw new DemoLedgerError("invalid_amount");
  }
  return postDemoLedger(s, { ...p, amount: returned - locked, lockedDelta: -locked });
}

/** Plain-language message for a ledger refusal. */
export function demoLedgerMessage(e: unknown): string | null {
  if (!(e instanceof DemoLedgerError)) return null;
  if (e.code === "insufficient_funds") return "You don't have enough Spark for that.";
  if (e.code === "insufficient_locked") return "That stake has already been settled.";
  return "That amount isn't valid.";
}
